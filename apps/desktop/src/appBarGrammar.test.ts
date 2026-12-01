import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { code, styles } from "./test-sourceFacts";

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
 * local or a part moved into a file of its own leave these green.
 */

const SRC = fileURLToPath(new URL(".", import.meta.url));
const LOCALES = join(SRC, "..", "..", "..", "packages", "ui", "src", "locales");
/** A desktop file (and its own parts) as syntax-tree facts. */
const at = (alone: boolean, ...p: string[]) => code(`apps/desktop/src/${p.join("/")}`, { alone });
const uiCss = () => styles("packages/ui/src/styles/ui.css");

describe("one app bar grammar", () => {
  it("defines the bar once, from tokens", () => {
    expect(uiCss().decl(".pv-appbar", "padding")).toBe("var(--space-2) var(--space-3)");
    expect(uiCss().decl(".pv-appbar", "border-bottom")).toBe("1px solid var(--border-color-light)");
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
      expect(at(false, ...parts).elementsWith({ className: /(^|\s)pv-appbar(\s|$)/ }).length, `${file} does not use the shared bar`).toBeGreaterThan(0);
      // An element whose inline style sets both a bottom border and a padding,
      // in whatever order and spelling of the style object (the file itself:
      // the budget is the file's).
      const spelled = at(true, ...parts).elementsWith({
        style: (v) => /\bborderBottom\b/.test(v) && /\bpadding(Top|Bottom|Left|Right|Inline|Block)?\b/.test(v),
      }).length;
      expect(spelled, `${file}: ${spelled} element(s) spell a header inline, budget ${budget}`).toBeLessThanOrEqual(budget);
    });
  }

  it("is reachable by both easter-egg themes", () => {
    // The reason the grammar is worth having: LCARS paints a colour block where
    // a surface begins and Win95 draws a bevel — neither can touch an inline
    // style. `designGuards` enforces the rule; this names the intent.
    for (const theme of ["lcars", "win95"]) {
      const sheet = styles(`packages/ui/src/themes/${theme}.css`);
      expect(sheet.rules.some((r) => r.selectors.some((sel) => /\.pv-appbar(?![\w-])/.test(sel))), theme).toBe(true);
    }
  });

  it("leaves the mail toolbar its own tint, on purpose", () => {
    // `.pv-mail-toolbar` is an action bar OVER A LIST, not a header over a
    // document: it carries its own container surface and wraps. Named here so
    // the exception stays a decision.
    const toolbar = styles("apps/desktop/src/components/mail/mail.css").rulesFor(".pv-mail-toolbar", null).flatMap((r) => r.decls);
    expect(toolbar.some(([p, v]) => /^background(-color)?$/.test(p) && v.includes("surface-container-low"))).toBe(true);
  });
});

describe("the command palette shows the vocabulary it has", () => {
  it("renders the registry's groups and icons", () => {
    const palette = at(false, "components", "CommandPalette.tsx");
    expect(palette.uses("COMMAND_GROUPS")).toBe(true);
    expect(palette.elementsWith({ className: /(^|\s)pv-menu-label(\s|$)/ }).length).toBeGreaterThan(0);
    // A command's own icon is drawn: a local taken from `<command>.icon` is an element.
    const icons = palette.declarations().filter((d) => /\.icon$/.test(d.init.text)).map((d) => d.name);
    expect(icons.some((name) => palette.elementsOf(name).length > 0)).toBe(true);
  });

  it("indexes what the eye sees, not what the filter returned", () => {
    // Measured in a browser before it was believed: indexing the FILTERED
    // array while rendering in group order put the initial highlight on row 19
    // and made the first arrow-down jump to the top. The selection runs over
    // the flattened rendered sequence, and both the arrows and the click use
    // that same array.
    const palette = at(false, "components", "CommandPalette.tsx");
    // The flattened rendered sequence: a local made by flattening the groups…
    const sequences = palette.declarations().filter((d) => d.init.calls("flatMap")).map((d) => d.name);
    expect(sequences.length).toBeGreaterThan(0);
    const ofSequence = (pattern: (name: string) => RegExp) => sequences.some((name) => pattern(name).test(palette.text));
    // …the arrows are bounded by its length…
    expect(ofSequence((n) => new RegExp(`\\b${n}\\.length - 1\\b`))).toBe(true);
    // …Enter runs the entry at the selection in it…
    const enter = palette.conditionals().filter((c) => c.test.mentions("Enter"));
    expect(enter.some((c) => sequences.some((n) => new RegExp(`\\b${n}\\[\\w+\\]`).test(c.then.text)))).toBe(true);
    // …and the rendered row takes its index from it.
    expect(
      palette.callsOf("indexOf").some((c) => sequences.some((n) => c.callee === `${n}.indexOf`)),
      "the rendered row must take its index from the rendered order",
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
