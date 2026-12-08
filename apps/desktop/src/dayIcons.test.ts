import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { barDef, DAILY_NOTE_ICON, NEW_ITEMS, TODAY_ICON } from "@plainva/ui";
import { CalendarFold, Sun } from "lucide-react";
import { loadParser } from "../../../scripts/guards/dayArithmetic.mjs";
import { readDayIcons, scanDayIcons } from "../../../scripts/guards/dayIcons.mjs";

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
});
