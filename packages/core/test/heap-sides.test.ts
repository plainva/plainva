import { describe, expect, it } from "vitest";
import { FINE_STEP_MB, growsWithNote, jitterKb, judgedSides, leastNear, leastOnLadder, NOISE_MB, PLANT_MB, searchedFrom, SEEDS, seedsOf } from "../scripts/perf/heapSides.ts";
import { CHECKED_ALONE, checkGroups, expectedReaders, type FormResult, numberOf, resultsJson, verdictLines, verdictOf, verdictPasses } from "../scripts/perf/noteBudgetVerdict.ts";
import { readFileSync } from "node:fs";

const NODE_VERSIONS_OF = ["22", "24"];

/**
 * The note budget's check against `main` (`scripts/perf/note-budget.ts`,
 * `--check`): the least heap of each side on a ladder, compared by the
 * median, with the fixed cost of the budget's code and no more where the
 * note grows. The runs themselves spawn readers; what they decide is held
 * here, with a reader stood in by the heap it needs.
 */

describe("the least heap on a ladder", () => {
  const needs = (least: number) => {
    const asked: number[] = [];
    return { asked, passes: (heap: number) => (asked.push(heap), heap >= least) };
  };

  it("finds the least heap to the ladder's step, and none above the most", () => {
    expect.hasAssertions();
    expect(leastOnLadder(needs(73).passes, 128, FINE_STEP_MB)).toBe(74);
    expect(leastOnLadder(needs(73).passes, 128, 8)).toBe(80);
    expect(leastOnLadder(needs(16).passes, 128, FINE_STEP_MB)).toBe(16);
    expect(leastOnLadder(needs(200).passes, 128, FINE_STEP_MB)).toBe(0);
  });

  it("finds the same from a heap found before, in a few runs where it lies close", () => {
    expect.hasAssertions();
    for (const near of [70, 72, 74, 76, 80]) {
      const reader = needs(73);
      expect(leastNear(reader.passes, 128, near), String(near)).toBe(74);
      // One run a step between where it starts and the edge, and the two on either side of the edge.
      expect(reader.asked.length, String(near)).toBeLessThanOrEqual(2 + Math.abs(near - 74) / FINE_STEP_MB);
    }
    expect(leastNear(needs(73).passes, 128, 0)).toBe(74);
    expect(leastNear(needs(200).passes, 128, 120)).toBe(0);
  });

  it("finds the plant from main's least and the plant in two runs, where from main's least it walked four steps up", () => {
    expect.hasAssertions();
    // The plant beside the app (`compareSides`, `plant`): it needs main's least and `PLANT_MB` where the check sees it,
    // less where it does not; each run under its edge reads at the end of its heap (`tablecols20`, Node 22: 2 h 35 min
    // to 3 h for one form, 2026-12-11).
    for (const main of [34, 80, 98]) {
      for (const plant of [main + PLANT_MB(), main + PLANT_MB() - FINE_STEP_MB, main, main + PLANT_MB() + FINE_STEP_MB]) {
        const fromMain = needs(plant - 1);
        const fromPlant = needs(plant - 1);
        const least = leastNear(fromMain.passes, 128, main);
        expect(leastNear(fromPlant.passes, 128, main + PLANT_MB()), `${main} ${plant}`).toBe(least);
        expect(least, `${main} ${plant}`).toBe(Math.min(128, plant));
        if (plant === main + PLANT_MB()) expect([fromMain.asked.length, fromPlant.asked.length], String(main)).toEqual([5, 2]);
      }
    }
    // What the comparison searches each side from (`compareSides`).
    expect([searchedFrom("main", 80), searchedFrom("app", 80), searchedFrom("plant", 80)]).toEqual([80, 80, 80 + PLANT_MB()]);
  });

  it("halves where the edge lies far from where it starts, and finds the same", () => {
    expect.hasAssertions();
    // A side far under the other: the branch's `tablecols20` needed 82 MB where main's needed 106, half a minute a run.
    for (const [least, near] of [[30, 106], [82, 106], [17, 120], [120, 74], [127, 40]] as const) {
      const reader = needs(least);
      expect(leastNear(reader.passes, 128, near), `${least} from ${near}`).toBe(leastOnLadder(needs(least).passes, 128, FINE_STEP_MB));
      expect(reader.asked.length, `${least} from ${near}`).toBeLessThanOrEqual(12);
    }
  });
});

