import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { closureOf, code, MAX_PARTS, SHELLS, styles, valueOf, type Facts } from "@plainva/ui/testing/sourceFacts";

/**
 * One app bar grammar, and a palette that shows what it already knows (S19).
 *
 * The header over a working surface existed three times as an inline recipe:
 * the editor at 8/16 with `--border-color`, the base at 12/16 with the same,
 * the calendar at 8/12 with `--border-color-light`. Moving between an editor
 * and a database shifted the content line and changed the weight of the rule
 * above it — and no theme could reach any of it, because an inline style beats
 * a theme selector.
 *
 * The palette is the other half: the shared registry has carried `group` and
 * `icon` since the phone started using it (the phone renders both), while the
 * desktop listed 39 commands as one undifferentiated run.
 *
 * Asked of the syntax tree and of the stylesheets as rules (stability plan
 * R18): a line break, attributes or declarations in another order, a renamed
 * local or a part moved into a file of its own leave these green. Each
 * question asks the file it names by itself, except where the inventory calls
 * a move into an own part harmless (the bar's class: file and own parts, at
 * most MAX_PARTS of them; a surface with more is asked by itself).
 */

const SRC = fileURLToPath(new URL(".", import.meta.url));
const LOCALES = join(SRC, "..", "..", "..", "packages", "ui", "src", "locales");
/** A desktop file by itself as syntax-tree facts. */
const at = (...p: string[]) => code(`apps/desktop/src/${p.join("/")}`);
/** A desktop file with its own parts — where moving the markup into a part is harmless; a shell or a surface with many parts by itself. */
const withParts = (...p: string[]) => {
  const rel = `apps/desktop/src/${p.join("/")}`;
  return SHELLS.includes(rel) || closureOf(rel).length > MAX_PARTS + 1 ? code(rel) : code(rel, { parts: true });
};
const UI_CSS = "packages/ui/src/styles/ui.css";
const uiCss = () => styles(UI_CSS);
/** Where a selector's rules stand, for messages. */
const cssAt = (selector: string, file = UI_CSS) => styles(file).rulesFor(selector, null).map((r) => `${file}:${r.line}`).join(", ") || `${file}: no rule for ${selector}`;
/** Every node of the facts that answers the test. */
function nodesWhere<T extends ts.Node>(f: Facts, test: (n: ts.Node) => n is T): Array<{ node: T; where: string }> {
  const out: Array<{ node: T; where: string }> = [];
  for (const r of f.roots) {
    const visit = (n: ts.Node) => {
      if (test(n)) out.push({ node: n, where: `${r.rel}:${r.file.getLineAndCharacterOfPosition(n.getStart(r.file)).line + 1}` });
      ts.forEachChild(n, visit);
    };
    visit(r.node);
  }
  return out;
}
const isNamed = (n: ts.Node, name: string) => ts.isIdentifier(n) && n.text === name;

describe("one app bar grammar", () => {
  it("defines the bar once, from tokens", () => {
    expect(uiCss().decl(".pv-appbar", "padding"), `the bar's padding comes from the space tokens — ${cssAt(".pv-appbar")}`).toBe("var(--space-2) var(--space-3)");
    expect(uiCss().decl(".pv-appbar", "border-bottom"), `the bar's rule is the light border token — ${cssAt(".pv-appbar")}`).toBe("1px solid var(--border-color-light)");
  });

  /**
   * How many elements in a file still spell a header for themselves: an inline
   * `padding` TOGETHER WITH an inline `borderBottom`. The three remaining ones
   * are banners in the editor (a read-only notice, two conflict warnings) —
   * they are notices over the document, not the bar above it. The numbers only
   * ever go down; a fourth header idiom fails this.
   */
  const INLINE_HEADERS: Array<[name: string, parts: string[], budget: number]> = [
    ["Editor", ["components", "Editor.tsx"], 3],
    ["BaseViewer", ["components", "BaseViewer.tsx"], 0],
    ["CalendarView", ["components", "pimcal", "CalendarView.tsx"], 0],
  ];

  for (const [file, parts, budget] of INLINE_HEADERS) {
    it(`${file} wears the bar instead of its own recipe`, () => {
      const surface = withParts(...parts);
      expect(surface.elementsWith({ className: (v) => v.split(/\s+/).includes("pv-appbar") }).length, `the surface wears the shared bar (class pv-appbar) — ${surface.where}`).toBeGreaterThan(0);
      // An element whose inline style sets both a bottom border and a padding,
      // in whatever order and spelling of the style object, written inline or
      // held in a constant of the file (the file itself: the budget is the file's).
      const spelled = at(...parts).elementsWith({
        style: (v) => /\bborderBottom\b/.test(v) && /\bpadding(Top|Bottom|Left|Right|Inline|Block)?\b/.test(v),
      });
      expect(spelled.length <= budget, `a header over a working surface is .pv-appbar, not an inline padding + borderBottom: ${spelled.length} for a budget of ${budget} — ${spelled.map((e) => e.where).join(", ")}`).toBe(true);
    });
  }

  it("is reachable by both easter-egg themes", () => {
    // The reason the grammar is worth having: LCARS paints a colour block where
    // a surface begins and Win95 draws a bevel — neither can touch an inline
    // style. `designGuards` enforces the rule; this names the intent.
    for (const theme of ["lcars", "win95"]) {
      const sheet = styles(`packages/ui/src/themes/${theme}.css`);
      expect(sheet.rules.some((r) => r.selectors.some((sel) => /\.pv-appbar(?![\w-])/.test(sel))), `the theme styles .pv-appbar — packages/ui/src/themes/${theme}.css`).toBe(true);
    }
  });

  it("leaves the mail toolbar its own tint, on purpose", () => {
    // `.pv-mail-toolbar` is an action bar OVER A LIST, not a header over a
    // document: it carries its own container surface and wraps. Named here so
    // the exception stays a decision.
    const MAIL_CSS = "apps/desktop/src/components/mail/mail.css";
    const toolbar = styles(MAIL_CSS).rulesFor(".pv-mail-toolbar", null).flatMap((r) => r.decls);
    expect(toolbar.some(([p, v]) => /^background(-color)?$/.test(p) && v.includes("surface-container-low")), `the mail toolbar keeps its surface-container-low tint — ${cssAt(".pv-mail-toolbar", MAIL_CSS)}`).toBe(true);
  });
});

