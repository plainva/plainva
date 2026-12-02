// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { buildPlanner, CommentCardHead, formatDateAndTime, setDeviceClock, TaskPlannerList, useDateTimeFormat, type PlannerRow } from "@plainva/ui";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { nextLine } from "./services/reminderScheduler";

/** This folder (`src`): the surfaces' sources are read from here. */
const here = dirname(fileURLToPath(import.meta.url));

/**
 * Surfaces of the desktop draw their times through the one formatter
 * (interface plan O2): what the device says about 12 or 24 hours is what the
 * screen shows, in English as in German — and a change of the device's
 * setting draws again without a restart.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let language = "en";
vi.mock("react-i18next", async () => {
  const data = (await import("../../../packages/ui/src/locales/en.json")).default;
  const lookup = (key: string): unknown => key.split(".").reduce<unknown>((obj, k) => (obj as Record<string, unknown>)?.[k], data);
  return { initReactI18next: { type: "3rdParty", init() {} }, useTranslation: () => ({ i18n: { language },
    t: (key: string, vars?: Record<string, unknown>) => {
      const value = lookup(key);
      return Object.entries(vars ?? {}).reduce((text, [k, v]) => text.split(`{{${k}}}`).join(String(v)), typeof value === "string" ? value : key);
    },
  }) };
});

const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) { await act(async () => root.unmount()); host.remove(); }
  setDeviceClock(null);
  language = "en";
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

describe("desktop surfaces on the device's clock", () => {
  for (const [lang, cycle, expected] of [["en", "h12", /^2:05\sPM$/], ["en", "h23", /^14:05$/], ["de", "h23", /^14:05$/], ["de", "h12", /^2:05\sPM$/]] as const) {
    it(`tasks (${lang}, ${cycle}): a task's time`, async () => {
      language = lang;
      setDeviceClock({ hourCycle: cycle });
      const host = await mount(
        <TaskPlannerList sections={buildPlanner(ROWS, TODAY).sections("today")} emptyLabel="Nothing" databaseLabel="Tasks" onToggle={() => {}} onOpen={() => {}} />,
      );
      const chip = host.querySelector('[data-testid="task-planner-due"]');
      expect(chip?.textContent?.trim()).toMatch(expected);
    });
  }

  it("comments: the full moment behind the relative one carries the device's clock", async () => {
    setDeviceClock({ hourCycle: "h23" });
    const host = await mount(<CommentCardHead name="Lena" memberId="m1" createdAt={new Date(2026, 10, 11, 14, 5).toISOString()} locale="en" now={new Date(2026, 10, 11, 16, 5).getTime()} />);
    const time = host.querySelector("time");
    expect(time?.textContent).toBe("2 hours ago");
    expect(time?.getAttribute("data-tip")).toBe("Nov 11, 2026, 14:05");
  });

  it("the tray's next appointment speaks the device's clock", () => {
    setDeviceClock({ hourCycle: "h23" });
    const line = nextLine([{ kind: "event", title: "Standup", startTs: new Date(2026, 10, 11, 14, 5).getTime(), allDay: false } as never], new Date(2026, 10, 11, 9).getTime());
    expect(line).toContain("14:05");
    expect(line).not.toMatch(/PM/);
  });

  it("draws again when the device's setting changes, without a restart", async () => {
    setDeviceClock({ hourCycle: "h23" });
    function Probe() {
      const fmt = useDateTimeFormat();
      return <span data-testid="probe">{fmt.minuteOfDay(14 * 60 + 5)}</span>;
    }
    const host = await mount(<Probe />);
    expect(host.textContent).toBe("14:05");
    await act(async () => { setDeviceClock({ hourCycle: "h12" }); });
    expect(host.textContent).toMatch(/^2:05\sPM$/);
  });
});

/**
 * What the desktop's mail surfaces show, as text (review c1-2, rule 2): the head of a message and the toast "Snoozed
 * until". Day and time are joined by the language's own joiner, as everywhere else: French, Japanese and Chinese
 * drop the comma `main` put there; German keeps it. Each surface's call is pinned in its source, so the text below is
 * the text on screen; both shells show the same.
 */
describe("the desktop's mail surfaces, as shown", () => {
  const at = new Date(2026, 10, 9, 14, 5);
  const view = () => readFileSync(join(here, "components/mail/MailView.tsx"), "utf8");
  const HEAD_CALL = "formatDateAndTime(d, { language: i18n.language })";
  const TOAST_CALL = 'formatDateAndTime(until, { language: i18n.language, date: { dateStyle: "short" } })';
  const head = (language: string) => formatDateAndTime(at, { language });
  const toastText = (language: string) => formatDateAndTime(at, { language, date: { dateStyle: "short" } });

  it("the surfaces make exactly these calls", () => {
    expect(view()).toContain(HEAD_CALL);
    expect(view()).toContain(TOAST_CALL);
  });

  for (const [language, headText, toast] of [
    ["fr", "9 nov. 2026, 14:05", "09/11/2026 14:05"],
    ["ja", "2026/11/09 14:05", "2026/11/09 14:05"],
    ["zh-CN", "2026年11月9日 14:05", "2026/11/9 14:05"],
    ["de", "09.11.2026, 14:05", "09.11.26, 14:05"],
  ] as const) {
    it(`${language}: the head and the toast "Snoozed until"`, () => {
      setDeviceClock({ hourCycle: "h23" });
      expect(head(language)).toBe(headText);
      expect(toastText(language)).toBe(toast);
    });
  }
});