describe("the comparison with main", () => {
  it("lets the app need no more than main and the budget's code, by the median", () => {
    expect.hasAssertions();
    expect(judgedSides([74, 76, 74], [72, 72, 74], 2)).toMatchObject({ appMedian: 74, mainMedian: 72, more: 2, noMore: true });
    expect(judgedSides([76, 76, 74], [72, 72, 74], 2)).toMatchObject({ more: 4, noMore: false });
    expect(judgedSides([74, 74, 74], [72, 72, 72], 0).noMore).toBe(false);
    // A side that reads the note under no heap up to the most needs more than any that does.
    expect(judgedSides([0, 0, 74], [72, 72, 72], 2).noMore).toBe(false);
    expect(judgedSides([74, 74, 74], [0, 0, 0], 2).noMore).toBe(true);
  });

  it("names a more that grows with the note, also under the budget's code", () => {
    expect.hasAssertions();
    expect(growsWithNote({ more: 2 }, { more: 2 })).toBe(false);
    expect(growsWithNote({ more: 2 }, { more: 4 })).toBe(false);
    expect(growsWithNote({ more: 0 }, { more: -2 })).toBe(false);
    expect(growsWithNote({ more: 2 }, { more: 0 })).toBe(true);
    expect(growsWithNote({ more: 2 }, { more: -2 })).toBe(true);
    expect(growsWithNote({ more: Number.POSITIVE_INFINITY }, { more: 2 })).toBe(true);
  });

  it("holds the threshold to steps of the ladder, and the probe plant above it by two", () => {
    expect.hasAssertions();
    // Set from the probe self on the runner (the largest difference of main against main, and a step).
    expect(NOISE_MB % FINE_STEP_MB).toBe(0);
    expect(PLANT_MB()).toBe(NOISE_MB + 2 * FINE_STEP_MB);
  });

  it("moves the heap's layout from seed to seed", () => {
    expect.hasAssertions();
    const jitters = SEEDS.map(jitterKb);
    expect(new Set(jitters).size).toBe(SEEDS.length);
    for (const kb of jitters) expect(kb).toBeGreaterThan(0);
  });
});

describe("the verdict over Node versions", () => {
  const result = (node: string, form: string, more: number, plantMore: number | null = NOISE_MB + 8, parse = "index") => ({ node, shell: "phone", form, parse, more, plantMore });

  it("is red only where a reader needs more than main and the noise at the same form on every Node version", () => {
    expect.hasAssertions();
    const both = verdictOf([result("22", "prose", NOISE_MB + 2), result("24", "prose", NOISE_MB + 6)]);
    expect(both.red).toHaveLength(1);
    expect(both.green).toBe(false);
    // On one version only: named, yellow, and the run stays green.
    const one = verdictOf([result("22", "prose", NOISE_MB + 2), result("24", "prose", NOISE_MB)]);
    expect(one.red).toEqual([]);
    expect(one.yellow).toEqual([expect.stringContaining("only on Node 22")]);
    expect(one.green).toBe(true);
    // Another reader or another form is another question.
    expect(verdictOf([result("22", "prose", 10), result("24", "prose", 10, NOISE_MB + 8, "tree")]).red).toEqual([]);
  });

  it("counts and names per version the forms at which the plant is not seen, as unchecked", () => {
    expect.hasAssertions();
    const verdict = verdictOf([result("22", "prose", 0, -8), result("24", "prose", 0, 10), result("22", "callouts", 0, 6), result("24", "callouts", 0, null)]);
    expect(verdict.unchecked["22"]).toEqual(["phone prose index (plant +-8)"]);
    expect(verdict.unchecked["24"]).toEqual(["phone callouts index (plant not measured)"]);
    expect(verdict.green).toBe(true);
    expect(verdictLines(verdict, null)).toContain("unchecked on Node 22: 1 — phone prose index (plant +-8)");
  });

  it("names a form main does not read at its threshold apart from the unchecked, and the least excess each seen form shows", () => {
    expect.hasAssertions();
    // Review of L14, round nine: links, embeds and three table forms stood as blind on both versions; `main` reads
    // none of them at the threshold under the shell's heap (least heap 0), and the plant beside it reads them neither.
    const fails = (node: string) => ({ ...result(node, "links", Number.NEGATIVE_INFINITY, 0), app: 102, main: 0 });
    const seen = (node: string, plantMore: number) => ({ ...result(node, "prose", 0, plantMore), app: 60, main: 60 });
    const verdict = verdictOf([fails("22"), fails("24"), seen("22", 8), seen("24", 4)]);
    expect(verdict.mainFails["22"]).toEqual(["phone links index (the app 102 MB)"]);
    expect(verdict.unchecked["22"]).toEqual([]);
    expect(verdict.unchecked["24"]).toEqual(["phone prose index (plant +4)"]);
    expect(verdict.seen).toEqual([]);
    // Seen on both: named as measured in this run, no smaller excess claimed.
    const both = verdictOf([seen("22", 8), seen("24", 6)]);
    expect(both.seen).toEqual(["phone prose index"]);
    expect(verdictLines(both, null).join("\n")).not.toMatch(/from about/);
    expect(verdictLines(verdict, null)).toContain("where unchecked on Node 24, an excess there can at most be yellow (seen on the other version only)");
    expect(verdictLines(verdict, null)).toContain("main does not read at the threshold on Node 22: 1 — phone links index (the app 102 MB)");
  });

  it("is not green where a form was not read on one of the versions", () => {
    expect.hasAssertions();
    const verdict = verdictOf([result("22", "prose", 0)]);
    expect(verdict.missing).toEqual(["phone prose index on Node 24"]);
    expect(verdict.green).toBe(false);
  });

  it("turns red with the probe plant in the app's place by the same rule, and says so where it does not", () => {
    expect.hasAssertions();
    const probe = (node: string, more: number) => ({ ...result(node, "prose", more, null), probe: "plant" });
    expect(verdictLines(verdictOf([probe("22", 8), probe("24", 10)]), "plant").at(-1)).toBe("verdict: the probe is seen");
    expect(verdictLines(verdictOf([probe("22", -8), probe("24", 10)]), "plant").at(-1)).toBe("verdict: FAILED, the probe is not seen");
  });

  it("passes the probe self (main against main) where nothing is red, and fails it where something is", () => {
    expect.hasAssertions();
    const self = (node: string, more: number) => ({ ...result(node, "prose", more, null), probe: "self" });
    const quiet = verdictOf([self("22", 0), self("24", 2)]);
    expect(verdictPasses(quiet, "self")).toBe(true);
    expect(verdictLines(quiet, "self").at(-1)).toBe("verdict: green");
    const noisy = verdictOf([self("22", 8), self("24", 10)]);
    expect(verdictPasses(noisy, "self")).toBe(false);
    expect(verdictLines(noisy, "self").at(-1)).toBe("verdict: FAILED");
    expect(verdictPasses(verdictOf([self("22", 8), self("24", 10)]), "plant")).toBe(true);
  });
});

