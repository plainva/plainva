// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "vite";
import type { PimEventRow } from "@plainva/core";
import {
  consumePendingCalendarDay,
  consumePendingCalendarEvent,
  registerDiscardQuestion,
  takePendingNewEventDay,
  takePendingNewText,
  useDiscardGuard,
} from "@plainva/ui";
import { desktopDiscardHost } from "../../services/discardQuestion";
import { holdWindowClose, resetWindowCloseGuardForTest } from "../../services/windowCloseGuard";
import { usePaneLayout } from "../../hooks/usePaneLayout";
import { CALENDAR_TAB_PATH, TASKS_TAB_PATH, TODAY_TAB_PATH } from "../graph/virtualPaths";
import { todayRequests } from "./todayRequests";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * What the Today view asks of the calendar and the tasks view (c5 review, round 3, rule 4): a request counts once
 * the switch is decided. Today holds typed text, the person asks for an appointment or a new one, leaving asks — and
 * "keep writing" leaves nothing parked: the calendar opened over the rail hours later shows no preview, no quick
 * create and no jump to the old day. Driven through the real pane layout and window guard, the way both windows
 * open a view (`focusOrOpenVirtual` in the central window, `openTab` in the second one — both through `change`).
 */
const VAULT = "C:/Vaults/Today";
type Api = ReturnType<typeof usePaneLayout>;
let api: Api;
let answer: boolean;
let asked: string[];
let root: Root | null = null;
let host: HTMLDivElement | null = null;

/** Text typed in Today's line (and, with `edit`, a changed entry), held as the line and the view hold it. */
function Typed({ edit = false }: { edit?: boolean }) {
  useDiscardGuard(true, () => {}, "line", { path: TODAY_TAB_PATH });
  useDiscardGuard(edit, () => {}, "edit", { path: TODAY_TAB_PATH });
  return null;
}
function Probe() {
  const value = usePaneLayout({ vaultPath: VAULT, validatePath: async () => true });
  useEffect(() => { api = value; });
  return null;
}
async function settle() {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}
async function mount(opts: { typed: boolean; edit?: boolean }) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root!.render(<><Probe />{opts.typed && <Typed edit={opts.edit} />}</>); });
  await settle();
  await act(async () => api.focusOrOpenVirtual(TODAY_TAB_PATH));
  await settle();
}
const shown = () => { const pane = api.layout.panes[api.layout.activePaneIndex]!; const tab = pane.tabs[pane.activeIndex]; return tab?.history[tab.historyIndex]; };
const nothingParked = () => {
  expect(consumePendingCalendarDay(), "no jump to a day").toBeNull();
  expect(consumePendingCalendarEvent(), "no preview").toBeNull();
  expect(takePendingNewText("event"), "no quick create").toBeNull();
  expect(takePendingNewEventDay()).toBeNull();
  expect(takePendingNewText("task"), "no task").toBeNull();
};
const event = { accountId: "acc", calendarId: "cal", uid: "u1", start: { ts: Date.UTC(2026, 10, 20, 9) } } as unknown as PimEventRow;
/** The central window opens a view with `focusOrOpenVirtual`; the second window with `openTab` — the same `change`. */
const WINDOWS = [
  ["the central window", () => (path: string, then?: () => void, onKeep?: () => void) => api.focusOrOpenVirtual(path, then, onKeep)],
  ["the second window", () => (path: string, then?: () => void, onKeep?: () => void) => api.openTab(api.layout.activePaneIndex, path, false, then, onKeep)],
] as const;

beforeEach(() => {
  answer = false;
  asked = [];
  resetWindowCloseGuardForTest();
  registerDiscardQuestion({
    ask: async (message) => { asked.push(message); return answer; },
    hold: (question, scope) => holdWindowClose(question, scope?.path),
  });
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  localStorage.clear();
  vi.useRealTimers();
  resetWindowCloseGuardForTest();
  registerDiscardQuestion(desktopDiscardHost);
  consumePendingCalendarDay();
  consumePendingCalendarEvent();
  takePendingNewText("event");
  takePendingNewEventDay();
  takePendingNewText("task");
});

