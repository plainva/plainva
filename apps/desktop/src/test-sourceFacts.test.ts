import { chai, describe, expect, it } from "vitest";
import ts from "typescript";
import {
  closureIn,
  code,
  enclosing,
  escapeRegExp,
  importSpecifiers,
  MAX_PARTS,
  normalize,
  parseCss,
  resolveRelative,
  shippedFiles,
  snippet,
  sourceFile,
  styles,
  valueOf,
} from "@plainva/ui/testing/sourceFacts";

/**
 * The questions the wiring guards ask (stability plan R18, review R18-1): each
 * one answers the same for a harmless rewrite of the code and differently for
 * a change of what the code does. Every question and every resolution rule has
 * a hit, a miss and — where there are spellings — one case per spelling, so a
 * change of its behaviour turns this file red.
 */
describe("calls", () => {
  it("a call is a call however it is laid out; a comment or a string is none", () => {
    const one = snippet(`openCreate(day, { allDay: true });`);
    const wrapped = snippet(`openCreate(\n  day,\n  {\n    allDay: true, // the whole day\n  },\n);`);
    const method = snippet(`editor.openCreate(day, { allDay: true });`);
    for (const f of [one, wrapped, method]) {
      expect(f.calls("openCreate")).toBe(true);
      expect(f.callsOf("openCreate")[0].argsMatch(undefined, /allDay: true/)).toBe(true);
    }
    expect(snippet(`// openCreate(day)\nconst label = "openCreate(";`).calls("openCreate")).toBe(false);
    expect(snippet(`openCreated(day);`).calls("openCreate")).toBe(false);
  });

  it("a dotted name must end the chain", () => {
    expect(snippet(`deps.target.createEvent(e);`).calls("target.createEvent")).toBe(true);
    expect(snippet(`target.createEvent(e);`).calls("target.createEvent")).toBe(true);
    expect(snippet(`other.createEvent(e);`).calls("target.createEvent")).toBe(false);
    expect(snippet(`mytarget.createEvent(e);`).calls("target.createEvent")).toBe(false);
    expect(snippet(`target.createEvent(e);`).calls(/\.createEvent$/)).toBe(true);
  });

  it("a computed member with a string is the same call", () => {
    expect(snippet(`target["createEvent"](e);`).calls("createEvent")).toBe(true);
    expect(snippet(`target["createEvent"](e);`).calls("target.createEvent")).toBe(true);
    expect(snippet(`target['createEvent'](e);`).calls(/\.createEvent$/)).toBe(true);
    expect(snippet(`target[name](e);`).calls("createEvent")).toBe(false);
  });

  it("an alias is the same function, by import or by destructuring", () => {
    expect(snippet(`import { switchVault as go } from "./v"; go("x");`).calls("switchVault")).toBe(true);
    expect(snippet(`const { switchVault: go } = deps; go("x");`).calls("switchVault")).toBe(true);
    expect(snippet(`const { switchVault: go } = deps; go.later("x");`).calls("switchVault.later")).toBe(true);
    expect(snippet(`import { other as go } from "./v"; go("x");`).calls("switchVault")).toBe(false);
  });

  it(".call and .apply call the function, with their arguments", () => {
    expect(snippet(`switchVault.call(null, "a");`).calls("switchVault", "a")).toBe(true);
    expect(snippet(`switchVault.apply(null, ["a"]);`).calls("switchVault", "a")).toBe(true);
    expect(snippet(`switchVault.bind(null, "a");`).calls("switchVault")).toBe(false);
  });

  it("limit: a function handed on as a value is no call", () => {
    expect(snippet(`paths.forEach(switchVault);`).calls("switchVault")).toBe(false);
  });

  it("arguments answer by value: quotes, a same-file constant, a number, a pattern", () => {
    for (const f of [snippet(`useLeaveGuard("mail-compose");`), snippet(`useLeaveGuard('mail-compose');`), snippet("useLeaveGuard(`mail-compose`);"), snippet(`const ID = "mail-compose"; useLeaveGuard(ID);`)]) {
      expect(f.calls("useLeaveGuard", "mail-compose")).toBe(true);
      expect(f.calls("useLeaveGuard", "mail-composer")).toBe(false);
    }
    expect(snippet(`wait(500);`).calls("wait", 500)).toBe(true);
    expect(snippet(`wait(400);`).calls("wait", 500)).toBe(false);
    expect(snippet(`go(a, b);`).calls("go", undefined, "b")).toBe(true);
    expect(snippet(`go(a, c);`).calls("go", undefined, "b")).toBe(false);
    expect(snippet(`go(a, b);`).callCount("go")).toBe(1);
    expect(snippet(`go(); go(); other();`).callCount("go")).toBe(2);
    expect(snippet(`go(x => x + 1);`).calls("go", (s) => s.includes("x + 1"))).toBe(true);
  });
});