describe("no number is ever green (review of the memory gate, round one, H1)", () => {
  const through = (results: FormResult[]): FormResult[] => JSON.parse(resultsJson(results)) as FormResult[];
  const reader = (node: string, more: number, app: number, main: number, form = "tablewiki10"): FormResult => ({ node, shell: "phone", form, parse: "index", more, plantMore: 8, app, main });

  it("keeps an infinite excess through the results file: the app that does not read at its threshold is red", () => {
    expect.hasAssertions();
    const written = through([reader("22", Number.POSITIVE_INFINITY, 0, 122), reader("24", Number.POSITIVE_INFINITY, 0, 122)]);
    expect(numberOf(written[0].more)).toBe(Number.POSITIVE_INFINITY);
    const verdict = verdictOf(written);
    expect(verdict.red).toEqual([expect.stringContaining("the app does not read it at its threshold")]);
    expect(verdictPasses(verdict, null)).toBe(false);
    expect(verdictLines(verdict, null).at(-1)).toBe("verdict: FAILED");
  });

  it("is red where the app does not read on one version only, as the rule on main before the verdict over versions", () => {
    expect.hasAssertions();
    const verdict = verdictOf(through([reader("22", 0, 100, 100), reader("24", Number.POSITIVE_INFINITY, 0, 122)]));
    expect(verdict.red).toEqual([expect.stringContaining("on Node 24, main does")]);
  });

  it("reads results written before 2026-12-11, where JSON had made the infinite excess null (run 48543756149)", () => {
    expect.hasAssertions();
    // As that run wrote them: `more: null`, the least heaps beside it.
    const old = [22, 24].map((node) => ({ node: String(node), shell: "phone", form: "tablewiki10", parse: "index", more: null, plantMore: null, app: 0, main: 122 }));
    expect(verdictOf(old as FormResult[]).green).toBe(false);
    // A number missing with nothing to read it from is missing, never 0.
    const bare = [22, 24].map((node) => ({ node: String(node), shell: "phone", form: "prose", parse: "index", more: null, plantMore: 8 }));
    const verdict = verdictOf(bare as FormResult[]);
    expect(verdict.missing).toEqual([expect.stringContaining("phone prose index on Node 22 (no number"), expect.stringContaining("on Node 24 (no number")]);
    expect(verdict.green).toBe(false);
    const nan = verdictOf(through([{ ...reader("22", Number.NaN, 90, 90), form: "prose" }, { ...reader("24", 0, 90, 90), form: "prose" }]));
    expect(nan.green).toBe(false);
  });

  it("names the plant main's reader does not read beside the app as seen, not as not measured", () => {
    expect.hasAssertions();
    const planted = (node: string) => ({ ...reader(node, 0, 100, 100), plantMore: Number.POSITIVE_INFINITY, plantApp: 0, plantMain: 122 });
    const written = through([planted("22"), planted("24")]);
    expect(verdictOf(written).seen).toEqual(["phone tablewiki10 index"]);
    const before = written.map((result) => ({ ...result, plantMore: null }));
    expect(verdictOf(before).seen).toEqual(["phone tablewiki10 index"]);
  });

  it("misses a group that left no result, and says FAILED in its line as in its exit", () => {
    expect.hasAssertions();
    const expected = expectedReaders("phone", { parses: ["index", "tree"], forms: { prose: {}, tasks: {} } });
    expect(expected).toEqual(["phone prose index", "phone prose tree", "phone tasks index", "phone tasks tree"]);
    const half = [reader("22", 0, 90, 90, "prose"), reader("24", 0, 90, 90, "prose")].flatMap((result) => [result, { ...result, parse: "tree" }]);
    const verdict = verdictOf(half, ["22", "24"], expected);
    expect(verdict.missing).toEqual(["phone tasks index on every Node version (no result: its group did not finish)", "phone tasks tree on every Node version (no result: its group did not finish)"]);
    expect(verdictPasses(verdict, null)).toBe(false);
    expect(verdictLines(verdict, null).at(-1)).toBe("verdict: FAILED");
    // No results at all: every reader missing.
    expect(verdictOf([], ["22", "24"], expected).missing).toHaveLength(4);
    // The probe self passes only with nothing missing either.
    expect(verdictPasses(verdict, "self")).toBe(false);
    expect(verdictLines(verdict, "self").at(-1)).toBe("verdict: FAILED");
    // A probe that must turn red passes only with nothing missing.
    const blind = verdictOf([...half, ...[22, 24].map((node) => ({ ...reader(String(node), Number.POSITIVE_INFINITY, 0, 90, "tasks") }))], ["22", "24"], expected);
    expect(blind.red).toHaveLength(1);
    expect(verdictPasses(blind, "blind")).toBe(false);
    expect(verdictLines(blind, "blind").at(-1)).toBe("verdict: FAILED, readers are missing");
  });
});

