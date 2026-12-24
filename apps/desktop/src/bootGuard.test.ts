// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { within } from "../../../packages/core/test/helpers/timeBudget";

/**
 * The boot guard is the one file in this app that has to run on an engine which
 * cannot parse the rest of it (issue #46; v0.3.0 before that). Everything that
 * makes that possible is a property of the FILE, not of the code inside it — so
 * it needs a guard of its own. Without these assertions, the next well-meant
 * "modernise the codebase" pass turns the safety net into a second victim of
 * the failure it reports.
 *
 * Note on eslint: the flat config marks this path ecmaVersion 5, but the
 * TypeScript parser is what actually reads it, and it accepts modern syntax
 * regardless. The check below is the real enforcement.
 *
 * BOTH shells since 2026-08-22. The phone had no guard at all: its fatal
 * overlay lives in apps/mobile/src/main.tsx, INSIDE the module graph, so it is
 * dead in exactly the case it was written for. The structural rules below are
 * the same for both files; what differs is the text, and each shell gets its
 * own block for that.
 */

const desktopRoot = resolve(__dirname, "..");
const repoRoot = resolve(desktopRoot, "../..");

const SHELLS = [
  {
    name: "desktop",
    guard: resolve(desktopRoot, "public/boot-guard.js"),
    html: resolve(desktopRoot, "index.html"),
  },
  {
    name: "mobile",
    guard: resolve(repoRoot, "apps/mobile/public/boot-guard.js"),
    html: resolve(repoRoot, "apps/mobile/index.html"),
  },
] as const;

/** Crude but sufficient for a file we write ourselves: strip comments and
 *  string literals so prose like "no imports" cannot trip the syntax scan. */
function stripCommentsAndStrings(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:])\/\/.*$/gm, "$1 ")
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\]|\\.)*'/g, "''");
}