describe("elements", () => {
  it("keep their attributes in whatever order they stand", () => {
    const a = snippet(`<NoteContextSheet docked path={p} onClose={close} />`);
    const b = snippet(`<NoteContextSheet\n  onClose={close}\n  path={p}\n  docked\n/>`);
    const c = snippet(`<NoteContextSheet onClose={close} path={p} docked={true} />`);
    for (const f of [a, b, c]) expect(f.renders("NoteContextSheet", { docked: true, path: "p" })).toBe(true);
    expect(snippet(`<NoteContextSheet path={p} onClose={close} />`).renders("NoteContextSheet", { docked: true })).toBe(false);
    expect(snippet(`<NoteContextSheet docked={false} />`).renders("NoteContextSheet", { docked: "true" })).toBe(false);
    expect(snippet(`<Other docked />`).renders("NoteContextSheet")).toBe(false);
    // A bare flag is the value "true" for every kind of matcher.
    const flag = snippet(`<X docked />`).elementsOf("X")[0];
    expect(flag.has("docked", (v) => v === "true")).toBe(true);
    expect(flag.has("docked", /^true$/)).toBe(true);
    expect(flag.has("docked", (v) => v === "false")).toBe(false);
  });

  it("matchers: true is presence, \"true\" and false are values", () => {
    const on = snippet(`<X docked={true} /> ; save({ park: true })`);
    const off = snippet(`<X docked={false} /> ; save({ park: false })`);
    // `true` asks only that the attribute or member is there.
    expect(off.renders("X", { docked: true })).toBe(true);
    expect(off.property("park", true)).toBe(true);
    // The value true is "true"; the value false is `false`.
    expect(on.renders("X", { docked: "true" })).toBe(true);
    expect(off.renders("X", { docked: "true" })).toBe(false);
    expect(off.renders("X", { docked: false })).toBe(true);
    expect(on.renders("X", { docked: false })).toBe(false);
    expect(off.property("park", false)).toBe(true);
    expect(on.property("park", false)).toBe(false);
    // `false` is no "present": an attribute that is not there does not match it.
    expect(snippet(`<X />`).renders("X", { docked: false })).toBe(false);
  });

  it("compare string attributes by value, not by quotes; follow a same-file constant", () => {
    for (const f of [snippet(`<div data-testid='rail-nav-toggle' />`), snippet(`<div data-testid="rail-nav-toggle" />`), snippet(`const ID = "rail-nav-toggle"; <div data-testid={ID} />`)])
      expect(f.elementsWith({ "data-testid": "rail-nav-toggle" }).length).toBe(1);
    expect(snippet(`<div data-testid="other" />`).elementsWith({ "data-testid": "rail-nav-toggle" }).length).toBe(0);
  });

  it("read createElement as an element", () => {
    const f = snippet(`createElement(SheetGrip, { onClose: close, docked: true }); React.createElement("div", { role: "dialog" });`);
    expect(f.renders("SheetGrip", { docked: true })).toBe(true);
    expect(f.elementsWith({ role: "dialog" }).map((e) => e.tag)).toEqual(["div"]);
    expect(snippet(`makeElement(SheetGrip, {});`).renders("SheetGrip")).toBe(false);
  });

  it("read props spread from an object literal or a same-file constant; limit: other spreads are unknown", () => {
    expect(snippet(`<NoteContextSheet {...{ docked: true }} />`).renders("NoteContextSheet", { docked: true })).toBe(true);
    expect(snippet(`const p = { docked: true }; <NoteContextSheet {...p} />`).renders("NoteContextSheet", { docked: true })).toBe(true);
    expect(snippet(`<NoteContextSheet {...props} />`).renders("NoteContextSheet", { docked: true })).toBe(false);
    // A later attribute wins, as in React.
    expect(snippet(`<X {...{ docked: true }} docked={false} />`).elementsOf("X")[0].has("docked", "false")).toBe(true);
  });

  it("follow a style object or a value kept in a same-file constant", () => {
    const f = snippet(`const HEAD = { position: "sticky", top: 0 }; <div style={HEAD} />`);
    expect(f.elementsOf("div")[0].has("style", (s) => s.includes("sticky"))).toBe(true);
    expect(f.elementsOf("div")[0].has("style", /position: "sticky"/)).toBe(true);
    expect(snippet(`<div style={head} />`).elementsOf("div")[0].has("style", (s) => s.includes("sticky"))).toBe(false);
  });

  it("find the one element by its contract, and refuse none or several", () => {
    const f = snippet(`<><div data-testid="a"><b /></div><div data-testid="c" /><div data-testid="c" /></>`);
    expect(f.element({ "data-testid": "a" }).inside().renders("b")).toBe(true);
    expect(() => f.element({ "data-testid": "x" })).toThrow(/found 0/);
    expect(() => f.element({ "data-testid": "c" })).toThrow(/found 2/);
  });
});