describe("nothing measured is never green (review of the memory gate, round two)", () => {
  it("refuses a form the calibration does not know, and judges no result with nothing expected as missing", () => {
    expect.hasAssertions();
    expect(() => expectedReaders("phone", { parses: ["index"], forms: { prose: {} } }, ["prsoe"])).toThrow(/no form prsoe/);
    const nothing = verdictOf([], ["22", "24"], []);
    expect(nothing.green).toBe(false);
    expect(verdictPasses(nothing, "self")).toBe(false);
  });

  it("says nor does main where main does not read the reader either, and stays red", () => {
    expect.hasAssertions();
    const both = (node: string) => ({ node, shell: "phone", form: "links", parse: "index", more: Number.NaN, plantMore: null, app: 0, main: 0 });
    const verdict = verdictOf(JSON.parse(resultsJson([both("22"), both("24")])) as FormResult[]);
    expect(verdict.red).toEqual([expect.stringContaining("on Node 22, 24, nor does main (")]);
    expect(verdict.red[0]).not.toMatch(/main does/);
    // On one version only: named per version.
    const one = verdictOf(JSON.parse(resultsJson([both("22"), { ...both("24"), main: 90 }])) as FormResult[]);
    expect(one.red).toEqual([expect.stringContaining("on Node 22, 24, nor does main on Node 22 (")]);
  });
});

describe("the groups of the note budget check", () => {
  it("checks a form that takes a group's time alone in a group of its own, and every form once", () => {
    expect.hasAssertions();
    const shells = JSON.parse(readFileSync(new URL("../scripts/perf/noteBudgetShells.json", import.meta.url), "utf8")).shells as Record<string, { forms: Record<string, unknown> }>;
    const forms = Object.keys(shells.phone.forms);
    expect(forms).toContain("tablecols20");
    for (const parts of [12, 6, 2]) {
      const groups = checkGroups(forms, parts);
      expect([...groups.keys()].sort()).toEqual([...forms].sort());
      for (const group of groups.values()) expect(group >= 1 && group <= parts).toBe(true);
      for (const form of CHECKED_ALONE) {
        const own = [...groups].filter(([, group]) => group === groups.get(form)).map(([name]) => name);
        expect(own, `${form} of ${parts}`).toEqual([form]);
      }
      // Every other group holds forms: none is left empty.
      expect(new Set(groups.values()).size, `${parts} groups`).toBe(parts);
    }
    expect(new Set(checkGroups(forms, 1).values())).toEqual(new Set([1]));
  });
});

