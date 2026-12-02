// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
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
vi.mock("./RowActionSheet", () => ({ RowActionSheet: () => null }));
vi.mock("./SwipeRow", () => ({ SwipeRow: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("../services/journalService", () => ({
  journalFiles: () => null,
  journalHeading: () => "Journal",
  onJournalWrite: () => () => undefined,
  journalFailureText: () => "failed",
}));
vi.mock("../services/mobileSettings", () => ({ getMobileSettings: () => ({ dailyFolder: "Journal", dailyFormat: "YYYY-MM-DD" }) }));
vi.mock("../services/openLink", () => ({ openLink: async () => undefined }));
vi.mock("../services/vaultService", () => ({ vaultOps: { read: async () => { throw new Error("no note"); } } }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { TodayJournalSection } = await import("./TodayJournalSection");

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
    root!.render(<TodayJournalSection vault={vault} bump={0} dayKey={dayKey} onOpenNote={() => undefined} onOpenJournal={() => undefined} />);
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
});
