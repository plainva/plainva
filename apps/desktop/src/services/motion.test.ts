// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The motion setting from the store to its effect (issue 245; review
 * bewegung-desktop-1, F3).
 *
 * The browser test (`e2e/motionSetting.spec.ts`) proves what the attribute
 * does in a real engine. This one proves the way there: what a start reads
 * from the store, what a choice stores, applies and tells the other windows,
 * that somebody who never touched the setting sees exactly what the system
 * says, and that a value the phone kept in 0.9.5 means the same now.
 */
const settings = new Map<string, unknown>();
let storeFails = false;
const broadcasts: unknown[] = [];

vi.mock("./settingsStore", () => ({
  getSettingsStore: async () => {
    if (storeFails) throw new Error("no store");
    return {
      get: async (key: string) => settings.get(key),
      set: async (key: string, value: unknown) => { settings.set(key, value); },
      delete: async (key: string) => { settings.delete(key); },
      save: async () => {},
    };
  },
}));
vi.mock("./windowBus", () => ({
  getWindowBus: async () => ({
    broadcast: async (_event: string, payload: unknown) => { broadcasts.push(payload); },
    onBroadcast: async () => {},
  }),
}));

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { applyMotionPref, motionReduced, readMotionPref, scrollMotion, MOTION_PREF_KEY, PROFILE_FIELDS, travelsWithVault } from "@plainva/ui";
import { getStoredMotionPref, initMotionPref, setStoredMotionPref } from "./motion";

let systemReduce = false;
const root = () => document.documentElement;

beforeEach(() => {
  settings.clear();
  storeFails = false;
  broadcasts.length = 0;
  root().removeAttribute("data-motion");
  window.matchMedia = ((query: string) => ({
    matches: query.includes("reduce") && systemReduce,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
});

describe("somebody who never touched the setting", () => {
  it("gets no attribute from an empty or a failing store, and motion as the system says", async () => {
    for (const reduce of [false, true]) {
      systemReduce = reduce;
      for (const fails of [false, true]) {
        storeFails = fails;
        root().removeAttribute("data-motion");
        initMotionPref();
        await new Promise((resolve) => setTimeout(resolve, 5));
        expect(root().hasAttribute("data-motion")).toBe(false);
        expect(motionReduced()).toBe(reduce);
        expect(await getStoredMotionPref()).toBe("system");
      }
    }
  });
});

describe("a value the phone kept in 0.9.5", () => {
  /** The phone's applier before the shared block (mobileSettings.applyTheme at 2cfb8e141). */
  function applyAsIn095(motion: unknown) {
    if (motion === "system") root().removeAttribute("data-motion");
    else root().setAttribute("data-motion", String(motion));
  }
  /** What the stylesheets tell apart: "on", "off", anything else is "system". */
  const seenAs = (attribute: string | null) => (attribute === "on" || attribute === "off" ? attribute : "system");

  it("reads the same for system, on, off and odd values", () => {
    for (const value of ["system", "on", "off", undefined, null, "", "OFF", 1, true]) {
      applyAsIn095(value);
      const before = seenAs(root().getAttribute("data-motion"));
      root().removeAttribute("data-motion");
      applyMotionPref(readMotionPref(value));
      expect([String(value), seenAs(root().getAttribute("data-motion"))]).toEqual([String(value), before]);
    }
  });
});

describe("a choice on the desktop", () => {
  it("is stored under the shared key, applied, sent to the other windows once, and read back at the next start", async () => {
    for (const pref of ["off", "on", "system"] as const) {
      broadcasts.length = 0;
      await setStoredMotionPref(pref);
      expect(settings.get(MOTION_PREF_KEY)).toBe(pref);
      expect(root().getAttribute("data-motion")).toBe(pref === "system" ? null : pref);
      expect(broadcasts).toEqual([{ domain: "appearance" }]);
      root().removeAttribute("data-motion");
      initMotionPref();
      await vi.waitFor(() => expect(root().getAttribute("data-motion")).toBe(pref === "system" ? null : pref));
    }
  });

  it("decides motionReduced: the choice first, the system only under System", () => {
    const seen: string[] = [];
    for (const reduce of [false, true]) {
      for (const pref of ["system", "on", "off"] as const) {
        systemReduce = reduce;
        applyMotionPref(pref);
        seen.push(`${reduce ? "reduce" : "allow"}/${pref}=${motionReduced()}`);
      }
    }
    expect(seen).toEqual(["allow/system=false", "allow/on=false", "allow/off=true", "reduce/system=true", "reduce/on=false", "reduce/off=true"]);
  });
});

describe("where the value lives", () => {
  it("is this device only: no profile field in either shell", () => {
    const hits = PROFILE_FIELDS.filter((field) => {
      const keys = field as { logical: string; mobile?: string; desktop?: string };
      return keys.logical === "motion" || keys.mobile === "motion" || keys.desktop === "motion";
    });
    expect(hits).toEqual([]);
    expect(() => travelsWithVault("motion", "desktop")).toThrow(/no profile field/);
  });
});

describe("a scroll that would glide", () => {
  it("glides only while motion is on", () => {
    const seen: string[] = [];
    for (const reduce of [false, true]) {
      for (const pref of ["system", "on", "off"] as const) {
        systemReduce = reduce;
        applyMotionPref(pref);
        seen.push(`${reduce ? "reduce" : "allow"}/${pref}=${scrollMotion()}`);
      }
    }
    expect(seen).toEqual(["allow/system=smooth", "allow/on=smooth", "allow/off=auto", "reduce/system=auto", "reduce/on=smooth", "reduce/off=auto"]);
  });

  it("takes its behavior from scrollMotion in every shell, never a written \"smooth\"", () => {
    // Review bewegung-desktop-1, F2: three jumps in the editor and the journal
    // glided under "Off". The phone's journal had the same line.
    const repo = resolve(__dirname, "..", "..", "..", "..");
    const roots = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"].map((folder) => join(repo, folder));
    const files: string[] = [];
    const walk = (folder: string) => {
      for (const name of readdirSync(folder)) {
        const path = join(folder, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(path);
      }
    };
    roots.forEach(walk);
    expect(files.length).toBeGreaterThan(500);
    const written = files
      .filter((file) => !file.endsWith(join("lib", "motion.ts")))
      .filter((file) => /behavior\s*:\s*["'`]smooth["'`]/.test(readFileSync(file, "utf8")))
      .map((file) => relative(repo, file));
    expect(written).toEqual([]);
  });
});
