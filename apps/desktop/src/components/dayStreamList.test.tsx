// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { JournalEntry } from "@plainva/core";
import { buildDayStream, DayStreamList, streamFold, STREAM_FOLD_KEEP, useStreamNow, type DayStream } from "@plainva/ui";

/**
 * The day stream's drawing and its clock (plan "Heute als Tagesstrom"; review of the day stream, round 1, rule 10):
 * a folded past hides exactly the lines `streamFold` names and no other, the place to write stands at now and is never
 * moved, and the moment the stream is split at moves on at the next line boundary.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const DAY = "2026-11-11";
const entry = (minute: number, line: number): JournalEntry => {
  const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
  return { line, lineCount: 1, time, seconds: minute * 60, text: `Eintrag ${line}`, task: null, tags: [], source: [`- ${time} Eintrag ${line}`] };
};

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.useRealTimers();
});

function draw(stream: DayStream, open: boolean, onToggle = () => undefined) {
  const fold = streamFold(stream);
  host ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(host);
  act(() => {
    root!.render(
      <DayStreamList
        stream={stream}
        timeOf={() => ""}
        row={(item) => ({ node: null, title: item.key, spoken: item.key, testId: "line" })}
        label="The day"
        write={{ slot: <textarea data-testid="field" />, clock: "10:30", spoken: "Now" }}
        fold={{ ...fold, open, onToggle, showLabel: "show", hideLabel: "hide" }}
      />,
    );
  });
  return fold;
}
const lines = () => [...host!.querySelectorAll<HTMLElement>("[data-testid='line']")].map((li) => li.textContent);

describe("DayStreamList: the folded past", () => {
  it("hides exactly the lines the fold names, keeps the last few, and shows them all when opened", () => {
    expect.hasAssertions();
    const entries = Array.from({ length: 20 }, (_, n) => entry(6 * 60 + n * 10, n));
    const stream = buildDayStream({ dayKey: DAY, agenda: [], journal: entries, now: new Date(2026, 10, 11, 10, 30) });
    const fold = draw(stream, false);
    expect(fold.hidden).toBe(20 - STREAM_FOLD_KEEP);
    // Exactly the last STREAM_FOLD_KEEP past lines stand, no line more and none less.
    expect(lines()).toEqual(stream.items.slice(fold.firstShown).map((i) => i.key));
    expect(lines()).toHaveLength(STREAM_FOLD_KEEP);
    expect(host!.querySelector("[data-testid='day-stream-fold']")!.textContent).toBe("show");
    draw(stream, true);
    expect(lines()).toEqual(stream.items.map((i) => i.key));
    expect(host!.querySelector("[data-testid='day-stream-fold']")!.textContent).toBe("hide");
  });
});

describe("DayStreamList: the place to write stands at now and is never moved", () => {
  it("puts a line that crosses now and a line that arrives on their side of the place to write, without moving it (review of the day stream, round 2, F8)", () => {
    expect.hasAssertions();
    const now = new Date(2026, 10, 11, 10, 30);
    const before = buildDayStream({ dayKey: DAY, agenda: [], journal: [entry(9 * 60, 1), entry(12 * 60, 2)], now });
    draw(before, true);
    const list = host!.querySelector("ol")!;
    const write = host!.querySelector<HTMLElement>("[data-testid='day-stream-now']")!;
    const field = host!.querySelector<HTMLTextAreaElement>("[data-testid='field']")!;
    act(() => field.focus());
    // Every node the list takes out on the way: the place to write must never be among them (a move is a removal and
    // an insertion, and WebKit drops the focus of a moved element).
    const removed: Node[] = [];
    const watch = new MutationObserver((records) => records.forEach((r) => removed.push(...r.removedNodes)));
    watch.observe(list, { childList: true });
    // 12:01: the line at 12:00 has turned past, and an entry written at 12:01 arrives.
    const after = buildDayStream({ dayKey: DAY, agenda: [], journal: [entry(9 * 60, 1), entry(12 * 60, 2), entry(12 * 60 + 1, 3)], now: new Date(2026, 10, 11, 12, 1) });
    draw(after, true);
    watch.takeRecords().forEach((r) => removed.push(...r.removedNodes));
    watch.disconnect();
    const items = [...list.querySelectorAll(":scope > li")].map((li) => (li as HTMLElement).dataset.testid === "line" ? li.textContent : "WRITE");
    expect(items).toEqual([after.items[0].key, after.items[1].key, after.items[2].key, "WRITE"]);
    expect(host!.querySelector("[data-testid='day-stream-now']")).toBe(write);
    expect(removed).not.toContain(write);
    expect(document.activeElement).toBe(field);
  });
});

function Clock({ dayKey, next }: { dayKey: string; next: number | null }) {
  const tick = useStreamNow(dayKey, next);
  return <time data-testid="tick">{tick.getTime()}</time>;
}

describe("useStreamNow: the moment moves on at the next boundary, and only then", () => {
  it("renews at the boundary it was given and not before", () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(2026, 10, 11, 10, 30));
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    act(() => root!.render(<Clock dayKey={DAY} next={10 * 60 + 45} />));
    const at = () => Number(host!.querySelector("[data-testid='tick']")!.textContent);
    const start = at();
    act(() => { vi.advanceTimersByTime(14 * 60_000); });
    expect(at()).toBe(start);
    act(() => { vi.advanceTimersByTime(60_000 + 100); });
    expect(at()).toBeGreaterThanOrEqual(new Date(2026, 10, 11, 10, 45).getTime());
  });

  it("sets no timer when nothing changes any more today", () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date(2026, 10, 11, 23, 0));
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    act(() => root!.render(<Clock dayKey={DAY} next={null} />));
    expect(vi.getTimerCount()).toBe(0);
  });
});