describe("the safe side of the absolute check (`safeSide`, note-budget.ts --check)", () => {
  const desktop = (JSON.parse(readFileSync(new URL("../scripts/perf/noteBudgetShells.json", import.meta.url), "utf8")) as { shells: Record<string, { forms: Record<string, { main: number; branch: number; ratio: number; lowerBound?: boolean }> }> }).shells.desktop.forms;

  it("reads a form measured on its safe side alone at its calibrated ratio in every check, on the desktop's every such form", async () => {
    expect.hasAssertions();
    const { safeSide } = await import("../scripts/perf/note-budget.ts");
    // `sentences` on the desktop, Node 22: at 1.13, as calibrated; its edge is met by more runs (`safeRuns`), not a
    // smaller margin, which let a reader some 7 % worse pass there (review of the memory gate's fourth part, round
    // one, H1).
    expect(safeSide({ n: 1297004, ...desktop.sentences })).toEqual({ margin: 1.13, inRatio: true });
    const bounded = Object.entries(desktop).filter(([, calibrated]) => calibrated.lowerBound);
    expect(bounded.length).toBeGreaterThan(40);
    for (const [form, calibrated] of bounded) expect(safeSide({ n: calibrated.branch, ...calibrated }), form).toEqual({ margin: calibrated.ratio, inRatio: true });
    // Over its threshold as well, and over `main`'s calibrated limit it is out of its ratio.
    expect(safeSide({ n: 1297005, ...desktop.sentences })).toEqual({ margin: 1.13, inRatio: true });
    expect(safeSide({ n: 1465616, ...desktop.sentences }).inRatio).toBe(false);
  });

  it("holds a searched form to its ratio as before: at 1.05, and at most 5 % over the calibrated ratio", async () => {
    expect.hasAssertions();
    const { safeSide } = await import("../scripts/perf/note-budget.ts");
    const searched = { main: 19, ratio: 1.9 };
    expect(safeSide({ n: 10, ...searched })).toEqual({ margin: 1.05, inRatio: true });
    expect(safeSide({ n: 9, ...searched }).inRatio).toBe(false);
    expect(safeSide({ n: 20, ...searched }).inRatio).toBe(false);
  });
});

describe("the note at half its threshold (`measuresHalf`, note-budget.ts --check)", () => {
  it("is read where a reader shows an excess over main at the threshold, or by hand, not within the noise", async () => {
    expect.hasAssertions();
    const { measuresHalf } = await import("../scripts/perf/note-budget.ts");
    expect([measuresHalf(-2, false), measuresHalf(0, false), measuresHalf(2, false), measuresHalf(NOISE_MB, false)]).toEqual([false, false, false, false]);
    expect([measuresHalf(NOISE_MB + FINE_STEP_MB, false), measuresHalf(Number.POSITIVE_INFINITY, false)]).toEqual([true, true]);
    expect(measuresHalf(-2, true)).toBe(true);
  });
});