function constInit(f: ReturnType<typeof snippet>, name: string): ts.Node {
  return f.declarations().find((d) => d.name === name)!.init.roots[0].node;
}

describe("members, strings, names", () => {
  it("read members in every spelling", () => {
    const f = snippet(`const form = { repeatTouched: true, title, ["kind"]: "x", "quoted": 1, open() {}, get size() { return 1; } };`, "ts");
    expect(f.property("repeatTouched", "true")).toBe(true);
    expect(f.property("repeatTouched", "false")).toBe(false);
    for (const n of ["title", "kind", "quoted", "open", "size"]) expect(f.property(n)).toBe(true);
    expect(f.property("kind", "x")).toBe(true);
    expect(f.property("quoted", 1)).toBe(true);
    expect(f.property("attendeesTouched")).toBe(false);
  });

  it("strings: literals, template parts and JSX text; a substring or the exact value", () => {
    const f = snippet("const a = `Drafts`; const b = `x${y}pim.series.more`; <p>Saved here</p>; t(\"pim.seriesThis\");");
    expect(f.saysExactly("Drafts")).toBe(true);
    expect(f.mentions("pim.series")).toBe(true);
    expect(f.saysExactly("pim.series")).toBe(false);
    expect(f.mentions("Saved here")).toBe(true);
    expect(f.mentions(/^Saved/)).toBe(true);
    expect(f.mentions("Lost")).toBe(false);
    expect(f.saysExactly("pim.series.more")).toBe(true);
  });

  it("uses: every spelling the code reaches a name by", () => {
    for (const s of [`a.smtpHost;`, `a["smtpHost"];`, `a['smtpHost'];`, `({ ["smtpHost"]: 1 });`, `const { smtpHost: h } = a;`, `const { smtpHost } = a;`, `read(a, "smtpHost");`, "a[`smtpHost`];"])
      expect(snippet(s, "ts").uses("smtpHost")).toBe(true);
    for (const s of [`a.smtpHostname;`, `const x = "smtp host";`, `// smtpHost\nconst y = 1;`, `const z = "the smtpHostname field";`]) expect(snippet(s, "ts").uses("smtpHost")).toBe(false);
  });

  it("uses: a string that holds the name as a word reaches it; a translation key, an attribute, a module and screen text do not (review R18-2, P18)", () => {
    for (const s of [`zzPick(s, "account.smtpHost");`, "get(s, `account.smtpHost`);", "get(s, `account.${k}.smtpHost`);", `const path = "account.smtpHost";`])
      expect(snippet(s, "tsx").uses("smtpHost"), s).toBe(true);
    const notReaching: Array<[string, string]> = [
      // A real key (localeParity reads every t("…") in src): `server` stands as a word in it.
      [`function F() { const { t } = useTranslation(); return t("ai.setup.kind.server"); }`, "server"],
      [`<div data-testid="mail-smtpHost-field" />;`, "smtpHost"],
      [`import { x } from "./smtpHost";`, "smtpHost"],
      [`<p>the smtpHost field</p>;`, "smtpHost"],
    ];
    for (const [s, name] of notReaching) expect(snippet(s, "tsx").uses(name), s).toBe(false);
    // …while the same key handed to something that is no translator does reach it.
    expect(snippet(`function F() { return pick(s, "ai.setup.kind.server"); }`, "tsx").uses("server")).toBe(true);
  });

  it("uses: a word the tree cannot explain throws instead of answering no", () => {
    expect(() => snippet(`const r = /smtpHost/;`, "ts").uses("smtpHost")).toThrow(/cannot read/);
  });
});

describe("scopes", () => {
  it("inside() and within() ask only their nodes", () => {
    const f = snippet(`<><section data-testid="head"><Date /></section><section data-testid="body"><Clock /></section></>`);
    const head = f.element({ "data-testid": "head" });
    expect(head.inside().renders("Date")).toBe(true);
    expect(head.inside().renders("Clock")).toBe(false);
    expect(f.within([head]).renders("Clock")).toBe(false);
    expect(f.within([head]).renders("Date")).toBe(true);
    expect(f.within([]).renders("Date")).toBe(false);
  });

  it("functionsWhere finds each function, declared or arrow", () => {
    const f = snippet(`function a() { save(); } const b = () => save(); const c = () => load();`);
    expect(f.functionsWhere((x) => x.calls("save")).length).toBe(2);
    expect(f.functionsWhere((x) => x.calls("drop")).length).toBe(0);
  });

  it("declarations include function declarations (a const arrow rewritten as a function is the same)", () => {
    for (const s of [`const removeEdge = (e) => drop(e);`, `function removeEdge(e) { drop(e); }`]) {
      const d = snippet(s).declarations().find((x) => x.name === "removeEdge");
      expect(d?.init.calls("drop")).toBe(true);
    }
  });
});

