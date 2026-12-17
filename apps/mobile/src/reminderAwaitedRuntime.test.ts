// @vitest-environment jsdom
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

/**
 * Appointment reminders through a run without the calendar's cache, against `main` (review c1-2, rule 1).
 *
 * A run keeps only what the source of the open vault will give again: the appointment reminders stand through a run
 * without the cache while the runtime of THIS vault is awaited (the app's start, a restart after an import). After a
 * vault was left, in a vault without an index, when the calendar's part did not load, a run clears them as `main` did.
 * Each lane runs twice with fresh modules, once through the planner and once through the frozen copy of `main`'s
 * (`__fixtures__/reminderSchedulerMain.ts`), and compares what the system holds after every step. The state comes from
 * the real `pimRuntime`; only its cache is the test's.
 */
type Note = { id: number; schedule?: { at: Date }; extra?: { kind?: string; uid?: string } };
const os = vi.hoisted(() => ({ pending: [] as Note[] }));
const notifications = vi.hoisted(() => ({
  checkPermissions: async () => ({ display: "granted" }),
  requestPermissions: async () => ({ display: "granted" }),
  getPending: async () => ({ notifications: os.pending.map((n) => ({ ...n })) }),
  cancel: async ({ notifications: gone }: { notifications: { id: number }[] }) => {
    const ids = new Set(gone.map((n) => n.id));
    os.pending = os.pending.filter((n) => !ids.has(n.id));
  },
  schedule: async ({ notifications: add }: { notifications: Note[] }) => {
    for (const n of add) os.pending = [...os.pending.filter((p) => p.id !== n.id), n];
  },
  registerActionTypes: async () => {},
  addListener: async () => ({ remove: async () => {} }),
}));
const settings = vi.hoisted(() => ({
  remindEvents: true,
  remindTasks: false,
  remindCheckboxes: false,
  taskDatabase: "",
  reminderCalendars: [] as string[],
  reminderLeadMinutes: 15,
  reminderAllDayLeadDays: 0,
  reminderAllDayAtMinutes: 540,
  reminderTaskLeadDays: 0,
  reminderTaskAtMinutes: 540,
  reminderTaskTimedLead: 10,
}));
const pim = vi.hoisted(() => ({ cache: null as null | { listEvents: () => Promise<unknown[]> } }));
vi.mock("@capacitor/local-notifications", () => ({ LocalNotifications: notifications }));
vi.mock("@capacitor/app", () => ({ App: { addListener: async () => ({ remove: async () => {} }) } }));
vi.mock("./services/mobileSettings", () => ({ getMobileSettings: () => settings }));
vi.mock("./services/vaultService", () => ({ getMobileVault: async () => ({ vaultId: "v1", queryService: null }), vaultOps: { read: async () => "" } }));
vi.mock("./services/pim/pimRuntime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./services/pim/pimRuntime")>()),
  getPimCache: () => pim.cache,
}));

const T0 = Date.UTC(2026, 10, 9, 8, 0);
const H = 3_600_000;
const event = (uid: string, hours: number) => ({ uid, title: `Appointment ${uid}`, start: { ts: T0 + hours * H }, allDay: false, reminders: [15], accountId: "acc", calendarId: "cal" });
const vaultA = () => ({ listEvents: async () => [event("a-gone", 4), event("a-moved", 6)] });
const vaultAAfter = () => ({ listEvents: async () => [event("a-moved", 9)] });
const vaultB = () => ({ listEvents: async () => [event("b-new", 5)] });
const held = () => JSON.stringify(os.pending.map((n) => `${n.extra?.uid ?? "?"}@${Math.round(((n.schedule?.at?.getTime() ?? 0) - T0) / 60_000)}`).sort());
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

type Runtime = typeof import("./services/pim/pimRuntime");
type Planner = { rescheduleReminders(): Promise<void> };
/** `startCase`: a run of the start, which may keep what `main` clears; `inherit`: no run, the system holds what the step before left. */
type Step = { name: string; act(planner: Planner, runtime: Runtime): Promise<void>; startCase?: true; inherit?: true };
const run = (name: string, extra: Partial<Step> = {}): Step => ({ name, act: (planner) => planner.rescheduleReminders(), ...extra });
const setCache = (name: string, cache: typeof pim.cache): Step => ({ name, inherit: true, act: async () => void (pim.cache = cache) });
/** A vault without an index: the runtime's start returns at once (`pimRuntime.ts`, `!vault.db`). */
// The planner's run it starts is awaited, not a number of turns: under load its part loads later, and a run still
// open would land in the next lane (review ai-run-limit-3, round 3, F6).
const noIndexStart: Step = { name: "vault without an index: the runtime's start", act: async (_p, runtime) => { await runtime.startPimRuntime({ vaultId: "vb", db: null } as never, {} as never); await runtime.pimRuntimeNotComingDone(); await settle(); } };
const leave: Step = { name: "the vault is left", act: async (_p, runtime) => void runtime.leavePimVault() };
const calendarPartFailed: Step = { name: "the calendar's part did not load", act: async (_p, runtime) => { runtime.pimRuntimeNotComing(); await runtime.pimRuntimeNotComingDone(); await settle(); } };
/** The planner's runs as the app triggers them: the start's, after "Done"/"Later" in a notification, after a change of the vault. */
const threeRuns = (startCase?: true): Step[] => [
  run("a run (the start, a return to the app)", startCase ? { startCase } : {}),
  run("the run after Done/Later (reminderActions)", startCase ? { startCase } : {}),
  run("the run after a change of the vault (quiet spell)", startCase ? { startCase } : {}),
];

