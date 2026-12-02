import ts from "typescript";
import { describe, expect, it } from "vitest";
import { code, Facts, literalOf, valueOf } from "@plainva/ui/testing/sourceFacts";

/**
 * The anchor bubble on the phone (Stufe E, E4).
 *
 * Every piece of it already lived in `packages/ui`: the bubble is a <button>
 * whose action hangs on `click`, the region picker is pointer-driven with
 * pointer capture, and three shared callers decorate images, diagrams and text.
 * What was missing was four lines of wiring — and each one failed SILENTLY.
 *
 * The shared session asks the deps whether anchors are on, so a missing getter
 * reads as "off": the bubble simply never appeared, with nothing to see and
 * nothing logged. The other three fail the same quiet way — a bubble that does
 * nothing when tapped, a payload that is dropped, frames that are resolved and
 * never handed to the session.
 *
 * These are SOURCE assertions on purpose. The pieces they guard are correct in
 * isolation and their own tests stayed green while the phone showed nothing;
 * the fault lived in the call sites, which no test looked at. Driving it for
 * real would mean mounting a CodeMirror session in jsdom and synthesising
 * pointer events — far more machinery than the four lines are worth, and it
 * would assert against that machinery rather than against the wiring.
 *
 * Since stability plan R18 they are asked of the syntax tree: a comment never
 * satisfies them, and a line break, props in another order or a renamed local
 * do not break them. The names they use are the contract — the session's deps,
 * the components' props, the shared helpers, the events — and the locals of
 * a screen are found by what they do (the state that opens the sheet, the
 * state the capabilities are written to).
 */

const M = (rel: string, alone = false) => code(`apps/mobile/src/${rel}`, { alone });
const facts = (at: { rel: string; file: ts.SourceFile }, node: ts.Node) => new Facts([{ rel: at.rel, file: at.file, node }]);

/** A function of a file by its declared name (an export, the module's contract): `function f`, or `const f = …`. */
function fnNamed(f: Facts, name: string): Facts {
  const d = f.declarations().find((x) => x.name === name);
  expect(d, `${name} is a function of ${f.where}`).toBeTruthy();
  return d!.init;
}

/** The hits no other hit lies inside (the innermost), by their nodes. */
function innermost<T>(hits: T[], node: (h: T) => ts.Node): T[] {
  return hits.filter((h) => !hits.some((o) => o !== h && node(h).pos <= node(o).pos && node(o).end <= node(h).end));
}

/** Whether a node is `undefined` (or `void 0`). */
const isUndefined = (n: ts.Node | undefined) => !!n && ((ts.isIdentifier(n) && n.text === "undefined") || ts.isVoidExpression(n));

/** Whether two expressions are the same by value (a name, a member chain, a literal — whatever its spelling). */
const same = (a: ts.Node | undefined, b: ts.Node | string | undefined) => !!a && b !== undefined && valueOf(a) === (typeof b === "string" ? b : valueOf(b));

/** Whether a node reads a member by that name: `x.name`, `x?.name` or `x["name"]`. */
const readsMember = (n: ts.Node | undefined, name: string): boolean =>
  !!n && ((ts.isPropertyAccessExpression(n) && n.name.text === name) || (ts.isElementAccessExpression(n) && literalOf(n.argumentExpression) === name));

/** Every `shared(…).then(…)` call of a file (the shared answer's continuation). */
const thensOf = (f: Facts, shared: string) =>
  f.callsOf(shared).flatMap((c) => {
    const access = c.node.parent;
    const call = access?.parent;
    return readsMember(access, "then") && (access as ts.PropertyAccessExpression).expression === c.node && call && ts.isCallExpression(call) && call.expression === access ? f.callsOf("then").filter((t) => t.node === call) : [];
  });

/** Whether a statement leaves: `return`, or a block that ends in one. */
const exits = (n: ts.Node): boolean => ts.isReturnStatement(n) || (ts.isBlock(n) && n.statements.length > 0 && exits(n.statements[n.statements.length - 1]));