describe("conditions", () => {
  it("conditionals: ?:, if/else, &&, ||, ?? with their branches in order", () => {
    const tern = snippet(`docked ? a() : b();`).conditionals()[0];
    expect(tern.then.calls("a")).toBe(true);
    expect(tern.else!.calls("b")).toBe(true);
    const iff = snippet(`if (docked) a(); else b();`).conditionals()[0];
    expect(iff.then.calls("a") && iff.else!.calls("b")).toBe(true);
    expect(snippet(`x && a();`).conditionals()[0].then.calls("a")).toBe(true);
    // || and ?? run their right side when the left side FAILS.
    for (const op of ["||", "??"]) {
      const c = snippet(`x ${op} a();`).conditionals()[0];
      expect(c.else?.calls("a"), op).toBe(true);
      expect(c.then.calls("a"), op).toBe(false);
    }
    expect(snippet(`a(); b();`).conditionals()).toEqual([]);
  });

  it("conditionals carry their direction: a negation swaps the branches (review R18-2)", () => {
    const cases: Array<[string, boolean]> = [
      [`docked ? a() : b();`, false],
      [`!docked ? b() : a();`, true],
      [`!!docked ? a() : b();`, false],
      [`(!(docked)) ? b() : a();`, true],
      [`if (!docked) b(); else a();`, true],
      [`!docked && b();`, true],
      [`docked || b();`, false],
    ];
    for (const [s, negated] of cases) {
      const c = snippet(s).conditionals()[0];
      expect(c.test.text, s).toBe("docked");
      expect(c.negated, s).toBe(negated);
      // what runs where `docked` holds is a(), never b()
      expect(c.then.calls("b"), s).toBe(false);
      expect(!!c.else?.calls("b") || c.then.calls("a"), s).toBe(true);
    }
    // `!==` is the negation of `===`: its branches swap the same way.
    const ne = snippet(`id !== active ? "" : " is-active";`).conditionals()[0];
    expect([ne.negated, ne.then.saysExactly(" is-active"), ne.else?.saysExactly("")]).toEqual([true, true, true]);
    const eq = snippet(`id === active ? " is-active" : "";`).conditionals()[0];
    expect([eq.negated, eq.then.saysExactly(" is-active")]).toEqual([false, true]);
    // A missing branch answers every question with "not there".
    const only = snippet(`!docked && b();`).conditionals()[0];
    expect([only.then.calls("b"), only.then.roots.length, only.else?.calls("b")]).toEqual([false, 0, true]);
  });

  it("conditionsOf reads the parts of a holding && and a failing || with their direction; an inequality as written", () => {
    const and = snippet(`if (mode === "read" && !fresh(p)) live();`);
    expect(and.conditionsOf(and.callsOf("live")[0]).map((c) => [c.test.text, c.holds])).toEqual([["mode === \"read\"", true], ["fresh(p)", false]]);
    const or = snippet(`if (a || b) {} else none();`);
    expect(or.conditionsOf(or.callsOf("none")[0]).map((c) => [c.test.text, c.holds])).toEqual([["a", false], ["b", false]]);
    // A conjunction that fails says nothing about each part: kept whole.
    const notBoth = snippet(`if (a && b) {} else either();`);
    expect(notBoth.conditionsOf(notBoth.callsOf("either")[0]).map((c) => [c.test.text, c.holds])).toEqual([["a && b", false]]);
    // An inequality is read as written here: `holds` is about `kind !== "x"`.
    const ne = snippet(`if (kind !== "x") other(); else same();`);
    expect(ne.conditionsOf(ne.callsOf("other")[0]).map((c) => [c.test.text, c.holds])).toEqual([["kind !== \"x\"", true]]);
    expect(ne.conditionsOf(ne.callsOf("same")[0]).map((c) => [c.test.text, c.holds])).toEqual([["kind !== \"x\"", false]]);
  });

  it("conditionsOf: the same rule in every spelling (&&, ?:, early return, helper, variable)", () => {
    const spellings = [
      `<>{!docked && <SheetGrip />}</>`,
      `<>{docked ? null : <SheetGrip />}</>`,
      `function F() { if (docked) return null; return <SheetGrip />; }`,
      `function F() { const grip = <SheetGrip />; return <>{!docked && grip}</>; }`,
      `function F() { const grip = () => <SheetGrip />; return <>{!docked && grip()}</>; }`,
      `function Grip() { return <SheetGrip />; } function F() { return <>{!docked && <Grip />}</>; }`,
      `if (!docked) { show(<SheetGrip />); }`,
    ];
    for (const s of spellings) {
      const f = snippet(s);
      const [grip] = f.elementsOf("SheetGrip");
      expect(f.conditionsOf(grip).some((c) => c.test.uses("docked") && c.holds === false), s).toBe(true);
    }
    for (const s of [`<>{docked && <SheetGrip />}</>`, `<SheetGrip />`, `function F() { if (!docked) return null; return <SheetGrip />; }`]) {
      const f = snippet(s);
      const [grip] = f.elementsOf("SheetGrip");
      expect(f.conditionsOf(grip).some((c) => c.test.uses("docked") && c.holds === false), s).toBe(false);
    }
    // || and else.
    const or = snippet(`ready || wait();`);
    expect(or.conditionsOf(or.callsOf("wait")[0]).map((c) => [c.test.text, c.holds])).toEqual([["ready", false]]);
    const els = snippet(`if (ready) go(); else wait();`);
    expect(els.conditionsOf(els.callsOf("wait")[0]).map((c) => [c.test.text, c.holds])).toEqual([["ready", false]]);
    // A helper used in two places: its callers' conditions are not guessed.
    const two = snippet(`const grip = () => <SheetGrip />; <>{!docked && grip()}{grip()}</>;`);
    expect(two.conditionsOf(two.elementsOf("SheetGrip")[0])).toEqual([]);
  });

  it("gatesOf and dependsOn", () => {
    const f = snippet(`function Note() {
      const canDock = useSyncExternalStore(sub, getCanDock);
      const [pref, setPref] = useState(getMobileSettings()["contextPanelDocked"]);
      const docked = canDock && pref;
      const [info, setInfo] = useState(null);
      return <>{info && !docked && <NoteContextSheet onClose={() => setInfo(null)} />}</>;
    }`);
    const docked = constInit(f, "docked") as ts.BinaryExpression;
    expect(f.dependsOn(docked.left, "getCanDock")).toBe(true);
    expect(f.dependsOn(docked.right, "contextPanelDocked")).toBe(true);
    expect(f.dependsOn(docked.right, "getCanDock")).toBe(false);
    expect(f.dependsOn(docked.right, "contextPanelDocked", 0)).toBe(false);
    expect(f.gatesOf("NoteContextSheet").map((g) => g.setter)).toEqual(["setInfo"]);
    expect(f.gatesOf("Other")).toEqual([]);
  });
});

