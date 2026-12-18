/**
 * The range oracle for scripts/npm-audit.test.mjs: a fixed table of what
 * semver says, made once and checked in (scripts/npm-audit-oracle.json), so
 * the test needs no semver (none is reachable from the root).
 *
 * Made with semver 7.8.6 (includePrerelease). Regenerate (only when the range
 * forms, the version grid or the registry ranges change):
 *   node scripts/npm-audit-oracle.mjs node_modules/.pnpm/semver@7.8.6/node_modules/semver
 * It always reads scripts/npm-audit-registry-ranges.json: every distinct
 * vulnerable_versions the npm registry's bulk advisory endpoint returned for
 * the names in this lockfile (2026-12-17). Without that file it stops rather
 * than write a smaller table. After regenerating, update the pinned counts
 * and SHA-256 in scripts/npm-audit.test.mjs in the same commit.
 *
 * "readable" holds ranges in the five forms the script reads by hand, each
 * with semver's verdict (includePrerelease) for every version of
 * probeVersions(range), as hex bits. "unreadable" holds every other form; the
 * script must call each of them unread.
 */
/* global process, console, URL */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FULL = /\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/g;

/** A version grid shared by every range, plus the neighbours of each bound in the range. */
export function probeVersions(range) {
  const out = [];
  for (const a of [0, 1, 2, 3]) for (const b of [0, 1, 9]) for (const c of [0, 1, 5]) out.push(`${a}.${b}.${c}`, `${a}.${b}.${c}-0`, `${a}.${b}.${c}-beta.1`);
  for (const m of String(range).matchAll(FULL)) {
    const v = m[0];
    const [core, pre] = [v.split("-")[0], v.includes("-") ? v.slice(v.indexOf("-") + 1) : null];
    const [M, n, p] = core.split(".").map(Number);
    out.push(v, `${M}.${n}.${p}-0`, `${M}.${n}.${p + 1}`, `${M}.${n}.${p + 1}-0`, `${M}.${n + 1}.0`, `${M}.${n + 1}.0-0`, `${M + 1}.0.0`, `${M + 1}.0.0-0`);
    if (p > 0) out.push(`${M}.${n}.${p - 1}`);
    if (pre !== null) out.push(core, `${core}-${pre}.0`, `${core}-${pre}.zzz`);
  }
  return [...new Set(out)];
}

/** The five forms, defined here independently of the script. */
const V = String.raw`\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?`;
const FIVE = new RegExp(`^(?:<${V}|<=${V}|=${V}|>=${V} <${V}|>=${V} <=${V})$`);
export const isFiveForm = (range) => String(range).split("||").every((s) => FIVE.test(s.trim()));

/** Range forms beyond the registry's: the grammar npm accepts, and some it does not. */
function generatedRanges() {
  const gen = [];
  const nums = ["0", "1", "2"];
  const parts = [];
  for (const a of nums) {
    parts.push(a, `${a}.x`, `${a}.*`, `${a}.X`);
    for (const b of nums) {
      parts.push(`${a}.${b}`, `${a}.${b}.x`);
      for (const c of nums) parts.push(`${a}.${b}.${c}`, `${a}.${b}.${c}-beta.1`, `${a}.${b}.${c}-0`);
    }
  }
  parts.push("*", "x");
  for (const p of parts) for (const op of ["", "=", "<", "<=", ">", ">=", "~", "^", "~>", "v", "= ", ">= ", "< "]) gen.push(`${op}${p}`);
  for (const a of ["0.1.0", "1", "1.2", "1.2.x", "0.0.1", "1.2.3-rc.1"]) {
    for (const b of ["2", "2.1", "2.1.3", "2.x", "1.2.5", "2.0.0-alpha"]) {
      gen.push(`${a} - ${b}`, `>=${a} <${b}`, `>${a} <=${b}`, `<${a} || >=${b}`, `>= ${a}, < ${b}`, `  >=${a}   <${b}  `, `>=${a} <=${b}`, `<=${a} || =${b}`);
    }
  }
  gen.push("", " ", "||", "1.2.3 ||", "|| 1.2.3", "garbage", ">=1.0.0 && <2", "latest", "<1.2.3>", ">=v1.2.3", "v1.2.3", "1.2.3+build.5");
  gen.push(">=1.2.3+b <2", "=v1.0.0", ">=01.2.3", "1.2.3beta", "~>1.2", "<=*", ">=*", "<*", ">*", "x.x.x", "*.*.*", "1.x.3", ">=1.x.3");
  gen.push(">=1.0.0 <2.0.0 <3.0.0", "<1.0.0 >=0.5.0", ">=1.0.0  <2.0.0", ">=1.0.0\t<2.0.0", "< 1.0.0");
  return gen;
}

const toHex = (bits) => {
  let hex = "";
  for (let i = 0; i < bits.length; i += 4) hex += parseInt(bits.slice(i, i + 4).padEnd(4, "0"), 2).toString(16);
  return hex;
};
export const fromHex = (hex, n) =>
  [...hex]
    .map((h) => parseInt(h, 16).toString(2).padStart(4, "0"))
    .join("")
    .slice(0, n);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const semverPath = path.resolve(process.argv[2]);
  const semver = createRequire(import.meta.url)(semverPath);
  if (!process.argv[2] || process.argv[3]) throw new Error("usage: node scripts/npm-audit-oracle.mjs <path to a semver 7 package>");
  const registryFile = new URL("./npm-audit-registry-ranges.json", import.meta.url);
  const extra = JSON.parse(readFileSync(registryFile, "utf8")); // throws if the file is missing
  if (!Array.isArray(extra) || extra.length === 0 || extra.some((r) => typeof r !== "string")) throw new Error(`${fileURLToPath(registryFile)} must be a non-empty list of ranges`);
  const all = [...new Set([...extra, ...generatedRanges()])];
  const readable = [];
  const unreadable = [];
  for (const r of all) {
    if (!isFiveForm(r)) {
      unreadable.push(r);
      continue;
    }
    const bits = probeVersions(r)
      .map((v) => (semver.satisfies(v, r, { includePrerelease: true }) ? "1" : "0"))
      .join("");
    readable.push([r, toHex(bits)]);
  }
  const version = JSON.parse(readFileSync(path.join(semverPath, "package.json"), "utf8")).version;
  const out = { $comment: `semver ${version}, includePrerelease; made by scripts/npm-audit-oracle.mjs`, readable, unreadable };
  writeFileSync(new URL("./npm-audit-oracle.json", import.meta.url), `${JSON.stringify(out, null, 0).replaceAll('],["', '],\n["')}\n`);
  console.log(`readable ${readable.length}, unreadable ${unreadable.length}`);
}