describe("the command palette shows the vocabulary it has", () => {
  it("renders the registry's groups and icons", () => {
    const palette = at("components", "CommandPalette.tsx");
    expect(palette.uses("COMMAND_GROUPS"), `the palette reads the registry's COMMAND_GROUPS — ${palette.where}`).toBe(true);
    expect(palette.elementsWith({ className: (v) => v.split(/\s+/).includes("pv-menu-label") }).length, `the palette heads each group with a pv-menu-label — ${palette.where}`).toBeGreaterThan(0);
    // A command's own icon is drawn: a local taken from `<command>.icon` is an element.
    const icons = palette.declarations().filter((d) => {
      const init = d.init.roots[0].node;
      return ts.isPropertyAccessExpression(init) && init.name.text === "icon";
    });
    expect(icons.some((d) => palette.elementsOf(d.name).length > 0), `a local taken from <command>.icon is drawn as an element — ${icons.map((d) => d.at.where).join(", ") || palette.where}`).toBe(true);
  });

  it("indexes what the eye sees, not what the filter returned", () => {
    // Measured in a browser before it was believed: indexing the FILTERED
    // array while rendering in group order put the initial highlight on row 19
    // and made the first arrow-down jump to the top. The selection runs over
    // the flattened rendered sequence, and both the arrows and the click use
    // that same array.
    const palette = at("components", "CommandPalette.tsx");
    // The flattened rendered sequence: a local made by flattening the groups…
    const sequences = palette.declarations().filter((d) => d.init.calls("flatMap")).map((d) => d.name);
    expect(sequences, `the palette flattens its groups into one rendered sequence — ${palette.where}`).not.toEqual([]);
    // …the arrows are bounded by its length…
    const bounded = nodesWhere(palette, ts.isBinaryExpression).filter(({ node: b }) => {
      const left = b.left;
      return (
        b.operatorToken.kind === ts.SyntaxKind.MinusToken &&
        ts.isPropertyAccessExpression(left) &&
        left.name.text === "length" &&
        sequences.some((n) => isNamed(left.expression, n)) &&
        valueOf(b.right) === 1
      );
    });
    expect(bounded.map((b) => b.where), `the arrows stop at <sequence>.length - 1 (${sequences.join(", ")}) — ${palette.where}`).not.toEqual([]);
    // …Enter runs the entry at the selection in it…
    const enter = palette.conditionals().filter((c) => c.test.mentions("Enter"));
    expect(
      enter.some((c) => nodesWhere(c.then, ts.isElementAccessExpression).some(({ node: e }) => sequences.some((n) => isNamed(e.expression, n)))),
      `Enter runs <sequence>[selection] — ${enter.map((c) => c.at.where).join(", ") || palette.where}`,
    ).toBe(true);
    // …and the rendered row takes its index from it.
    expect(
      palette.callsOf("indexOf").some((c) => {
        const target = c.target;
        return ts.isPropertyAccessExpression(target) && sequences.some((n) => isNamed(target.expression, n));
      }),
      `the rendered row takes its index from the rendered order (<sequence>.indexOf) — ${palette.where}`,
    ).toBe(true);
  });

  it("names every group in every language", () => {
    for (const lang of ["en", "de", "fr", "es", "it", "nl", "pl", "pt-BR", "ja", "zh-CN"]) {
      const dict = JSON.parse(readFileSync(join(LOCALES, `${lang}.json`), "utf8")) as {
        palette: { group?: Record<string, string> };
      };
      for (const g of ["create", "open", "note", "view", "vault", "app"]) {
        expect(dict.palette.group?.[g], `${lang} lacks palette.group.${g}`).toBeTruthy();
      }
    }
  });
});