describe("hook contracts", () => {
  it("bindings: whole, a field, an index", () => {
    const f = snippet(`const sel = useRowSelection(k); const { swipeFor: s } = useRows(); const [v, setV] = useState(0);`);
    expect(f.bindings("useRowSelection")).toEqual(["sel"]);
    expect(f.bindings("useRows", "swipeFor")).toEqual(["s"]);
    expect(f.bindings("useState", 1)).toEqual(["setV"]);
    expect(f.bindings("useRows", "other")).toEqual([]);
  });

  it("fieldNames and fieldCalls: destructured, kept whole (kit.field), destructured later", () => {
    for (const s of [`const { swipeFor } = useRows(); swipeFor(a);`, `const { swipeFor: sw } = useRows(); sw(a);`, `const kit = useRows(); kit.swipeFor(a);`, `const kit = useRows(); const { swipeFor: z } = kit; z(a);`]) {
      const f = snippet(s);
      expect(f.fieldCalls("useRows", "swipeFor").length, s).toBe(1);
    }
    expect(snippet(`const kit = useRows(); kit.other(a);`).fieldCalls("useRows", "swipeFor")).toEqual([]);
  });

  it("returned: the hook's side, in every spelling", () => {
    for (const s of [
      `function useP() { const up = () => finish(false); return { onPointerUp: up }; }`,
      `function useP() { const onPointerUp = () => finish(false); return { onPointerUp }; }`,
      `const useP = () => ({ onPointerUp: () => finish(false) });`,
      `function useP() { return [state, { onPointerUp: () => finish(false) }]; }`,
      `function useP() { function up() { finish(false); } return { onPointerUp: up }; }`,
    ]) {
      const r = snippet(s).returned("onPointerUp");
      expect(r.length, s).toBe(1);
      expect(r[0].calls("finish", "false"), s).toBe(true);
    }
    expect(snippet(`function useP() { return { other: 1 }; }`).returned("onPointerUp")).toEqual([]);
  });
});

