import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { judgeMustNotStart, ruleFormRefusal, type MustNotStartRule } from "../../../scripts/perf/mustNotStart.mjs";

/**
 * The bundle gate's `mustNotStart` rules (`scripts/perf/bundle-gate.mjs`), judged on measured data (review 4 of
 * issue #209, F-D): the gate's own logic had no test, and a bare `"expected": "exempt"` switched a rule off in
 * both shells without a word.
 */
const SHELLS = ["desktop", "mobile"];
const AI = "packages/ui/src/ai/";
const CLIP = "packages/ui/src/components/editorClipboard.ts";
const load = (families: Record<string, number> = {}, modules: Record<string, number> = {}, afterStart?: { families?: Record<string, number>; modules?: Record<string, number> }) => ({ families, modules, afterStart });
const judge = (rule: MustNotStartRule, now = load(), shell = "desktop") => judgeMustNotStart([rule], shell, SHELLS, now);

describe("the bundle gate's rules for what must not be in the start", () => {
  it("every rule of the baseline has a form the gate takes, in both shells", () => {
    const baseline = JSON.parse(readFileSync(new URL("../../../scripts/perf/bundle-baseline.json", import.meta.url), "utf8")) as { mustNotStart: MustNotStartRule[] };
    expect(baseline.mustNotStart.length).toBeGreaterThan(0);
    for (const rule of baseline.mustNotStart) for (const shell of SHELLS) expect(ruleFormRefusal(rule, shell, SHELLS), `${rule.family ?? rule.module} ${shell}`).toBeNull();
  });

  it("refuses a word for every shell, a rule exempt everywhere, an exemption without a reason and any other word", () => {
    const refused = (rule: MustNotStartRule) => judge(rule).failures;
    expect(refused({ family: AI, expected: "exempt", exempt: { desktop: "x", mobile: "y" } })).toHaveLength(1);
    expect(refused({ family: AI, expected: "pass" })).toHaveLength(1);
    expect(refused({ family: AI, expected: { desktop: "exempt", mobile: "exempt" }, exempt: { desktop: "x", mobile: "y" } })).toHaveLength(1);
    expect(refused({ family: AI, expected: { desktop: "exempt", mobile: "pass" } })).toHaveLength(1);
    expect(refused({ family: AI, expected: { desktop: "exempt", mobile: "pass" }, exempt: { desktop: "  " } })).toHaveLength(1);
    expect(refused({ family: AI, expected: { desktop: "pas", mobile: "pass" } })).toHaveLength(1);
    expect(refused({ family: AI, expected: { mobile: "pass" } })).toHaveLength(1);
    // Refused even where the family is nowhere: the form alone is red.
    expect(refused({ family: AI, expected: "exempt" })[0]).toContain("per shell");
  });

  it("an exemption with its reason in one shell skips the rule there and holds it in the other", () => {
    const rule = { module: CLIP, expected: { desktop: "pass", mobile: "exempt" }, exempt: { mobile: "the phone's editor is in its start" } };
    const inStart = load({}, { [CLIP]: 12_000 });
    expect(judgeMustNotStart([rule], "mobile", SHELLS, inStart)).toEqual({ failures: [], lines: ["exempt: packages/ui/src/components/editorClipboard.ts (the phone's editor is in its start)"] });
    expect(judge(rule, inStart).failures).toEqual([`desktop: ${CLIP} must not be in the start files, found ${CLIP} 12 KB`]);
  });

  it("\"pass\" is red where the family or the module is in the start, green where it is not", () => {
    expect(judge({ family: AI, expected: { desktop: "pass", mobile: "pass" } }, load({ "packages/ui/src/ai/run.ts": 5_000 })).failures).toHaveLength(1);
    expect(judge({ family: AI, expected: { desktop: "pass", mobile: "pass" } }, load({ "packages/ui/src/aim.ts": 5_000 }))).toEqual({ failures: [], lines: [`ok: ${AI} is not in the start files`] });
    // A module rule names the one module, never another that begins alike.
    expect(judge({ module: CLIP, expected: { desktop: "pass", mobile: "pass" } }, load({}, { [`${CLIP}x`]: 1 })).failures).toEqual([]);
    expect(judge({ module: CLIP, expected: { desktop: "pass", mobile: "pass" } }, load({}, { [CLIP]: 1 })).failures).toHaveLength(1);
  });

  it("\"fail\" is a known failure while it holds, and red the day the family has left, so the rule gets armed", () => {
    const rule = { family: AI, expected: { desktop: "fail", mobile: "pass" }, until: "L5" };
    const known = judge(rule, load({ [`${AI}a.ts`]: 2_000 }));
    expect(known.failures).toEqual([]);
    expect(known.lines[0]).toMatch(/^KNOWN FAILURE \(L5\)/);
    expect(judge(rule).failures[0]).toContain('set its "expected" for desktop to "pass"');
  });

  it("shortly after the start: red where the family loads then, unless the rule allows it", () => {
    const later = load({}, {}, { modules: { [CLIP]: 3_000 } });
    expect(judge({ module: CLIP, expected: { desktop: "pass", mobile: "pass" } }, later).failures).toEqual([`desktop: ${CLIP} loads shortly after the start with the AI switched off, found ${CLIP} 3 KB`]);
    expect(judge({ module: CLIP, expected: { desktop: "pass", mobile: "pass" }, shortlyAfter: "allowed", why: "the editor's part" }, later).failures).toEqual([]);
    // Allowed shortly after is never allowed in the start.
    expect(judge({ module: CLIP, expected: { desktop: "pass", mobile: "pass" }, shortlyAfter: "allowed", why: "x" }, load({}, { [CLIP]: 1 }, {})).failures).toHaveLength(1);
  });
});
