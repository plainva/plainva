import ts from "typescript";
import { describe, expect, it } from "vitest";
import { code, Facts } from "../../desktop/src/test-sourceFacts";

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

/** A function of a file by its declared name: `function f`, or `const f = …`. */
function fnNamed(f: Facts, name: string): Facts {
  for (const root of f.roots) {
    let hit: ts.Node | undefined;
    const visit = (n: ts.Node) => {
      if (!hit && ts.isFunctionDeclaration(n) && n.name?.text === name && n.body) hit = n;
      ts.forEachChild(n, visit);
    };
    visit(root.node);
    if (hit) return facts(root, hit);
  }
  const d = f.declarations().find((x) => x.name === name);
  expect(d, `${name} is missing`).toBeTruthy();
  return d!.init;
}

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
  const thens = f.callsOf("then").filter((c) => {
    const recv = (c.node.expression as ts.PropertyAccessExpression).expression;
    return ts.isCallExpression(recv) && recv.expression.getText() === shared;
  });
  return pairs.filter((p) => thens.some((t) => t.inside().calls(p.setter))).map((p) => p.value);
}

/** The object literal(s) a member stands in (e.g. the session's deps, by one of their keys). */
function objectsWith(f: Facts, member: string): Facts[] {
  return f.propertiesOf(member).filter((p) => ts.isObjectLiteralExpression(p.node.parent)).map((p) => facts(p, p.node.parent));
}

/** The value of an object member, as facts. */
function member(obj: Facts, name: string): Facts {
  const p = obj.propertiesOf(name).find((x) => x.node.parent === obj.roots[0].node);
  expect(p, `${name} is missing`).toBeTruthy();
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
    expect(found.length, "the host's session deps are missing").toBeGreaterThan(0);
    return found[0];
  };

  it("tells the shared session that anchors are on", () => {
    // A missing getter reads as "off" — this is what left the bubble inert.
    expect(deps().property("commentAnchorsEnabled"), "the deps must carry commentAnchorsEnabled").toBe(true);
  });

  it("gates that on the capability AND the per-vault setting", () => {
    // Hard-coding it would offer the affordance in a read-only workspace and
    // to anyone who switched anchors off — the desktop gates both as well.
    const value = member(deps(), "commentAnchorsEnabled");
    expect(value.text, "commentAnchorsEnabled must not be hard-coded").not.toMatch(/^\(\) => true$/);
    expect(value.uses("canComment"), "the capability must gate it").toBe(true);
    expect(value.uses("commentAnchors"), "the per-vault setting must gate it").toBe(true);
  });

  it("passes the tapped range on instead of dropping it", () => {
    // Without this the bubble appears and does nothing at all.
    expect(member(deps(), "onCommentAnchorRequest").calls("onCommentAnchorRequest"), "the deps must hand the request on").toBe(true);
  });

  it("re-applies the frames when a session is built, not only when they change", () => {
    // Switching notes remounts the host with a fresh, blank session while the
    // resolved list stays identical — an effect keyed on the list never fires,
    // and every marking silently disappears. So the step that builds a session
    // hands the new session its frames.
    const host = M("EditorHost.tsx", true);
    const builders = host.functionsWhere((f) => f.calls("createEditorSession"));
    expect(builders.length).toBeGreaterThan(0);
    const innermost = builders[builders.length - 1];
    const sessions = innermost.bindings("createEditorSession");
    expect(sessions.some((s) => innermost.calls(`${s}.setAnchorHighlights`)), "a fresh session must be given the frames it missed").toBe(true);
  });
});

