// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import ts from "typescript";
import { code, valueOf, type Facts } from "@plainva/ui/testing/sourceFacts";
import type { IPimTarget, PimAccountRow, PimCalendar, PimEventRow } from "@plainva/core";
import { PendingEventWrites, SETTLED_EVENT_WRITE_TTL_MS, useCreatedEventWatch, useShownEvents, type CreatedEventWatchRuntime, type ShownEventRow } from "@plainva/ui";

/**
 * The desktop settles the events it still draws from the overlay with the
 * vault, in every window (issue 119) - tested on the hook AppShell runs, as it
 * behaves, not as it is spelled.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.useRealTimers();
});

const CAL = "https://dav.example.org/cal/home/personal/";
const row = { accountId: "a1", calendarId: CAL, uid: "plainva-w1", title: "Team sync", start: { ts: 0 }, end: { ts: 1 }, allDay: false, href: `${CAL}plainva-w1.ics` } as PimEventRow;

function runtime(target: Partial<IPimTarget>): CreatedEventWatchRuntime & { syncTarget: ReturnType<typeof vi.fn> } {
  return {
    cache: {
      findEventsByUid: async () => [],
      listAccounts: async () => [{ id: "a1", provider: "caldav", label: "x", config: {}, enabled: true } as unknown as PimAccountRow],
      listCalendars: async () => [{ accountId: "a1", id: CAL, name: "P", selected: true } as PimCalendar & { accountId: string; selected: boolean }],
    },
    syncTarget: vi.fn(async () => target as IPimTarget),
  };
}

function Watch(props: { vault: string | null; runtime: CreatedEventWatchRuntime | null; store: PendingEventWrites }) {
  useCreatedEventWatch(props.vault, props.runtime, undefined, props.store);
  return null;
}

function render(el: React.ReactElement) {
  const host = document.createElement("div");
  root = createRoot(host);
  act(() => root!.render(el));
}

describe("the desktop watch of created events (issue 119)", () => {
  it("asks the provider through the vault runtime's sync target for the event's account", async () => {
    expect.hasAssertions();
    vi.useFakeTimers({ now: 10 * SETTLED_EVENT_WRITE_TTL_MS });
    const store = new PendingEventWrites();
    store.settle(store.begin({ kind: "create", row }), undefined, 0);
    const eventExists = vi.fn(async () => true);
    const rt = runtime({ provider: "caldav", eventExists });
    render(<Watch vault="v1" runtime={rt} store={store} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(rt.syncTarget).toHaveBeenCalledWith(expect.objectContaining({ id: "a1" }));
    expect(eventExists).toHaveBeenCalledWith(expect.objectContaining({ uid: "plainva-w1" }));
  });

  it("keeps the overlay when the runtime is made anew for the same vault, and empties it when the vault is left", () => {
    expect.hasAssertions();
    const store = new PendingEventWrites();
    store.settle(store.begin({ kind: "create", row }), undefined, 0);
    render(<Watch vault="v1" runtime={runtime({})} store={store} />);
    act(() => root!.render(<Watch vault="v1" runtime={runtime({})} store={store} />));
    expect(store.snapshot()).toHaveLength(1);
    act(() => root!.render(<Watch vault="v2" runtime={runtime({})} store={store} />));
    expect(store.snapshot()).toEqual([]);
  });

  it("the views draw a created event only for a calendar they show", () => {
    expect.hasAssertions();
    const store = new PendingEventWrites();
    store.settle(store.begin({ kind: "create", row }), undefined, 0);
    const drawn: ShownEventRow[][] = [];
    function Shown(props: { shown: boolean }) {
      drawn.push(useShownEvents([], store, undefined, () => props.shown));
      return null;
    }
    render(<Shown shown={false} />);
    expect(drawn[drawn.length - 1]).toEqual([]);
    act(() => root!.render(<Shown shown />));
    expect(drawn[drawn.length - 1]!.map((r: ShownEventRow) => r.uid)).toEqual(["plainva-w1"]);
  });

  it("both forms count their tries with the shared helper, and every surface reloads when the overlay changes", () => {
    expect.hasAssertions();
    const D = "apps/desktop/src/";
    const M = "apps/mobile/src/";
    // The desktop form: the counter the shared helper hands out, and each attempt taken from it.
    const calendarView = code(`${D}components/pimcal/CalendarView.tsx`);
    const counters = calendarView.bindings("formCreateTries");
    expect(counters.length, `CalendarView counts its create tries with formCreateTries — ${calendarView.where}`).toBe(1);
    expect(calendarView.calls(counters[0]), `CalendarView takes each attempt from its counter — ${calendarView.where}`).toBe(true);
    // The phone's form: the create is handed the counter's next attempt.
    const editor = code(`${M}components/useEventEditor.tsx`);
    const taps = editor.bindings("formCreateTries");
    expect(taps.length, `the phone's event editor counts its create tries with formCreateTries — ${editor.where}`).toBe(1);
    const creates = editor.callsOf("createPimEvent").filter((c) => c.args[1] && editor.within([{ rel: c.rel, file: c.file, node: c.args[1] }]).calls(taps[0]));
    expect(creates.length, `the phone's create is handed the counter's attempt, not the draft — ${editor.where}`).toBeGreaterThan(0);
    // The sidebar calendar: the same reload for the overlay as for a sync, and it lets go again.
    const widget = code(`${D}components/CalendarWidget.tsx`);
    const subs = widget.callsOf("pendingEventWrites.subscribe");
    expect(subs.length, `the sidebar calendar listens to the overlay — ${widget.where}`).toBeGreaterThan(0);
    for (const sub of subs) {
      const stop = widget.bindings("pendingEventWrites.subscribe");
      expect(stop.some((name) => widget.calls(name)), `the sidebar calendar stops listening when the effect ends — ${sub.where}`).toBe(true);
      expect(reloads(widget, sub.args[0]), `the overlay's change moves the state the calendar loads with — ${sub.where}`).toBe(true);
    }
    // The base calendar: its backdrop reads through the one shared hook that
    // follows the overlay and a sync (useShownEventRange, c5 review round 1),
    // handed the runtime's cache where events are shown — read with its direction.
    const baseCalendar = code(`${D}components/base/BaseCalendarView.tsx`);
    const ranges = baseCalendar.callsOf("useShownEventRange");
    expect(ranges.length, `the base calendar reads its backdrop through useShownEventRange — ${baseCalendar.where}`).toBeGreaterThan(0);
    for (const range of ranges) {
      const source = range.args[0] ? baseCalendar.within([{ rel: range.rel, file: range.file, node: range.args[0] }]) : undefined;
      const fromCache = !!source && source.conditionals().some((c) => c.test.uses("showEvents") && c.then.uses("cache"));
      expect(fromCache, `the backdrop reads the runtime's cache where events are shown (showEvents ? …cache : …) — ${range.where}`).toBe(true);
    }
    // The phone: the effects that load appointments depend on the tick the runtime moves.
    for (const [file, loader] of [[`${M}screens/base/BaseScreen.tsx`, "listShownPimEvents"], [`${M}screens/TodayScreen.tsx`, "listShownPimEvents"]]) {
      const f = code(file);
      const ticks = f.bindings("usePimTick");
      expect(ticks.length, `${file} takes the phone's tick from usePimTick — ${f.where}`).toBe(1);
      const effects = depsOfEffectCalling(f, loader);
      expect(effects.length, `${file} loads appointments in an effect — ${f.where}`).toBeGreaterThan(0);
      expect(effects.every((deps) => deps.includes(ticks[0])), `every effect that loads appointments depends on ${ticks[0]} — ${f.where}`).toBe(true);
    }
    // Today labels the loaded appointments in the app's language: the same
    // effect reloads when the language changes (the old pin held
    // `i18nInstance.language` in the list; any value read from `.language` keeps it).
    const today = code(`${M}screens/TodayScreen.tsx`);
    const loads = today.callsOf(/(^|\.)useEffect$/).filter((c) => c.args[0] && today.within([{ rel: c.rel, file: c.file, node: c.args[0] }]).calls("listShownPimEvents"));
    const followsLanguage = loads.filter((c) => c.args[1] && ts.isArrayLiteralExpression(c.args[1]) && c.args[1].elements.some((e) => today.dependsOn(e, "language")));
    expect(followsLanguage.length, `Today reloads its appointments when the language changes — ${loads.map((c) => c.where).join(", ") || today.where}`).toBe(loads.length);
    expect(loads.length).toBeGreaterThan(0);
    // …and when the hour cycle changes (12/24 h, c1-o2): the times are
    // labelled with the cycle the shared date hook hands out.
    const cycles = today.bindings("useDateTimeFormat", "hourCycle");
    expect(cycles.length, `Today takes the hour cycle from useDateTimeFormat — ${today.where}`).toBe(1);
    const followsCycle = loads.filter((c) => c.args[1] && ts.isArrayLiteralExpression(c.args[1]) && c.args[1].elements.some((e) => today.dependsOn(e, cycles[0])));
    expect(followsCycle.length, `Today reloads its appointments when the hour cycle changes — ${loads.map((c) => c.where).join(", ") || today.where}`).toBe(loads.length);
  });

  it("AppShell runs the hook with the vault, its runtime and the expansion it loads on demand", () => {
    expect.hasAssertions();
    const appShell = code("apps/desktop/src/AppShell.tsx");
    const [watch] = appShell.callsOf("useCreatedEventWatch");
    expect(watch, `AppShell runs useCreatedEventWatch — ${appShell.where}`).toBeDefined();
    expect(watch.args.length, `the hook gets the vault, its runtime and the expansion — ${watch.where}`).toBe(3);
    expect(watch.inside().uses("pimRuntime") && watch.inside().uses("loadSeriesExpansion"), `the runtime and the on-demand expansion are what it is handed — ${watch.where}`).toBe(true);
  });
});

/** The dependency lists (as value names) of every effect whose callback calls `loader`. */
function depsOfEffectCalling(f: Facts, loader: string): string[][] {
  return f
    .callsOf(/(^|\.)useEffect$/)
    .filter((c) => c.args[0] && f.within([{ rel: c.rel, file: c.file, node: c.args[0] }]).calls(loader))
    .map((c) => (c.args[1] && ts.isArrayLiteralExpression(c.args[1]) ? c.args[1].elements.map((e) => String(valueOf(e))) : []));
}

/** The facts of a callback given as a function or as a local name of one. */
function callbackOf(f: Facts, arg: ts.Node | undefined): Facts | undefined {
  if (!arg) return undefined;
  if (ts.isArrowFunction(arg) || ts.isFunctionExpression(arg)) return f.within([{ rel: f.roots[0].rel, file: arg.getSourceFile(), node: arg }]);
  if (ts.isIdentifier(arg)) return f.declarations().find((d) => d.name === arg.text)?.init;
  return undefined;
}

/** The state value whose setter the callback calls (`const [v, setV] = useState(…)` → `v`), or undefined. */
function tickOf(f: Facts, arg: ts.Node | undefined): string | undefined {
  const callback = callbackOf(f, arg);
  if (!callback) return undefined;
  const setters = f.bindings("useState", 1);
  const values = f.bindings("useState", 0);
  const at = setters.findIndex((setter) => callback.calls(setter));
  return at < 0 ? undefined : values[at];
}

/** Whether the callback moves a state value (its setter is called). */
function reloads(f: Facts, arg: ts.Node | undefined): boolean {
  return tickOf(f, arg) !== undefined;
}
