// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";
import { buildPlanner, setDeviceClock, TaskPlannerList, useDateTimeFormat, type PlannerRow } from "@plainva/ui";
import { syncStateLabel } from "./components/syncSubtitle";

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
