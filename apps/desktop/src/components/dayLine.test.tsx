// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { JournalEntry } from "@plainva/core";
import { DayLine, JournalDayList, type JournalDay } from "@plainva/ui";

/**
 * The dense lines of a day surface (packages/ui DayLine, JournalDayList `dense`; c5 review, round 2): a control of
 * the line's own answers for itself — Enter on it does not act on the line as well —, a keyboard menu opens under
 * the line, and a task entry's box in the dense journal ticks it.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: "en" } }) }));

let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
});
async function render(el: React.ReactElement) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(el));
  return host;
}

describe("DayLine", () => {
  it("leaves Enter and a click on its own control to that control", async () => {
    const onActivate = vi.fn();
    const onBox = vi.fn();
    const h = await render(<DayLine testId="line" lead={<button type="button" data-testid="box" onClick={onBox}>x</button>} leadKind="control" title="Task" onActivate={onActivate} />);
    const box = h.querySelector<HTMLElement>('[data-testid="box"]')!;
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await act(async () => { box.click(); });
    expect(onBox).toHaveBeenCalledTimes(1);
    expect(onActivate).not.toHaveBeenCalled();
    const line = h.querySelector<HTMLElement>('[data-testid="line"]')!;
    await act(async () => { line.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    expect(onActivate).toHaveBeenCalledTimes(1);
  });

  it("opens a keyboard menu (Shift+F10, no pointer position) under the line, a pointer's at the pointer", async () => {
    const onMenu = vi.fn();
    const h = await render(<DayLine testId="line" title="Task" onActivate={() => undefined} onMenu={onMenu} />);
    const line = h.querySelector<HTMLElement>('[data-testid="line"]')!;
    line.getBoundingClientRect = () => ({ left: 100, top: 40, right: 400, bottom: 70, width: 300, height: 30, x: 100, y: 40, toJSON: () => ({}) });
    await act(async () => { line.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 0, clientY: 0 })); });
    expect(onMenu).toHaveBeenLastCalledWith({ x: 124, y: 66 });
    await act(async () => { line.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 210, clientY: 55 })); });
    expect(onMenu).toHaveBeenLastCalledWith({ x: 210, y: 55 });
  });
});

describe("the dense journal", () => {
  it("ticks a task entry from its box", async () => {
    const entry = { line: 4, lineCount: 1, time: "08:40", seconds: 8 * 3600 + 40 * 60, text: "Call back", task: "open", tags: [], source: ["- [ ] 08:40 Call back"] } as unknown as JournalEntry;
    const day: JournalDay = { key: "2026-11-11", date: new Date(2026, 10, 11), path: "Journal/2026-11-11.md", entries: [entry] };
    const onToggleTask = vi.fn();
    const h = await render(<JournalDayList dense headless days={[day]} todayKey="2026-11-11" onToggleTask={onToggleTask} onOpenNote={() => undefined} onOpenEntry={() => undefined} onMenu={() => undefined} />);
    await act(async () => { h.querySelector<HTMLElement>('[data-testid="journal-entry-toggle"]')!.click(); });
    expect(onToggleTask).toHaveBeenCalledWith(day, entry);
  });
});