describe("translations", () => {
  it("recognise the translate function by where it comes from, never by its spelling", () => {
    for (const s of [
      `t("mobile.selectMany");`,
      `const { t: tr } = useTranslation(); tr("mobile.selectMany");`,
      `i18n.t("mobile.selectMany");`,
      `const tr = i18n.t.bind(i18n); tr("mobile.selectMany");`,
      `function f(tr: TFunction) { tr("mobile.selectMany"); }`,
      `type Tr = (key: string) => string; function f(tr: Tr) { tr("mobile.selectMany"); }`,
      `import { t as tt } from "./i18n"; tt("mobile.selectMany");`,
      `const KEY = "mobile.selectMany"; t(KEY);`,
    ]) {
      const f = snippet(s);
      expect(f.translates("mobile.selectMany"), s).toBe(true);
      expect(f.translates("mobile.other"), s).toBe(false);
    }
  });

  it("a call that is not the translate function is no translation", () => {
    for (const s of [`foo("mobile.selectMany");`, `function f(tr: number) { tr("mobile.selectMany"); }`, `const label = "mobile.selectMany";`]) expect(snippet(s).translates("mobile.selectMany"), s).toBe(false);
    expect(snippet(`foo("a"); t("b");`).translations().map((c) => c.args[0].getText())).toEqual(['"b"']);
  });

  it("limit: a key built at run time is no fixed key", () => {
    expect(snippet("t(`mobile.${which}`);").translates("mobile.selectMany")).toBe(false);
  });
});

describe("values", () => {
  it("valueOf compares by value, not by quotes", () => {
    const f = snippet(`const A = "short"; x('short', "short", \`short\`, A, 3, true, a + b);`);
    const [c] = f.callsOf("x");
    expect(c.args.map((a) => valueOf(a))).toEqual(["short", "short", "short", "short", 3, true, "a + b"]);
  });

  it("constant reads a number, a string, a negative number, else its code", () => {
    const f = snippet(`const LONG_PRESS_MS = 500; const NAME = 'x'; const LOW = -1; const SUM = a + b;`, "ts");
    expect(f.constant("LONG_PRESS_MS")).toBe(500);
    expect(f.constant("NAME")).toBe("x");
    expect(f.constant("LOW")).toBe(-1);
    expect(f.constant("SUM")).toBe("a + b");
    expect(f.constant("NONE")).toBeUndefined();
  });

  it("normalize binds a chain's dots; enclosing finds the ancestor", () => {
    const f = snippet(`a()\n  .b()\n  .c;`, "ts");
    expect(normalize(f.roots[0].node, f.roots[0].file)).toBe("a().b().c;");
    const [call] = f.callsOf("a");
    expect(enclosing(call.node, ts.isExpressionStatement)).toBeDefined();
    expect(enclosing(call.node, ts.isClassDeclaration)).toBeUndefined();
  });
});

describe("files and parts", () => {
  it("a question asks the file alone unless widened", () => {
    expect(code("apps/mobile/src/screens/NoteScreen.tsx").files).toEqual(["apps/mobile/src/screens/NoteScreen.tsx"]);
    expect(code("apps/mobile/src/screens/NoteScreen.tsx", { alone: true }).files).toEqual(["apps/mobile/src/screens/NoteScreen.tsx"]);
    expect(() => code("apps/mobile/src/no-such-file.tsx")).toThrow();
  });

  it("refuses to widen a shell or a surface with too many parts", () => {
    for (const shell of ["apps/mobile/src/App.tsx", "apps/mobile/src/routes.tsx", "apps/desktop/src/AppShell.tsx"]) expect(() => code(shell, { parts: true })).toThrow(/shell/);
    expect(() => code("apps/desktop/src/components/BaseViewer.tsx", { parts: true })).toThrow(new RegExp(`more than ${MAX_PARTS}`));
  });

  it("own parts: a module only the surface imports belongs to it; a shared one does not", () => {
    const graph: Record<string, string[]> = {
      "r/Screen.tsx": ["r/Part.tsx", "r/shared.ts", "r/dyn.tsx", "o/other.ts"],
      "r/Part.tsx": ["r/Deep.tsx"],
      "r/Other.tsx": ["r/shared.ts"],
      "r/dyn.tsx": [],
      "r/Deep.tsx": [],
    };
    const importers = new Map<string, Set<string>>();
    for (const [from, deps] of Object.entries(graph)) for (const d of deps) importers.set(d, new Set([...(importers.get(d) ?? []), from]));
    const own = closureIn("r/Screen.tsx", "r", (r) => graph[r] ?? [], (r) => importers.get(r));
    expect(own.sort()).toEqual(["r/Deep.tsx", "r/Part.tsx", "r/Screen.tsx", "r/dyn.tsx"]);
  });

  it("imports: static, re-export, import() (also inside loadPart), not type-only", () => {
    const specs = importSpecifiers(`import a from "./a"; import type { B } from "./b"; export { c } from "./c"; const D = lazyPart(() => import("./d")); import("./e");`);
    expect(specs).toEqual(["./a", "./c", "./d", "./e"]);
  });

  it("resolves a folder's index and drops .js; limit: a package alias is no relative import", () => {
    const exists = (r: string) => ["x/part/index.tsx", "x/b.ts"].includes(r);
    expect(resolveRelative("x/Screen.tsx", "./part", exists)).toBe("x/part/index.tsx");
    expect(resolveRelative("x/Screen.tsx", "./b.js", exists)).toBe("x/b.ts");
    expect(resolveRelative("x/Screen.tsx", "./missing", exists)).toBeUndefined();
    expect(resolveRelative("x/Screen.tsx", "@plainva/ui", exists)).toBeUndefined();
  });

  it("no shipped module imports this helper or the compiler", () => {
    const offenders: string[] = [];
    for (const root of ["packages/core/src", "packages/ui/src", "apps/desktop/src", "apps/mobile/src"]) {
      const files = shippedFiles(root);
      expect(files.length).toBeGreaterThan(50);
      for (const rel of files) {
        for (const spec of importSpecifiers(sourceFile(rel), rel)) if (spec === "typescript" || /sourceFacts|test-sourceFacts/.test(spec)) offenders.push(`${rel} imports ${spec}`);
      }
    }
    expect(offenders, "a test helper and the TypeScript compiler stay out of the product").toEqual([]);
  });
});