/** Whether an expression is (or holds, through `||`/`&&`) a comparison with `null`. */
const comparesWithNull = (n: ts.Node): boolean =>
  ts.isBinaryExpression(n) &&
  (([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(n.operatorToken.kind) && (n.left.kind === ts.SyntaxKind.NullKeyword || n.right.kind === ts.SyntaxKind.NullKeyword)) ||
    ([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(n.operatorToken.kind) && (comparesWithNull(n.left) || comparesWithNull(n.right))));

/** `const [value, setValue] = useState(…)` pairs of a file, by their local names. */
function statePairs(f: Facts): Array<{ value: string; setter: string }> {
  return f.declarations().flatMap((d) => {
    const decl = d.at.node as ts.VariableDeclaration;
    if (!ts.isArrayBindingPattern(decl.name) || !d.init.calls("useState")) return [];
    const [v, s] = decl.name.elements;
    return v && s && ts.isBindingElement(v) && ts.isBindingElement(s) && ts.isIdentifier(v.name) && ts.isIdentifier(s.name) ? [{ value: v.name.text, setter: s.name.text }] : [];
  });
}

/** The state values a file writes inside `shared(…).then(…)` — what a shared answer is kept in. */
function statesFedBy(f: Facts, shared: string): string[] {
  const pairs = statePairs(f);
  const thens = thensOf(f, shared);
  // The setter is called in the continuation, or handed to it as the callback (`.then(setX)`).
  return pairs.filter((p) => thens.some((t) => t.inside().calls(p.setter) || same(t.args[0], p.setter))).map((p) => p.value);
}

/** The object literal(s) a member stands in (e.g. the session's deps, by one of their keys). */
function objectsWith(f: Facts, member: string): Facts[] {
  return f.propertiesOf(member).filter((p) => ts.isObjectLiteralExpression(p.node.parent)).map((p) => facts(p, p.node.parent));
}

/** The value of an object member, as facts. */
function member(obj: Facts, name: string): Facts {
  const p = obj.propertiesOf(name).find((x) => x.node.parent === obj.roots[0].node);
  expect(p, `the object has a member ${name} — ${obj.where}`).toBeTruthy();
  return facts(p!, p!.value);
}

/** The expression of a JSX attribute, as facts. */
function attr(f: Facts, tag: string, name: string): Facts[] {
  return f.elementsOf(tag).flatMap((e) => {
    const init = e.attr(name)?.initializer;
    return init && ts.isJsxExpression(init) && init.expression ? [facts(e, init.expression)] : [];
  });
}

describe("the bubble is armed on the phone", () => {
  /** The session's deps: the object that tells the shared session what the host offers. */
  const deps = () => {
    const found = objectsWith(M("EditorHost.tsx", true), "onOpenPath");
    expect(found.length, "the host hands the shared session its deps (an object with onOpenPath) — apps/mobile/src/EditorHost.tsx").toBeGreaterThan(0);
    return found[0];
  };

  it("tells the shared session that anchors are on", () => {
    // A missing getter reads as "off" — this is what left the bubble inert.
    expect(deps().property("commentAnchorsEnabled"), `the session deps carry commentAnchorsEnabled — ${deps().where}`).toBe(true);
  });

  it("gates that on the capability AND the per-vault setting", () => {
    // Hard-coding it would offer the affordance in a read-only workspace and
    // to anyone who switched anchors off — the desktop gates both as well.
    const value = member(deps(), "commentAnchorsEnabled");
    const fn = value.roots[0].node;
    const hardCoded = (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && !ts.isBlock(fn.body) && literalOf(fn.body) === true;
    expect(hardCoded, `commentAnchorsEnabled must not be hard-coded to true — ${value.where}`).toBe(false);
    expect(value.uses("canComment"), `the capability gates commentAnchorsEnabled (canComment) — ${value.where}`).toBe(true);
    expect(value.uses("commentAnchors"), `the per-vault setting gates commentAnchorsEnabled (commentAnchors) — ${value.where}`).toBe(true);
  });

  it("passes the tapped range on instead of dropping it", () => {
    // Without this the bubble appears and does nothing at all.
    const m = member(deps(), "onCommentAnchorRequest");
    expect(m.calls("onCommentAnchorRequest"), `the deps hand the tapped range on to the host's onCommentAnchorRequest — ${m.where}`).toBe(true);
  });

  it("re-applies the frames when a session is built, not only when they change", () => {
    // Switching notes remounts the host with a fresh, blank session while the
    // resolved list stays identical — an effect keyed on the list never fires,
    // and every marking silently disappears. So the step that builds a session
    // hands the new session its frames.
    const host = M("EditorHost.tsx", true);
    const builders = host.functionsWhere((f) => f.calls("createEditorSession"));
    expect(builders.length, `a step of the host builds the session (createEditorSession) — ${host.where}`).toBeGreaterThan(0);
    const inner = innermost(builders, (b) => b.roots[0].node)[0];
    const sessions = inner.bindings("createEditorSession");
    expect(sessions.some((s) => inner.calls(`${s}.setAnchorHighlights`)), `the step that builds a session hands it its frames (setAnchorHighlights) — ${inner.where}`).toBe(true);
  });
});

describe("the screen turns a tapped range into an anchor", () => {
  const screen = () => M("screens/NoteScreen.tsx", true);
  /** Setters of the state that opens the comments sheet. */
  const sheetOpeners = () => screen().gatesOf("CommentsSheet").map((g) => g.setter);
  /** The comment step: the local step that builds an anchor and posts. */
  const submit = () => {
    const found = innermost(screen().declarations().filter((d) => d.init.calls("insertAnchorMarkers") && d.init.calls("buildCommentAnchor")), (d) => d.init.roots[0].node);
    expect(found.length, "the comment step (a local step calling insertAnchorMarkers and buildCommentAnchor) — apps/mobile/src/screens/NoteScreen.tsx").toBeGreaterThan(0);
    return found[0].init;
  };

  it("parks the payload instead of discarding it", () => {
    const handlers = attr(screen(), "EditorHost", "onCommentAnchorRequest");
    expect(handlers.length, `the screen hands EditorHost an onCommentAnchorRequest — ${screen().where}`).toBeGreaterThan(0);
    const otherSetters = statePairs(screen()).map((p) => p.setter).filter((s) => !sheetOpeners().includes(s));
    for (const h of handlers) {
      // The range is kept in state until the comment is written…
      expect(otherSetters.some((s) => h.calls(s)), `the tapped range is kept in state until the comment is written — ${h.where}`).toBe(true);
      // …and the sheet opens, or the parked range never becomes a comment.
      expect(sheetOpeners().some((s) => h.calls(s, "true")), `the comments sheet opens (its state set to true) — ${h.where}`).toBe(true);
    }
  });

  it("builds the anchor at submit time, against the text as it stands", () => {
    const step = submit();
    expect(step.calls("buildCommentAnchor"), `a parked range becomes an anchor at submit time (buildCommentAnchor) — ${step.where}`).toBe(true);
    // The quote is resolved against the flushed text of the snapshot, not the text at tap time.
    expect(step.callsOf("resolveCommentAnchor").some((c) => readsMember(c.args[0], "text")), `the original quote is resolved against the flushed text (resolveCommentAnchor(<snapshot>.text, …)) — ${step.where}`).toBe(true);
  });

  it("puts the marker pair in through the core helper, only where writing is allowed", () => {
    // The core helper asserts the marker id and the bounds; rebuilding the
    // slices here would be a second, weaker copy of a rule that already exists.
    const step = submit();
    expect(step.calls("insertAnchorMarkers"), `markers go through the core's insertAnchorMarkers — ${step.where}`).toBe(true);
    // ...and never around a widget target (cell, picture, diagram): the pair
    // wrapped the table's whole source and broke it (finding 2026-09-03). The
    // gate reads the capability the shared helper answered and the target kind.
    const caps = statesFedBy(screen(), "noteWorkspaceCapabilities");
    expect(caps.length, `the screen keeps what noteWorkspaceCapabilities answers in state — ${screen().where}`).toBeGreaterThan(0);
    // Every marker call runs only under the capability, and never where the parked target is a widget (`!….display`).
    for (const call of step.callsOf("insertAnchorMarkers")) {
      const conditions = screen().conditionsOf(call);
      expect(conditions.some((c) => c.holds && caps.some((cap) => screen().dependsOn(c.test.roots[0].node, cap))), `a read-only workspace is never written to: insertAnchorMarkers runs under the capability — ${call.where}`).toBe(true);
      const widgetExcluded = conditions.some((c) => {
        // `!x.display` as a condition that does not hold, or as an operand of a held `&&`.
        const t = c.test.roots[0].node;
        if (!c.holds && readsMember(t, "display")) return true;
        const operands: ts.Node[] = [];
        const flat = (n: ts.Node): void => {
          if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
            flat(n.left);
            flat(n.right);
          } else operands.push(n);
        };
        if (c.holds) flat(t);
        return operands.some((o) => ts.isPrefixUnaryExpression(o) && o.operator === ts.SyntaxKind.ExclamationToken && readsMember(o.operand, "display"));
      });
      expect(widgetExcluded, `a widget target (….display) is never wrapped in markers — ${call.where}`).toBe(true);
    }
  });
});

/**
 * A tap on a tinted passage names its card (finding 2026-09-03).
 *
 * The shared session already called `onAnchorActivate` for a comment tint, a
 * proposal's struck passage and the inline pill - and the phone never set it,
 * so every tap did nothing while the desktop selected the card. The pill's
 * accept and decline hung on the same two unset deps. Source assertions for
 * the same reason as above: the fault lives in the call sites.
 */
describe("a tap names its card on the phone", () => {
  const deps = () => objectsWith(M("EditorHost.tsx", true), "onOpenPath")[0];
  const screen = () => M("screens/NoteScreen.tsx", true);
  const sheet = () => M("components/CommentsSheet.tsx", true);
  const sheetOpeners = () => screen().gatesOf("CommentsSheet").map((g) => g.setter);
  /** The state the sheet is told its active card from. */
  const activeSetters = () => {
    const values = attr(screen(), "CommentsSheet", "activeCommentId").map((a) => String(valueOf(a.roots[0].node)));
    return statePairs(screen()).filter((p) => values.includes(p.value)).map((p) => p.setter);
  };

  it("hands the tapped comment id from the session to the screen", () => {
    // The deps forward the id to the host's prop…
    const forward = member(deps(), "onAnchorActivate");
    const fn = forward.roots[0].node;
    const param = (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && fn.parameters.length === 1 ? fn.parameters[0].name : undefined;
    expect(!!param, `the deps' onAnchorActivate takes the tapped comment id — ${forward.where}`).toBe(true);
    expect(forward.callsOf("onAnchorActivate").some((c) => same(c.args[0], param!)), `the deps hand the tapped id on to the host's onAnchorActivate — ${forward.where}`).toBe(true);
    // …and the screen marks that card and opens the sheet.
    const handlers = attr(screen(), "EditorHost", "onAnchorActivate");
    expect(handlers.length, `the screen hands EditorHost an onAnchorActivate — ${screen().where}`).toBeGreaterThan(0);
    expect(activeSetters().length, `the sheet is told its active card from a state of the screen — ${screen().where}`).toBeGreaterThan(0);
    for (const h of handlers) {
      expect(activeSetters().some((s) => h.calls(s)), `a tap marks that card (the state handed as activeCommentId) — ${h.where}`).toBe(true);
      expect(sheetOpeners().some((s) => h.calls(s, "true")), `a tap opens the comments sheet — ${h.where}`).toBe(true);
    }
  });

  it("arms the inline pill's accept and decline on the same handlers the sheet uses, gated like the sheet", () => {
    // The deps pass each handler on only where the host was given one.
    for (const name of ["onSuggestionApply", "onSuggestionDecline"]) {
      const m = member(deps(), name);
      const value = m.roots[0].node;
      expect(ts.isConditionalExpression(value) && same(value.condition, name) && isUndefined(value.whenFalse), `the deps pass ${name} on only where the host was given one (${name} ? … : undefined) — ${m.where}`).toBe(true);
    }
    // The screen gates them on what this device may do, and runs the shared step with the outcome.
    const caps = statesFedBy(screen(), "noteWorkspaceCapabilities");
    for (const [name, outcome] of [["onSuggestionApply", "applied"], ["onSuggestionDecline", "declined"]] as const) {
      const handlers = attr(screen(), "EditorHost", name);
      expect(handlers.length, `the screen hands EditorHost ${name} — ${screen().where}`).toBeGreaterThan(0);
      for (const h of handlers) {
        const value = h.roots[0].node;
        expect(ts.isConditionalExpression(value), `${name} is gated (… ? … : undefined) — ${h.where}`).toBe(true);
        const cond = value as ts.ConditionalExpression;
        expect(caps.some((cap) => screen().dependsOn(cond.condition, cap)), `${name} is gated on what this device may do (noteWorkspaceCapabilities) — ${h.where}`).toBe(true);
        expect(isUndefined(cond.whenFalse), `${name} is undefined where the device may not — ${h.where}`).toBe(true);
        // The step it runs with the outcome is the one the comments sheet's own
        // accept/decline runs — the same local function, whatever it is called.
        const sheetAttr = outcome === "applied" ? "onApplySuggestion" : "onDeclineSuggestion";
        const sheetSteps = new Set(
          screen()
            .elementsWith({ [sheetAttr]: true })
            .flatMap((e) => facts(e, e.attr(sheetAttr)!.initializer!).callsOf(/./).filter((c) => c.argsMatch(undefined, outcome)).map((c) => c.callee)),
        );
        expect(sheetSteps.size, `the sheet's ${sheetAttr} runs a step with "${outcome}" — ${screen().where}`).toBeGreaterThan(0);
        const inline = facts(h.roots[0], cond.whenTrue).callsOf(/./).filter((c) => c.argsMatch(undefined, outcome)).map((c) => c.callee);
        expect(inline.some((callee) => sheetSteps.has(callee)), `${name} runs the step the sheet's ${sheetAttr} runs, with "${outcome}" — ${h.where}`).toBe(true);
      }
    }
    // Accept writes, so it is gated on writing; the comment capability alone does not do.
    const apply = attr(screen(), "EditorHost", "onSuggestionApply").map((h) => (h.roots[0].node as ts.ConditionalExpression).condition);
    const asksWrite = (n: ts.Node): boolean =>
      facts(attr(screen(), "EditorHost", "onSuggestionApply")[0].roots[0], n).mentions("content.write") ||
      (ts.isIdentifier(n) && screen().declarations().some((d) => d.name === n.text && d.init.mentions("content.write")));
    expect(apply.length, `the screen gates onSuggestionApply — ${screen().where}`).toBeGreaterThan(0);
    expect(apply.every(asksWrite), `accepting a proposal writes, so it is gated on content.write — ${screen().where}`).toBe(true);
  });

  it("opens the sheet on the card's tab, scrolled to it and marked", () => {
    expect(activeSetters().length, `the screen tells the sheet its active card — ${screen().where}`).toBeGreaterThan(0);
    // The tab follows the kind of the active thread.
    const tabFollows = sheet().conditionals().some((c) => c.test.uses("suggestion") && c.then.saysExactly("suggestions") && !!c.else?.saysExactly("comments"));
    expect(tabFollows, `the sheet's tab follows the active thread's kind (suggestion ? "suggestions" : "comments") — ${sheet().where}`).toBe(true);
    const nearest = sheet().callsOf("scrollIntoView").some((c) => !!c.args[0] && ts.isObjectLiteralExpression(c.args[0]) && facts(c, c.args[0]).propertiesOf("block").some((p) => literalOf(p.value) === "nearest"));
    expect(nearest, `the sheet scrolls the active card into view (block: "nearest") — ${sheet().where}`).toBe(true);
    // The active card is marked.
    const marked = sheet().conditionals().some((c) => c.test.uses("activeCommentId") && c.test.uses("commentId") && c.then.mentions("is-active"));
    expect(marked, `the active card is marked is-active — ${sheet().where}`).toBe(true);
  });
});

/**
 * The two ways from a database into a remark (finding 2026-09-04), the phone's
 * half: the dot opens the entry on its thread, the cell sheet starts one on
 * that property. Same shared jump as the desktop; the note screen answers it.
 */
describe("a database opens and starts property comments on the phone", () => {
  const base = () => M("screens/base/BaseScreen.tsx", true);
  const cellSheet = () => M("screens/base/CellEditSheet.tsx", true);
  const screen = () => M("screens/NoteScreen.tsx", true);
  /** The local step that parks a jump to a property's thread (found by the shared calls it makes). */
  const opener = () => {
    // The innermost: the component around it calls both too.
    const found = innermost(base().declarations().filter((d) => d.init.calls("findPropertyCommentThread") && d.init.calls("requestCommentJump")), (d) => d.init.roots[0].node);
    expect(found.length, "a local step parks a jump to a property's thread (findPropertyCommentThread, requestCommentJump) — apps/mobile/src/screens/base/BaseScreen.tsx").toBeGreaterThan(0);
    return found[0];
  };

  it("makes the dot a button that parks the thread it stands for", () => {
    const { init: step, name, at: stepAt } = opener();
    // The thread for this property, or — without one — the property itself.
    const jumps = step.callsOf("requestCommentJump").filter((c) => c.args[0] && ts.isConditionalExpression(c.args[0]));
    expect(jumps.length, `the step jumps to the thread or, without one, to the property (requestCommentJump(… ? … : …)) — ${stepAt.where}`).toBeGreaterThan(0);
    const cond = jumps[0].args[0] as ts.ConditionalExpression;
    expect(facts(jumps[0], cond.whenTrue).property("commentId"), `with a thread the jump names it (commentId) — ${jumps[0].where}`).toBe(true);
    expect(facts(jumps[0], cond.whenFalse).property("property"), `without one the jump names the property — ${jumps[0].where}`).toBe(true);
    // The dot is a press that does not reach the row and runs that step.
    const dots = base().elementsWith({ onClick: true }).filter((e) => {
      const init = e.attr("onClick")!.initializer;
      const handler = init ? facts(e, ts.isJsxExpression(init) && init.expression ? init.expression : init) : undefined;
      return !!handler && handler.calls("stopPropagation") && handler.calls(name);
    });
    expect(dots.length, `the dot is a press that stops at itself (stopPropagation) and runs ${name} — ${base().where}`).toBeGreaterThan(0);
  });

  it("offers the remark in the cell sheet, and only where this device may write one", () => {
    // The shared answer is kept in state…
    const pairs = statePairs(base());
    const fed = thensOf(base(), "canCommentOnNote");
    const may = pairs.filter((p) => fed.some((c) => same(c.args[0], p.setter) || c.inside().calls(p.setter))).map((p) => p.value);
    expect(may.length, `the screen keeps what canCommentOnNote answers in state — ${base().where}`).toBeGreaterThan(0);
    // …and the sheet gets the remark only while it says yes; the remark starts a jump to that property.
    const offers = attr(base(), "CellEditSheet", "onCommentProperty");
    expect(offers.length, `the screen hands CellEditSheet an onCommentProperty — ${base().where}`).toBeGreaterThan(0);
    const composers = base().declarations().filter((d) => d.init.callsOf("requestCommentJump").some((c) => c.args[0] && ts.isObjectLiteralExpression(c.args[0]) && facts(c, c.args[0]).property("property"))).map((d) => d.name);
    for (const o of offers) {
      const v = o.roots[0].node;
      expect(ts.isConditionalExpression(v) && may.some((m) => same(v.condition, m)) && isUndefined(v.whenFalse), `the remark is offered only while canCommentOnNote says yes (… ? … : undefined) — ${o.where}`).toBe(true);
      expect(composers.some((c) => facts(o.roots[0], (v as ts.ConditionalExpression).whenTrue).calls(c)), `the remark starts a jump to that property (requestCommentJump({ property })) — ${o.where}`).toBe(true);
    }
    // The label is the shared key, however the sheet calls its translate function.
    const labels = cellSheet().translations("comments.commentOnProperty");
    const entry = cellSheet().element({ "data-testid": "base-comment-property" });
    expect(labels.some((l) => entry.node.pos <= l.node.pos && l.node.end <= entry.node.end), `the cell sheet's remark entry is labelled comments.commentOnProperty — ${entry.where}`).toBe(true);
  });

  it("lands the note screen on the named card, or on the composer for the named property", () => {
    const s = screen();
    const jumps = s.bindings("takeCommentJump");
    expect(jumps.length, `the note screen takes the parked jump (takeCommentJump) — ${s.where}`).toBeGreaterThan(0);
    const [jump] = jumps;
    const activeValues = attr(s, "CommentsSheet", "activeCommentId").map((a) => String(valueOf(a.roots[0].node)));
    const activeSetters = statePairs(s).filter((p) => activeValues.includes(p.value)).map((p) => p.setter);
    /** Whether a test is the jump's member (`jump.x`, `jump?.x`, `jump["x"]`). */
    const isJumpMember = (t: Facts, name: string) => { const n = t.roots[0].node; return readsMember(n, name) && same((n as ts.PropertyAccessExpression).expression, jump); };
    // The named card becomes the active one…
    const byCard = s.conditionals().filter((c) => isJumpMember(c.test, "commentId") && activeSetters.some((set) => c.then.calls(set)));
    expect(byCard.length, `a jump to a card makes it the active one (${jump}.commentId) — ${s.where}`).toBeGreaterThan(0);
    // …otherwise the named property is parked…
    const byProperty = s.conditionals().filter((c) => isJumpMember(c.test, "property"));
    const parked = statePairs(s).filter((p) => byProperty.some((c) => c.then.callsOf(p.setter).some((call) => same(call.args[0], c.test.roots[0].node))));
    expect(parked.length, `a jump to a property parks it in state (${jump}.property) — ${s.where}`).toBeGreaterThan(0);
    // …and taken up once the note's text is there: the step returns while the
    // property or the document is missing, then starts the remark on it.
    const value = parked[0].value;
    const waits = s.conditionals().some((c) => c.test.uses(value) && comparesWithNull(c.test.roots[0].node) && (c.then.roots.length > 0 && exits(c.then.roots[0].node)));
    expect(waits, `the parked property waits for the note's text (returns while it or the document is null) — ${s.where}`).toBe(true);
    expect(s.callsOf(/./).some((c) => c.args.length === 1 && same(c.args[0], value) && s.declarations().some((d) => d.name === c.callee)), `a local step starts the remark on the parked property — ${s.where}`).toBe(true);
  });

  it("asks the shared helper what this device may do, instead of a second copy", () => {
    expect(screen().calls("noteWorkspaceCapabilities"), `the note screen asks the shared noteWorkspaceCapabilities — ${screen().where}`).toBe(true);
    expect(screen().callsOf("effectiveWorkspaceCapabilities").map((c) => c.where), "the note screen computes no second copy of the capabilities (effectiveWorkspaceCapabilities)").toEqual([]);
  });
});

/**
 * One store per vault (Nachschaerfung, N0).
 *
 * The phone's comment service used to re-implement the bundle logic the
 * desktop had - the mode fork, the read, the record a post writes - and the
 * two drifted in wording while meaning the same. Now both shells hand a few
 * device facts to the core's `BundleCommentStore`; what this pins is that the
 * service stays that thin, so the next branch lands in the core, not here.
 */
describe("the phone's comment service is a thin shell over the core store", () => {
  const service = () => M("services/mobileComments.ts", true);

  it("builds the core store instead of reading the bundle itself", () => {
    expect(service().calls("BundleCommentStore"), `the service builds the core's BundleCommentStore — ${service().where}`).toBe(true);
    for (const name of ["readLocalComments", "localCommentsForPath", "localCommentsByPath", "appendLocalComment"]) expect(service().usesOf(name).map((u) => u.where), `the service reads no bundle itself (${name})`).toEqual([]);
  });

  it("never forks on the workspace status - the store decides its mode", () => {
    expect(service().usesOf("workspaceSecurityStatus").map((u) => u.where), "the service never reads the workspace status: the store decides its mode").toEqual([]);
    const forks = service().stringsWhere(/^locked$/).filter((s) => {
      const b = s.node.parent;
      if (!ts.isBinaryExpression(b) || ![ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(b.operatorToken.kind)) return false;
      return readsMember(b.left === s.node ? b.right : b.left, "kind");
    });
    expect(forks.map((f) => `${f.where}: compares ….kind with "locked"`), "the service never forks on a locked workspace: the store decides its mode").toEqual([]);
  });

  it("signs with the reviewer name the phone already carries", () => {
    const signs = service().propertiesOf("authorName").some((p) => facts(p, p.value).callsOf("getMobileSettings").some((c) => readsMember(c.node.parent, "verifierName")));
    expect(signs, `the store signs with the reviewer name the phone carries (getMobileSettings().verifierName) — ${service().where}`).toBe(true);
  });
});

/**
 * A renamed note keeps its remarks (Nachschaerfung, N1).
 *
 * The open store addresses a note by path, so before N1 a rename orphaned
 * every remark on it - silently. The rename paths report themselves through
 * `plainva-file-ops`; what has to hold is that somebody listens and hands the
 * moves to the store, and that the shell mounts that listener.
 */
describe("a rename reaches the comment store on the phone", () => {
  it("listens to the file operations and records the moves", () => {
    const hook = M("hooks/useCommentMoves.ts", true);
    expect(hook.calls("addEventListener", "plainva-file-ops"), `the hook listens to plainva-file-ops — ${hook.where}`).toBe(true);
    const onStore = hook.callsOf("recordMoves").some((c) => { const t = c.target; return (ts.isPropertyAccessExpression(t) || ts.isElementAccessExpression(t)) && ts.isCallExpression(t.expression) && facts(c, t.expression).callsOf("mobileCommentStore").some((m) => m.node === t.expression); });
    expect(onStore, `the moves are recorded on the vault's comment store (mobileCommentStore(…).recordMoves) — ${hook.where}`).toBe(true);
    // A failed marker leaves the rename standing and says so.
    expect(hook.mentions("commentMoveFailed"), `a failed move says so (commentMoveFailed) — ${hook.where}`).toBe(true);
  });

  it("is mounted by the shell", () => {
    // Through the one comment-shell hook: App.tsx is at its structure budget.
    expect(M("hooks/useCommentShell.ts", true).calls("useCommentMoves"), "the comment-shell hook mounts useCommentMoves — apps/mobile/src/hooks/useCommentShell.ts").toBe(true);
    expect(M("App.tsx", true).calls("useCommentShell"), "the shell mounts useCommentShell — apps/mobile/src/App.tsx").toBe(true);
  });
});

/** The event that tells every open note to read its remarks again, for every note. */
const announcesAll = (f: Facts) =>
  f.callsOf("CustomEvent").some((c) => {
    const detail = c.args[1] && ts.isObjectLiteralExpression(c.args[1]) ? facts(c, c.args[1]).propertiesOf("detail")[0] : undefined;
    return c.argsMatch("plainva-workspace-comments-changed") && !!detail && ts.isObjectLiteralExpression(detail.value) && facts(c, detail.value).propertiesOf("path").some((p) => literalOf(p.value) === "*");
  });

describe("one comment file per device on the phone (N2)", () => {
  it("hands the sideband step this device's id and a way to report unreadable files", () => {
    const sync = M("services/mobileSettingsSync.ts", true);
    const steps = sync.callsOf("CommentsSyncStep").filter((c) => c.args[0] && ts.isObjectLiteralExpression(c.args[0])).map((c) => ({ call: c, options: facts(c, c.args[0]) }));
    expect(steps.length, `the sideband builds a CommentsSyncStep with its options — ${sync.where}`).toBeGreaterThan(0);
    // This device's id comes from the one store of it: what `mobileSyncDeviceId`
    // (the module's export, the id the comment store signs with) reads.
    const idSources = new Set(["mobileSyncDeviceId", ...fnNamed(sync, "mobileSyncDeviceId").callsOf(/./).map((c) => c.callee)]);
    const fromDeviceStore = (n: ts.Node) => {
      let e = n;
      while (ts.isAwaitExpression(e) || ts.isParenthesizedExpression(e)) e = e.expression;
      return ts.isCallExpression(e) && idSources.has(String(valueOf(e.expression)));
    };
    for (const { call, options } of steps) {
      const id = member(options, "deviceId").roots[0].node;
      // Directly from the store, or a parameter of the enclosing function whose every caller fills it from there.
      let ok = fromDeviceStore(id);
      if (!ok && ts.isIdentifier(id)) {
        let fn: ts.Node | undefined = call.node.parent;
        while (fn && !(ts.isFunctionDeclaration(fn) && fn.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === id.text))) fn = fn.parent;
        if (fn && ts.isFunctionDeclaration(fn) && fn.name) {
          const at = fn.parameters.findIndex((p) => ts.isIdentifier(p.name) && p.name.text === id.text);
          const callers = sync.callsOf(fn.name.text);
          ok = callers.length > 0 && callers.every((c) => !!c.args[at] && fromDeviceStore(c.args[at]));
        }
      }
      expect(ok, `the comments step gets this device's id (from mobileSyncDeviceId's store, directly or through every caller) — ${call.where}`).toBe(true);
      expect(options.property("onFaults"), `the comments step gets a way to report unreadable files (onFaults) — ${call.where}`).toBe(true);
    }
    expect(announcesAll(sync), `the sideband tells every open note to read its remarks again (plainva-workspace-comments-changed, path "*") — ${sync.where}`).toBe(true);
  });

  it("re-reads on return to the foreground - the phone's moment to notice a foreign file", () => {
    const foreground = fnNamed(M("services/appLifecycle.ts", true), "onAppForeground");
    expect(announcesAll(foreground), `returning to the foreground tells every note to read its remarks again — ${foreground.where}`).toBe(true);
    // The note screen answers its own path and the "every note" path alike.
    const screen = M("screens/NoteScreen.tsx", true);
    const listeners = screen.callsOf("addEventListener").filter((c) => c.argsMatch("plainva-workspace-comments-changed"));
    expect(listeners.length, `the note screen listens to plainva-workspace-comments-changed — ${screen.where}`).toBeGreaterThan(0);
    /** `x === path || x === "*"` in either order: the same changed path compared with the note's path and with "*". */
    const answersBoth = (n: ts.Node) => {
      if (!ts.isBinaryExpression(n) || n.operatorToken.kind !== ts.SyntaxKind.BarBarToken) return false;
      const sides = [n.left, n.right].map((side) => {
        if (!ts.isBinaryExpression(side) || side.operatorToken.kind !== ts.SyntaxKind.EqualsEqualsEqualsToken) return undefined;
        const star = literalOf(side.right) === "*" ? side.left : literalOf(side.left) === "*" ? side.right : undefined;
        const path = same(side.right, "path") ? side.left : same(side.left, "path") ? side.right : undefined;
        return star ? { kind: "star", other: star } : path ? { kind: "path", other: path } : undefined;
      });
      return !!sides[0] && !!sides[1] && sides[0].kind !== sides[1].kind && same(sides[0].other, sides[1].other);
    };
    const answers = listeners.some((l) => l.inside().conditionals().some((c) => answersBoth(c.test.roots[0].node))) || screen.conditionals().some((c) => answersBoth(c.test.roots[0].node));
    expect(answers, `the note screen answers its own path and the "every note" path alike (x === path || x === "*") — ${listeners[0].where}`).toBe(true);
  });
});

describe("locked and unreadable are said, not hidden, on the phone (N3)", () => {
  it("reads the store state on the note screen and hands the sheet its locked state", () => {
    const screen = M("screens/NoteScreen.tsx", true);
    expect(screen.calls("mobileCommentStoreState"), `the note screen reads the comment store's state — ${screen.where}`).toBe(true);
    const locked = statesFedBy(screen, "mobileCommentStoreState");
    expect(locked.length, `the note screen keeps the store's state (mobileCommentStoreState(…).then) — ${screen.where}`).toBeGreaterThan(0);
    // The sheet is told it is locked, with a way to unlock and whether a workspace outbox waits.
    const told = attr(screen, "CommentsSheet", "locked").filter((a) => {
      const v = a.roots[0].node;
      if (!ts.isConditionalExpression(v) || !locked.some((l) => same(v.condition, l)) || !isUndefined(v.whenFalse)) return false;
      const obj = facts(a.roots[0], v.whenTrue);
      // A way to unlock (a function, never a constant) and the outbox state (a value, never a constant).
      const unlock = obj.propertiesOf("onUnlock");
      const workspace = obj.propertiesOf("workspace");
      const notConstant = (p: { value: ts.Node }) => literalOf(p.value) === undefined && !(ts.isIdentifier(p.value) && p.value.text === "undefined");
      return unlock.length > 0 && unlock.every(notConstant) && workspace.length > 0 && workspace.every(notConstant);
    });
    expect(told.length, `the sheet is told it is locked ({ onUnlock, workspace } or undefined) — ${screen.where}`).toBeGreaterThan(0);
    // The suggest verb stays and leads to the sheet, not into the mode: under
    // the locked state it opens the sheet and leaves.
    const openers = screen.gatesOf("CommentsSheet").map((g) => g.setter);
    const leads = screen.conditionals().some((c) => locked.some((l) => same(c.test.roots[0].node, l)) && openers.some((o) => c.then.calls(o, "true")) && (c.then.roots.length > 0 && exits(c.then.roots[0].node)));
    expect(leads, `while locked, the suggest verb opens the comments sheet and returns — ${screen.where}`).toBe(true);
    const overview = M("screens/CommentsScreen.tsx", true);
    expect(overview.calls("mobileCommentStoreState"), `the overview reads the comment store's state — ${overview.where}`).toBe(true);
    expect(overview.calls("CustomEvent", "m-comments-unlock"), `the overview leads to the unlock route (m-comments-unlock) — ${overview.where}`).toBe(true);
  });

  it("registers the unlock route and reports unreadable files once", () => {
    const shell = M("hooks/useCommentShell.ts", true);
    expect(shell.calls("addEventListener", "m-comments-unlock"), `the comment shell registers the unlock route (m-comments-unlock) — ${shell.where}`).toBe(true);
    // Both actual navigation outcomes are exercised in useCommentShell.test.tsx.
    expect(shell.calls("useCommentFaults"), `the comment shell mounts useCommentFaults — ${shell.where}`).toBe(true);
    const faults = M("hooks/useCommentFaults.ts", true);
    expect(faults.calls("addEventListener", "plainva-comment-faults"), `unreadable files are listened for (plainva-comment-faults) — ${faults.where}`).toBe(true);
    expect(faults.calls("shareVaultText"), `the fault report can be shared (shareVaultText) — ${faults.where}`).toBe(true);
  });
});

// Confirmed adoption, further typing and navigation are executed against the
// original capture callback in services/saveRecovery.test.ts.

describe("the name a remark is signed with, on the phone (finding 2026-09-09)", () => {
  const service = () => M("services/mobileComments.ts", true);

  it("is asked for once, in the post funnel, for remarks and proposals only", () => {
    const post = fnNamed(service(), "postMobileComment");
    // The input is copied before anything awaits…
    const params = (post.roots[0].node as ts.FunctionDeclaration).parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : ""));
    const copies = post.bindings("structuredClone").filter((name) => post.declarations().some((d) => d.name === name && d.init.callsOf("structuredClone").some((c) => same(c.args[0], params[1]))));
    expect(copies.length, `the post funnel copies its input before anything awaits (structuredClone(<input>)) — ${post.where}`).toBeGreaterThan(0);
    // …and the name is asked for only when the copy is signed by a person — the
    // desktop's rule, from the core: a named author's record never asks for the
    // person's name (finding 2026-10-07).
    const asks = (f: Facts, signed: (c: { test: Facts }) => boolean) =>
      f.conditionals().some((c) => signed(c) && c.then.calls("ensureMobileCommentAuthorName"));
    expect(asks(post, (c) => c.test.callsOf("commentSignedByPerson").some((x) => copies.some((copy) => same(x.args[0], copy)))), `the name is asked only when the copy is signed by a person (commentSignedByPerson(<copy>)) — ${post.where}`).toBe(true);
    const operations = M("services/commentOperations.ts", true);
    expect(asks(operations, (c) => c.test.uses("commentSignedByPerson")), `the operations ask for the name only for a person's record (commentSignedByPerson) — ${operations.where}`).toBe(true);
    // No hand-rolled "is this a remark" test next to the shared one.
    const handRolled = [service(), operations].flatMap((f) => f.conditionals().filter((c) => c.test.uses("resolvedCommentId") && c.test.uses("retractsCommentId") && c.test.uses("body")));
    expect(handRolled.map((c) => c.at.where), "no hand-rolled 'is this a remark' test next to the shared commentSignedByPerson").toEqual([]);
    // Once per vault, and kept as the setting once answered.
    const ask = fnNamed(service(), "ensureMobileCommentAuthorName");
    expect(ask.callsOf("add").some((c) => readsMember(c.args[0], "vaultId")), `the name is asked once per vault (….add(<vault>.vaultId)) — ${ask.where}`).toBe(true);
    const keeps = ask.callsOf("updateMobileSettings").some((c) => c.args[0] && ts.isObjectLiteralExpression(c.args[0]) && facts(c, c.args[0]).propertiesOf("verifierName").some((p) => facts(p, p.value).callsOf("trim").some((t) => t.node === p.value)));
    expect(keeps, `the answer is kept as the setting, trimmed (updateMobileSettings({ verifierName: ….trim() })) — ${ask.where}`).toBe(true);
  });

  it("falls back to the phone's own label, never to nothing", () => {
    // `getMobileSettings().verifierName.trim() || commentDeviceFallbackName(…)`: the trimmed name, else the device's label.
    const isTrimmedName = (n: ts.Node) =>
      ts.isCallExpression(n) && readsMember(n.expression, "trim") && readsMember((n.expression as ts.PropertyAccessExpression).expression, "verifierName") &&
      service().callsOf("getMobileSettings").some((g) => g.node === ((n.expression as ts.PropertyAccessExpression).expression as ts.PropertyAccessExpression).expression);
    // The label is what runs where the trimmed name is EMPTY (the else side of `||`), never where it is set.
    const fallback = service().conditionals().some((c) => isTrimmedName(c.test.roots[0].node) && !!c.else?.calls("commentDeviceFallbackName") && !c.then.calls("commentDeviceFallbackName"));
    expect(fallback, `an empty name falls back to the phone's own label (… .verifierName.trim() || commentDeviceFallbackName(…)) — ${service().where}`).toBe(true);
  });
});
