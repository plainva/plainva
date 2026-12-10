import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { barDef, DAILY_NOTE_ICON, NEW_ITEMS, TODAY_ICON } from "@plainva/ui";
import { CalendarFold, Sun } from "lucide-react";
import { loadParser } from "../../../scripts/guards/dayArithmetic.mjs";
import { dailyIconRight, PREFILTER, readDayIcons, scanDayIcons } from "../../../scripts/guards/dayIcons.mjs";

/**
 * "Today" is the sun, the daily note a calendar leaf with a folded corner (maintainer, 2026-12-07: "Tageseintrag:
 * Variante A bitte"). The reading lives in `scripts/guards/dayIcons.mjs`; the phone's package runs it too
 * (`apps/mobile/src/dayIcons.test.tsx`).
 */
const ROOT = resolve(__dirname, "../../..");
const parseSync = await loadParser(ROOT);

describe("the daily note and Today wear two signs", () => {
  it("holds a daily-note place in a file named for the sun too, and reads no frozen fixture", () => {
    const root = mkdtempSync(join(tmpdir(), "day-icons-"));
    try {
      const at = (rel: string, code: string) => { mkdirSync(join(root, dirname(rel)), { recursive: true }); writeFileSync(join(root, rel), code); };
      for (const dir of ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"]) mkdirSync(join(root, dir), { recursive: true });
      at("packages/ui/src/components/ui/DuePicker.tsx", 'import { Sun } from "lucide-react"; const a = { labelKey: "sidebar.newDaily", icon: Sun };');
      at("apps/desktop/src/services/__fixtures__/old.ts", 'import { Sun } from "lucide-react"; const a = { labelKey: "sidebar.newDaily", icon: Sun };');
      const scan = scanDayIcons(root, parseSync as never);
      expect(scan.wrong.map((w) => w.split(":")[0])).toEqual(["packages/ui/src/components/ui/DuePicker.tsx"]);
      expect(scan.sunUnnamed).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("has one source for each, and they differ", () => {
    expect(TODAY_ICON).toBe(Sun);
    expect(DAILY_NOTE_ICON).toBe(CalendarFold);
    expect(DAILY_NOTE_ICON).not.toBe(TODAY_ICON);
  });

  it("gives the daily note its sign in the New menu, the palette and the rail; Today keeps the sun", () => {
    expect(NEW_ITEMS.daily.icon).toBe(DAILY_NOTE_ICON);
    const ribbon = barDef("ribbon").areas;
    expect(ribbon.find((a) => a.id === "daily")?.icon).toBe(DAILY_NOTE_ICON);
    expect(ribbon.find((a) => a.id === "today")?.icon).toBe(TODAY_ICON);
    expect(barDef("mobileBar").areas.find((a) => a.id === "today")?.icon).toBe(TODAY_ICON);
  });

  it("finds no daily-note place with the sun and no file that takes the sun without a reason", () => {
    const scan = scanDayIcons(ROOT, parseSync as never);
    expect(scan.wrong, "a daily-note place draws the sun or Today's sign: give it DAILY_NOTE_ICON").toEqual([]);
    expect(scan.sunUnnamed, "the sun taken from lucide: use TODAY_ICON, or name the place in scripts/guards/dayIcons.mjs").toEqual([]);
    expect(scan.staleAllowed).toEqual([]);
    // The places it guards: the rail and the New catalogue, the ribbon's entry, the calendar's day menu, both journal cards.
    for (const at of ["packages/ui/src/services/barLayout.ts", "packages/ui/src/lib/newCatalog.ts", "apps/desktop/src/components/AppRibbon.tsx", "apps/desktop/src/components/CalendarWidget.tsx", "apps/desktop/src/components/journal/JournalView.tsx", "apps/mobile/src/screens/JournalScreen.tsx"]) {
      expect(scan.seen.some((s) => s.startsWith(`${at}:`)), at).toBe(true);
    }
  });

  it("sees the sun in every spelling a daily-note place could take it", () => {
    const wrong = (code: string) => {
      const r = readDayIcons(code, "probe.tsx", parseSync as never);
      return { sun: r.sunImport, places: r.places.length, right: r.places.every((p) => p.names.has("DAILY_NOTE_ICON") && !p.names.has("TODAY_ICON") && !p.names.has("Sun")) };
    };
    expect(wrong('import { Sun } from "lucide-react"; const a = { labelKey: "sidebar.newDaily", icon: Sun };')).toEqual({ sun: true, places: 1, right: false });
    expect(wrong('import { Sun as Day } from "lucide-react"; const a = { titleKey: "sidebar.newDaily", icon: Day };')).toEqual({ sun: true, places: 1, right: false });
    expect(wrong('import { TODAY_ICON } from "@plainva/ui"; const a = { labelKey: "sidebar.newDaily", icon: TODAY_ICON };').right).toBe(false);
    expect(wrong('const e = <MenuItem icon={<TODAY_ICON size={1} />}>{t("sidebar.newDaily")}</MenuItem>;').right).toBe(false);
    expect(wrong('const e = <Row icon={<DAILY_NOTE_ICON size={1} />} title={t("journal.dailyCard", { date })} />;')).toEqual({ sun: false, places: 1, right: true });
    expect(wrong('const e = <Row icon={<TODAY_ICON size={1} />} title={t("today.open")} />;').places).toBe(0);
    // Every way to the sun (review daily-icon-1, follow-up 2).
    expect(wrong('import * as L from "lucide-react"; const x = L.Sun;').sun, "namespace").toBe(true);
    expect(wrong('import { icons } from "lucide-react"; const x = icons.Sun;').sun, "the icons map").toBe(true);
    expect(wrong('import Sun from "lucide-react/dist/esm/icons/sun";').sun, "deep import").toBe(true);
    expect(wrong('export { Sun } from "lucide-react";').sun, "re-export").toBe(true);
    expect(wrong('export * from "lucide-react";').sun, "re-export of all").toBe(true);
    expect(wrong('import * as L from "lucide-react"; const x = L.Moon;').sun).toBe(false);
    // New daily-note places under other words and keys.
    expect(wrong('const a = { label: "sidebar.newDaily", icon: TODAY_ICON };')).toEqual({ sun: false, places: 1, right: false });
    expect(wrong('const e = <Row icon={<TODAY_ICON size={1} />} title={t("mobile.todayDailyCard")} />;')).toEqual({ sun: false, places: 1, right: false });
    expect(wrong('const e = <MenuItem icon={<TODAY_ICON size={1} />}>{t(NEW_ITEMS.daily.titleKey)}</MenuItem>;')).toEqual({ sun: false, places: 1, right: false });
    // No false alarm: an id "daily" alone is no daily note (a repetition "daily" with a sign of its own).
    expect(wrong('const f = [{ id: "daily", label: t("tasks.repeatDaily"), icon: Repeat }];').places, "repetition").toBe(0);
    // The AI's "daily orientation" is no daily note.
    expect(wrong('const s = [{ name: "daily-orientation", key: "daily", icon: CalendarCheck }];').places).toBe(0);
    expect(wrong('const r = { daily: { key: "daily", label: t(NEW_ITEMS.daily.titleKey), icon: <TODAY_ICON size={1} /> } };')).toEqual({ sun: false, places: 1, right: false });
  });

  // The ways that survived the first round of review daily-icon-nachzug (follow-up 2), and its false alarm (3).
  it("sees the sun through a .mjs path, a deep re-export, the lucide package, a cast and a name given as a string", () => {
    const sun = (code: string) => readDayIcons(code, "probe.tsx", parseSync as never).sunImport;
    expect(sun('import Sun from "lucide-react/dist/esm/icons/sun.mjs";'), ".mjs").toBe(true);
    expect(sun('export { default as Day } from "lucide-react/dist/esm/icons/sun";'), "deep re-export").toBe(true);
    expect(sun('import { Sun } from "lucide";'), "the lucide package").toBe(true);
    expect(sun('import * as L from "lucide"; const x = L.Sun;'), "the lucide package's namespace").toBe(true);
    expect(sun('import * as D from "lucide-react"; const x = (D as any).Sun;'), "a cast").toBe(true);
    expect(sun('import * as D from "lucide-react"; const x = D!.Sun;'), "a non-null assertion").toBe(true);
    expect(sun('const e = <DocIcon icon="lucide:sun" />;'), "the sun as an icon string").toBe(true);
    expect(sun('import { DynamicIcon } from "lucide-react/dynamic"; const e = <DynamicIcon name="sun" />;'), "the sun by name").toBe(true);
    // Not the sun: another icon by name, a "sun" that is no icon's name, the moon through a cast.
    expect(sun('import { DynamicIcon } from "lucide-react/dynamic"; const e = <DynamicIcon name="moon" />;')).toBe(false);
    expect(sun('const e = <Theme name="sun" />;')).toBe(false);
    expect(sun('import * as D from "lucide-react"; const x = (D as any).Moon;')).toBe(false);
  });

  it("takes a handler that creates a daily note for no daily-note place", () => {
    const places = (code: string) => readDayIcons(code, "probe.tsx", parseSync as never).places.length;
    expect(places('const a = { icon: Plus, run: () => create(NEW_ITEMS.daily.commandId) };'), "run").toBe(0);
    expect(places('const e = <MenuItem icon={<Plus />} onSelect={() => create(NEW_ITEMS.daily.commandId)}>{t("common.new")}</MenuItem>;'), "onSelect").toBe(0);
    // Its label still makes it one.
    expect(places('const a = { icon: Plus, label: t(NEW_ITEMS.daily.titleKey), run: () => create(NEW_ITEMS.daily.commandId) };')).toBe(1);
  });

  // The cases of review daily-icon-nachzug-2-1 (out/mutants.txt), each as the reading meets it.
  it("sees SunIcon and LucideSun, and parses the file that only names them (H2: N1–N4)", () => {
    const sun = (code: string) => readDayIcons(code, "probe.ts", parseSync as never).sunImport;
    const cases = [
      'import { SunIcon } from "lucide-react";\nexport const S = SunIcon;\n',
      'import { LucideSun } from "lucide-react";\nexport const S = LucideSun;\n',
      'import * as L from "lucide-react";\nexport const S = L.SunIcon;\n',
      'export { SunIcon as DaySign } from "lucide-react";\n',
    ];
    for (const code of cases) {
      expect(sun(code), code).toBe(true);
      expect(PREFILTER.test(code), `parsed at all: ${code}`).toBe(true);
    }
  });

  it("takes every neighbour of an icon but a handler for what names the place (H3: P1–P3)", () => {
    const places = (code: string) => readDayIcons(code, "probe.ts", parseSync as never).places;
    for (const code of [
      'const P = { tip: t("sidebar.newDaily"), icon: TODAY_ICON };',
      'const P = { ariaLabel: t("journal.dailyCard"), icon: TODAY_ICON };',
      'const P = { descriptionKey: "mobile.todayDailyCard", icon: TODAY_ICON };',
    ]) {
      expect(places(code), code).toHaveLength(1);
      expect(dailyIconRight(places(code)[0]!.names), code).toBe(false);
    }
    // Handlers stay quiet (the false alarms of the round before): run, onSelect, onClick.
    expect(places('const a = { icon: Plus, onClick: () => create(NEW_ITEMS.daily.commandId) };')).toHaveLength(0);
  });

  it("draws the sun from name=\"sun\" only on an element taken from lucide (F3, N7)", () => {
    const sun = (code: string) => readDayIcons(code, "probe.tsx", parseSync as never).sunImport;
    expect(sun('import { DynamicIcon } from "lucide-react/dynamic"; const e = <DynamicIcon name=\'sun\' />;'), "single quotes").toBe(true);
    expect(sun('import { DynamicIcon } from "lucide-react/dynamic"; const e = <DynamicIcon name={"sun"} />;'), "an expression").toBe(true);
    expect(sun('const e = <ThemeIcon name="sun" />;'), "an icon of the app's own").toBe(false);
    // N7 of the round: an element that is not lucide's draws no lucide sun, so it is no finding (rule 6 over rule 7).
    expect(sun("export const S = () => <AppIcon name='sun' />;")).toBe(false);
  });

  it("sees a folder index and a dynamic import from a skipped folder (F1: S1)", () => {
    const skipped = (code: string) => readDayIcons(code, "probe.ts", parseSync as never).skippedImport;
    const s1 = 'import { x } from "../testing";\nexport const y = x;\n';
    expect(skipped(s1)).toBe("../testing");
    expect(PREFILTER.test(s1)).toBe(true);
    expect(skipped('export const load = () => import("../testing/helpers");')).toBe("../testing/helpers");
  });

  it("parses a re-export of all in every spacing (review daily-icon-nachzug-2-2, S3)", () => {
    for (const code of ['export*from "lucide-react";\n', 'export  * from "lucide-react";\n', 'export\n* from "lucide-react";\n']) {
      expect(PREFILTER.test(code), JSON.stringify(code)).toBe(true);
      expect(readDayIcons(code, "probe.ts", parseSync as never).sunImport, JSON.stringify(code)).toBe(true);
    }
  });

  it("takes only a function for a handler, so a key named like one still names the place (F1)", () => {
    const places = (code: string) => readDayIcons(code, "probe.tsx", parseSync as never).places;
    expect(places('const a = { onLabel: "sidebar.newDaily", icon: TODAY_ICON };')).toHaveLength(1);
    expect(places('const a = { onSelect: () => open(NEW_ITEMS.daily.commandId), icon: Plus };')).toHaveLength(0);
    expect(places('const e = <Row icon={<Plus />} onTitle="sidebar.newDaily" />;')).toHaveLength(1);
    expect(places('const e = <Row icon={<Plus />} onClick={() => open(NEW_ITEMS.daily.commandId)} />;')).toHaveLength(0);
  });

  it("finds no file of the app that imports from a folder it skips", () => {
    const scan = scanDayIcons(ROOT, parseSync as never);
    expect(scan.skippedImports, "code under testing/, __tests__/ or __fixtures__/ is not read: do not import it").toEqual([]);
    expect(readDayIcons('import { x } from "../services/__fixtures__/old";', "probe.ts", parseSync as never).skippedImport).toBe("../services/__fixtures__/old");
    expect(readDayIcons('import { x } from "../testingTools";', "probe.ts", parseSync as never).skippedImport).toBeNull();
  });
});