describe("stylesheets", () => {
  it("say where: the line of the rule whose declaration wins, else the last rule, else that none exists", () => {
    const s = styles("w.css", `.a { gap: 1px !important }\n.a { gap: 2px }\n.a { color: red }\n.b { gap: 3px }`);
    expect(s.where(".a", "gap")).toBe("w.css:1");
    expect(s.where(".b", "gap")).toBe("w.css:4");
    expect(s.where(".a", "margin")).toBe("w.css:3");
    expect(s.where(".a")).toBe("w.css:3");
    expect(s.where(".c", "gap")).toBe("w.css (no rule for .c)");
  });

  it("merge declarations across rules, groups and layout", () => {
    const flat = styles("a.css", `.m-sheet { display: flex; flex-direction: column; gap: var(--space-3); }`);
    const split = styles("b.css", `/* the sheet */\n.m-sheet,\n.m-other {\n  gap: var(--space-3);\n}\n.m-sheet { flex-direction:column }\n`);
    for (const s of [flat, split]) {
      expect(s.decl(".m-sheet", "flex-direction")).toBe("column");
      expect(s.decl(".m-sheet", "gap")).toBe("var(--space-3)");
    }
    expect(styles("c.css", `.m-sheet { flex-direction: row }`).decl(".m-sheet", "flex-direction")).toBe("row");
    expect(styles("c2.css", `.m-sheet { gap: 1px } .m-sheet { gap: 2px }`).decl(".m-sheet", "gap")).toBe("2px");
  });

  it("keep a rule inside a media query apart unless asked for", () => {
    const s = styles("d.css", `.m-page { min-width: 0 } @media (min-width: 600px) { .m-page { min-width: 320px } }`);
    expect(s.decl(".m-page", "min-width")).toBe("0");
    expect(s.decl(".m-page", "min-width", /min-width: 600px/)).toBe("320px");
    expect(s.decl(".m-page", "min-width", null)).toBe("320px");
    expect(parseCss(`@media (min-width: 600px) { .a { color: red } }`)[0].at).toEqual(["@media (min-width: 600px)"]);
  });

  it("read nested rules: & is the parent, else a descendant; a nested @media keeps the selector", () => {
    const s = styles("n.css", `.m-tabbar { position: fixed; &:not(.m-tabbar--rail) { position: static; } .x { color: red } @media (min-width: 1px) { top: 0 } }`);
    expect(s.decl(".m-tabbar", "position")).toBe("fixed");
    expect(s.decl(".m-tabbar:not(.m-tabbar--rail)", "position")).toBe("static");
    expect(s.decl(".m-tabbar .x", "color")).toBe("red");
    expect(s.decl(".m-tabbar", "top", /min-width/)).toBe("0");
  });

  it("!important beats a later plain declaration", () => {
    expect(styles("i.css", `.a { gap: 1px !important } .a { gap: 2px }`).decl(".a", "gap")).toBe("1px !important");
    expect(styles("i2.css", `.a { gap: 1px } .a { gap: 2px !important }`).decl(".a", "gap")).toBe("2px !important");
  });

  it("a later longhand or shorthand of the property wins and says so", () => {
    expect(styles("l.css", `.s { border-top: 1px solid var(--b) } .s { border-top-width: 0 }`).decl(".s", "border-top")).toBe("border-top-width: 0");
    expect(styles("l2.css", `.p { overflow: hidden } .p { overflow-x: auto }`).decl(".p", "overflow")).toBe("overflow-x: auto");
    expect(styles("l3.css", `.p { overflow-x: auto } .p { overflow: hidden }`).decl(".p", "overflow-x")).toBe("overflow: hidden");
    // Not a family: a radius is no border, overflow-wrap no overflow.
    expect(styles("l4.css", `.s { border: 1px solid } .s { border-radius: 4px }`).decl(".s", "border")).toBe("1px solid");
    expect(styles("l5.css", `.p { overflow: hidden; overflow-wrap: anywhere }`).decl(".p", "overflow")).toBe("hidden");
  });

  it("a brace or a comment inside a string does not shift the rules", () => {
    const s = styles("q.css", `.a::after { content: "}"; color: red } .b { content: "/* x */"; gap: 1px }`);
    expect(s.decl(".a::after", "color")).toBe("red");
    expect(s.decl(".b", "gap")).toBe("1px");
    expect(s.decl(".b", "content")).toBe('"/* x */"');
  });

  it("limit: a selector is matched literally", () => {
    const s = styles("w.css", `:is(.a, .b) { color: red } .a { gap: 0 }`);
    expect(s.decl(".a", "color")).toBeUndefined();
    expect(s.has(":is(.a, .b)")).toBe(true);
    expect(s.has(".c")).toBe(false);
  });
});

