// @vitest-environment jsdom
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { scanDayIcons } from "../../../scripts/guards/dayIcons.mjs";
import { loadParser } from "../../../scripts/guards/dayArithmetic.mjs";

vi.mock("./services/mobileSettings", () => ({ getMobileSettings: () => ({ dailyFolder: "Journal" }) }));
const { vaultFileIcon } = await import("./lib/vaultFileIcon");

/**
 * The phone's run of the day-icons guard (maintainer, 2026-12-07: the daily note wears a calendar leaf, "Today" the
 * sun): the same reading as `apps/desktop/src/dayIcons.test.ts`, and the phone's own place — a note of the daily-notes
 * folder in the recent and saved lists.
 */
const ROOT = resolve(__dirname, "../../..");

describe("the daily note's sign on the phone", () => {
  it("draws a note of the daily-notes folder with the calendar leaf, not the sun", () => {
    const html = renderToStaticMarkup(<>{vaultFileIcon("Journal/2026-12-07.md", new Map())}</>);
    expect(html).toContain("lucide-calendar-fold");
    expect(html).not.toContain("lucide-sun");
    expect(renderToStaticMarkup(<>{vaultFileIcon("Notes/a.md", new Map())}</>)).toContain("lucide-file-text");
  });

  it("finds no daily-note place with the sun in either shell", async () => {
    const scan = scanDayIcons(ROOT, (await loadParser(ROOT)) as never);
    expect(scan.wrong).toEqual([]);
    expect(scan.sunUnnamed).toEqual([]);
    // A change to the phone alone runs only this test in the pre-commit (review daily-icon-nachzug-2-1, F2).
    expect(scan.skippedImports, "code under testing/, __tests__/ or __fixtures__/ is not read: do not import it").toEqual([]);
    expect(scan.staleAllowed).toEqual([]);
  });
});
