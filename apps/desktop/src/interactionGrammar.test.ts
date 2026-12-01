import { describe, expect, it } from "vitest";
import { NEW_ITEM_ORDER, ROW_ACTION_IDS } from "@plainva/ui";
import ts from "typescript";
import { code, enclosing, Facts, parseCss, snippet } from "./test-sourceFacts";
import { sourceFile, sourceTexts } from "./test-sourceTree";

/**
 * The interaction grammar the phone got in its redesign, made binding for the
 * desktop too (Design-Runde Bedienung 2026-09-04, E2–E5).
 *
 * The phone has ~200 such assertions in `mobileLint.test.ts`; these are the
 * desktop's share, and the ones that hold BOTH shells to one definition:
 *
 * 1. One action list per row kind — a context menu, a selection bar, a sheet
 *    or a swipe reads it, never defines its own (E2).
 * 2. One "New …" catalog — the sidebar menu, the ribbon, both palettes and the
 *    phone's FAB show its entries in its order (E4).
 * 3. Every desktop list that can be empty says so through `EmptyState` (E3).
 * 4. No modal without the `Modal` primitive, no menu without `MenuSurface`,
 *    no bar with an action the row's menu does not know (E5).
 *
 * Source scans, like the phone's: the guard reads what a file DOES, so a new
 * surface that copies a pattern instead of reading the list fails here, not
 * on a device weeks later. Since stability plan R18 (S17) the questions are
 * asked of the syntax tree (`test-sourceFacts.ts`) — which function is called,
 * which element is drawn with which attribute — and of a file together with
 * its own parts, so a line break, two props in another order, a renamed local
 * or a component moved into a file of its own leave them green. What is still
 * read as text is a lint over EVERY file (a class, a role, a listener in every
 * spelling it takes), with its own test of what it sees and what it does not.
 */
const DESKTOP = "apps/desktop/src";
const MOBILE = "apps/mobile/src";
const UI = "packages/ui/src";

// Each file is read once, however many checks look at it, and the desktop's
// components come from the scan guards' shared snapshot (test-sourceTree.ts):
// three checks used to walk and read all of them again (Befunde 2026-09-24, Z2).
/** What a surface (and its own parts) does — see test-sourceFacts.ts. */
const at = (base: string, rel: string, alone = false): Facts => code(`${base}/${rel}`, { alone });
/** The object literal a member stands in, normalized — for a rule about two members of one object. */
const normalizeParent = (p: { node: ts.Node; file: ts.SourceFile }): string => p.node.parent.getText(p.file).replace(/\s+/g, " ");

/** The local functions of a surface that build their list from a shared builder (whatever they are called). */
function buildersOf(facts: Facts, shared: string): string[] {
  return facts
    .declarations()
    .filter((d) => d.init.calls(shared))
    .map((d) => d.name);
}
const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");

let surfaces: Array<{ rel: string; src: string }> | undefined;
/** Every shipped .tsx of the desktop, relative to its src, comments stripped. */
function desktopSurfaces(): Array<{ rel: string; src: string }> {
  surfaces ??= sourceTexts([DESKTOP], "shipped")
    .filter((f) => f.rel.endsWith(".tsx"))
    .map((f) => ({ rel: f.rel.slice(DESKTOP.length + 1), src: stripComments(f.text) }));
  return surfaces;
}