describe("a red guard says where", () => {
  it("prints a list of product places in full, not as [ Array(1) ] (vite.config.ts chaiConfig)", () => {
    expect(chai.config.truncateThreshold, "the desktop test config prints values in full (chaiConfig.truncateThreshold: 0)").toBe(0);
  });
});

describe("escapeRegExp: a name in a guard's pattern matches itself, and only itself", () => {
  // The guards built these patterns with partial escapes before (code scanning
  // 283, 287, 288, 289): only `$`, only `.` and `-`, or only the first `.`. The
  // texts each name matches below are what those partial escapes matched for
  // the names the guards are given (identifiers with `$`, classes with `-` and
  // `.`, translation keys with one dot), measured on 2026-12-03: the full
  // escape matches the same.
  const word = (name: string) => new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`);
  const classIn = (cls: string) => new RegExp(`(^|[\\s"'\`])${escapeRegExp(cls)}($|[\\s"'\`])`);
  const selector = (cls: string) => new RegExp(`${escapeRegExp(cls)}(?![\\w-])`);
  const key = (n: string) => new RegExp(`(^|[^\\w.])${escapeRegExp(n)}\\b`);
  const cases: Array<[string, (x: string) => RegExp, string[], Record<string, string[]>]> = [
    ["a name as a word (test-sourceFacts uses)", word, ["$t", "x$t", "$tx", "a.$t(b)", "smtpHost", "account.smtpHost", "smtpHostX", "t$", "at$", "t$ x"], {
      "$t": ["$t", "a.$t(b)"],
      smtpHost: ["smtpHost", "account.smtpHost"],
      "t$": ["t$", "t$ x"],
    }],
    ["a class in a class list (mobileLint hasClass)", classIn, ["m-row", "m-row x", "x m-row-note", "`m-row`", "m-rowx", "m-row-note", "pv-a.b", "pv-axb", '"pv-a.b"'], {
      "m-row": ["m-row", "m-row x", "`m-row`"],
      "m-row-note": ["x m-row-note", "m-row-note"],
      "pv-a.b": ["pv-a.b", '"pv-a.b"'],
    }],
    ["a class in a selector (mobileLint page edge)", selector, [".m-page", ".m-page-x", ".m-page:hover", "xm-page", ".m-card > a", ".m-cardx", ".m-row.is-on", ".m-row-note"], {
      ".m-page": [".m-page", ".m-page:hover"],
      ".m-card": [".m-card > a"],
      ".m-row": [".m-row.is-on"],
    }],
    ["a translation key (mobileLint loading text)", key, ['t("common.loading")', "common.loadingX", "xcommon.loading", "commonXloading", "mail.loading", "a.mail.loading"], {
      "common.loading": ['t("common.loading")'],
      "mail.loading": ["mail.loading"],
    }],
  ];
  for (const [what, build, texts, matches] of cases) {
    it(`${what}: matches what the partial escape matched`, () => {
      for (const [name, expected] of Object.entries(matches)) {
        expect(texts.filter((t) => build(name).test(t)), name).toEqual(expected);
      }
    });
  }

  it("escapes every character a pattern reads as syntax, the backslash too", () => {
    for (const text of ["a\\b", "1e+21", "a.b*c?", "(x)|[y]{2}^$", "/path/", "m-row", "\\$&"]) {
      expect(new RegExp(`^${escapeRegExp(text)}$`).test(text), text).toBe(true);
      expect(new RegExp(`^${escapeRegExp(text)}$`, "u").test(text), `${text} (u)`).toBe(true);
    }
    expect(new RegExp(escapeRegExp("a.b")).test("axb")).toBe(false);
    expect(new RegExp(escapeRegExp("a\\d")).test("a1")).toBe(false);
  });
});
