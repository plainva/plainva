import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Every place that renders `SyncFolderPickerModal` says what it lists
 * (`sourceKey`), or stands below with its reason (review of 2026-12-20,
 * ordner-waehler-nachzug, F3). The modal reads `listFolders` through a ref
 * and starts again at the root only when `sourceKey` changes (finding
 * 2026-12-19): a caller without it keeps walking in the old source after its
 * source changed under the open picker.
 */
const WITHOUT_SOURCE_KEY: Record<string, string> = {
  "components/OnlineVaultSetup.tsx":
    "the picker is built for one connection: the form behind it is not reachable while it is open, so its source cannot change",
};

const SRC = join(__dirname);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : [];
  });
}

/** The props of each `<SyncFolderPickerModal …>` element, up to its end. */
function elements(text: string): string[] {
  const out: string[] = [];
  let at = text.indexOf("<SyncFolderPickerModal");
  while (at >= 0) {
    let depth = 0;
    let end = at;
    for (; end < text.length; end += 1) {
      const c = text[end];
      if (c === "{") depth += 1;
      else if (c === "}") depth -= 1;
      else if (depth === 0 && c === ">" && end > at) break;
    }
    out.push(text.slice(at, end + 1));
    at = text.indexOf("<SyncFolderPickerModal", end);
  }
  return out;
}

describe("the callers of SyncFolderPickerModal", () => {
  const callers = sources(SRC)
    .map((path) => ({ file: relative(SRC, path).split("\\").join("/"), text: readFileSync(path, "utf8") }))
    .filter(({ file, text }) => file !== "components/SyncFolderPickerModal.tsx" && text.includes("<SyncFolderPickerModal"));

  it("are found at all", () => {
    expect(callers.length).toBeGreaterThan(5);
  });

  it("each pass sourceKey, or stand in the list with a reason", () => {
    for (const { file, text } of callers) {
      for (const element of elements(text)) {
        if (/\bsourceKey=/.test(element)) continue;
        expect(WITHOUT_SOURCE_KEY[file], `${file}: a SyncFolderPickerModal without sourceKey and without a reason`).toBeTruthy();
      }
    }
  });

  it("list no file that passes it after all, or is gone", () => {
    for (const file of Object.keys(WITHOUT_SOURCE_KEY)) {
      const caller = callers.find((c) => c.file === file);
      expect(caller, `${file} renders no picker any more`).toBeTruthy();
      expect(elements(caller!.text).some((e) => !/\bsourceKey=/.test(e)), `${file} passes sourceKey now: take it out of the list`).toBe(true);
    }
  });

  it("reads an element up to its own end (self-test)", () => {
    const text = `a <SyncFolderPickerModal listFolders={(p) => f(p, { x: 1 })} onSelect={() => {}} /> b <SyncFolderPickerModal sourceKey={k} />`;
    const found = elements(text);
    expect(found).toHaveLength(2);
    expect(found[0]).not.toContain("sourceKey");
    expect(found[1]).toContain("sourceKey");
  });
});