describe("the screen turns a tapped range into an anchor", () => {
  const screen = () => M("screens/NoteScreen.tsx", true);
  /** Setters of the state that opens the comments sheet. */
  const sheetOpeners = () => screen().gatesOf("CommentsSheet").map((g) => g.setter);
  /** The comment step: the local step that builds an anchor and posts. */
  const submit = () => {
    const found = screen().declarations().filter((d) => d.init.calls("insertAnchorMarkers") && d.init.calls("buildCommentAnchor"));
    expect(found.length, "the comment step is missing").toBeGreaterThan(0);
    return found[0].init;
  };

  it("parks the payload instead of discarding it", () => {
    const handlers = attr(screen(), "EditorHost", "onCommentAnchorRequest");
    expect(handlers.length).toBeGreaterThan(0);
    const otherSetters = statePairs(screen()).map((p) => p.setter).filter((s) => !sheetOpeners().includes(s));
    for (const h of handlers) {
      // The range is kept in state until the comment is written…
      expect(otherSetters.some((s) => h.calls(s)), "the range must be kept until the comment is written").toBe(true);
      // …and the sheet opens, or the parked range never becomes a comment.
      expect(sheetOpeners().some((s) => h.calls(s, "true")), "the sheet must open").toBe(true);
    }
  });

  it("builds the anchor at submit time, against the text as it stands", () => {
    const step = submit();
    expect(step.calls("buildCommentAnchor"), "a parked range must become an anchor").toBe(true);
    // The quote is resolved against the flushed text of the snapshot, not the text at tap time.
    expect(step.callsOf("resolveCommentAnchor").some((c) => /\.text$/.test(c.args[0]?.getText() ?? "")), "the original quote must be resolved against the flushed text").toBe(true);
  });

  it("puts the marker pair in through the core helper, only where writing is allowed", () => {
    // The core helper asserts the marker id and the bounds; rebuilding the
    // slices here would be a second, weaker copy of a rule that already exists.
    const step = submit();
    expect(step.calls("insertAnchorMarkers"), "markers must go through insertAnchorMarkers").toBe(true);
    // ...and never around a widget target (cell, picture, diagram): the pair
    // wrapped the table's whole source and broke it (finding 2026-09-03). The
    // gate reads the capability the shared helper answered and the target kind.
    const caps = statesFedBy(screen(), "noteWorkspaceCapabilities");
    expect(caps.length).toBeGreaterThan(0);
    // The gate is the innermost condition the marker call stands under.
    const around = step.conditionals().filter((c) => c.then.calls("insertAnchorMarkers"));
    const span = (c: (typeof around)[number]) => c.then.roots[0].node.end - c.then.roots[0].node.pos;
    const gated = around.filter((c) => span(c) === Math.min(...around.map(span)));
    expect(gated.length).toBeGreaterThan(0);
    for (const g of gated) {
      expect(caps.some((cap) => screen().dependsOn(g.test.roots[0].node, cap)), "a read-only workspace must not be written to").toBe(true);
      expect(g.test.text, "a widget target is never wrapped").toMatch(/!\s*\w+(\?\.|\.)display\b/);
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
    const values = attr(screen(), "CommentsSheet", "activeCommentId").map((a) => a.text);
    return statePairs(screen()).filter((p) => values.includes(p.value)).map((p) => p.setter);
  };

  it("hands the tapped comment id from the session to the screen", () => {
    // The deps forward the id to the host's prop…
    const forward = member(deps(), "onAnchorActivate");
    const fn = forward.roots[0].node as ts.ArrowFunction;
    expect(ts.isArrowFunction(fn) && fn.parameters.length === 1).toBe(true);
    expect(forward.callsOf("onAnchorActivate").some((c) => c.args[0]?.getText() === fn.parameters[0].name.getText())).toBe(true);
    // …and the screen marks that card and opens the sheet.
    const handlers = attr(screen(), "EditorHost", "onAnchorActivate");
    expect(handlers.length).toBeGreaterThan(0);
    expect(activeSetters().length, "the sheet is told its active card").toBeGreaterThan(0);
    for (const h of handlers) {
      expect(activeSetters().some((s) => h.calls(s))).toBe(true);
      expect(sheetOpeners().some((s) => h.calls(s, "true"))).toBe(true);
    }
  });

  it("arms the inline pill's accept and decline on the same handlers the sheet uses, gated like the sheet", () => {
    // The deps pass each handler on only where the host was given one.
    for (const name of ["onSuggestionApply", "onSuggestionDecline"]) {
      const value = member(deps(), name).roots[0].node;
      expect(ts.isConditionalExpression(value) && value.condition.getText() === name && value.whenFalse.getText() === "undefined", name).toBe(true);
    }
    // The screen gates them on what this device may do, and runs the shared step with the outcome.
    const caps = statesFedBy(screen(), "noteWorkspaceCapabilities");
    for (const [name, outcome] of [["onSuggestionApply", "applied"], ["onSuggestionDecline", "declined"]] as const) {
      const handlers = attr(screen(), "EditorHost", name);
      expect(handlers.length, name).toBeGreaterThan(0);
      for (const h of handlers) {
        const value = h.roots[0].node;
        expect(ts.isConditionalExpression(value), `${name} is gated`).toBe(true);
        const cond = value as ts.ConditionalExpression;
        expect(caps.some((cap) => screen().dependsOn(cond.condition, cap)), `${name} is gated on the capabilities`).toBe(true);
        expect(cond.whenFalse.getText()).toBe("undefined");
        // The step it runs with the outcome is the one the comments sheet's own
        // accept/decline runs — the same local function, whatever it is called.
        const sheetAttr = outcome === "applied" ? "onApplySuggestion" : "onDeclineSuggestion";
        const sheetSteps = new Set(
          screen()
            .elementsWith({ [sheetAttr]: true })
            .flatMap((e) => facts(e, e.attr(sheetAttr)!.initializer!).callsOf(/./).filter((c) => c.argsMatch(undefined, outcome)).map((c) => c.callee)),
        );
        expect(sheetSteps.size, `the sheet's ${sheetAttr} runs a step with "${outcome}"`).toBeGreaterThan(0);
        const inline = facts(h.roots[0], cond.whenTrue).callsOf(/./).filter((c) => c.argsMatch(undefined, outcome)).map((c) => c.callee);
        expect(inline.some((callee) => sheetSteps.has(callee)), `${name} runs the shared step`).toBe(true);
      }
    }
    // Accept writes, so it is gated on writing; the comment capability alone does not do.
    const apply = attr(screen(), "EditorHost", "onSuggestionApply").map((h) => (h.roots[0].node as ts.ConditionalExpression).condition);
    const asksWrite = (n: ts.Node): boolean =>
      facts(attr(screen(), "EditorHost", "onSuggestionApply")[0].roots[0], n).mentions("content.write") ||
      (ts.isIdentifier(n) && screen().declarations().some((d) => d.name === n.text && d.init.mentions("content.write")));
    expect(apply.length).toBeGreaterThan(0);
    expect(apply.every(asksWrite)).toBe(true);
  });

  it("opens the sheet on the card's tab, scrolled to it and marked", () => {
    expect(activeSetters().length).toBeGreaterThan(0);
    // The tab follows the kind of the active thread.
    const tabFollows = sheet().conditionals().some((c) => c.test.uses("suggestion") && c.then.saysExactly("suggestions") && !!c.else?.saysExactly("comments"));
    expect(tabFollows).toBe(true);
    expect(sheet().calls("scrollIntoView", /block: "nearest"/)).toBe(true);
    // The active card is marked.
    const marked = sheet().conditionals().some((c) => c.test.uses("activeCommentId") && c.test.uses("commentId") && c.then.mentions("is-active"));
    expect(marked).toBe(true);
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
    const found = base().declarations().filter((d) => d.init.calls("findPropertyCommentThread") && d.init.calls("requestCommentJump"));
    expect(found.length).toBeGreaterThan(0);
    return found[0];
  };

  it("makes the dot a button that parks the thread it stands for", () => {
    const step = opener().init;
    // The thread for this property, or — without one — the property itself.
    const jumps = step.callsOf("requestCommentJump").filter((c) => c.args[0] && ts.isConditionalExpression(c.args[0]));
    expect(jumps.length).toBeGreaterThan(0);
    const cond = jumps[0].args[0] as ts.ConditionalExpression;
    expect(facts(jumps[0], cond.whenTrue).property("commentId")).toBe(true);
    expect(facts(jumps[0], cond.whenFalse).property("property")).toBe(true);
    // The dot is a press that does not reach the row and runs that step.
    const dots = base().elementsWith({ onClick: (v) => /stopPropagation\(\)/.test(v) && new RegExp(`\\b${opener().name}\\(`).test(v) });
    expect(dots.length).toBeGreaterThan(0);
  });

  it("offers the remark in the cell sheet, and only where this device may write one", () => {
    // The shared answer is kept in state…
    const pairs = statePairs(base());
    const fed = base().callsOf("then").filter((c) => {
      const recv = (c.node.expression as ts.PropertyAccessExpression).expression;
      return ts.isCallExpression(recv) && recv.expression.getText() === "canCommentOnNote";
    });
    const may = pairs.filter((p) => fed.some((c) => c.args[0]?.getText() === p.setter || c.inside().calls(p.setter))).map((p) => p.value);
    expect(may.length).toBeGreaterThan(0);
    // …and the sheet gets the remark only while it says yes; the remark starts a jump to that property.
    const offers = attr(base(), "CellEditSheet", "onCommentProperty");
    expect(offers.length).toBeGreaterThan(0);
    const composers = base().declarations().filter((d) => d.init.callsOf("requestCommentJump").some((c) => c.args[0] && ts.isObjectLiteralExpression(c.args[0]) && facts(c, c.args[0]).property("property"))).map((d) => d.name);
    for (const o of offers) {
      const v = o.roots[0].node;
      expect(ts.isConditionalExpression(v) && may.includes(v.condition.getText()) && v.whenFalse.getText() === "undefined").toBe(true);
      expect(composers.some((c) => facts(o.roots[0], (v as ts.ConditionalExpression).whenTrue).calls(c))).toBe(true);
    }
    // The label is the shared key, however the sheet calls its translate function.
    const labels = cellSheet().translations("comments.commentOnProperty");
    expect(cellSheet().elementsWith({ "data-testid": "base-comment-property" }).some((e) => labels.some((l) => e.node.pos <= l.node.pos && l.node.end <= e.node.end))).toBe(true);
  });

  it("lands the note screen on the named card, or on the composer for the named property", () => {
    const s = screen();
    const jumps = s.bindings("takeCommentJump");
    expect(jumps.length).toBeGreaterThan(0);
    const [jump] = jumps;
    const activeValues = attr(s, "CommentsSheet", "activeCommentId").map((a) => a.text);
    const activeSetters = statePairs(s).filter((p) => activeValues.includes(p.value)).map((p) => p.setter);
    // The named card becomes the active one…
    const byCard = s.conditionals().filter((c) => c.test.text === `${jump}.commentId` && activeSetters.some((set) => c.then.calls(set)));
    expect(byCard.length).toBeGreaterThan(0);
    // …otherwise the named property is parked…
    const byProperty = s.conditionals().filter((c) => c.test.text === `${jump}.property`);
    const parked = statePairs(s).filter((p) => byProperty.some((c) => c.then.calls(p.setter, `${jump}.property`)));
    expect(parked.length).toBeGreaterThan(0);
    // …and taken up once the note's text is there: the step returns while the
    // property or the document is missing, then starts the remark on it.
    const value = parked[0].value;
    const waits = s.conditionals().some((c) => c.test.uses(value) && /=== null/.test(c.test.text) && c.then.text.startsWith("return"));
    expect(waits).toBe(true);
    expect(s.callsOf(/./).some((c) => c.args.length === 1 && c.args[0].getText() === value && s.declarations().some((d) => d.name === c.callee))).toBe(true);
  });

  it("asks the shared helper what this device may do, instead of a second copy", () => {
    expect(screen().calls("noteWorkspaceCapabilities")).toBe(true);
    expect(screen().calls("effectiveWorkspaceCapabilities")).toBe(false);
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
    expect(service().calls("BundleCommentStore")).toBe(true);
    for (const name of ["readLocalComments", "localCommentsForPath", "localCommentsByPath", "appendLocalComment"]) expect(service().uses(name), name).toBe(false);
  });

  it("never forks on the workspace status - the store decides its mode", () => {
    expect(service().uses("workspaceSecurityStatus")).toBe(false);
    const forks = service().stringsWhere(/^locked$/).filter((s) => ts.isBinaryExpression(s.node.parent) && /^(===|==)$/.test(s.node.parent.operatorToken.getText()) && /\.kind$/.test(s.node.parent.left.getText()));
    expect(forks.map((f) => `${f.rel}:${f.line}`)).toEqual([]);
  });

  it("signs with the reviewer name the phone already carries", () => {
    expect(service().property("authorName", (v) => /getMobileSettings\(\)\.verifierName\b/.test(v))).toBe(true);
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
    expect(hook.calls("addEventListener", "plainva-file-ops")).toBe(true);
    expect(hook.callsOf("recordMoves").some((c) => /^mobileCommentStore\(/.test(c.callee))).toBe(true);
    // A failed marker leaves the rename standing and says so.
    expect(hook.mentions("commentMoveFailed")).toBe(true);
  });

  it("is mounted by the shell", () => {
    // Through the one comment-shell hook: App.tsx is at its structure budget.
    expect(M("hooks/useCommentShell.ts", true).calls("useCommentMoves")).toBe(true);
    expect(M("App.tsx", true).calls("useCommentShell")).toBe(true);
  });
});

/** The event that tells every open note to read its remarks again, for every note. */
const announcesAll = (f: Facts) => f.calls("CustomEvent", "plainva-workspace-comments-changed", /\bpath: "\*"/);

describe("one comment file per device on the phone (N2)", () => {
  it("hands the sideband step this device's id and a way to report unreadable files", () => {
    const sync = M("services/mobileSettingsSync.ts", true);
    const steps = sync.callsOf("CommentsSyncStep").filter((c) => c.args[0] && ts.isObjectLiteralExpression(c.args[0])).map((c) => facts(c, c.args[0]));
    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      // The device's own id: a value handed in (not a fixed string).
      const id = member(step, "deviceId").roots[0].node;
      expect(ts.isStringLiteral(id) || ts.isNoSubstitutionTemplateLiteral(id)).toBe(false);
      expect(step.property("onFaults")).toBe(true);
    }
    expect(announcesAll(sync)).toBe(true);
  });

  it("re-reads on return to the foreground - the phone's moment to notice a foreign file", () => {
    expect(announcesAll(fnNamed(M("services/appLifecycle.ts", true), "onAppForeground"))).toBe(true);
    // The note screen answers its own path and the "every note" path alike.
    const screen = M("screens/NoteScreen.tsx", true);
    const listeners = screen.callsOf("addEventListener").filter((c) => c.argsMatch("plainva-workspace-comments-changed"));
    expect(listeners.length).toBeGreaterThan(0);
    const answers = screen.conditionals().some((c) => /^(\w+) === path \|\| \1 === "\*"$|^(\w+) === "\*" \|\| \2 === path$/.test(c.test.text));
    expect(answers).toBe(true);
  });
});

describe("locked and unreadable are said, not hidden, on the phone (N3)", () => {
  it("reads the store state on the note screen and hands the sheet its locked state", () => {
    const screen = M("screens/NoteScreen.tsx", true);
    expect(screen.calls("mobileCommentStoreState")).toBe(true);
    const locked = statesFedBy(screen, "mobileCommentStoreState");
    expect(locked.length).toBeGreaterThan(0);
    // The sheet is told it is locked, with a way to unlock and whether a workspace outbox waits.
    const told = attr(screen, "CommentsSheet", "locked").filter((a) => {
      const v = a.roots[0].node;
      if (!ts.isConditionalExpression(v) || !locked.includes(v.condition.getText()) || v.whenFalse.getText() !== "undefined") return false;
      const obj = facts(a.roots[0], v.whenTrue);
      return obj.property("onUnlock") && obj.property("workspace");
    });
    expect(told.length).toBeGreaterThan(0);
    // The suggest verb stays and leads to the sheet, not into the mode.
    const openers = screen.gatesOf("CommentsSheet").map((g) => g.setter);
    const leads = screen.conditionals().some((c) => locked.includes(c.test.text) && openers.some((o) => c.then.calls(o, "true")) && /\breturn\b/.test(c.then.text));
    expect(leads).toBe(true);
    const overview = M("screens/CommentsScreen.tsx", true);
    expect(overview.calls("mobileCommentStoreState")).toBe(true);
    expect(overview.calls("CustomEvent", "m-comments-unlock")).toBe(true);
  });

  it("registers the unlock route and reports unreadable files once", () => {
    const shell = M("hooks/useCommentShell.ts", true);
    expect(shell.calls("addEventListener", "m-comments-unlock")).toBe(true);
    // Both actual navigation outcomes are exercised in useCommentShell.test.tsx.
    expect(shell.calls("useCommentFaults")).toBe(true);
    const faults = M("hooks/useCommentFaults.ts", true);
    expect(faults.calls("addEventListener", "plainva-comment-faults")).toBe(true);
    expect(faults.calls("shareVaultText")).toBe(true);
  });
});

// Confirmed adoption, further typing and navigation are executed against the
// original capture callback in services/saveRecovery.test.ts.

describe("the name a remark is signed with, on the phone (finding 2026-09-09)", () => {
  const service = () => M("services/mobileComments.ts", true);

  it("is asked for once, in the post funnel, for remarks and proposals only", () => {
    const post = fnNamed(service(), "postMobileComment");
    // The input is copied before anything awaits…
    const params = (post.roots[0].node as ts.FunctionDeclaration).parameters.map((p) => p.name.getText());
    const copies = post.bindings("structuredClone").filter((name) => post.declarations().some((d) => d.name === name && d.init.callsOf("structuredClone").some((c) => c.args[0]?.getText() === params[1])));
    expect(copies.length).toBeGreaterThan(0);
    // …and the name is asked for only when the copy is signed by a person — the
    // desktop's rule, from the core: a named author's record never asks for the
    // person's name (finding 2026-10-07).
    const asks = (f: Facts, signed: (c: { test: Facts }) => boolean) =>
      f.conditionals().some((c) => signed(c) && c.then.calls("ensureMobileCommentAuthorName"));
    expect(asks(post, (c) => c.test.callsOf("commentSignedByPerson").some((x) => copies.includes(x.args[0]?.getText() ?? "")))).toBe(true);
    const operations = M("services/commentOperations.ts", true);
    expect(asks(operations, (c) => c.test.uses("commentSignedByPerson"))).toBe(true);
    // No hand-rolled "is this a remark" test next to the shared one.
    const handRolled = [service(), operations].flatMap((f) => f.conditionals().filter((c) => c.test.uses("resolvedCommentId") && c.test.uses("retractsCommentId") && c.test.uses("body")));
    expect(handRolled.map((c) => `${c.at.rel}:${c.at.line}`)).toEqual([]);
    // Once per vault, and kept as the setting once answered.
    const ask = fnNamed(service(), "ensureMobileCommentAuthorName");
    expect(ask.callsOf("add").some((c) => /\.vaultId$/.test(c.args[0]?.getText() ?? ""))).toBe(true);
    expect(ask.callsOf("updateMobileSettings").some((c) => c.args[0] && facts(c, c.args[0]).property("verifierName", (v) => /\.trim\(\)$/.test(v)))).toBe(true);
  });

  it("falls back to the phone's own label, never to nothing", () => {
    const fallback = service().conditionals().some((c) => /getMobileSettings\(\)\.verifierName\.trim\(\)$/.test(c.test.text) && c.then.calls("commentDeviceFallbackName"));
    expect(fallback).toBe(true);
  });
});
