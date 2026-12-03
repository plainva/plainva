// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { buildPlanner, TaskCheckButton, TaskPlannerList, type PlannerRow } from "@plainva/ui";
import { code, styles } from "@plainva/ui/testing/sourceFacts";

/**
 * The planner list as both shells mount it (plan Befunde 2026-10-06, W1-W3):
 * the box of a task is one control with one size rule, a task's date is the
 * way to change it, and the Overdue heading carries "All to today".
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("react-i18next", async () => {
  const data = (await import("../../../packages/ui/src/locales/en.json")).default;
  const lookup = (key: string): unknown => key.split(".").reduce<unknown>((obj, k) => (obj as Record<string, unknown>)?.[k], data);
  return { initReactI18next: { type: "3rdParty", init() {} }, useTranslation: () => ({ i18n: { language: "en" },
    t: (key: string, vars?: Record<string, unknown>) => {
      const value = lookup(key);
      return Object.entries(vars ?? {}).reduce((text, [k, v]) => text.split(`{{${k}}}`).join(String(v)), typeof value === "string" ? value : key);
    },
  }) };
});

const TODAY = "2026-10-06";
const row = (over: Partial<PlannerRow> & Pick<PlannerRow, "id" | "title">): PlannerRow => ({
  source: "database", path: `${over.title}.md`, state: "open", due: null, dueMinutes: null, priority: 0, tags: [], ...over,
});
const ROWS: PlannerRow[] = [
  row({ id: "late", title: "Late", due: "2026-09-23" }),
  row({ id: "timed", title: "Timed", due: TODAY, dueMinutes: 14 * 60 }),
  row({ id: "plain", title: "Plain", due: TODAY }),
  row({ id: "locked", title: "Locked", due: "2026-09-30" }),
  row({ id: "done", title: "Done", due: "2026-09-01", state: "done" }),
];

const mounted: Array<{ root: Root; host: HTMLDivElement }> = [];
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) { await act(async () => root.unmount()); host.remove(); }
});
async function mount(node: React.ReactNode): Promise<HTMLDivElement> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  await act(async () => { root.render(node); });
  return host;
}
const all = (host: HTMLElement, testId: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid="${testId}"]`)];

function list(props: Partial<React.ComponentProps<typeof TaskPlannerList>> = {}) {
  return (
    <TaskPlannerList
      sections={buildPlanner(ROWS, TODAY).sections("today")}
      emptyLabel="Nothing"
      databaseLabel="Tasks"
      onToggle={() => {}}
      onOpen={() => {}}
      {...props}
    />
  );
}

describe("the box of a task (W1)", () => {
  it("is the shared check button in every planner row, with its state", async () => {
    const onToggle = vi.fn();
    const host = await mount(list({ onToggle }));
    const boxes = all(host, "task-planner-toggle");
    expect(boxes.length).toBe(4);
    for (const box of boxes) {
      expect(box.tagName).toBe("BUTTON");
      expect(box.className).toContain("pv-iconbtn");
      expect(box.className).toContain("pv-iconbtn--taskbox");
      expect(box.dataset.state).toBe("open");
    }
    await act(async () => boxes[0].click());
    expect(onToggle.mock.calls[0][0].id).toBe("late");
  });

  it("says done by shape and by the accent, and can be unavailable", async () => {
    const onToggle = vi.fn();
    const host = await mount(<TaskCheckButton state="done" label="Open" onToggle={onToggle} disabled testId="box" />);
    const box = all(host, "box")[0] as HTMLButtonElement;
    expect(box.className).toContain("is-done");
    expect(box.querySelector('[data-task-state="done"]')).not.toBeNull();
    expect(box.getAttribute("aria-label")).toBe("Open");
    await act(async () => box.click());
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("draws the glyph at --taskbox-size: 18px with a pointer, 24px under a finger", () => {
    const tokens = styles("packages/ui/src/styles/tokens.css");
    const ui = styles("packages/ui/src/styles/ui.css");
    expect(tokens.decl(":root", "--taskbox-size"), `the box glyph is 18px by default — ${tokens.where(":root", "--taskbox-size")}`).toBe("18px");
    expect(tokens.decl('[data-density="touch"]', "--taskbox-size"), `the box glyph is 24px under a finger — ${tokens.where('[data-density="touch"]', "--taskbox-size")}`).toBe("24px");
    expect(ui.decl(".pv-iconbtn--taskbox svg", "width"), `the glyph's width is the token — ${ui.where(".pv-iconbtn--taskbox svg", "width")}`).toBe("var(--taskbox-size)");
    expect(ui.decl(".pv-iconbtn--taskbox svg", "height"), `the glyph's height is the token — ${ui.where(".pv-iconbtn--taskbox svg", "height")}`).toBe("var(--taskbox-size)");
    // The target is the icon button's: at least 44px under a finger, however the
    // size is spelled (a token or a length).
    const px = (value: string | undefined): number => {
      let v = value ?? "";
      for (let hops = 0; hops < 3; hops += 1) {
        const ref = /^var\((--[\w-]+)\)$/.exec(v);
        if (!ref) break;
        v = tokens.decl('[data-density="touch"]', ref[1]) ?? tokens.decl(":root", ref[1]) ?? "";
      }
      const n = /^(\d+(?:\.\d+)?)px$/.exec(v);
      return n ? Number(n[1]) : NaN;
    };
    for (const prop of ["min-width", "min-height"]) {
      const size = px(ui.decl('[data-density="touch"] .pv-iconbtn', prop));
      expect(size >= 44, `the icon button's ${prop} under a finger is at least 44px (ui.css, touch density .pv-iconbtn), got ${size}`).toBe(true);
    }
  });

  it("no task list draws a box of its own any more", () => {
    for (const file of ["apps/desktop/src/components/tasks/TasksView.tsx", "apps/mobile/src/screens/TasksScreen.tsx"]) {
      const f = code(file);
      expect(f.elementsOf("TaskCheckButton").length, `${file} draws the shared check button twice (open list and database list) — ${f.where}`).toBe(2);
      expect(f.elementsWith({ "data-testid": /^task(-db)?-toggle$/ }).map((e) => e.where), `${file} keeps no toggle of its own`).toEqual([]);
    }
  });
});

describe("a task's date is the way to change it (W2)", () => {
  it("is a button where the shell can move the day, and hands over the row and the chip", async () => {
    const onDue = vi.fn();
    const host = await mount(list({ onDue, canDue: (r) => r.id !== "locked" }));
    const chips = all(host, "task-planner-due");
    // Late and Locked show their date; Timed shows its time; Plain has nothing to show inside its day.
    expect(chips.map((chip) => chip.tagName)).toEqual(["BUTTON", "SPAN", "BUTTON"]);
    expect(chips.map((chip) => chip.textContent?.slice(0, 5))).toEqual(["09/23", "09/30", "14:00"]);
    await act(async () => chips[0].click());
    expect(onDue.mock.calls[0][0].id).toBe("late");
    expect(onDue.mock.calls[0][1]).toBe(chips[0]);
    await act(async () => chips[2].click());
    expect(onDue.mock.calls[1][0].id).toBe("timed");
  });

  it("a press on the date does not open the task", async () => {
    const onOpen = vi.fn();
    const host = await mount(list({ onDue: () => {}, onOpen }));
    await act(async () => all(host, "task-planner-due")[0].click());
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("stays a label without a shell that can move it", async () => {
    const host = await mount(list());
    expect(all(host, "task-planner-due").every((chip) => chip.tagName === "SPAN")).toBe(true);
  });
});

describe("all overdue to today (W3)", () => {
  it("offers the action at the Overdue heading only, beside the count", async () => {
    const onOverdueToToday = vi.fn();
    const host = await mount(list({ onOverdueToToday }));
    const buttons = all(host, "task-planner-overdue-today");
    expect(buttons.length).toBe(1);
    expect(buttons[0].textContent).toBe("All to today");
    expect(buttons[0].closest('[data-testid="task-planner-section-overdue"]')).not.toBeNull();
    expect(buttons[0].parentElement?.textContent).toBe("All to today2");
    await act(async () => buttons[0].click());
    expect(onOverdueToToday).toHaveBeenCalledTimes(1);
  });

  it("is absent where nothing is overdue and where the shell does not offer it", async () => {
    const calm = await mount(list({ sections: buildPlanner(ROWS.slice(1, 3), TODAY).sections("today"), onOverdueToToday: () => {} }));
    expect(all(calm, "task-planner-overdue-today")).toEqual([]);
    const plain = await mount(list());
    expect(all(plain, "task-planner-overdue-today")).toEqual([]);
  });
});
