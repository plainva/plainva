import { describe, expect, it } from "vitest";
import { NEW_ITEM_ORDER, ROW_ACTION_IDS } from "@plainva/ui";
import ts from "typescript";
import { closureOf, code, enclosing, Facts, MAX_PARTS, parseCss, SHELLS, snippet, valueOf, type Located } from "@plainva/ui/testing/sourceFacts";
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
 * which element is drawn with which attribute — so a line break, two props in
 * another order, a renamed local or other quotes leave them green. Each
 * question asks the place the rule is about and no wider: the file it names
 * by itself, an element found by its contract, and the file with its own
 * parts only where the inventory calls a move into a part harmless (never a
 * shell, never more than MAX_PARTS parts — past that the answer could come
 * from anywhere). What is still read as text is a lint over EVERY file (a
 * class, a role, a listener in every spelling it takes), with its own test of
 * what it sees and what it does not.
 */
const DESKTOP = "apps/desktop/src";
const MOBILE = "apps/mobile/src";
const UI = "packages/ui/src";

// Each file is read once, however many checks look at it, and the desktop's
// components come from the scan guards' shared snapshot (test-sourceTree.ts):
// three checks used to walk and read all of them again (Befunde 2026-09-24, Z2).
/** What a file does, by itself — see test-sourceFacts.ts. */
const at = (base: string, rel: string): Facts => code(`${base}/${rel}`);
/** Whether a file may be asked with its own parts: no shell, at most MAX_PARTS parts. */
const partsAllowed = (rel: string) => !SHELLS.includes(rel) && closureOf(rel).length <= MAX_PARTS + 1;
/** What a surface and its own parts do — where a move into a part is harmless; a shell or a surface with many parts by itself. */
const withParts = (base: string, rel: string): Facts => (partsAllowed(`${base}/${rel}`) ? code(`${base}/${rel}`, { parts: true }) : code(`${base}/${rel}`));
/** The facts of one node. */
const of = (l: Pick<Located, "rel" | "file">, node: ts.Node) => new Facts([{ rel: l.rel, file: l.file, node }]);
const bare = (n: ts.Node): ts.Node => {
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n)) n = n.expression;
  return n;
};
/** `A.b["c"].d` → ["A", "b", "c", "d"] — a property path as names, however it is spelled; undefined for anything else. */
function accessPath(n: ts.Node): string[] | undefined {
  const x = bare(n);
  if (ts.isIdentifier(x)) return [x.text];
  if (ts.isPropertyAccessExpression(x)) {
    const left = accessPath(x.expression);
    return left && [...left, x.name.text];
  }
  if (ts.isElementAccessExpression(x)) {
    const key = valueOf(x.argumentExpression);
    const left = accessPath(x.expression);
    return left && typeof key === "string" && ts.isStringLiteralLike(bare(x.argumentExpression)) ? [...left, key] : undefined;
  }
  return undefined;
}
/** The members of an object literal by name, with their value nodes (`a: v`, `"a": v`, `["a"]: v`, shorthand). */
function membersOf(obj: ts.Node): Map<string, ts.Node> {
  const out = new Map<string, ts.Node>();
  const o = bare(obj);
  if (!ts.isObjectLiteralExpression(o)) return out;
  for (const m of o.properties) {
    if (ts.isShorthandPropertyAssignment(m)) out.set(m.name.text, m.name);
    else if (ts.isPropertyAssignment(m)) {
      const name = ts.isComputedPropertyName(m.name) ? valueOf(m.name.expression) : ts.isIdentifier(m.name) || ts.isStringLiteralLike(m.name) ? m.name.text : undefined;
      if (typeof name === "string") out.set(name, m.initializer);
    }
  }
  return out;
}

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
    for (const surface of [withParts(DESKTOP, desktop), withParts(MOBILE, mobile)]) {
      expect(surface.calls(builder), `the row's actions come from ${builder}, on both shells — ${surface.where}`).toBe(true);
    }
  });

  it("the desktop mail bar is the list's bulk subset, not a second list", () => {
    const bars = at(DESKTOP, "components/mail/MailView.tsx").elementsOf("SelectionBar");
    expect(bars.length, "the mail view draws a SelectionBar — apps/desktop/src/components/mail/MailView.tsx").toBeGreaterThan(0);
    for (const b of bars) {
      const bar = b.inside();
      expect(bar.renders("RowActionList"), `the selection bar shows the row list (RowActionList) — ${b.where}`).toBe(true);
      // The bar keeps the entries the list marks for it.
      expect(bar.uses("bulk"), `the selection bar keeps the list's bulk entries — ${b.where}`).toBe(true);
      // No hand-written button beside the list: every entry of the bar comes from it.
      expect(bar.elementsOf("Button").map((x) => x.where), `the selection bar has one Button (the list's), none written beside it — ${b.where}`).toHaveLength(1);
    }
  });

  it("the desktop mail context menu and the task row menu read the list through the boundary", () => {
    for (const rel of ["components/mail/MailView.tsx", "components/tasks/TasksView.tsx"]) {
      const surface = withParts(DESKTOP, rel);
      expect(surface.renders("RowActionList"), `the row menu reads the list through RowActionList — ${surface.where}`).toBe(true);
    }
  });

  it("the file menu renders its row section from the list, not from props one by one", () => {
    const menu = at(DESKTOP, "components/FileContextMenu.tsx");
    // The list the row's actions are built into, whatever the variable is called…
    const lists = buildersOf(menu, "fileRowActions");
    expect(lists.length, `the menu builds its row list from fileRowActions — ${menu.where}`).toBeGreaterThan(0);
    // …is mapped into menu items.
    const maps = menu.callsOf("map").filter((c) => {
      const target = bare(c.target);
      return ts.isPropertyAccessExpression(target) && ts.isIdentifier(bare(target.expression)) && lists.includes((bare(target.expression) as ts.Identifier).text) && c.inside().renders("MenuItem");
    });
    expect(maps.length, `the row list (${lists.join(", ")}) is mapped into MenuItems — ${menu.where}`).toBeGreaterThan(0);
    // The place actions (new here, refresh, restore, index) may stay hand-written; a
    // ROW verb may not — none of the list's verbs is a literal MenuItem label in
    // what is returned next to the list.
    const rowSection = new Facts(maps.map((m) => ({ rel: m.rel, file: m.file, node: enclosing(m.node, ts.isReturnStatement) ?? m.node })));
    for (const key of ["common.rename", "fileTree.duplicate", "fileTree.moveTo", "fileTree.copyPath", "fileTree.versionHistory", "conflict.resolveAction", "editor.revealInTree", "fileTree.openNewTab"]) {
      expect(rowSection.translations(key).map((c) => c.where), `a row verb comes from the list, not a hand-written ${key} beside it — ${rowSection.where}`).toEqual([]);
    }
  });

  it("the phone's swipes are subsets of the same list", () => {
    // One swipe definition for every list of vault rows (plan Rückmeldungen
    // 2026-10-24, E8): the file list, Recent and Bookmarks all call `swipeFor`.
    const rows = at(MOBILE, "lib/useFileRowSheet.tsx");
    const lists = buildersOf(rows, "fileRowActions");
    expect(lists.length, `the hook builds its rows from fileRowActions — ${rows.where}`).toBeGreaterThan(0);
    /** A call of one of the hook's list builders. */
    const isListCall = (n: ts.Node | undefined): n is ts.CallExpression => !!n && ts.isCallExpression(bare(n)) && ts.isIdentifier(bare((bare(n) as ts.CallExpression).expression)) && lists.includes((bare((bare(n) as ts.CallExpression).expression) as ts.Identifier).text);
    // A note's and a database's swipe: the `swipe` subset of that list.
    const subsets = rows.callsOf("filter").filter((c) => {
      const target = bare(c.target);
      return ts.isPropertyAccessExpression(target) && isListCall(target.expression) && c.inside().uses("swipe");
    });
    expect(subsets.map((c) => c.where), `a row's swipe is <list>.filter(… swipe …) — ${rows.where}`).not.toEqual([]);
    // A folder's: the two its sheet ends with, picked from the same list.
    const folder = rows.callsOf("pickRowActions").filter((c) => {
      const [list, ids] = c.args;
      if (!isListCall(list)) return false;
      const picked = ids && ts.isArrayLiteralExpression(bare(ids)) ? (bare(ids) as ts.ArrayLiteralExpression).elements.map((e) => valueOf(e)) : [];
      return (bare(list) as ts.CallExpression).arguments.some((a) => valueOf(a) === "folder") && JSON.stringify(picked) === JSON.stringify(["rename", "delete"]);
    });
    expect(folder.map((c) => c.where), `a folder's swipe is pickRowActions(<list>(…, "folder"), ["rename", "delete"]) — ${rows.where}`).not.toEqual([]);
    for (const rel of ["screens/BrowseScreen.tsx", "screens/RecentScreen.tsx", "BookmarksScreen.tsx"]) {
      const screen = at(MOBILE, rel);
      // No swipe written into the row by hand.
      const handWritten = screen.elementsOf("SwipeRow").filter((e) => {
        const v = e.attr("actions")?.initializer;
        const x = v && ts.isJsxExpression(v) && v.expression ? bare(v.expression) : undefined;
        return !!x && ts.isArrayLiteralExpression(x);
      });
      expect(handWritten.map((e) => e.where), "a swipe row takes its actions from swipeFor, never an array written into it").toEqual([]);
      // The hook's `swipeFor`, whatever the screen calls it locally.
      expect(screen.fieldCalls("useFileRowSheet", "swipeFor").length > 0 || screen.calls("swipeFor"), `the screen's swipes come from useFileRowSheet's swipeFor — ${screen.where}`).toBe(true);
    }
    // Every task list of the phone reads the one task-row hook (E1).
    const tasks = at(MOBILE, "components/useTaskRowActions.tsx");
    expect(
      tasks.callsOf("map").some((c) => {
        const target = bare(c.target);
        return ts.isPropertyAccessExpression(target) && ts.isCallExpression(bare(target.expression)) && of(c, bare(target.expression)).callsOf("taskRowActions").some((t) => t.node === bare(target.expression));
      }),
      `the task rows are taskRowActions(…).map — ${tasks.where}`,
    ).toBe(true);
  });

  it("the id catalog is complete: every builder id is listed, every listed id is buildable", () => {
    const shared = at(UI, "lib/rowActions.ts");
    for (const [kind, ids] of Object.entries(ROW_ACTION_IDS)) {
      for (const id of ids) expect(shared.property("id", id), `every catalog id has a builder entry (id: ${JSON.stringify(id)}, ${kind}) — ${shared.where}`).toBe(true);
    }
  });
});

