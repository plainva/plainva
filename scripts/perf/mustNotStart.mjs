/**
 * The judgement of the bundle gate's `mustNotStart` rules (`bundle-gate.mjs`), on measured data alone, so a
 * test can hold it (review 4 of issue #209, F-D: the gate's logic had no test).
 *
 * A rule names its outcome per shell, as an object: `"pass"`, `"fail"` (a known failure, still to be met) or
 * `"exempt"` (the rule cannot hold in that shell by decision; the reason in `"exempt": { shell: "…" }`).
 * Refused, and so red: a bare string for `expected` (one word that would stand for every shell, `"exempt"`
 * switching the rule off for both), a shell left out, any other word, and a rule exempt in every shell (it
 * would hold nowhere). A rule for a part that belongs to the editor says `"shortlyAfter": "allowed"`: it may
 * load shortly after the start, never in the start.
 */

/** What a rule finds in a measured load: `[name, characters]` of each family or the one module it names. */
export function carriesRule(measured, rule) {
  if (rule.module) return Object.entries(measured.modules ?? {}).filter(([module]) => module === rule.module);
  return Object.entries(measured.families ?? {}).filter(([family]) => family.startsWith(rule.family));
}

export const ruleName = (rule) => rule.module ?? rule.family;

const OUTCOMES = new Set(["pass", "fail", "exempt"]);

/** Why a rule's form is refused for `shell`, or null. */
export function ruleFormRefusal(rule, shell, shells) {
  const expected = rule.expected;
  if (expected === null || typeof expected !== "object" || Array.isArray(expected)) {
    return `${ruleName(rule)} gives "expected" as ${JSON.stringify(expected)}: give it per shell, { ${shells.map((s) => `"${s}": "pass"`).join(", ")} }`;
  }
  const value = expected[shell];
  if (!OUTCOMES.has(value)) return `${ruleName(rule)} says neither "pass", "fail" nor "exempt" for ${shell}`;
  if (value === "exempt") {
    const why = rule.exempt?.[shell];
    if (typeof why !== "string" || why.trim() === "") return `${ruleName(rule)} is exempt without a reason — give "exempt": { "${shell}": "…" } in bundle-baseline.json`;
    if (shells.every((s) => expected[s] === "exempt")) return `${ruleName(rule)} is exempt in every shell, so it holds nowhere — drop the rule or let it hold in one shell`;
  }
  return null;
}

/**
 * The rules' verdict for one shell: `failures` (the gate goes red) and `lines` (what it prints). `now` is the
 * shell's measured start (`families`, `modules`) with `afterStart` when the page was opened.
 */
export function judgeMustNotStart(rules, shell, shells, now, kb = (n) => `${Math.round(n / 1e3)} KB`) {
  const failures = [];
  const lines = [];
  const after = now.afterStart;
  for (const rule of rules) {
    const refusal = ruleFormRefusal(rule, shell, shells);
    if (refusal) {
      failures.push(`${shell}: ${refusal}`);
      continue;
    }
    const expected = rule.expected[shell];
    if (expected === "exempt") {
      lines.push(`exempt: ${ruleName(rule)} (${rule.exempt[shell]})`);
      continue;
    }
    const found = carriesRule(now, rule);
    const fails = found.length > 0;
    const detail = found.map(([family, chars]) => `${family} ${kb(chars)}`).join(", ");
    if (fails && expected === "fail") lines.push(`KNOWN FAILURE (${rule.until ?? "still to be met"}): ${ruleName(rule)} is in the start files — ${detail}`);
    else if (fails) failures.push(`${shell}: ${ruleName(rule)} must not be in the start files, found ${detail}`);
    else if (expected === "fail") failures.push(`${shell}: ${ruleName(rule)} is no longer in the start files — set its "expected" for ${shell} to "pass" in bundle-baseline.json, so the rule holds from now on`);
    else lines.push(`ok: ${ruleName(rule)} is not in the start files`);
    if (after && rule.shortlyAfter === "allowed") lines.push(`ok: ${ruleName(rule)} may load shortly after the start (${rule.why})`);
    else if (after) {
      const later = carriesRule(after, rule);
      if (later.length > 0) failures.push(`${shell}: ${ruleName(rule)} loads shortly after the start with the AI switched off, found ${later.map(([family, chars]) => `${family} ${kb(chars)}`).join(", ")}`);
      else lines.push(`ok: ${ruleName(rule)} does not load shortly after the start`);
    }
  }
  return { failures, lines };
}
