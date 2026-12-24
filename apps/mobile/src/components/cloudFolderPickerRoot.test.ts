import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Whether the root of a cloud is a pick is said by each caller of
 * `CloudFolderPickerSheet`, and it says what its desktop twin says (review of
 * 2026-12-21, B4): the desktop's `SyncFolderPickerModal` allows the root on
 * the connect form's browse (`OnlineVaultSetup`) and for an S3 bucket
 * (`AccountServicePage`, `CloudAccountsWizard`), never on a OneDrive, Drive
 * or Dropbox account. The sheet's own default is "no".
 */
const ROOT: Record<string, { allowRoot: string | null; twin: string }> = {
  "AddVaultScreen.tsx": { allowRoot: "allowRoot", twin: "OnlineVaultSetup: allowRoot" },
  "screens/AccountServiceScreen.tsx": { allowRoot: 'allowRoot={folderPick.stored.provider === "s3"}', twin: 'AccountServicePage: allowRoot={provider === "s3"}' },
  "components/PendingConnectFolderPick.tsx": { allowRoot: null, twin: "CloudAccountsWizard: S3 only, and a connection run is never S3 (OAuth)" },
};

const SRC = join(__dirname, "..");

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : [];
  });
}

/** The props of each `<CloudFolderPickerSheet …>` element, up to its end. */
function elements(text: string): string[] {
  const out: string[] = [];
  let at = text.indexOf("<CloudFolderPickerSheet");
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
    at = text.indexOf("<CloudFolderPickerSheet", end);
  }
  return out;
}

describe("the callers of CloudFolderPickerSheet and the root", () => {
  const callers = sources(SRC)
    .map((path) => ({ file: relative(SRC, path).split("\\").join("/"), text: readFileSync(path, "utf8") }))
    .filter(({ text }) => text.includes("<CloudFolderPickerSheet"));

  it("are each in the list, with their desktop twin", () => {
    expect(callers.map((c) => c.file).sort()).toEqual(Object.keys(ROOT).sort());
  });

  it("each allow the root as the desktop twin does, and no more", () => {
    for (const { file, text } of callers) {
      const expected = ROOT[file].allowRoot;
      for (const element of elements(text)) {
        const said = /\ballowRoot(=\{[^}]*\})?/.exec(element)?.[0] ?? null;
        expect(said, `${file} (desktop: ${ROOT[file].twin})`).toBe(expected);
      }
    }
  });
});
