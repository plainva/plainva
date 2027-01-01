import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * Only `cardOf` (packages/ui/src/base/pinboardCache.ts) cuts a pinboard card:
 * a cut card's task ordinals are read from the whole note there, and a card cut
 * anywhere else would draw boxes numbered by its cut, where the tick reads the
 * whole note (reviews of `aufgaben-im-eigenschaftenblock`, H1 and F9). A card
 * as long as the cut that did not come from `cardOf` is drawn without numbers
 * (`parsedPinboardCard`); this guard keeps the ways a card takes few enough to
 * read: who parses a card, who knows the limit, who builds card data.
 */
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..", "..");
const TREES = ["packages/ui/src", "apps/desktop/src", "apps/mobile/src"];

function sources(): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) { if (name !== "node_modules" && name !== "__fixtures__") walk(full); continue; }
      if (!/\.(ts|tsx)$/.test(name) || /\.test\.(ts|tsx)$/.test(name) || /\.spec\.ts$/.test(name)) continue;
      out.push({ path: relative(root, full).split("\\").join("/"), text: readFileSync(full, "utf8") });
    }
  };
  for (const tree of TREES) walk(join(root, tree));
  return out;
}
const files = sources();
const using = (pattern: RegExp) => files.filter((f) => pattern.test(f.text)).map((f) => f.path).sort();

describe("only cardOf cuts a pinboard card", () => {
  it("parses a card in the two pinboards only, from the cache", () => {
    expect(using(/parsedPinboardCard\(/)).toEqual([
      "apps/desktop/src/components/base/BasePinboardView.tsx",
      "apps/mobile/src/screens/base/PinboardView.tsx",
      "packages/ui/src/base/pinboardCache.ts",
    ]);
    for (const view of ["apps/desktop/src/components/base/BasePinboardView.tsx", "apps/mobile/src/screens/base/PinboardView.tsx"]) {
      const text = files.find((f) => f.path === view)!.text;
      // The card handed on is the cache's, as `usePinboardCards` reads it.
      expect(text).toMatch(/const data = cardData\[path\] \?\? \{ content: "", tags: \[\], ctime: row\["file\.ctime"\] \?\? null \};\s*const parsed = parsedPinboardCard\(data\);/);
      expect(text).toMatch(/const cardData = previews\.data;/);
    }
  });
  it("knows the limit in one file, and cuts there in one place", () => {
    expect(using(/CARD_TEXT_LIMIT/)).toEqual(["packages/ui/src/base/pinboardCache.ts"]);
    const cache = files.find((f) => f.path === "packages/ui/src/base/pinboardCache.ts")!.text;
    // One cut of a card's text, in `cardOf`; no other text is cut there.
    expect(cache.match(/\.slice\(0, CARD_TEXT_LIMIT\)/g)).toHaveLength(1);
    expect(cache.match(/content\.slice\(|content\.substring\(|content\.substr\(/g)).toHaveLength(1);
    expect(cache).toMatch(/content: incoming\.content\.slice\(0, CARD_TEXT_LIMIT\)/);
    expect(cache).toMatch(/const card = incoming && cardOf\(incoming\);/);
  });
  it("builds card data only where it is read and kept", () => {
    expect(using(/NoteCardData/)).toEqual([
      "apps/desktop/src/components/base/BasePinboardView.tsx",
      "apps/mobile/src/screens/base/PinboardView.tsx",
      "packages/ui/src/base/pinboardCache.ts",
      "packages/ui/src/base/usePinboardCards.ts",
    ]);
  });
});