describe.each(WINDOWS)("Today's requests in %s", (_name, openerOf) => {
  it("an appointment, then \"keep writing\": the calendar opened hours later shows no preview and stays on its day", async () => {
    await mount({ typed: true });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 11, 10, 30));
    await act(async () => todayRequests(openerOf(), () => {}).openEvent("2026-11-20", event));
    await settle();
    expect(asked).toEqual(["line"]);
    expect(shown()).toBe(TODAY_TAB_PATH);
    vi.setSystemTime(new Date(2026, 10, 11, 13, 30));
    answer = true;
    await act(async () => api.focusOrOpenVirtual(CALENDAR_TAB_PATH)); // the rail, hours later
    await settle();
    expect(shown()).toBe(CALENDAR_TAB_PATH);
    nothingParked();
  });

  it("\"+\" at Appointments, then \"keep writing\": no quick create later, no day", async () => {
    await mount({ typed: true });
    await act(async () => todayRequests(openerOf(), () => {}).newEventOnDay("2026-11-20"));
    await settle();
    expect(asked).toEqual(["line"]);
    answer = true;
    await act(async () => api.focusOrOpenVirtual(CALENDAR_TAB_PATH));
    await settle();
    nothingParked();
  });

  it("\"New event\" carries its day once the calendar is shown, with the preview's day and nothing else", async () => {
    await mount({ typed: false });
    await act(async () => todayRequests(openerOf(), () => {}).newEventOnDay("2026-11-20"));
    await settle();
    expect(asked).toEqual([]);
    expect(shown()).toBe(CALENDAR_TAB_PATH);
    expect(consumePendingCalendarDay()).toBe("2026-11-20");
    expect(takePendingNewText("event")).toBe("");
    expect(takePendingNewEventDay()).toBe("2026-11-20");
  });

  it("an appointment opens its preview once the calendar is shown, after \"Discard\"", async () => {
    await mount({ typed: true });
    answer = true;
    await act(async () => todayRequests(openerOf(), () => {}).openEvent("2026-11-20", event));
    await settle();
    expect(shown()).toBe(CALENDAR_TAB_PATH);
    expect(consumePendingCalendarDay()).toBe("2026-11-20");
    expect(consumePendingCalendarEvent()).toMatchObject({ uid: "u1", startTs: event.start.ts });
  });

  it("a hand-over to the tasks view the person kept from happening gives the text back and parks nothing", async () => {
    await mount({ typed: true, edit: true });
    const outcome = { done: vi.fn(), kept: vi.fn() };
    const handedOver = vi.fn();
    await act(async () => todayRequests(openerOf(), handedOver).handoverTask("call Anna", outcome));
    await settle();
    expect(outcome.kept).toHaveBeenCalledOnce();
    expect(outcome.done).not.toHaveBeenCalled();
    expect(handedOver).not.toHaveBeenCalled();
    nothingParked();
    answer = true;
    await act(async () => todayRequests(openerOf(), handedOver).handoverTask("call Anna", outcome));
    await settle();
    expect(shown()).toBe(TASKS_TAB_PATH);
    expect(outcome.done).toHaveBeenCalledOnce();
    expect(handedOver).toHaveBeenCalledOnce();
    expect(takePendingNewText("task")).toBe("call Anna");
  });
});

describe("one question per leaving (c5 review, round 3, M-6)", () => {
  it("asks once when the line holds text and an entry is changed, and \"Discard\" answers for both", async () => {
    await mount({ typed: true, edit: true });
    await act(async () => api.focusOrOpenVirtual(CALENDAR_TAB_PATH));
    await settle();
    expect(asked).toEqual(["line"]);
    answer = true;
    asked = [];
    await act(async () => api.focusOrOpenVirtual(CALENDAR_TAB_PATH));
    await settle();
    expect(asked).toEqual(["line"]);
    expect(shown()).toBe(CALENDAR_TAB_PATH);
  });
});

describe("both windows wire Today through todayRequests", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  /** The source of the JSX attribute `name` on `<TodayView …>` in a file, read with the parser. */
  function todayViewProp(file: string, name: string): string | null {
    const code = readFileSync(join(here, "../..", file), "utf8");
    const program = (parseSync as unknown as (f: string, c: string) => { program: unknown })(file, code).program;
    let found: string | null = null;
    const walk = (n: unknown) => {
      if (!n || typeof n !== "object") return;
      const node = n as { type?: string; name?: { name?: string }; attributes?: unknown[]; value?: { start: number; end: number } };
      if (node.type === "JSXOpeningElement" && node.name?.name === "TodayView") {
        for (const a of node.attributes ?? []) {
          const attr = a as { name?: { name?: string }; value?: { start: number; end: number } };
          if (attr.name?.name === name && attr.value) found = code.slice(attr.value.start, attr.value.end);
        }
      }
      for (const v of Object.values(n as Record<string, unknown>)) {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object" && typeof (v as { type?: unknown }).type === "string") walk(v);
      }
    };
    walk(program);
    return found;
  }
  it.each([
    ["AppShell.tsx", { onOpenEvent: "openCalendarEvent", onNewEvent: "newEventOnDay", onHandoverTask: "handoverToTasks" }],
    ["components/AuxPane.tsx", { onOpenEvent: "today.openEvent", onNewEvent: "today.newEventOnDay", onHandoverTask: "today.handoverTask" }],
  ] as const)("%s", (file, props) => {
    for (const [prop, source] of Object.entries(props)) expect(todayViewProp(file, prop), `${file} ${prop}`).toContain(source);
    const code = readFileSync(join(here, "../..", file), "utf8");
    expect(code).toMatch(/todayRequests\(/);
  });
});