describe.each(SHELLS)("boot guard ($name)", ({ guard, html: htmlPath }) => {
  const source = readFileSync(guard, "utf8");
  const code = stripCommentsAndStrings(source);
  const html = readFileSync(htmlPath, "utf8");

  it("keeps the unsupported-engine diagnosis after a late partial mount", () => {
    vi.useFakeTimers();
    try {
      const doc = document.implementation.createHTMLDocument();
      const root = doc.createElement("div");
      root.id = "root";
      doc.body.appendChild(root);
      const scope = { addEventListener() {}, setTimeout, setInterval, clearInterval };
      const unsupported = function () { throw new SyntaxError("lookbehind unavailable"); };
      new Function("window", "document", "navigator", "RegExp", "structuredClone", source)(scope, doc, { userAgent: "old engine" }, unsupported, () => {});
      vi.advanceTimersByTime(13_000);
      root.appendChild(doc.createElement("main"));
      vi.advanceTimersByTime(500);
      expect(doc.getElementById("plainva-boot-failure")?.textContent).toContain("Missing: RegExp lookbehind");
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  /** Runs the guard in a fresh document with fake timers; `fire` dispatches a
   *  window event to the listeners the guard registered. Open-items plan 3.91. */
  function runGuard() {
    const doc = document.implementation.createHTMLDocument();
    const root = doc.createElement("div");
    root.id = "root";
    doc.body.appendChild(root);
    const listeners: Record<string, Array<(e: unknown) => void>> = {};
    const scope: Record<string, unknown> = {
      addEventListener(type: string, fn: (e: unknown) => void) {
        (listeners[type] ??= []).push(fn);
      },
      setTimeout,
      setInterval,
      clearInterval,
    };
    new Function("window", "document", "navigator", "RegExp", "structuredClone", source)(
      scope,
      doc,
      { userAgent: "test engine" },
      RegExp,
      () => {},
    );
    return {
      scope,
      overlay: () => doc.getElementById("plainva-boot-failure"),
      mount: () => root.appendChild(doc.createElement("main")),
      fire: (type: string, event: unknown) => (listeners[type] ?? []).forEach((fn) => fn(event)),
    };
  }

  it("takes its overlay back when a slow start renders after the timeout", () => {
    vi.useFakeTimers();
    try {
      const guard = runGuard();
      vi.advanceTimersByTime(13_000);
      expect(guard.overlay()?.textContent).toContain("Plainva didn't start");
      guard.mount();
      vi.advanceTimersByTime(500);
      expect(guard.overlay()).toBeNull();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("an error after the first render does not hold the timeout's overlay over the running app", () => {
    vi.useFakeTimers();
    try {
      const guard = runGuard();
      vi.advanceTimersByTime(13_000);
      guard.mount();
      // Between the first render and the guard's next look: a failed request
      // of the running app, not a boot failure.
      guard.fire("unhandledrejection", { reason: new Error("sync failed") });
      vi.advanceTimersByTime(500);
      expect(guard.overlay()).toBeNull();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("an error before the first render keeps the overlay, and names the error", () => {
    vi.useFakeTimers();
    try {
      const guard = runGuard();
      vi.advanceTimersByTime(13_000);
      guard.fire("error", { error: new Error("chunk failed") });
      guard.mount();
      vi.advanceTimersByTime(500);
      const text = guard.overlay()?.textContent ?? "";
      expect(text).toContain("Plainva didn't start");
      expect(text).toContain("chunk failed");
      expect(text).not.toContain("No error was reported");
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  // Follow-up N2b of `geheimnis-im-parse-fehler`: a boot error may be a
  // parse failure that quotes a stored secret's start, and "Copy details"
  // hands it to a report. The guard cannot import the core's cut, so it
  // keeps the core's markers itself and shows only the name and the frames.
  it("keeps the core's parse-excerpt markers, all of them", () => {
    const core = readFileSync(resolve(repoRoot, "packages/core/src/parseErrorText.ts"), "utf8");
    const names = /const MARKERS = \[([^\]]*)\]/.exec(core)![1].split(",").map((n) => n.trim()).filter(Boolean);
    const value = (name: string) => new Function(`return ${new RegExp(`const ${name} = (.*);`).exec(core)![1]}`)() as string;
    const coreMarkers = names.map(value);
    const own = new Function(`return ${/var PARSE_EXCERPT_MARKERS = (\[[\s\S]*?\]);/.exec(source)![1]}`)() as string[];
    expect(coreMarkers.length).toBe(8);
    expect([...own].sort()).toEqual([...coreMarkers].sort());
    // The word it shows instead is the core's own, not a copy of it.
    expect(new Function(`return ${/var REDACTED = (.*);/.exec(source)![1]}`)()).toBe(value("REDACTED"));
    expect(new Function(`return ${/var V8_HEAD = (.*);/.exec(source)![1]}`)()).toBe(value("V8_TOKEN"));
    expect(new Function(`return ${/var OLD_TAIL = (.*);/.exec(source)![1]}`)()).toBe(value("V8_OLD_TAIL"));
    // The form a head counts in is the core's, character for character.
    expect(/var V8_HEAD_FORM = (.*);/.exec(source)![1].replace(/\\x22/g, '"')).toBe(/const V8_HEAD_FORM = (.*);/.exec(core)![1]);
  });

  it("shows a parse failure's name and frames, never what it quoted", () => {
    const SECRET = "Geheim-Pass-4711";
    const v8 = Object.assign(new SyntaxError(`Unexpected token 'G', "${SECRET}" is not valid JSON`), {
      stack: `SyntaxError: Unexpected token 'G', "${SECRET}" is not valid JSON\n    at JSON.parse (<anonymous>)\n    at readSecret (https://app.local/assets/index-1.js:10:20)`,
    });
    const jsc = Object.assign(new SyntaxError(`JSON Parse error: Unexpected identifier "${SECRET}"`), {
      stack: "parse@[native code]\nreadSecret@https://app.local/assets/index-1.js:10:20\nglobal code@https://app.local/assets/index-1.js:1:1",
    });
    const cases: Array<[string, unknown, string[]]> = [
      ["error", { error: v8 }, ["SyntaxError", "    at JSON.parse (<anonymous>)", "readSecret (https://app.local/assets/index-1.js:10:20)"]],
      ["promise", { reason: jsc }, ["SyntaxError", "readSecret@https://app.local/assets/index-1.js:10:20"]],
      ["error", { message: `Uncaught SyntaxError: Unrecognized token '${SECRET}'` }, ["[REDACTED]"]],
      // A head with its tail is an excerpt, as a bare string too.
      ["error", { message: `Uncaught SyntaxError: Unexpected token 'G', "${SECRET}" is not valid JSON` }, ["[REDACTED]"]],
      ["promise", { reason: { name: "Error", message: `x" is not a valid unicode escape ${SECRET}` } }, ["Error"]],
      // V8's shortened excerpt, and the old V8's form.
      ["error", { message: `Uncaught SyntaxError: Unexpected token ']', ..."${SECRET}"... is not valid JSON` }, ["[REDACTED]"]],
      ["error", { error: { name: "SyntaxError", message: `Unexpected token ']', ..."${SECRET}`, stack: "" } }, ["SyntaxError"]],
      ["error", { message: `Uncaught SyntaxError: Unexpected token G in JSON at position 3 ${SECRET}` }, ["[REDACTED]"]],
    ];
    for (const [type, event, shown] of cases) {
      vi.useFakeTimers();
      try {
        const guard = runGuard();
        guard.fire(type === "error" ? "error" : "unhandledrejection", event);
        const text = guard.overlay()?.textContent ?? "";
        expect(text).toContain("Plainva didn't start");
        expect(text, type).not.toContain(SECRET);
        expect(text).not.toContain("Geheim");
        for (const part of shown) expect(text).toContain(part);
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    }
  });

  // Follow-ups of geheimnis-im-parse-fehler-nachzug-2 (F-A2, F-G1, F-G4).
  it("shows no line of the message as a frame, and no shortened unicode escape", () => {
    const SECRET = "QVWXZ";
    const cases: unknown[] = [
      // F-G1: the raw excerpt holds a line break and a line that reads as a frame.
      Object.assign(new SyntaxError(`Unexpected token 'x', "a\n${SECRET}:1:2\nb" is not valid JSON`), {
        stack: `SyntaxError: Unexpected token 'x', "a\n${SECRET}:1:2\nb" is not valid JSON\n    at JSON.parse (<anonymous>)`,
      }),
      Object.assign(new SyntaxError(`Unexpected token 'x', "a\n   at ${SECRET}\n" is not valid JSON`), {
        stack: `SyntaxError: Unexpected token 'x', "a\n   at ${SECRET}\n" is not valid JSON\n    at JSON.parse (<anonymous>)`,
      }),
      // F-A2: WebKit's unicode escape, shortened before its tail.
      Object.assign(new SyntaxError(`JSON Parse error: "\\u${SECRET.slice(0, 4)}" is not a val`), { stack: "parse@[native code]" }),
    ];
    for (const error of cases) {
      vi.useFakeTimers();
      try {
        const guard = runGuard();
        guard.fire("error", { error });
        const text = guard.overlay()?.textContent ?? "";
        expect(text).toContain("SyntaxError");
        expect(text).not.toContain(SECRET.slice(0, 4));
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    }
  });

  it("reads a stack with a very long line in linear time", () => {
    const long = "a".repeat(400_000);
    const error = Object.assign(new SyntaxError(`Unexpected token 'x', "QVWXZ" is not valid JSON`), {
      stack: `SyntaxError: x\n${long}\n    at JSON.parse (<anonymous>)`,
    });
    // Only the timers: `within` reads the real clock (review N3: with the clock faked it measured nothing).
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    try {
      const guard = runGuard();
      // The old frame pattern took about 195 ms for 20 000 units and grew with the square.
      within(2000, () => guard.fire("error", { error }));
      const text = guard.overlay()?.textContent ?? "";
      expect(text).toContain("at JSON.parse");
      expect(text).not.toContain(long);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("reads a stack of many lines against a message of many lines in linear time", () => {
    // Review N2/N3: each stack line was looked up in a list of the message's
    // lines, quadratic in their number (25 000 lines 458 ms, 1 MB 12.7 s;
    // here about 27 s, against 0.1 s read in one pass).
    const quoted = Array.from({ length: 125_000 }, (_, i) => `q${i}:1:2`);
    const frames = Array.from({ length: 125_000 }, (_, i) => `    at f${i} (a.js:1:2)`);
    const error = Object.assign(new SyntaxError(`Unexpected token 'x', "QVWXZ" is not valid JSON\n${quoted.join("\n")}`), {
      stack: `SyntaxError: x\n${quoted.join("\n")}\n${frames.join("\n")}\n    at JSON.parse (<anonymous>)`,
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    try {
      const guard = runGuard();
      within(500, () => guard.fire("error", { error }));
      const text = guard.overlay()?.textContent ?? "";
      expect(text).toContain("at JSON.parse");
      expect(text).toContain("at f124999 (a.js:1:2)");
      expect(text).not.toContain("q124999:1:2");
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("keeps the everyday start failure readable: a bundle part that came back as HTML", () => {
    const html = Object.assign(new SyntaxError("Unexpected token '<'"), {
      stack: "SyntaxError: Unexpected token '<'\n    at https://app.local/assets/index-1.js:1:1",
    });
    const word = Object.assign(new SyntaxError("Unexpected token 'export'"), {
      stack: "SyntaxError: Unexpected token 'export'\n    at loadChunk (https://app.local/assets/x.js:1:2)",
    });
    const chunk = new TypeError("Failed to fetch dynamically imported module: Unexpected token '<' at https://app.local/assets/Settings-abc123.js");
    const old = new SyntaxError("Unterminated string in JSON at position 5");
    for (const event of [{ error: html }, { message: "Uncaught SyntaxError: Unexpected token '<'" }, { error: word }, { error: chunk }, { error: old }]) {
      vi.useFakeTimers();
      try {
        const guard = runGuard();
        guard.fire("error", event);
        const text = guard.overlay()?.textContent ?? "";
        const said = "error" in event && event.error ? `${event.error.name}: ${event.error.message}` : "SyntaxError: Unexpected token '<'";
        expect(text).toContain(said);
        expect(text).not.toContain("[REDACTED]");
      } finally {
        vi.clearAllTimers();
        vi.useRealTimers();
      }
    }
  });

  it("is loaded as a classic, blocking script — not a module", () => {
    // A module would be deferred AND parsed as part of the module graph: dead
    // in exactly the case it exists for.
    expect(html).toContain('<script src="/boot-guard.js"></script>');
    expect(html).not.toMatch(/<script[^>]*type="module"[^>]*boot-guard/);
  });

  it("has no imports and no module syntax", () => {
    expect(code).not.toMatch(/\bimport\s/);
    expect(code).not.toMatch(/\bexport\s/);
    expect(code).not.toMatch(/\brequire\s*\(/);
  });

  it("stays ES5 so an old engine can parse it", () => {
    const forbidden: Array<[RegExp, string]> = [
      [/=>/, "arrow function"],
      [/\bconst\s/, "const"],
      [/\blet\s/, "let"],
      [/\bclass\s/, "class"],
      [/`/, "template literal"],
      [/\?\./, "optional chaining"],
      [/\?\?/, "nullish coalescing"],
      [/\.\.\./, "spread"],
      [/\bcatch\s*\{/, "optional catch binding"],
    ];
    const found = forbidden.filter(([re]) => re.test(code)).map(([, name]) => name);
    expect(found, `boot-guard.js must stay ES5, found: ${found.join(", ")}`).toEqual([]);
  });

  it("still tests the two features that mark the supported floor", () => {
    // If someone drops the lookbehind probe, the guard silently stops covering
    // the failure it was written for.
    expect(source).toContain("(?<=a)b");
    expect(source).toContain("structuredClone");
  });

  it("reports WHICH probe failed, and the user agent with it", () => {
    // Issue #46: the guard said "you need Safari 16.4" on a Mac running Safari
    // 17.6 — true and useless, because on macOS the engine inside an app need
    // not match the installed Safari. Naming the failed probe plus the UA is
    // what turns the next screenshot into a diagnosis instead of a dead end.
    expect(source).toContain("RegExp lookbehind");
    expect(source).toContain("navigator.userAgent");
    // The failed probes are collected and handed to the overlay, not reduced to
    // a boolean on the way.
    expect(source).toMatch(/missingEngineFeatures\s*\(/);
    expect(source).toMatch(/showUnsupported\(missing/);
  });

});

describe("boot guard — one cut in both shells", () => {
  // Review F-G3: the tests above run the same cases in both files; this keeps
  // the part that decides what is shown character for character the same.
  it("carries the same markers, frames and describe() in both files", () => {
    const part = (path: string) => {
      const source = readFileSync(path, "utf8");
      const from = source.indexOf("  /* The words a parse failure quotes");
      const to = source.indexOf("\n  /* One readable surface");
      expect(from).toBeGreaterThan(0);
      expect(to).toBeGreaterThan(from);
      return source.slice(from, to);
    };
    expect(part(SHELLS[1].guard)).toBe(part(SHELLS[0].guard));
  });
});

describe("boot guard (desktop) — what it says", () => {
  const source = readFileSync(SHELLS[0].guard, "utf8");

  it("names the version floor on screen, in English only", () => {
    // "It doesn't work" would send the next reporter down the same road.
    // The macOS number deliberately is NOT repeated here — floorConsistency.test.ts
    // owns it and checks this same file against it. Two copies of a version
    // number are how it drifts. What is checked here is the shape: the text
    // names the engine bar rather than just an OS.
    expect(source).toContain("WebKitGTK 2.40");
    expect(source).toContain("WebView2");
    expect(source).toContain("Plainva can't start on this system");
    // English only (maintainer, 2026-08-14): this screen is written to be pasted
    // into a report, and a second language block only made it longer.
    expect(source).not.toContain("Plainva kann auf diesem System nicht starten");
    expect(source).not.toContain("Plainva ist nicht gestartet");
    // Safari 16.4 is the actual bar on macOS; the OS version can only ever
    // approximate it, so the text has to say the former. Counted with comments
    // stripped, because the file explains itself there too: once in the prose,
    // once as the label of the probe that measures it.
    const visible = source.replace(/\/\*[\s\S]*?\*\//g, " ");
    expect(visible).toContain("Safari 16.4 or newer");
    expect(visible.match(/Safari 16\.4/g) || []).toHaveLength(2);
  });
});

describe("boot guard (mobile) — what it says", () => {
  const source = readFileSync(SHELLS[1].guard, "utf8");

  it("names the floor and, on Android, the fix", () => {
    // The two platforms need different sentences, and the difference is not
    // cosmetic. On iOS the engine ships with the system, so the only true
    // statement is a version. On ANDROID the WebView is a separate, updatable
    // component — there the honest answer is an ACTION the user can take, and
    // a version number alone would read as "buy a new phone".
    expect(source).toContain("Android System WebView");
    expect(source).toContain("Plainva can't start on this device");
    // The iOS number itself is NOT repeated here — floorConsistency.test.ts
    // owns it and checks this same file against it. Two copies of a version
    // number are how it drifts.

    // English only, same reason as the desktop: no i18n bundle exists at this
    // point, and this text is written to be pasted into a report.
    expect(source).not.toContain("Plainva kann auf diesem Gerät nicht starten");
  });

  it("stands down when the in-module overlay would double up", () => {
    // main.tsx carries its own fatal overlay and listens for the same errors.
    // Two stacked overlays would bury the more specific one — and the more
    // specific one is the guard, because it names the failed probe.
    expect(source).toContain("__plainvaBootFailureShown");
  });

  it("clears the status bar", () => {
    // The app is edge-to-edge, so a plain inset:0 box would start its heading
    // under the clock — on the one screen a user is asked to read carefully.
    expect(source).toContain("env(safe-area-inset-top");
  });
});
