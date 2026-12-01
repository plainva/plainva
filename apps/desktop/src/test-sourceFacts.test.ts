import { describe, expect, it } from "vitest";
import ts from "typescript";
import { closureOf, code, parseCss, snippet, styles } from "./test-sourceFacts";

/**
 * The questions the wiring guards ask (stability plan R18): each one answers
 * the same for a harmless rewrite of the code and differently for a change of
 * what the code does. These are the cases that broke the old text pins.
 */
describe("source facts answer what the code does, not how it is spelled", () => {
  it("a call is a call however it is laid out", () => {
    const one = snippet(`openCreate(day, { allDay: true });`);
    const wrapped = snippet(`openCreate(\n  day,\n  {\n    allDay: true, // the whole day\n  },\n);`);
    const method = snippet(`editor.openCreate(day, { allDay: true });`);
    for (const f of [one, wrapped, method]) {
      expect(f.calls("openCreate")).toBe(true);
      expect(f.callsOf("openCreate")[0].argsMatch(undefined, /allDay: true/)).toBe(true);
    }
    // Gone is gone: a mention in a comment or a string is no call.
    expect(snippet(`// openCreate(day)\nconst label = "openCreate(";`).calls("openCreate")).toBe(false);
  });

  it("an element keeps its attributes in whatever order they stand", () => {
    const a = snippet(`<NoteContextSheet docked path={p} onClose={close} />`);
    const b = snippet(`<NoteContextSheet\n  onClose={close}\n  path={p}\n  docked\n/>`);
    const c = snippet(`<NoteContextSheet onClose={close} path={p} docked={true} />`);
    for (const f of [a, b, c]) expect(f.renders("NoteContextSheet", { docked: true, path: "p" })).toBe(true);
    // Not docked is not docked.
    expect(snippet(`<NoteContextSheet path={p} onClose={close} />`).renders("NoteContextSheet", { docked: true })).toBe(false);
    // A string attribute is compared by its value, not its quotes.
    expect(snippet(`<div data-testid='rail-nav-toggle' />`).elementsWith({ "data-testid": "rail-nav-toggle" }).length).toBe(1);
  });

  it("a local can be renamed: questions name contracts, and bindings follow the locals", () => {
    const before = snippet(`const rowSel = useRowSelection(key); const open = (p) => { if (rowSel.active) rowSel.toggle(p); else onOpenNote(p); };`);
    const after = snippet(`const picked = useRowSelection(key); const tapRow = (path) => { if (picked.active) { picked.toggle(path); } else { onOpenNote(path); } };`);
    for (const f of [before, after]) {
      const [sel] = f.bindings("useRowSelection");
      expect(f.conditionals().some((c) => c.test.text === `${sel}.active` && c.then.calls(`${sel}.toggle`) && !!c.else?.calls("onOpenNote"))).toBe(true);
    }
    // The selection no longer takes the tap: the question says so.
    const broken = snippet(`const picked = useRowSelection(key); const tapRow = (path) => onOpenNote(path);`);
    const [sel] = broken.bindings("useRowSelection");
    expect(broken.conditionals().some((c) => c.test.text === `${sel}.active`)).toBe(false);
  });

  it("follows a value through locals, and the state that shows an element", () => {
    const f = snippet(`function Note() {
      const canDock = useSyncExternalStore(sub, getCanDock);
      const [pref, setPref] = useState(getMobileSettings().contextPanelDocked);
      const docked = canDock && pref;
      const [info, setInfo] = useState(null);
      return <>{info && !docked && <NoteContextSheet onClose={() => setInfo(null)} />}</>;
    }`);
    const docked = f.declarations().find((d) => d.name === "docked")!.init.roots[0].node as ts.BinaryExpression;
    expect(f.dependsOn(docked.left, "getCanDock")).toBe(true);
    expect(f.dependsOn(docked.right, "contextPanelDocked")).toBe(true);
    expect(f.dependsOn(docked.right, "getCanDock")).toBe(false);
    expect(f.gatesOf("NoteContextSheet").map((g) => g.setter)).toEqual(["setInfo"]);
  });

  it("reads members, strings and constants by value", () => {
    const f = snippet(`const form = { repeatTouched: true, title }; export const LONG_PRESS_MS = 500; t("pim.seriesThis");`, "ts");
    expect(f.property("repeatTouched", "true")).toBe(true);
    expect(f.property("title")).toBe(true);
    expect(f.property("attendeesTouched")).toBe(false);
    expect(f.constant("LONG_PRESS_MS")).toBe(500);
    expect(f.calls("t", "pim.seriesThis")).toBe(true);
    expect(f.mentions("pim.series")).toBe(true);
    expect(f.saysExactly("pim.series")).toBe(false);
  });

  it("a part moved out of a surface still answers for it; a shared module does not", () => {
    // NoteScreen draws its context column; whatever it keeps to itself is part
    // of it, the shell-wide services are not.
    const own = closureOf("apps/mobile/src/screens/NoteScreen.tsx");
    expect(own[0]).toBe("apps/mobile/src/screens/NoteScreen.tsx");
    expect(own).not.toContain("apps/mobile/src/services/mobileSettings.ts");
    expect(code("apps/mobile/src/screens/NoteScreen.tsx", { alone: true }).files).toEqual(["apps/mobile/src/screens/NoteScreen.tsx"]);
  });
});

describe("stylesheet facts answer per selector, however the rules are grouped", () => {
  it("merges declarations across rules, groups and layout", () => {
    const flat = styles("a.css", `.m-sheet { display: flex; flex-direction: column; gap: var(--space-3); }`);
    const split = styles(
      "b.css",
      `/* the sheet */\n.m-sheet,\n.m-other {\n  gap: var(--space-3);\n}\n.m-sheet { flex-direction:column }\n`,
    );
    for (const s of [flat, split]) {
      expect(s.decl(".m-sheet", "flex-direction")).toBe("column");
      expect(s.decl(".m-sheet", "gap")).toBe("var(--space-3)");
    }
    expect(styles("c.css", `.m-sheet { flex-direction: row }`).decl(".m-sheet", "flex-direction")).toBe("row");
  });

  it("keeps a rule inside a media query apart unless asked for", () => {
    const s = styles("d.css", `.m-page { min-width: 0 } @media (min-width: 600px) { .m-page { min-width: 320px } }`);
    expect(s.decl(".m-page", "min-width")).toBe("0");
    expect(s.decl(".m-page", "min-width", /min-width: 600px/)).toBe("320px");
    expect(s.decl(".m-page", "min-width", null)).toBe("320px");
    expect(parseCss(`@media (min-width: 600px) { .a { color: red } }`)[0].at).toEqual(["@media (min-width: 600px)"]);
  });
});