describe('one "New …" catalog (E4)', () => {
  it("the palette's create group is the catalog", () => {
    const registry = at(UI, "services/commandRegistry.ts");
    // Every entry of the catalog, in its order, becomes a command.
    expect(registry.callsOf("NEW_ITEM_ORDER.map").some((c) => c.inside().calls("newCommand")), `the create group is NEW_ITEM_ORDER.map(… newCommand …) — ${registry.where}`).toBe(true);
    // No "New note" command written by hand into the create group.
    const handWritten = registry.propertiesOf("group").filter((g) => {
      if (valueOf(g.value) !== "create") return false;
      const titleKey = membersOf(g.node.parent).get("titleKey");
      return titleKey !== undefined && valueOf(titleKey) === "common.newNote";
    });
    expect(handWritten.map((g) => g.where), "no command of the create group is written by hand with common.newNote").toEqual([]);
  });

  it("the sidebar menu, the ribbon and the phone's FAB read it", () => {
    // The shells by themselves: they are where the menus are built.
    const shell = at(DESKTOP, "AppShell.tsx");
    expect(shell.calls("newEntries"), `the sidebar's "New …" menu is newEntries(…) — ${shell.where}`).toBe(true);
    // The ribbon labels its four create buttons with the catalog's titles.
    const ribbon = at(DESKTOP, "components/AppRibbon.tsx");
    const titled = ribbon.translations().map((c) => (c.args[0] ? accessPath(c.args[0]) : undefined)).filter((p): p is string[] => !!p && p.length === 3 && p[0] === "NEW_ITEMS" && p[2] === "titleKey");
    for (const id of ["note", "folder", "base", "daily"]) {
      expect(titled.some((p) => p[1] === id), `the ribbon labels its ${id} button t(NEW_ITEMS.${id}.titleKey) — ${ribbon.where}`).toBe(true);
    }
    const app = at(MOBILE, "App.tsx");
    expect(app.calls("newEntries"), `the phone's FAB menu is newEntries(…) — ${app.where}`).toBe(true);
    // Nobody lists a "New …" entry by hand any more — in the shell files
    // themselves, where the menus are built. (A part of the shell may still say
    // "New note" on a button of its own: the empty split pane does.)
    expect(app.translations("mobile.newNote").map((c) => c.where), "the FAB lists no New note by hand").toEqual([]);
    expect(shell.translations("sidebar.newNote").map((c) => c.where), "the sidebar menu lists no New note by hand").toEqual([]);
  });

  it("a term and a task are made where they live, on both shells", () => {
    for (const [base, rel, kind] of [
      [DESKTOP, "components/pimcal/CalendarView.tsx", "event"],
      [DESKTOP, "components/tasks/TasksView.tsx", "task"],
      [MOBILE, "screens/TodayScreen.tsx", "event"],
      [MOBILE, "screens/TasksScreen.tsx", "task"],
    ] as const) {
      const surface = withParts(base, rel);
      expect(surface.calls("consumePendingNew", kind), `a new ${kind} is made where ${kind}s live: consumePendingNew("${kind}") — ${surface.where}`).toBe(true);
    }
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

  /*
   * Where the rule is asked (stability plan R18, review R18-1 M-7): the
   * positive rule asks a surface with its own parts (a list moved into a part
   * of its own still counts), but never a shell and never more than MAX_PARTS
   * parts — the shell and the database viewer are asked by themselves. The
   * negative rule asks at least as wide: every own part of a surface, however
   * many (a wider negative question is only stricter), the shell by itself.
   * So no empty state can be counted in one place and a hand-made one hide in
   * another.
   */
  const positiveScope = (rel: string) => withParts(DESKTOP, rel);
  const negativeScope = (rel: string): string[] => (SHELLS.includes(`${DESKTOP}/${rel}`) ? [`${DESKTOP}/${rel}`] : closureOf(`${DESKTOP}/${rel}`));

  it.each(listSurfaces)("%s renders EmptyState", (rel) => {
    const surface = positiveScope(rel);
    expect(surface.renders("EmptyState"), `a list that can be empty says so through EmptyState — ${surface.where}`).toBe(true);
  });

  /**
   * Hand-made empty states known at the time the rule reached them: file →
   * the translation key of the sentence it paints, and why it is still there.
   * The list only ever shrinks: a new one fails the rule below, and one that
   * is gone fails until its entry is struck.
   */
  const KNOWN_HAND_MADE: Record<string, { key: string; reason: string }> = {
    [`${DESKTOP}/components/base/BaseTableView.tsx`]: {
      key: "database.noMatchingFiles",
      reason: "the table view's 'no matching files' row, a part of BaseViewer; found by stability plan R18 (2026-12-01) when the rule first read the viewer's parts, to become EmptyState",
    },
  };

  /** The value of a member of an element's style object (inline, or a constant of the file). */
  function styleValues(e: { rel: string; file: ts.SourceFile; attr(name: string): { initializer?: ts.Node } | undefined }, member: string): unknown[] {
    let x: ts.Node | undefined = e.attr("style")?.initializer;
    if (x && ts.isJsxExpression(x)) x = x.expression;
    if (!x) return [];
    x = bare(x);
    if (ts.isIdentifier(x)) {
      const name = x.text;
      x = code(e.rel).declarations().find((d) => d.name === name)?.init.roots[0].node;
    }
    const value = x && membersOf(x).get(member);
    return value === undefined ? [] : [valueOf(value)];
  }

  it("no list surface paints its own faint centred sentence instead", () => {
    // The pattern every hand-rolled empty state used: a muted, centred element
    // around one translated sentence. Where it survives it is a list that
    // forgot the primitive.
    const files = [...new Set(listSurfaces.flatMap(negativeScope))].filter((f) => f.endsWith(".tsx"));
    expect(files.length, "the list surfaces and their parts are read").toBeGreaterThan(listSurfaces.length);
    const found: Array<{ rel: string; where: string; keys: unknown[] }> = [];
    for (const rel of files) {
      const surface = code(rel);
      const said = new Map<ts.Node, unknown>(surface.translations().map((c) => [c.node, c.args[0] ? valueOf(c.args[0]) : undefined]));
      for (const e of surface.elementsOf(/./)) {
        if (!styleValues(e, "color").includes("var(--text-muted)") || !styleValues(e, "textAlign").includes("center")) continue;
        const keys = ts.isJsxElement(e.node) ? e.node.children.flatMap((c) => (ts.isJsxExpression(c) && c.expression && said.has(c.expression) ? [said.get(c.expression)] : [])) : [];
        if (keys.length) found.push({ rel, where: e.where, keys });
      }
    }
    const known = (f: { rel: string; keys: unknown[] }) => f.rel in KNOWN_HAND_MADE && f.keys.includes(KNOWN_HAND_MADE[f.rel].key);
    expect(
      found.filter((f) => !known(f)).map((f) => `${f.where}: ${f.keys.join(", ")}`),
      "a list surface (or a part of it) says it is empty through EmptyState, not a muted, centred element around a translated sentence",
    ).toEqual([]);
    for (const [rel, { key }] of Object.entries(KNOWN_HAND_MADE)) {
      expect(found.some((f) => f.rel === rel && f.keys.includes(key)), `${rel} no longer paints ${key} by hand — strike it from KNOWN_HAND_MADE`).toBe(true);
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

  /** The elements by which a surface draws a dialog or an overlay of its own (the role, or the overlay classes). */
  const ownDialogs = (rel: string) => [
    ...at(DESKTOP, rel).elementsWith({ role: "dialog" }),
    ...at(DESKTOP, rel).elementsWith({ className: /^pv-overlay$|^pv-palette-overlay/ }),
  ];

  it("no modal without Modal: a dialog outside the primitive is an anchored surface with a reason", () => {
    const offenders: string[] = [];
    for (const { rel } of desktopSurfaces()) {
      if (rel.startsWith("components/ui/") || rel in anchoredDialogs) continue;
      offenders.push(...ownDialogs(rel).map((e) => e.where));
    }
    expect(offenders, "a dialog is <Modal> — or an anchored surface named in anchoredDialogs with why it must be anchored").toEqual([]);
  });

  it("keeps the anchored-dialog list honest (no stale entries)", () => {
    for (const rel of Object.keys(anchoredDialogs)) {
      expect(ownDialogs(rel).length, `${DESKTOP}/${rel} no longer builds its own dialog — drop it from anchoredDialogs`).toBeGreaterThan(0);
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
    expect(catchers, "one catcher class (fixed, inset 0, no background), on the menus' layer").toEqual([".pv-click-catch { z-index: var(--z-menu) }"]);

    const drawnElsewhere: string[] = [];
    for (const { rel, text } of sourceTexts([DESKTOP, MOBILE, UI], "shipped")) {
      if (rel !== CATCHER_PRIMITIVE && DRAWS_CATCHER.test(stripComments(text))) drawnElsewhere.push(rel);
    }
    expect(drawnElsewhere, "use <ClickCatch>: it carries the layer and hears what the catcher does not get").toEqual([]);
    const primitive = code(CATCHER_PRIMITIVE);
    expect(stripComments(sourceFile(CATCHER_PRIMITIVE)), `the catcher primitive draws the catcher class — ${CATCHER_PRIMITIVE}`).toMatch(DRAWS_CATCHER);
    expect(primitive.calls("useOutsidePress"), `the catcher primitive also hears the press it does not get (useOutsidePress) — ${primitive.where}`).toBe(true);
    expect(
      [...primitive.usesOf("zIndex"), ...primitive.elementsWith({ style: true })].map((x) => x.where),
      "the catcher's layer is the class's: no zIndex, no inline style",
    ).toEqual([]);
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
    [`${MOBILE}/lib/usePointerHeld.ts`]: "whether a finger is down while a selection is dragged: the engine scrolls at the edge then, and the note waits for the finger to lift before it keeps the selection above the reader's bar - a gesture, not a surface",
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
      if (text.includes("addEventListener") && hearsAPress(code(rel))) listening.push(rel);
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
    expect(inStylesheets, "no stylesheet makes a size container of what opens menus or popovers (a new one is listed here with what it holds)").toEqual([
      // The account in the phone's mailbox line: the address as text, measured
      // so a stub of it is not drawn. The folder sheet that line opens is
      // rendered outside it.
      `${MOBILE}/mobile.css: .m-mboxline-acct`,
      // The band of the suggestion mode: a sentence, a note field and buttons
      // — nothing that opens over the page.
      `${UI}/styles/ui.css: .pv-suggest-band`,
    ]);
    const inMarkup = sourceTexts([DESKTOP, MOBILE, UI], "shipped")
      .filter(({ rel, text }) => /containerType/.test(text) && code(rel).property("containerType"))
      .map(({ rel }) => rel);
    expect(inMarkup, "no markup makes a size container of what opens menus or popovers (a new one is listed here with what it holds)").toEqual([
      // The month grid alone — never the widget, whose day menu is a menu.
      `${DESKTOP}/components/CalendarWidget.tsx`,
    ]);
    // …and the head that used to be one says how wide it is by itself.
    const viewer = at(DESKTOP, "components/BaseViewer.tsx");
    expect(viewer.elementsWith({ "data-narrow": true }).length, `the database's head says how wide it is (data-narrow) — ${viewer.where}`).toBeGreaterThan(0);
  });

  it("no context menu opens anything but a menu surface", () => {
    // A file that handles the context-menu gesture either shows a MenuSurface
    // (directly or through one of the menu components) or only forwards the
    // gesture to a parent that does. What it may not do is build a menu.
    const menuBearers = ["MenuSurface", "FileContextMenu", "TabContextMenu", "TableContextMenu", "EventContextMenu", "GraphMapMenus", "DropdownMenu", "BlockMenu", "ContextMenuHost"];
    expect(desktopSurfaces().length, "desktop surfaces are read").toBeGreaterThan(0);
    for (const { rel, src } of desktopSurfaces()) {
      if (!src.includes("onContextMenu")) continue;
      const surface = code(`${DESKTOP}/${rel}`);
      const handlers = surface.elementsWith({ onContextMenu: true });
      if (handlers.length === 0) continue;
      const bearsMenu = menuBearers.some((name) => surface.uses(name));
      // A no-op handler (`() => {}`) is a prop of a tab strip that owns no menu in that window.
      // A directly forwarded callback prop needs no wrapper lambda either
      // (AuxTitleBar -> AuxApp -> TabContextMenu is the same menu boundary).
      const forwardsOnly = handlers.some((e) =>
        e.has("onContextMenu", (v) => /^on[A-Z]\w*$/.test(v) || /preventDefault|props\.|on[A-Z]\w*\?\.|on[A-Z]\w*\(|^\(\) => \{\s*\}$/.test(v)),
      );
      expect(bearsMenu || forwardsOnly, `the context-menu gesture opens a menu surface or is forwarded — ${handlers.map((h) => h.where).join(", ")}`).toBe(true);
    }
  });
});
