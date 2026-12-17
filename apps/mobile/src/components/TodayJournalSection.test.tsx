// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NOTE_BUDGET, setNoteBudget } from "@plainva/core";
import type { MobileVault } from "../services/vaultService";

/**
 * The journal section of the phone's Today screen (plan Journal J5; review of c5, round 1, rule 3): the capture
 * sheet writes into the day it was opened for. Over midnight the screen follows the new day while no day is picked
 * (TodayScreen.test.tsx); a sheet that is open then keeps its day — as the desktop's capture line does.
 */

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init() {} },
  useTranslation: () => ({ i18n: { language: "en" }, t: (key: string) => key }),
}));
vi.mock("./JournalCaptureSheet", () => ({
  JournalCaptureSheet: ({ date }: { date?: Date }) => <div data-testid="capture-sheet">{date ? `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}` : "none"}</div>,
}));
vi.mock("./RowActionSheet", () => ({
  RowActionSheet: ({ actions }: { actions: Array<{ testId?: string; onClick: () => void }> }) => <div>{actions.map((a) => <button key={a.testId} data-testid={a.testId} onClick={a.onClick} />)}</div>,
}));
vi.mock("./SwipeRow", () => ({ SwipeRow: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("../services/journalService", () => ({
  journalFiles: () => null,
  journalHeading: () => "Journal",
  onJournalWrite: () => () => undefined,
  journalFailureText: () => "failed",
}));
vi.mock("../services/mobileSettings", () => ({ getMobileSettings: () => ({ dailyFolder: "Journal", dailyFormat: "YYYY-MM-DD" }) }));
vi.mock("../services/openLink", () => ({ openLink: async () => undefined }));
const NOTES = new Map<string, string>();
vi.mock("../services/vaultService", () => ({ vaultOps: { read: async (_v: unknown, path: string) => { const hit = NOTES.get(path); if (hit === undefined) throw new Error("no note"); return hit; } } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { TodayJournalSection } = await import("./TodayJournalSection");
const { isLeaveGuardArmed } = await import("../services/leaveGuard");

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

const vault = { vaultId: "v1", adapter: {} } as unknown as MobileVault;
const render = (dayKey: string) =>
  act(async () => {
    root!.render(
      <TodayJournalSection vault={vault} bump={0} dayKey={dayKey} onOpenNote={() => undefined} onOpenJournal={() => undefined}>
        {(journal) => (
          <>
            {/* The screen's way to write (the line at the place of now) and the stream's journal lines, drawn plainly. */}
            <button data-testid="journal-section-new" onClick={journal.openCapture} type="button" />
            <span data-testid="journal-unread">{String(journal.day.unread === true)}</span>
            {journal.day.entries.map((entry) => {
              const view = journal.row(entry, "");
              return (
                <div key={entry.line} data-testid="journal-entry" onContextMenu={(e) => { e.preventDefault(); view.onMenu?.({ x: 0, y: 0 }); }}>
                  {view.replace ?? view.title}
                </div>
              );
            })}
          </>
        )}
      </TodayJournalSection>,
    );
  });

describe("the phone's Today journal section", () => {
  it("keeps an open capture sheet on the day it was opened for when the screen moves on to the next day", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await render("2026-11-11");
    await act(async () => { host!.querySelector<HTMLElement>('[data-testid="journal-section-new"]')!.click(); });
    expect(host.querySelector('[data-testid="capture-sheet"]')?.textContent).toBe("2026-11-11");
    // Midnight: the screen hands the section the new day.
    await render("2026-11-12");
    expect(host.querySelector('[data-testid="capture-sheet"]')?.textContent).toBe("2026-11-11");
  });

  it("opens the capture sheet for the day the screen shows, not for today", async () => {
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await render("2026-11-13");
    await act(async () => { host!.querySelector<HTMLElement>('[data-testid="journal-section-new"]')!.click(); });
    expect(host.querySelector('[data-testid="capture-sheet"]')?.textContent).toBe("2026-11-13");
  });

  it("asks before a changed edit of an entry goes, as the desktop's Today does (c5 review, round 3, rule 3)", async () => {
    NOTES.set("Journal/2026-11-11.md", "# Wednesday\n\n## Journal\n\n- 09:12 Called the workshop\n");
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await render("2026-11-11");
    await act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });
    const entry = host.querySelector<HTMLElement>('[data-testid="journal-entry"]');
    expect(entry, "the day's entry is drawn").toBeTruthy();
    // The hold or the context menu of the line opens its sheet (the stream's line has no "more" button).
    await act(async () => { entry!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    await act(async () => { host!.querySelector<HTMLElement>('[data-testid="journal-ctx-edit"]')!.click(); });
    expect(isLeaveGuardArmed("today-journal-edit")).toBe(false);
    const field = host.querySelector<HTMLTextAreaElement>('[data-testid="journal-edit-input"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Called the workshop twice");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(isLeaveGuardArmed("today-journal-edit")).toBe(true);
    NOTES.clear();
  });
});

describe("a daily note whose journal could not be read for certain (finding journal-eintrag-sehr-gross, 2026-12-15)", () => {
  const PAD = "\n\n" + "A sentence with a few words, as one writes it.\n\n".repeat(200);
  // Over the budget the block stage cannot tell whether `[Journal]` is a link: its definition stands in a later paragraph
  // of a list's item, whose container its line does not tell (a named limit of the block stage).
  const UNREAD = "- a\n\n  [journal]:\n  /x\n\n## [Journal]\n\n- 09:00 Called the workshop\n" + PAD;
  afterEach(() => {
    setNoteBudget(NOTE_BUDGET);
    NOTES.clear();
  });

  it("hands the screen the day as unread, with no entries, where the journal could not be read for certain", async () => {
    expect.hasAssertions();
    NOTES.set("Journal/2026-12-15.md", UNREAD);
    setNoteBudget(1);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await render("2026-12-15");
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(host.querySelector("[data-testid='journal-unread']")?.textContent).toBe("true");
    expect(host.querySelectorAll("[data-testid='journal-entry']")).toHaveLength(0);
  });

  it("hands it read, with its entries, within the budget", async () => {
    expect.hasAssertions();
    NOTES.set("Journal/2026-12-15.md", UNREAD);
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    await render("2026-12-15");
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(host.querySelector("[data-testid='journal-unread']")?.textContent).toBe("false");
    expect(host.querySelectorAll("[data-testid='journal-entry']")).toHaveLength(1);
  });
});
