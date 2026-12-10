import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A day line's tag that is a button (`DayLine` with `onTag`: a late task's "since" opens the date sheet) wears the
 * tag's look and never a browser button's — in any tone, in both shells (review of the phone's follow-up 5, F1: a
 * quiet tag was drawn on the browser's grey face, rgb(239, 239, 239), because the button rule set no background).
 * As a class: the one rule for a button tag takes away everything a browser gives a button, and it is weak enough
 * (`:where`) that every tone draws over it; no other rule anywhere names a button tag.
 */

const REPO = join(__dirname, "../../..");
const SHEETS = ["packages/ui/src/styles/ui.css", "apps/mobile/src/mobile.css", "apps/desktop/src/App.css"];
const sheet = (rel: string) => {
  try {
    return readFileSync(join(REPO, rel), "utf8");
  } catch {
    return "";
  }
};
/** Every rule as [selector, body], comments taken out. */
const rules = (css: string) =>
  [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [m[1]!.trim(), m[2]!] as const);
const declares = (body: string, prop: string) => new RegExp(`(^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(body)?.[2]?.trim();

describe("a day line's tag that is a button", () => {
  const ui = rules(sheet(SHEETS[0]!));
  const buttonRules = SHEETS.flatMap((rel) => rules(sheet(rel)).filter(([sel]) => /button[^,{]*\.pv-dayline-tag|\.pv-dayline-tag[^,{]*button/.test(sel)).map(([sel, body]) => ({ rel, sel, body })));

  it("has exactly one rule, in the shared sheet, and it is no stronger than the class", () => {
    expect(buttonRules.map((r) => `${r.rel}: ${r.sel}`)).toEqual(["packages/ui/src/styles/ui.css: :where(button).pv-dayline-tag"]);
  });

  it("takes away the browser's face, frame, padding and colour", () => {
    const body = buttonRules[0]!.body;
    expect(declares(body, "appearance")).toBe("none");
    expect(declares(body, "border")).toBe("0");
    expect(declares(body, "padding")).toBe("0");
    expect(declares(body, "background")).toBe("none");
    expect(declares(body, "color")).toBe("inherit");
    expect(declares(body, "font")).toBe("inherit");
  });

  it("comes before every tone, so each tone's colour, face and padding draw over it", () => {
    const at = (sel: string) => ui.findIndex(([s]) => s === sel);
    const button = at(":where(button).pv-dayline-tag");
    const tones = ui.map(([s], i) => [s, i] as const).filter(([s]) => /^\.pv-dayline-tag--[a-z]+$/.test(s));
    expect(tones.map(([s]) => s)).toEqual([".pv-dayline-tag--quiet", ".pv-dayline-tag--warning"]);
    for (const [, i] of tones) expect(i).toBeGreaterThan(button);
  });

  it("draws the warning tone as the chip of mockups D and T1: round ends", () => {
    const warning = ui.find(([s]) => s === ".pv-dayline-tag--warning")![1];
    expect(declares(warning, "border-radius")).toBe("var(--radius-pill)");
    expect(declares(warning, "background")).toBe("var(--warning-bg)");
  });
});
