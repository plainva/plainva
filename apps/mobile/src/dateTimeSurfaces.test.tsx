// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";
import { buildPlanner, formatDateAndTime, formatDateTime, setDeviceClock, TaskPlannerList, useDateTimeFormat, type PlannerRow } from "@plainva/ui";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { syncStateLabel } from "./components/syncSubtitle";
import { mailRowDate } from "./screens/mail/mailRowDate";

/** This folder (`src`): the surfaces' sources are read from here. */
const here = dirname(fileURLToPath(import.meta.url));

/**
 * The phone's surfaces draw their times through the one formatter
 * (interface plan O2), like the desktop's: the device's 12 or 24 hours, the
 * app language's words, and a new drawing when the system switch is flipped.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) { await act(async () => root.unmount()); host.remove(); }
  setDeviceClock(null);
  await i18n.changeLanguage("en");
});
async function mount(node: React.ReactNode): Promise<HTMLDivElement> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => { root.render(node); });
  return host;
}

const TODAY = "2026-11-11";
const ROWS: PlannerRow[] = [{ id: "timed", title: "Timed", source: "database", path: "Timed.md", state: "open", due: TODAY, dueMinutes: 14 * 60 + 5, priority: 0, tags: [] }];

describe("phone surfaces on the device's clock", () => {
  for (const [lang, cycle, expected] of [["en", "h12", /^2:05\sPM$/], ["en", "h23", /^14:05$/], ["de", "h23", /^14:05$/], ["de", "h12", /^2:05\sPM$/]] as const) {
    it(`tasks (${lang}, ${cycle}): a task's time`, async () => {
      await i18n.changeLanguage(lang);
      setDeviceClock({ hourCycle: cycle });
      const host = await mount(
        <TaskPlannerList sections={buildPlanner(ROWS, TODAY).sections("today")} emptyLabel="Nothing" databaseLabel="Tasks" onToggle={() => {}} onOpen={() => {}} />,
      );
      expect(host.querySelector('[data-testid="task-planner-due"]')?.textContent?.trim()).toMatch(expected);
    });

    it(`sync (${lang}, ${cycle}): the time of the next attempt`, async () => {
      await i18n.changeLanguage(lang);
      setDeviceClock({ hourCycle: cycle });
      const label = syncStateLabel({ status: "retrying", retryAt: new Date(2026, 10, 11, 14, 5).getTime() }, i18n.t.bind(i18n) as never);
      expect(label).toMatch(cycle === "h12" ? /2:05\sPM/ : /14:05/);
    });
  }

  it("draws again when the system switch is flipped", async () => {
    setDeviceClock({ hourCycle: "h23" });
    function Probe() {
      return <span>{useDateTimeFormat().minuteOfDay(14 * 60 + 5)}</span>;
    }
    const host = await mount(<Probe />);
    expect(host.textContent).toBe("14:05");
    await act(async () => { setDeviceClock({ hourCycle: "h12" }); });
    expect(host.textContent).toMatch(/^2:05\sPM$/);
  });
});

/**
 * What the phone's mail surfaces show, as text (review c1-2, rule 2): the head of a message and the toast "Snoozed
 * until". Day and time are joined by the language's own joiner, as everywhere else: French, Japanese and Chinese
 * drop the comma `main` put there; German keeps it. Each surface's call is pinned in its source, so the text below is
 * the text on screen; both shells show the same.
 */
describe("the phone's mail surfaces, as shown", () => {
  const at = new Date(2026, 10, 9, 14, 5);
  const source = (file: string) => readFileSync(join(here, file), "utf8");
  const HEAD_CALL = 'formatDateAndTime(message.dateTs, { language: i18n.language, date: { year: "numeric", month: "numeric", day: "numeric" } })';
  const TOAST_CALL = 'formatDateTime(until, { language: i18n.language, date: "short" })';
  const head = (language: string) => formatDateAndTime(at, { language, date: { year: "numeric", month: "numeric", day: "numeric" } });
  const toastText = (language: string) => formatDateTime(at, { language, date: "short" });

  it("the surfaces make exactly these calls", () => {
    expect(source("./screens/MailMessageScreen.tsx")).toContain(HEAD_CALL);
    expect(source("./screens/MailListScreen.tsx")).toContain(TOAST_CALL);
  });

  for (const [language, headText, toast] of [
    ["fr", "09/11/2026 14:05", "09/11/2026 14:05"],
    ["ja", "2026/11/9 14:05", "2026/11/09 14:05"],
    ["zh-CN", "2026/11/9 14:05", "2026/11/9 14:05"],
    ["de", "9.11.2026, 14:05", "09.11.26, 14:05"],
  ] as const) {
    it(`${language}: the head and the toast "Snoozed until"`, () => {
      setDeviceClock({ hourCycle: "h23" });
      expect(head(language)).toBe(headText);
      expect(toastText(language)).toBe(toast);
    });
  }
});

/**
 * A mail row's date (review c1-2, rule 5): the time of day only for today's mail; any other day, also one ahead (a
 * mail dated in the future), shows its day.
 */
describe("the phone's mail row", () => {
  const now = new Date(2026, 10, 9, 18, 0);
  const at = (day: number, month = 10, year = 2026) => new Date(year, month, day, 14, 5).getTime();

  it("every row of the list draws its date through it", () => {
    const list = readFileSync(join(here, "screens/MailListScreen.tsx"), "utf8");
    expect(list.match(/className="m-mailrow-date">\{(\w+)\(/g)?.every((m) => m.endsWith("{mailRowDate("))).toBe(true);
    expect(list.match(/className="m-mailrow-date"/g)?.length).toBe(4);
  });

  it("today: the time; yesterday, tomorrow and a day a year ahead: the day", () => {
    setDeviceClock({ hourCycle: "h23" });
    expect(mailRowDate(at(9), "de", now)).toBe("14:05");
    expect(mailRowDate(at(8), "de", now)).toBe("08.11.");
    expect(mailRowDate(at(10), "de", now)).toBe("10.11.");
    expect(mailRowDate(at(9, 10, 2027), "de", now)).toBe("09.11.");
    expect(mailRowDate(0, "de", now)).toBe("");
  });
});
