import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Who may run an App Intent of the iOS targets (review of the lock-screen
 * widget, 2026-12-31, H1).
 *
 * An App Intent that does not name its `authenticationPolicy` gets
 * `.alwaysAllowed`, which Apple documents as running "including when the
 * device is locked". Every intent Plainva has puts something into the vault or
 * opens it — a journal entry, a task, a tick, a note on screen — so each one is
 * taken only from somebody the device knows. Nothing at build time says so: a
 * new intent without the line compiles, runs, and accepts a tap or a voice on a
 * locked phone. This guard is that line:
 *
 *  - every type of the app, the widgets and the share extension that conforms
 *    to an intent protocol (`AppIntent`, `WidgetConfigurationIntent`,
 *    `ControlConfigurationIntent`, `OpenIntent`, …) declares
 *    `authenticationPolicy` as `.requiresAuthentication` or the stricter
 *    `.requiresLocalDeviceAuthentication`;
 *  - an intent that may run on a locked phone is named in `MAY_RUN_LOCKED`
 *    with the reason why it neither writes nor queues anything. The list is
 *    empty: no such intent exists.
 *
 * The Swift is read as text, comments taken out, so a line that is commented
 * out does not count. Test sources (`App/tests`) are not part of a target.
 */

const here = dirname(fileURLToPath(import.meta.url));
const ios = resolve(here, "..", "ios", "App");
const TARGET_FOLDERS = ["App", "PlainvaWidgets", "ShareExtension", "Shared"];

/** Intents that may run without authentication, each with the reason it is harmless. */
const MAY_RUN_LOCKED: Record<string, string> = {};

const ACCEPTED_POLICIES = [".requiresAuthentication", ".requiresLocalDeviceAuthentication"];

function swiftFiles(folder: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) found.push(...swiftFiles(path));
    else if (name.endsWith(".swift")) found.push(path);
  }
  return found;
}

/**
 * The source without comments. A line comment starts at the beginning of a
 * line or after a space, so the `//` of a URL inside a string (`"…://…"`)
 * stays, and with it the rest of that line.
 */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[ \t])\/\/[^\n]*/gm, "$1");
}

/** The text between the brace that opens at `from` and the brace that closes it. */
function bodyFrom(source: string, from: number): string {
  const open = source.indexOf("{", from);
  let depth = 0;
  for (let at = open; at < source.length; at++) {
    if (source[at] === "{") depth++;
    else if (source[at] === "}" && --depth === 0) return source.slice(open + 1, at);
  }
  throw new Error(`unbalanced braces after offset ${from}`);
}

type Intent = { name: string; file: string; policy: string | null };

/** Every `struct`, `class`, `enum` or `extension` that lists a protocol ending in `Intent` among its conformances. */
function intents(): Intent[] {
  const found: Intent[] = [];
  for (const folder of TARGET_FOLDERS) {
    for (const file of swiftFiles(join(ios, folder))) {
      const source = withoutComments(readFileSync(file, "utf8"));
      for (const match of source.matchAll(/\b(?:struct|class|enum|extension)\s+(\w+)\s*:\s*([^{]+)\{/g)) {
        const conformances = match[2]!.split(",").map((part) => part.trim().split(/[\s<]/)[0]!);
        if (!conformances.some((protocol) => /Intent$/.test(protocol))) continue;
        const body = bodyFrom(source, match.index!);
        const policy = /static\s+(?:var|let)\s+authenticationPolicy\s*:\s*IntentAuthenticationPolicy\s*=\s*(\.\w+)/.exec(body);
        found.push({ name: match[1]!, file: relative(ios, file), policy: policy?.[1] ?? null });
      }
    }
  }
  return found;
}

describe("who may run an App Intent of the iOS targets", () => {
  const all = intents();

  it("finds the intents the targets have", () => {
    // A reader that finds nothing would pass everything below.
    const names = all.map((intent) => intent.name);
    expect(names).toEqual(expect.arrayContaining(["TickTaskIntent", "OpenNoteIntent", "SearchNotesIntent", "AddJournalEntryIntent", "AddTaskIntent"]));
    expect(all.find((intent) => intent.name === "TickTaskIntent")?.file).toBe(join("PlainvaWidgets", "TickTaskIntent.swift"));
  });

  it("asks every one of them for somebody the device knows", () => {
    const open = all
      .filter((intent) => !(intent.name in MAY_RUN_LOCKED))
      .filter((intent) => !ACCEPTED_POLICIES.includes(intent.policy ?? ""))
      .map((intent) => `${intent.file}: ${intent.name} has ${intent.policy ?? "no authenticationPolicy (that is .alwaysAllowed)"}`);
    expect(open).toEqual([]);
  });

  it("names a reason for every exception, and only for intents that exist", () => {
    const names = new Set(all.map((intent) => intent.name));
    for (const [name, reason] of Object.entries(MAY_RUN_LOCKED)) {
      expect(names.has(name), `${name} is no intent of the targets`).toBe(true);
      expect(reason.trim().length, `${name} needs a reason`).toBeGreaterThan(20);
    }
    expect(Object.keys(MAY_RUN_LOCKED).length).toBeGreaterThanOrEqual(0);
  });

  it("keeps the rest of a line after a URL in a string", () => {
    const source = withoutComments('struct X: AppIntent {\n  let u = "app://x"; static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication\n}');
    expect(/requiresAuthentication/.test(bodyFrom(source, 0))).toBe(true);
  });

  it("does not take a commented-out line for the policy", () => {
    const source = withoutComments("struct X: AppIntent {\n  // static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication\n}");
    expect(/authenticationPolicy/.test(bodyFrom(source, 0))).toBe(false);
  });
});