describe("one action list per row kind (E2)", () => {
  const consumers: Array<[string, string, string]> = [
    // row kind, desktop consumer, mobile consumer
    ["mailRowActions", "components/mail/MailView.tsx", "screens/MailListScreen.tsx"],
    ["fileRowActions", "components/FileContextMenu.tsx", "lib/useFileRowSheet.tsx"],
    ["taskRowActions", "components/tasks/TasksView.tsx", "components/useTaskRowActions.tsx"],
  ];

  it.each(consumers)("%s is what both shells read", (builder, desktop, mobile) => {
    expect(at(DESKTOP, desktop).calls(builder), desktop).toBe(true);
    expect(at(MOBILE, mobile).calls(builder), mobile).toBe(true);
  });

  it("the desktop mail bar is the list's bulk subset, not a second list", () => {
    const bars = at(DESKTOP, "components/mail/MailView.tsx").elementsOf("SelectionBar");
    expect(bars.length).toBeGreaterThan(0);
    for (const bar of bars.map((b) => b.inside())) {
      expect(bar.renders("RowActionList")).toBe(true);
      // The bar keeps the entries the list marks for it.
      expect(bar.uses("bulk")).toBe(true);
      // No hand-written button beside the list: every entry of the bar comes from it.
      expect(bar.elementsOf("Button").length).toBe(1);
    }
  });

  it("the desktop mail context menu and the task row menu read the list through the boundary", () => {
    for (const rel of ["components/mail/MailView.tsx", "components/tasks/TasksView.tsx"]) {
      expect(at(DESKTOP, rel).renders("RowActionList"), rel).toBe(true);
    }
  });

  it("the file menu renders its row section from the list, not from props one by one", () => {
    const menu = at(DESKTOP, "components/FileContextMenu.tsx");
    // The list the row's actions are built into, whatever the variable is called…
    const lists = buildersOf(menu, "fileRowActions");
    expect(lists.length, "the menu builds its row list from fileRowActions").toBeGreaterThan(0);
    // …is mapped into menu items.
    const maps = menu.callsOf("map").filter((c) => lists.some((l) => c.callee === `${l}.map`) && c.inside().renders("MenuItem"));
    expect(maps.length).toBeGreaterThan(0);
    // The place actions (new here, refresh, restore, index) may stay hand-written; a
    // ROW verb may not — none of the list's verbs is a literal MenuItem label in
    // what is returned next to the list.
    const rowSection = new Facts(maps.map((m) => ({ rel: m.rel, file: m.file, node: enclosing(m.node, ts.isReturnStatement) ?? m.node })));
    for (const key of ["common.rename", "fileTree.duplicate", "fileTree.moveTo", "fileTree.copyPath", "fileTree.versionHistory", "conflict.resolveAction", "editor.revealInTree", "fileTree.openNewTab"]) {
      expect(rowSection.translates(key), `${key} rendered by hand in FileContextMenu`).toBe(false);
    }
  });

  it("the phone's swipes are subsets of the same list", () => {
    // One swipe definition for every list of vault rows (plan Rückmeldungen
    // 2026-10-24, E8): the file list, Recent and Bookmarks all call `swipeFor`.
    const rows = at(MOBILE, "lib/useFileRowSheet.tsx");
    const lists = buildersOf(rows, "fileRowActions");
    expect(lists.length, "the hook builds its rows from fileRowActions").toBeGreaterThan(0);
    const fromList = (c: { args: readonly ts.Expression[] } | undefined, at = 0) => {
      const arg = c?.args[at];
      return !!arg && ts.isCallExpression(arg) && ts.isIdentifier(arg.expression) && lists.includes(arg.expression.text);
    };
    // A note's and a database's swipe: the `swipe` subset of that list.
    expect(
      rows.callsOf("filter").some((c) => {
        const target = (c.node.expression as ts.PropertyAccessExpression).expression;
        return ts.isCallExpression(target) && ts.isIdentifier(target.expression) && lists.includes(target.expression.text) && c.inside().uses("swipe");
      }),
    ).toBe(true);
    // A folder's: the two its sheet ends with, picked from the same list.
    expect(rows.callsOf("pickRowActions").some((c) => fromList(c) && c.argsMatch(undefined, '["rename", "delete"]') && c.args[0] && /"folder"/.test(c.text))).toBe(true);
    for (const rel of ["screens/BrowseScreen.tsx", "screens/RecentScreen.tsx", "BookmarksScreen.tsx"]) {
      const screen = at(MOBILE, rel);
      // No swipe written into the row by hand.
      expect(screen.elementsOf("SwipeRow").filter((e) => e.has("actions", /^\[/)).map((e) => `${e.rel}:${e.line}`), rel).toEqual([]);
      // The hook's `swipeFor`, whatever the screen calls it locally.
      expect(screen.fieldCalls("useFileRowSheet", "swipeFor").length > 0 || screen.calls("swipeFor"), rel).toBe(true);
    }
    // Every task list of the phone reads the one task-row hook (E1).
    const tasks = at(MOBILE, "components/useTaskRowActions.tsx");
    expect(tasks.callsOf("map").some((c) => /^taskRowActions\(/.test(c.callee))).toBe(true);
  });

  it("the id catalog is complete: every builder id is listed, every listed id is buildable", () => {
    const shared = at(UI, "lib/rowActions.ts", true);
    for (const [kind, ids] of Object.entries(ROW_ACTION_IDS)) {
      for (const id of ids) expect(shared.property("id", id), `${kind}.${id}`).toBe(true);
    }
  });
});

describe('one "New …" catalog (E4)', () => {
  it("the palette's create group is the catalog", () => {
    const registry = at(UI, "services/commandRegistry.ts");
    // Every entry of the catalog, in its order, becomes a command.
    expect(registry.callsOf("NEW_ITEM_ORDER.map").some((c) => c.inside().calls("newCommand"))).toBe(true);
    // No "New note" command written by hand into the create group.
    const handWritten = registry.propertiesOf("group").filter((g) => /^"create"$/.test(g.value.getText(g.file)) && /titleKey: "common\.newNote"/.test(normalizeParent(g)));
    expect(handWritten.map((g) => `${g.rel}:${g.line}`)).toEqual([]);
  });

  it("the sidebar menu, the ribbon and the phone's FAB read it", () => {
    const shell = at(DESKTOP, "AppShell.tsx");
    expect(shell.calls("newEntries")).toBe(true);
    // The ribbon labels its four create buttons with the catalog's titles.
    const ribbon = at(DESKTOP, "components/AppRibbon.tsx");
    const titles = ribbon.translations().filter((c) => c.args[0] !== undefined && /^NEW_ITEMS\b.*\.titleKey$/.test(c.args[0].getText(c.file)));
    for (const id of ["note", "folder", "base", "daily"]) {
      expect(titles.some((c) => new RegExp(`^NEW_ITEMS(?:\\.${id}|\\["${id}"\\])\\.titleKey$`).test(c.args[0].getText(c.file).replace(/\s+/g, ""))), id).toBe(true);
    }
    const app = at(MOBILE, "App.tsx");
    expect(app.calls("newEntries")).toBe(true);
    // Nobody lists a "New …" entry by hand any more — in the shell files
    // themselves, where the menus are built. (A part of the shell may still say
    // "New note" on a button of its own: the empty split pane does.)
    expect(at(MOBILE, "App.tsx", true).translates("mobile.newNote")).toBe(false);
    expect(at(DESKTOP, "AppShell.tsx", true).translates("sidebar.newNote")).toBe(false);
  });

  it("a term and a task are made where they live, on both shells", () => {
    expect(at(DESKTOP, "components/pimcal/CalendarView.tsx").calls("consumePendingNew", "event")).toBe(true);
    expect(at(DESKTOP, "components/tasks/TasksView.tsx").calls("consumePendingNew", "task")).toBe(true);
    expect(at(MOBILE, "screens/TodayScreen.tsx").calls("consumePendingNew", "event")).toBe(true);
    expect(at(MOBILE, "screens/TasksScreen.tsx").calls("consumePendingNew", "task")).toBe(true);
  });

  it("the catalog's order is the one both shells show", () => {
    // `journal` stands next to `daily` — it is a line in that note, not a file
    // of its own (plan Journal, J4) — and since 2026-09-22 in front of it:
    // writing a line is reached for more often than opening the day's note,
    // and a task more often than an appointment (E12).
    expect([...NEW_ITEM_ORDER]).toEqual(["note", "journal", "daily", "noteFromTemplate", "folder", "base", "template", "task", "event"]);
  });
});

describe("every desktop list that can be empty says so (E3)", () => {
  /**
   * The inventory (P3, measured 2026-09-04): each of these renders a list that
   * can be empty. A new list surface goes on this list when it is built —
   * and comes off only with its EmptyState.
   */
  const listSurfaces = [
    "components/BacklinksPanel.tsx",
    "components/BookmarksList.tsx",
    "components/TagTree.tsx",
    "components/BaseViewer.tsx",
    "components/comments/CommentsOverview.tsx",
    "components/graph/VaultGraphView.tsx",
    "components/mail/MailView.tsx",
    "components/pimcal/CalendarView.tsx",
    "components/tasks/TasksView.tsx",
    "components/settings/CloudAccountsPage.tsx",
    "components/settings/SyncPage.tsx",
    "components/mail/MailAccountsSection.tsx",
    "components/VaultFindReplaceModal.tsx",
    // Added 2026-09-22: both were hand-built empty states the guard could
    // not see, which is exactly the gap that let them stay hand-built.
    "AppShell.tsx",
    "components/FileTree.tsx",
  ];

  it.each(listSurfaces)("%s renders EmptyState", (rel) => {
    expect(at(DESKTOP, rel).renders("EmptyState")).toBe(true);
  });

  it("no list surface paints its own faint centred sentence instead", () => {
    // The pattern every hand-rolled empty state used: a muted, centred element
    // around one translated sentence. Where it survives it is a list that
    // forgot the primitive.
    // Each listed surface by itself: a part a surface has moved into a file of
    // its own is checked where it renders EmptyState above. (The table view of
    // a database, a part of BaseViewer, still paints one such row; recorded as
    // a finding of R18, not changed here.)
    for (const rel of listSurfaces) {
      const surface = at(DESKTOP, rel, true);
      const said = new Set<ts.Node>(surface.translations().map((c) => c.node));
      const faint = surface
        .elementsWith({ style: (v) => /\bcolor: ["']var\(--text-muted\)["']/.test(v) && /\btextAlign: ["']center["']/.test(v) })
        .filter((e) => ts.isJsxElement(e.node) && e.node.children.some((c) => ts.isJsxExpression(c) && !!c.expression && said.has(c.expression)));
      expect(faint.map((e) => `${e.rel}:${e.line}`), rel).toEqual([]);
    }
  });
});

describe("modal, menu and bar grammar (E5)", () => {

  /**
   * Surfaces that carry `role="dialog"` or an overlay of their own without
   * being the Modal primitive. Each one is an ANCHORED surface (a popover at
   * a point, a palette under the search field) that the centred Modal cannot
   * be — the reason is the entry. The list only ever shrinks.
   */
  const anchoredDialogs: Record<string, string> = {
    "components/BasePicker.tsx": "palette family: opens under the field, like the quick switcher",
    "components/CommandPalette.tsx": "palette family: the palette IS its own surface",
    "components/QuickSwitcher.tsx": "palette family",
    "components/TemplatePickerModal.tsx": "palette family",
    "components/ColorPopover.tsx": "anchored popover at the swatch, not a centred modal",
    "components/EmojiPicker.tsx": "anchored popover at the icon button",
    "components/TableSizePicker.tsx": "anchored popover at the toolbar button",
    "components/pimcal/QuickCreatePopover.tsx": "anchored at the dragged slot; its scrim is the calendar's own",
  };

  /** Whether a surface draws a dialog or an overlay of its own (the role, or the overlay classes). */
  const buildsOwnDialog = (rel: string): boolean =>
    at(DESKTOP, rel, true).elementsWith({ role: "dialog" }).length > 0 ||
    at(DESKTOP, rel, true).elementsWith({ className: /^pv-overlay$|^pv-palette-overlay/ }).length > 0;

  it("no modal without Modal: a dialog outside the primitive is an anchored surface with a reason", () => {
    const offenders: string[] = [];
    for (const { rel } of desktopSurfaces()) {
      if (rel.startsWith("components/ui/")) continue;
      if (buildsOwnDialog(rel) && !(rel in anchoredDialogs)) offenders.push(rel);
    }
    expect(offenders, "wrap it in <Modal> or name why it must be anchored").toEqual([]);
  });

  it("keeps the anchored-dialog list honest (no stale entries)", () => {
    for (const rel of Object.keys(anchoredDialogs)) {
      expect(buildsOwnDialog(rel), `${rel} no longer builds its own dialog — drop it from the list`).toBe(true);
    }
  });

  /**
   * `pv-menu` as a class a file DRAWS: not one of the row classes
   * (`pv-menu-item`), and not a selector the document is asked with
   * (`.pv-menu[role="menu"]` — the floating window and the modal look for an
   * open menu that way, which is no menu of their own).
   */
  const DRAWS_MENU = /(?<![\w.-])pv-menu(?![\w-])/;
  /** The role as an attribute a file sets, not inside such a selector. */
  const SETS_MENU_ROLE = /(?<!\[)role="menu"/;
  const MENU_PRIMITIVE = `${UI}/components/ui/Menu.tsx`;

  it("no menu without MenuSurface: nobody draws the role or the surface by hand", () => {
    // The role alone was not enough to look for. The two menus that were still
    // drawn by hand on 2026-10-09 — the vault menu at the foot of the sidebar,
    // the ⋮ menu of a database — wore the surface's class WITHOUT the role, so
    // this check passed them by: they had the look and none of the contract,
    // no Escape, and for one of them no way out but its own button. Both
    // shells and the shared package are read; only the primitive may draw it.
    const offenders: string[] = [];
    for (const { rel, text } of sourceTexts([DESKTOP, MOBILE, UI], "shipped")) {
      if (rel === MENU_PRIMITIVE) continue;
      const src = stripComments(text);
      if (SETS_MENU_ROLE.test(src) || DRAWS_MENU.test(src)) offenders.push(rel);
    }
    expect(offenders, "a menu is <MenuSurface> — Escape, the press beside it and its layer come from there").toEqual([]);
    // The primitive is the one place the role and the surface live.
    const primitive = stripComments(sourceFile(MENU_PRIMITIVE));
    expect(primitive).toMatch(SETS_MENU_ROLE);
    expect(primitive).toMatch(DRAWS_MENU);
  });

  it("the menu rule sees a hand-drawn surface in every spelling it takes, and nothing else", () => {
    for (const drawn of [
      '<div className="pv-menu" style={{ position: "absolute" }}>',
      "<div className='pv-menu base-thing'>",
      '<div className={cx("pv-menu", className)}>',
      "<div className={`pv-menu ${open ? \"is-open\" : \"\"}`}>",
      '<div className="base-thing pv-menu">',
    ]) expect(drawn, drawn).toMatch(DRAWS_MENU);
    expect('<div role="menu" aria-label="Actions">').toMatch(SETS_MENU_ROLE);
    for (const fine of [
      '<button className="pv-menu-item">',
      '<div className="pv-menu-sep" role="separator" />',
      `document.querySelector('.pv-menu[role="menu"]')`,
      'const TAKES_ESCAPE = \'.pv-modal, .pv-menu[role="menu"], .pv-palette-overlay\';',
      '<div className="pv-menubar">',
    ]) {
      expect(fine, fine).not.toMatch(DRAWS_MENU);
      expect(fine, fine).not.toMatch(SETS_MENU_ROLE);
    }
  });

  /** Every rule of the shells' and the shared stylesheets, themes aside: [file, selector, declarations]. */
  const styleRules = (): Array<[string, string, string]> =>
    sourceTexts([DESKTOP, MOBILE, UI], "css")
      // A theme's decoration is not in the way of a press (pointer-events: none).
      .filter(({ rel }) => !rel.startsWith(`${UI}/themes/`))
      .flatMap(({ rel, text }) => parseCss(text).map((r): [string, string, string] => [rel, r.selectors.join(", "), r.body]));
  const DRAWS_CATCHER = /(?<![\w.-])pv-click-catch(?![\w-])/;
  const CATCHER_PRIMITIVE = `${UI}/components/ui/ClickCatch.tsx`;

  it("a press beside a surface is heard at the window; the one catcher class has the menus' layer and one place that draws it", () => {
    // A menu and a popover that let the press through hear it at the window
    // (`useOutsidePress`) and lay nothing over the page. A database's menus
    // laid an element of their own over it, on the popover layer, and one
    // popover used the shared catcher class without any layer: both lay under
    // a floating window, and a press into a note preview never reached them.
    //
    // Where the press is meant to go nowhere else — the dialog-like popovers —
    // an element may catch it: the class below, with the menus' layer in the
    // class itself. A stylesheet cannot say more than that. A layer counts
    // only inside its own stacking context (a database embedded in a note
    // sits in the editor's), so the class is drawn by ONE primitive, which
    // also hears the press the catcher does not get — and no call site can
    // draw a catcher without that, or give it a layer of its own.
    // (The calendar's quick-create card keeps a scrim of its own on the
    // dialogs' layer; it is listed among the anchored dialogs above.) The
    // phone has neither: its sheets dim the page, and nothing floats over them.
    const catchers = styleRules()
      .filter(([, , body]) => /position:\s*fixed/.test(body) && /inset:\s*0\b/.test(body) && !/background|backdrop-filter/.test(body))
      .map(([, selector, body]) => `${selector} { z-index: ${/z-index:\s*([^;}]+)/.exec(body)?.[1].trim() ?? "none"} }`);
    expect(catchers).toEqual([".pv-click-catch { z-index: var(--z-menu) }"]);

    const drawnElsewhere: string[] = [];
    for (const { rel, text } of sourceTexts([DESKTOP, MOBILE, UI], "shipped")) {
      if (rel !== CATCHER_PRIMITIVE && DRAWS_CATCHER.test(stripComments(text))) drawnElsewhere.push(rel);
    }
    expect(drawnElsewhere, "use <ClickCatch>: it carries the layer and hears what the catcher does not get").toEqual([]);
    const primitive = code(CATCHER_PRIMITIVE, { alone: true });
    expect(stripComments(sourceFile(CATCHER_PRIMITIVE))).toMatch(DRAWS_CATCHER);
    expect(primitive.calls("useOutsidePress")).toBe(true);
    expect(primitive.uses("zIndex") || primitive.elementsWith({ style: true }).length > 0, "the catcher's layer is the class's").toBe(false);
  });

  /**
   * A listener for a press at the document or the window, however a file
   * writes it: the receiver is the document, the window, an element's
   * `ownerDocument`, or a local that holds one of them (whatever it is called).
   * Read from the syntax tree, so a line break, optional chaining or a renamed
   * local changes nothing.
   */
  const PRESSES = /^(mousedown|pointerdown|touchstart)$/;
  const AT_THE_TOP = /^(document|window|ownerDocument|defaultView)$/;
  function hearsAPress(f: Facts): boolean {
    return f.callsOf("addEventListener").some((c) => {
      if (!c.argsMatch(PRESSES)) return false;
      const callee = c.node.expression;
      if (!ts.isPropertyAccessExpression(callee)) return false;
      // The receiver IS the document or the window: named so, or a local
      // initialised with one (`const doc = el.ownerDocument`), followed through
      // locals — an element made BY the document is not the document.
      const isTop = (n: ts.Expression, depth: number): boolean => {
        while (ts.isNonNullExpression(n) || ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) n = n.expression;
        if (ts.isBinaryExpression(n) && (n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || n.operatorToken.kind === ts.SyntaxKind.BarBarToken)) return isTop(n.left, depth) || isTop(n.right, depth);
        const last = ts.isPropertyAccessExpression(n) ? n.name.text : ts.isIdentifier(n) ? n.text : "";
        if (AT_THE_TOP.test(last)) return true;
        if (!ts.isIdentifier(n) || depth === 0) return false;
        const name = n.text;
        return f.declarations().some((d) => d.name === name && isTop(d.init.roots[0].node as ts.Expression, depth - 1));
      };
      return isTop(callee.expression, 3);
    });
  }
  /**
   * What listens for a press at the document or the window, and why that is
   * not a surface being left. The list only ever shrinks.
   */
  const listensForAnotherReason: Record<string, string> = {
    [`${UI}/components/ui/useOutsidePress.ts`]: "the primitive itself",
    [`${UI}/components/ui/Menu.tsx`]: "after a press beside it closed the menu: whether that press moved the focus — if not, the menu hands it back",
    [`${UI}/components/ui/Tooltip.tsx`]: "any press hides a tooltip, the one on the element it explains as well",
    [`${UI}/components/anchorRegion.ts`]: "marking a region of a picture is armed; a press elsewhere disarms it (an editor widget, not React)",
    [`${UI}/components/completedTap.ts`]: "a tap counts once its finger is lifted; another pointer coming down cancels it",
    [`${DESKTOP}/services/inputModality.ts`]: "which device is in use, for the focus ring",
    [`${MOBILE}/lib/useEdgeSwipeBack.ts`]: "back from the left edge on iOS: a touch that starts in the edge strip, wherever it lands, belongs to back - a gesture, not a surface",
    [`${DESKTOP}/components/settings/QuickCaptureSettings.tsx`]: "the shortcut recorder: any press ends the recording, as Escape and the window losing the focus do — a mode, not a surface",
  };

  it("a surface hears the press beside it through useOutsidePress; nothing else listens for a press at the document or the window without a reason", () => {
    // Twelve surfaces heard the press beside them by themselves, as a
    // `mousedown` at the document — the select lists, the font field, the
    // property popovers, a database's cell editors, the table size, the date
    // field (Sammelplan § 3.100). A press on a handle that drags — a floating
    // window's head, a column's grip — cancels its `pointerdown`, the browser
    // then sends no `mousedown` at all, and they stayed open beside it; a
    // handler that stopped the event on its way (a table cell of the editor)
    // hid it too. `useOutsidePress` hears it at the window, capturing, as a
    // `pointerdown` — and a finger once its tap is made out. Both shells and
    // the shared package are read.
    const listening: string[] = [];
    for (const { rel, text } of sourceTexts([DESKTOP, MOBILE, UI], "shipped")) {
      if (text.includes("addEventListener") && hearsAPress(code(rel, { alone: true }))) listening.push(rel);
    }
    expect(
      listening.filter((rel) => !(rel in listensForAnotherReason)),
      "hear the press beside a surface with useOutsidePress — or name here why the press is listened for",
    ).toEqual([]);
    for (const rel of Object.keys(listensForAnotherReason)) {
      expect(listening, `${rel} no longer listens for a press — drop it from the list`).toContain(rel);
    }
  });

  it("the press rule sees a listener in every spelling it takes, and nothing else", () => {
    for (const heard of [
      'document.addEventListener("mousedown", onDoc);',
      "window.addEventListener('pointerdown', onDown, true);",
      'const doc = view.dom.ownerDocument; doc.addEventListener("touchstart", onTouch, { passive: true });',
      'const page = view.dom.ownerDocument; page.addEventListener("touchstart", onTouch, { passive: true });',
      "el.ownerDocument.addEventListener(`mousedown`, onDown);",
      'el.ownerDocument?.addEventListener("pointerdown", onDown, true);',
      'document\n      .addEventListener("mousedown", onDown);',
    ]) expect(hearsAPress(snippet(heard, "ts")), heard).toBe(true);
    for (const fine of [
      'el.addEventListener("mousedown", (e) => e.preventDefault());',
      'document.addEventListener("keydown", onKey);',
      'window.addEventListener("pointerup", done, true);',
      'document.removeEventListener("mousedown", onDoc);',
      'window.addEventListener("click", suppress, { capture: true, once: true });',
      'const box = view.dom; box.addEventListener("pointerdown", onDown);',
    ]) expect(hearsAPress(snippet(fine, "ts")), fine).toBe(false);
  });

  it("what opens menus and popovers is no size container", () => {
    // Menus and popovers are placed by the WINDOW (`position: fixed`). By the
    // first form of the specification `container-type` brought layout
    // containment with it, and an engine that still follows it (WebKit did for
    // longest; the app's floor reaches back to such versions) makes a size
    // container the box its fixed descendants are placed in: they land
    // displaced by the container's own offset, and under the floating windows.
    // A database's head was such a container and held the "New entry" popover
    // from the first release on. It measures its width now (baseHeadWidth.ts),
    // as the sidebars do; what is left are containers that hold no surface of
    // that kind. A new one goes on this list with what it holds.
    const inStylesheets = styleRules()
      .filter(([, , body]) => /(^|[;\s])container(-type)?\s*:/.test(body))
      .map(([rel, selector]) => `${rel}: ${selector}`);
    expect(inStylesheets).toEqual([
      // The band of the suggestion mode: a sentence, a note field and buttons
      // — nothing that opens over the page.
      `${UI}/styles/ui.css: .pv-suggest-band`,
    ]);
    const inMarkup = sourceTexts([DESKTOP, MOBILE, UI], "shipped")
      .filter(({ rel, text }) => /containerType/.test(text) && code(rel, { alone: true }).property("containerType"))
      .map(({ rel }) => rel);
    expect(inMarkup).toEqual([
      // The month grid alone — never the widget, whose day menu is a menu.
      `${DESKTOP}/components/CalendarWidget.tsx`,
    ]);
    // …and the head that used to be one says how wide it is by itself.
    expect(at(DESKTOP, "components/BaseViewer.tsx").elementsWith({ "data-narrow": true }).length).toBeGreaterThan(0);
  });

  it("no context menu opens anything but a menu surface", () => {
    // A file that handles the context-menu gesture either shows a MenuSurface
    // (directly or through one of the menu components) or only forwards the
    // gesture to a parent that does. What it may not do is build a menu.
    const menuBearers = ["MenuSurface", "FileContextMenu", "TabContextMenu", "TableContextMenu", "EventContextMenu", "GraphMapMenus", "DropdownMenu", "BlockMenu", "ContextMenuHost"];
    expect(desktopSurfaces().length, "desktop surfaces are read").toBeGreaterThan(0);
    for (const { rel, src } of desktopSurfaces()) {
      if (!src.includes("onContextMenu")) continue;
      const surface = code(`${DESKTOP}/${rel}`, { alone: true });
      const handlers = surface.elementsWith({ onContextMenu: true });
      if (handlers.length === 0) continue;
      const bearsMenu = menuBearers.some((name) => surface.uses(name));
      // A no-op handler (`() => {}`) is a prop of a tab strip that owns no menu in that window.
      // A directly forwarded callback prop needs no wrapper lambda either
      // (AuxTitleBar -> AuxApp -> TabContextMenu is the same menu boundary).
      const forwardsOnly = handlers.some((e) =>
        e.has("onContextMenu", (v) => /^on[A-Z]\w*$/.test(v) || /preventDefault|props\.|on[A-Z]\w*\?\.|on[A-Z]\w*\(|^\(\) => \{\s*\}$/.test(v)),
      );
      expect(bearsMenu || forwardsOnly, `${rel} handles the context-menu gesture without a menu surface`).toBe(true);
    }
  });
});