/** Runs the lane once through `which` with fresh modules; answers what the system holds after each step. */
async function drive(which: "head" | "main", steps: Step[]): Promise<string[]> {
  vi.resetModules();
  os.pending = [];
  pim.cache = vaultA();
  const runtime = await import("./services/pim/pimRuntime");
  // The app's start: the open vault's runtime is awaited. The mocked module outlives `resetModules`, so the state the
  // module starts with (`runtimeAwaited = true`) is set again here; the first lane also reads it as loaded.
  runtime.awaitPimRuntimeAgain();
  const planner: Planner = which === "head" ? await import("./services/reminderScheduler") : await import("./__fixtures__/reminderSchedulerMain");
  // What the system holds from the last time the app ran in vault A.
  await planner.rescheduleReminders();
  pim.cache = null;
  const after: string[] = [];
  for (const step of steps) {
    await step.act(planner, runtime);
    after.push(held());
  }
  return after;
}

const rows: string[] = [];
async function compare(lane: string, steps: Step[]): Promise<void> {
  const head = await drive("head", steps);
  const main = await drive("main", steps);
  steps.forEach((step, i) => rows.push([lane, step.name, main[i], head[i], head[i] === main[i] ? "same" : "kept (start)"].join("\t")));
  let startCase = false;
  steps.forEach((step, i) => {
    startCase = step.inherit ? startCase : step.startCase === true;
    // A run of the start keeps what the system held, which `main` cleared.
    if (startCase) expect(JSON.parse(head[i]!), `${lane}: ${step.name}`).toEqual(expect.arrayContaining([...JSON.parse(main[i]!), "a-gone@225", "a-moved@345"]));
    else expect(head[i], `${lane}: ${step.name}`).toBe(main[i]);
  });
  expect(head[head.length - 1]).toBe(main[main.length - 1]);
}

// Each lane loads the planner and the runtime afresh, twice: under load that takes longer than a test's usual 5 s.
describe("appointment reminders through a run without the calendar's cache, against main", { timeout: 60_000 }, () => {
  vi.useFakeTimers({ toFake: ["Date"], now: T0 });
  afterEach(() => {
    pim.cache = null;
    os.pending = [];
  });
  afterAll(() => {
    if (process.env.PLAINVA_REMINDER_LANES) writeFileSync(process.env.PLAINVA_REMINDER_LANES, `lane\tstep\tmain\thead\t\n${rows.join("\n")}\n`);
  });

  it("the start of the same vault: kept while its runtime is awaited, then the same as main", async () => {
    expect.hasAssertions();
    await compare("start", [...threeRuns(true), setCache("the runtime is up: one appointment gone, one moved", vaultAAfter()), run("the runtime's own run")]);
    // Kept through the start, never doubled, and the moved one at its new time once the runtime is up.
    const head = await drive("head", [run("a run", { startCase: true }), setCache("up", vaultAAfter()), run("the runtime's run")]);
    expect(head[0]).toBe(JSON.stringify(["a-gone@225", "a-moved@345"]));
    expect(head[2]).toBe(JSON.stringify(["a-moved@525"]));
  });

  it("a switch into a vault without an index: cleared as main clears", async () => {
    expect.hasAssertions();
    await compare("switch, no index", [leave, noIndexStart, ...threeRuns()]);
  });

  it("a switch with a later start: cleared as main clears, and at the end only the new vault's appointments", async () => {
    expect.hasAssertions();
    await compare("switch, later start", [leave, ...threeRuns(), setCache("the new vault's runtime is up", vaultB()), run("the runtime's own run")]);
    const lane = await drive("head", [leave, run("a run"), setCache("up", vaultB()), run("the runtime's run")]);
    expect(JSON.parse(lane[lane.length - 1]!)).toEqual(["b-new@285"]);
  });

  it("the start in a vault that gets no runtime: kept until the boot knows, then one run clears as main did", async () => {
    expect.hasAssertions();
    await compare("start, no index", [run("a run before the boot knows", { startCase: true }), noIndexStart, ...threeRuns()]);
    await compare("start, calendar part not loaded", [run("a run before the boot knows", { startCase: true }), calendarPartFailed, ...threeRuns()]);
  });

  it("the restart after an import awaits the same vault's runtime, and gives it up when its start fails", () => {
    // pimService loads the sign-in store and the provider clients; its restart is read from the source.
    const service = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "services/pim/pimService.ts"), "utf8");
    const restart = service.slice(service.indexOf("export function restartPimAfterImport"), service.indexOf("let pendingRestart"));
    const order = ["stopPim();", "awaitPimRuntimeAgain();", "await startPim(vault);", "pimRuntimeNotComing();", "throw e;"].map((step) => restart.indexOf(step));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("a restart after an import in the same vault: kept while it starts, then the same as main", async () => {
    expect.hasAssertions();
    const restart: Step = { name: "restart after an import (awaited again)", act: async (_p, runtime) => void runtime.awaitPimRuntimeAgain() };
    await compare("restart after import", [leave, run("a run after the vault was left"), setCache("a new vault's runtime is up", vaultA()), run("its run"), setCache("restart: the runtime stops", null), restart, ...threeRuns(true), setCache("the runtime is up again", vaultAAfter()), run("the runtime's own run")]);
  });
});
