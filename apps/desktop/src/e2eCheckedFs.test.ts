import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The E2E pages answer the desktop's canonical file commands in one place (`e2e/fixtures/tauriCheckedFs.ts`,
 * installed for every spec by `clockedTest.ts`). A command the Rust handler gains and that place does not answer
 * would leave every spec that reaches it without an answer: rename, move, delete, new folder, templates, pictures
 * and attachments all failed at once that way. So every `checked_*` command `lib.rs` lists is answered there, the
 * place answers no command the handler does not list, and an unknown one fails with its name.
 */
const HERE = resolve(__dirname);
const handler = readFileSync(join(HERE, "../src-tauri/src/lib.rs"), "utf8");
const standIn = readFileSync(join(HERE, "../e2e/fixtures/tauriCheckedFs.ts"), "utf8");
const shared = readFileSync(join(HERE, "../e2e/fixtures/clockedTest.ts"), "utf8");

const listed = [...handler.matchAll(/^\s*checked_fs::(checked_\w+),$/gm)].map((m) => m[1]!).sort();
const answered = [...standIn.matchAll(/^\s*case "(checked_\w+)":/gm)].map((m) => m[1]!).sort();

describe("the E2E stand-in of the canonical file commands", () => {
  it("answers every checked_* command the Rust handler lists, and none it does not", () => {
    expect.hasAssertions();
    expect(listed.length).toBeGreaterThanOrEqual(10);
    expect(answered).toEqual(listed);
  });

  it("fails with the command's name for one it does not know, instead of answering nothing", () => {
    expect.hasAssertions();
    expect(standIn).toMatch(/default:\n\s+throw new Error\(`the E2E stand-in answers no command \$\{cmd\}`\);/);
  });

  it("answers read_clipboard_text, which the Rust handler lists, from the browser's clipboard (issue #214)", () => {
    expect.hasAssertions();
    expect(handler).toMatch(/^\s*clipboard_read::read_clipboard_text,$/m);
    expect(standIn).toMatch(/if \(cmd === "read_clipboard_text"\) return clipboardText\(\);/);
  });

  it("is installed for every spec by the shared test", () => {
    expect.hasAssertions();
    expect(shared).toContain("await context.addInitScript(installTauriCheckedFsCommands);");
  });
});
