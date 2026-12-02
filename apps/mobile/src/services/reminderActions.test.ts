import { describe, expect, it, vi } from "vitest";

const said = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn() }));
// The real formatter and snooze moment; the toast and the parked moment are watched.
vi.mock("@plainva/ui", async (importOriginal) => ({ ...(await importOriginal<typeof import("@plainva/ui")>()), toast: said, snoozeTask: vi.fn() }));
vi.mock("@plainva/ui/i18n", () => ({ default: { language: "de", t: (k: string, o?: { time?: string }) => (o?.time ? `${k}: ${o.time}` : k) } }));
vi.mock("./reminderScheduler", () => ({ rescheduleReminders: vi.fn(async () => {}) }));
vi.mock("./mobileSettings", () => ({ getMobileSettings: () => ({ reminderTaskAtMinutes: 5 }) }));
vi.mock("./vaultService", () => ({ getMobileVault: async () => ({ vaultId: "v1" }), vaultOps: {} }));
vi.mock("./syncService", () => ({ syncSoon: vi.fn() }));
vi.mock("./pim/pimService", () => ({ getPimCache: () => null, openMeetingNoteFor: vi.fn() }));
vi.mock("./taskCompletionAction", () => ({ setTaskDone: vi.fn(async () => ({ changed: true })) }));

import { runReminderIntent } from "./reminderActions";

describe("a tapped reminder (feedback round 2026-09-01, M4)", () => {
  it("an appointment's 'open' lands on THAT appointment, not on today", async () => {
    const openCalendar = vi.fn();
    await runReminderIntent(
      { kind: "event", uid: "u1", accountId: "a1", calendarId: "c1", startTs: 1_700_000_000_000, action: "open" },
      { openNote: vi.fn(), openCalendar }
    );
    expect(openCalendar).toHaveBeenCalledWith({ uid: "u1", accountId: "a1", calendarId: "c1", startTs: 1_700_000_000_000 });
  });

  it("a task's 'open' opens its note — the intent's uid is the note path", async () => {
    const openNote = vi.fn();
    await runReminderIntent(
      { kind: "task", uid: "Aufgaben/T.md", accountId: "", calendarId: "", startTs: 0, action: "open" },
      { openNote, openCalendar: vi.fn() }
    );
    expect(openNote).toHaveBeenCalledWith("Aufgaben/T.md");
  });

  it("'later' says when it reminds again: the weekday and the clock time whole (review c1-1, S-1)", async () => {
    // Monday 9 November 2026, 13:05 in the test zone: an hour later is 14:05, tomorrow at 00:05 Tuesday.
    vi.setSystemTime(new Date(2026, 10, 9, 13, 5));
    const task = { kind: "task" as const, uid: "Aufgaben/T.md", accountId: "", calendarId: "", startTs: 0 };
    await runReminderIntent({ ...task, action: "later1h" }, { openNote: vi.fn(), openCalendar: vi.fn() });
    expect(said.info).toHaveBeenLastCalledWith("reminders.snoozedUntil: Mo., 14:05");
    await runReminderIntent({ ...task, action: "laterTomorrow" }, { openNote: vi.fn(), openCalendar: vi.fn() });
    expect(said.info).toHaveBeenLastCalledWith("reminders.snoozedUntil: Di., 00:05");
  });
});