describe("the libraries of main's side (`modulesOf`)", () => {
  it("takes the reference's own installation where asked, never quietly this state's", async () => {
    expect.hasAssertions();
    const { mkdirSync, mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { modulesOf } = await import("../scripts/perf/heapSides.ts");
    const checkout = mkdtempSync(path.join(tmpdir(), "main-checkout-"));
    const core = path.join(checkout, "packages", "core", "src");
    mkdirSync(core, { recursive: true });
    // Asked for its own, the reference without an installation stops the check, named.
    expect(() => modulesOf(core, true)).toThrow(/PLAINVA_MAIN_OWN_DEPS: no .*node_modules: the reference has no installation of its own/);
    mkdirSync(path.join(checkout, "packages", "core", "node_modules"));
    expect(modulesOf(core, true)).toEqual([path.join(checkout, "packages", "core", "node_modules")]);
    mkdirSync(path.join(checkout, "packages", "ui", "node_modules"), { recursive: true });
    expect(modulesOf(core, true)).toEqual([path.join(checkout, "packages", "core", "node_modules"), path.join(checkout, "packages", "ui", "node_modules")]);
    // Not asked: this state's, as before (a comparison of the core's part only, said in the check's log).
    expect(modulesOf(core, false)[0]).toMatch(/packages[\\/]core[\\/]node_modules$/);
    expect(modulesOf(core, false)[0].startsWith(checkout)).toBe(false);
  });
});

describe("where each side takes its libraries from (`librariesOf`, `dependencyFault`)", () => {
  it("names each package's folder and micromark's version and patch, as a bundle resolved them", async () => {
    expect.hasAssertions();
    const path = await import("node:path");
    const { librariesOf } = await import("../scripts/perf/heapSides.ts");
    const store = path.join(path.sep, "r", "node_modules", ".pnpm");
    const files = [
      path.join(store, "micromark@4.0.3_patch_hash=cde8a954bf50046e", "node_modules", "micromark", "dev", "index.js"),
      path.join(store, "@types+x@1.0.0", "node_modules", "@types", "x", "index.js"),
      path.join(path.sep, "r", "packages", "core", "src", "blockStage.ts"),
    ];
    const libraries = librariesOf(files);
    expect(libraries.roots).toEqual([path.join(store, "@types+x@1.0.0", "node_modules", "@types", "x"), path.join(store, "micromark@4.0.3_patch_hash=cde8a954bf50046e", "node_modules", "micromark")].sort());
    // The version is read from micromark's package.json (not there in this stand-in), the patch from the store's folder.
    expect(libraries.micromark).toBe("micromark@? patch cde8a954bf50");
  });

  it("finds the dependencies compared with themselves where the reference's own installation is demanded", async () => {
    expect.hasAssertions();
    const { dependencyFault } = await import("../scripts/perf/heapSides.ts");
    const sides = (own: boolean, app: string[], main: string[]) => ({ bundles: { app: "", main: "" }, dir: "", ownDependencies: own, libraries: { app: { roots: app, micromark: null }, main: { roots: main, micromark: null } } });
    // Not demanded (a run by hand without it): the log says the core's part only is compared, no fault.
    expect(dependencyFault(sides(false, ["/a/unified"], ["/a/unified"]), false)).toBeNull();
    expect(dependencyFault(sides(true, ["/a/unified"], ["/b/unified"]), true)).toBeNull();
    expect(dependencyFault(sides(false, ["/a/unified"], ["/b/unified"]), true)).toMatch(/bundled without it/);
    expect(dependencyFault(sides(true, ["/a/unified"], []), true)).toMatch(/main's side took no library/);
    expect(dependencyFault(sides(true, [], ["/b/unified"]), true)).toMatch(/the app's side took no library/);
    expect(dependencyFault(sides(true, ["/a/unified", "/a/micromark"], ["/b/micromark", "/a/unified"]), true)).toMatch(/took 1 libraries from where the app's side took them \(unified\)/);
  });

  // Directory symlinks need a privilege on Windows (the core's tests run there only on a developer's machine, not in
  // CI): there the reference is reached directly, and the link to this state's installation below is not built.
  const linksWithoutPrivilege = process.platform !== "win32";

  it("bundles main's side with the reference's own installation, and says so from what the bundles took", async () => {
    expect.hasAssertions();
    const { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { bundleSides, dependencyFault } = await import("../scripts/perf/heapSides.ts");
    // A reference with an installation of its own: a core of stand-ins and the packages the measuring child imports,
    // each a stand-in of its own, micromark among them with a version no real installation has. Reached through a
    // symlink, as on macOS, where the temporary folder `/var/folders/…` is one to `/private/var/folders/…`: esbuild
    // reports the files it bundled at their real paths (the review's macOS run at bc26dd0df compared the roots with
    // the unresolved folder and failed), so where they lie is compared at the real path here; the tool itself only
    // compares the two sides' roots with each other, each as esbuild resolved it. Everything lies in the temporary
    // folder and is removed there, also where a step fails.
    const real = mkdtempSync(path.join(tmpdir(), "reference-"));
    const checkout = linksWithoutPrivilege ? `${real}-link` : real;
    const before = process.env.PLAINVA_MAIN_OWN_DEPS;
    let dir = "";
    try {
      if (checkout !== real) symlinkSync(real, checkout, "dir");
      const core = path.join(checkout, "packages", "core", "src");
      const modules = path.join(checkout, "packages", "core", "node_modules");
      mkdirSync(core, { recursive: true });
      const stand = (names: string[]) => `import { parse } from "micromark";\nexport const parser = parse;\n${names.map((name) => `export const ${name} = () => null;\n`).join("")}`;
      const files = { "inlineParseBudget.ts": ["boundMarkdownInRanges", "overBudgetInlineRanges", "readerRanges", "restoreBoundedTree", "setNoteBudget", "unitedRanges"], "markdown-parser.ts": ["parseMarkdownAst"], "ast-scanner.ts": ["extractLinksAndTags"], "linkRewrite.ts": ["renameNoteLinks"], "noteSource.ts": ["analyzeNoteSource", "prepareReaderSource"] };
      for (const [file, names] of Object.entries(files)) writeFileSync(path.join(core, file), stand(names));
      const pkg = (name: string, body: string) => {
        mkdirSync(path.join(modules, name), { recursive: true });
        writeFileSync(path.join(modules, name, "package.json"), JSON.stringify({ name, version: "0.0.0-reference", type: "module", main: "index.js" }));
        writeFileSync(path.join(modules, name, "index.js"), body);
      };
      pkg("micromark", "export const parse = () => null;\n");
      pkg("unified", "export const unified = () => null;\n");
      pkg("remark-parse", "export default function remarkParse() {}\n");
      pkg("remark-gfm", "export default function remarkGfm() {}\n");
      pkg("mdast-util-to-hast", "export const toHast = () => null;\n");
      process.env.PLAINVA_MAIN_OWN_DEPS = "1";
      const sides = bundleSides(core);
      dir = sides.dir;
      // Main's side took every library from the reference's installation, none from this state's: a comparison. With
      // this state's libraries in main's bundle (the reference never installed, or bundled with the app's modules:
      // review of the memory gate's fourth part, round one, mutants H2 and H3) the fault is named.
      expect(dependencyFault(sides)).toBeNull();
      const realModules = realpathSync.native(modules) + path.sep;
      expect(sides.libraries!.main.roots.every((root) => root.startsWith(realModules))).toBe(true);
      expect(sides.libraries!.main.roots.map((root) => path.basename(root)).sort()).toEqual(["mdast-util-to-hast", "micromark", "remark-gfm", "remark-parse", "unified"]);
      expect(sides.libraries!.main.micromark).toBe("micromark@0.0.0-reference");
      // The app's side took this state's micromark, patched.
      expect(sides.libraries!.app.micromark).toMatch(/^micromark@\d+\.\d+\.\d+ patch [0-9a-z]{12}$/);
      expect(sides.libraries!.app.roots.some((root) => root.startsWith(realModules))).toBe(false);
    } finally {
      if (before === undefined) delete process.env.PLAINVA_MAIN_OWN_DEPS;
      else process.env.PLAINVA_MAIN_OWN_DEPS = before;
      // The link on its own (never recursively through it), then the folder it pointed to.
      if (checkout !== real) rmSync(checkout, { force: true });
      rmSync(real, { recursive: true, force: true });
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it.skipIf(!linksWithoutPrivilege)("names the dependencies compared with themselves where the reference's installation is a symlink to this state's", async () => {
    expect.hasAssertions();
    const { lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const { bundleSides, dependencyFault } = await import("../scripts/perf/heapSides.ts");
    // A reference whose `packages/core/node_modules` is a link to this state's installation: by its folder's name its
    // own, in truth this state's libraries. The tool compares the roots as esbuild resolved them, through the link, so
    // it sees both sides take the same packages and names the fault, never "with its own dependencies" alone. The
    // link lies in the temporary folder, never in the working tree, and is removed on its own before the folder.
    const thisModules = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../node_modules");
    const checkout = mkdtempSync(path.join(tmpdir(), "reference-linked-"));
    const link = path.join(checkout, "packages", "core", "node_modules");
    const before = process.env.PLAINVA_MAIN_OWN_DEPS;
    let dir = "";
    try {
      const core = path.join(checkout, "packages", "core", "src");
      mkdirSync(core, { recursive: true });
      symlinkSync(thisModules, link, "dir");
      const stand = (names: string[]) => `import { parse } from "micromark";\nexport const parser = parse;\n${names.map((name) => `export const ${name} = () => null;\n`).join("")}`;
      const files = { "inlineParseBudget.ts": ["boundMarkdownInRanges", "overBudgetInlineRanges", "readerRanges", "restoreBoundedTree", "setNoteBudget", "unitedRanges"], "markdown-parser.ts": ["parseMarkdownAst"], "ast-scanner.ts": ["extractLinksAndTags"], "linkRewrite.ts": ["renameNoteLinks"], "noteSource.ts": ["analyzeNoteSource", "prepareReaderSource"] };
      for (const [file, names] of Object.entries(files)) writeFileSync(path.join(core, file), stand(names));
      process.env.PLAINVA_MAIN_OWN_DEPS = "1";
      const sides = bundleSides(core);
      dir = sides.dir;
      expect(sides.ownDependencies).toBe(true);
      expect(dependencyFault(sides)).toMatch(/^main's side took \d+ libraries from where the app's side took them \(.*\): the dependencies compared with themselves$/);
    } finally {
      if (before === undefined) delete process.env.PLAINVA_MAIN_OWN_DEPS;
      else process.env.PLAINVA_MAIN_OWN_DEPS = before;
      const linked = (() => {
        try {
          return lstatSync(link).isSymbolicLink();
        } catch {
          return false;
        }
      })();
      if (linked) unlinkSync(link);
      rmSync(checkout, { recursive: true, force: true });
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  it("measures nothing at a reader whose dependencies would be compared with themselves, and carries the fault into its result", async () => {
    expect.hasAssertions();
    const { readerOfComparison } = await import("../scripts/perf/note-budget.ts");
    const sides = (main: string[]) => ({ bundles: { app: "", main: "" }, dir: "", ownDependencies: true, libraries: { app: { roots: ["/a/unified", "/a/micromark"], micromark: "micromark@4.0.3 patch cde8a954bf50" }, main: { roots: main, micromark: "micromark@4.0.3 patch a097f09e4148" } } });
    const before = process.env.PLAINVA_MAIN_OWN_DEPS;
    process.env.PLAINVA_MAIN_OWN_DEPS = "1";
    try {
      // Each safeguard alone (review of the memory gate's fourth part, round two, G1): the reader is not measured, and
      // its result carries the fault — either switched off passed every test before.
      let measures = 0;
      const faulty = readerOfComparison(sides(["/b/micromark", "/a/unified"]), () => ++measures);
      expect(measures).toBe(0);
      expect(faulty.measured).toBeNull();
      expect(faulty.dependencies).toEqual({ app: "micromark@4.0.3 patch cde8a954bf50", main: "micromark@4.0.3 patch a097f09e4148", fault: expect.stringMatching(/took 1 libraries from where the app's side took them \(unified\)/) });
      // A comparison: measured once, the fault null, each side's micromark carried.
      const compared = readerOfComparison(sides(["/b/micromark", "/b/unified"]), () => ++measures);
      expect([measures, compared.measured]).toEqual([1, 1]);
      expect(compared.dependencies).toEqual({ app: "micromark@4.0.3 patch cde8a954bf50", main: "micromark@4.0.3 patch a097f09e4148", fault: null });
    } finally {
      if (before === undefined) delete process.env.PLAINVA_MAIN_OWN_DEPS;
      else process.env.PLAINVA_MAIN_OWN_DEPS = before;
    }
  });

  it("holds a reader whose dependencies were not compared as missing in the verdict, never green, and fails a probe", () => {
    expect.hasAssertions();
    const fault = "main's side took 3 libraries from where the app's side took them (unified, …): the dependencies compared with themselves";
    const results: FormResult[] = NODE_VERSIONS_OF.map((node) => ({ node, shell: "phone", form: "lists", parse: "index", more: null, plantMore: null, probe: "plant", dependencies: { app: "micromark@4.0.3 patch x", main: "micromark@4.0.3 patch x", fault } }));
    const verdict = verdictOf(results);
    expect(verdict.green).toBe(false);
    expect(verdict.missing).toEqual(NODE_VERSIONS_OF.map((node) => `phone lists index on Node ${node} (no number: not compared: ${fault})`));
    expect(verdictPasses(verdict, "plant")).toBe(false);
    expect(verdictPasses(verdict, null)).toBe(false);
    // A number beside the fault does not make it one.
    const withNumbers = results.map((result) => ({ ...result, more: 0, app: 70, main: 70 }));
    expect(verdictOf(withNumbers).missing.length).toBe(2);
  });
});

describe("the seeds (`seedsOf`, HEAP_SEEDS by hand)", () => {
  it("are five by default, the first n by hand, and stop the check where the number is not one", () => {
    expect.hasAssertions();
    expect([seedsOf(undefined), seedsOf("")]).toEqual([[1, 2, 3, 4, 5], [1, 2, 3, 4, 5]]);
    expect(seedsOf("9")).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    for (const bad of ["0", "16", "2.5", "nine"]) expect(() => seedsOf(bad)).toThrow(/HEAP_SEEDS: .* is not a number of seeds from 1 to 15/);
  });
});

describe("the safe side's runs (`safeRuns`, note-budget.ts --check)", () => {
  // The outcomes in order, one per run read; what is not given passes.
  const runs = (...outcomes: boolean[]) => {
    let i = 0;
    return () => {
      const ok = outcomes[i++] ?? true;
      return { ok, why: ok ? "" : "tree: out of memory" };
    };
  };

  it("takes one failed run of three, not again in six more, for no finding, and names it", async () => {
    expect.hasAssertions();
    const { safeRuns } = await import("../scripts/perf/note-budget.ts");
    expect(safeRuns(runs(true, false, true))).toEqual({ ok: true, why: "1 of 9 runs tree: out of memory, not again: named", runs: 9, failed: 1 });
    expect(safeRuns(runs())).toEqual({ ok: true, why: "", runs: 3, failed: 0 });
  });

  it("is red where a failure comes again, in the first three or the six more, and where every run fails", async () => {
    expect.hasAssertions();
    const { safeRuns } = await import("../scripts/perf/note-budget.ts");
    expect(safeRuns(runs(false, true, true, true, true, true, true, true, false))).toMatchObject({ ok: false, runs: 9, failed: 2, why: "2 of 9 runs tree: out of memory, the form varies" });
    expect(safeRuns(runs(false, false, true))).toMatchObject({ ok: false, runs: 3, failed: 2 });
    expect(safeRuns(runs(false, false, false))).toEqual({ ok: false, why: "tree: out of memory", runs: 3, failed: 3 });
  });

  it("finds a form at its edge as before more often than not: a reader that fails one run in three is red in most checks", async () => {
    expect.hasAssertions();
    const { safeRuns } = await import("../scripts/perf/note-budget.ts");
    // Every sequence of nine runs with one failure in three, weighed by its chance: the share of checks that are red.
    let red = 0;
    for (let mask = 0; mask < 1 << 9; mask++) {
      const outcomes = Array.from({ length: 9 }, (_, i) => (mask & (1 << i)) === 0);
      const fails = outcomes.filter((ok) => !ok).length;
      if (!safeRuns(runs(...outcomes)).ok) red += (1 / 3) ** fails * (2 / 3) ** (9 - fails);
    }
    expect(red).toBeGreaterThan(0.6);
  });
});
