#!/usr/bin/env node
/**
 * npm security audit against the registry's bulk advisory endpoint
 * (`-/npm/v1/security/advisories/bulk`), without pnpm's own `pnpm audit`.
 *
 * Why: pnpm 10 asks the legacy endpoint `-/npm/v1/security/audits`, which npm
 * is retiring (every answer carries "This endpoint is being retired"; it
 * answered HTTP 410 from April to July 2026). A CI step that holds on it turns
 * red on every branch the day it goes, with no finding behind it. The bulk
 * endpoint is the one npm documents.
 *
 * What it reads: `pnpm-lock.yaml` (format 9.0 only; anything else means the
 * audit did not run). The shipped set is every importer's `dependencies` and
 * `optionalDependencies` and everything they pull in; `--all` adds
 * `devDependencies`. Each workspace package is an importer of its own, so its
 * dependencies count even when another package links it only as a dev
 * dependency (as `pnpm audit --prod` counts them).
 *
 * The canary: every part of the query also asks for one package version with a
 * known advisory (`CANARY`, not a package of the project). The endpoint answers
 * only for names that have advisories, so an empty or cut answer looks just
 * like "nothing known"; a part whose answer lacks the canary's advisory means
 * the audit did not run. The canary never appears as a finding.
 *
 * Verdicts (exit codes):
 *   0  nothing at or above the level (default: high)
 *   1  findings at or above the level
 *   2  the audit did not run (registry unreachable or answering 4xx/5xx/non-JSON
 *      after retries, lockfile not understood, exceptions malformed, or a
 *      second, silent exception route configured). Never green.
 * With `--report` the exit code is always 0; the verdict goes to the log, to
 * `::warning::` annotations and to the job summary.
 *
 * Exceptions live in exactly one place: the table under "## Security audits"
 * in docs/engineering/Dependency_Updates.md, one row per GHSA id and package,
 * with the date, the reason and what lifts it. `pnpm.auditConfig`
 * (`ignoreGhsas`, `ignoreCves`, ...) in package.json or pnpm-workspace.yaml is
 * refused, so no second route can quietly silence a finding.
 *
 * Dependencies: only `yaml`, which the workspace packages already use. The
 * range check is written out (no `semver` is reachable from the root) and
 * proves or refuses: it reads only the five forms the bulk endpoint returns
 * (`<V`, `<=V`, `=V`, `>=V <V`, `>=V <=V`, joined with `||`), with V a full
 * version whose numeric parts are safe integers without leading zeros and
 * whose identifiers are not empty. Any
 * other range or version is "unread", counts as matching and is named.
 */

/* global process, console, fetch, AbortController, AbortSignal, URL, setTimeout, clearTimeout */
import { appendFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The root has no dependencies of its own; `yaml` is the one the workspace
// packages already use (resolved through packages/core). Loaded on first use,
// so a missing install ends as "did not run" (exit 2), not as a crash.
let yamlModule;
function loadYaml() {
  if (yamlModule) return yamlModule;
  try {
    yamlModule = createRequire(new URL("../packages/core/package.json", import.meta.url))("yaml");
  } catch (e) {
    throw new AuditDidNotRun(`cannot load the yaml library through packages/core (${e?.code ?? e?.message ?? e})`);
  }
  return yamlModule;
}

export const DEFAULT_REGISTRY = "https://registry.npmjs.org/";
export const BULK_PATH = "-/npm/v1/security/advisories/bulk";
export const SEVERITIES = ["info", "low", "moderate", "high", "critical"];

/** The audit could not run; never a pass. */
export class AuditDidNotRun extends Error {}

/**
 * The canary, in exactly this one place: a package version with an advisory
 * that will not be withdrawn (the event-stream malware of 2018), asked in
 * every part of the query. Its advisory must come back, or the registry's
 * answer is not trusted. To swap it: another name that is not in any
 * lockfile of the project, a version inside the advisory's range, and the
 * advisory's GHSA id; see docs/engineering/Dependency_Updates.md, "Security
 * audits".
 */
export const CANARY = Object.freeze({ name: "event-stream", version: "3.3.6", ghsa: "GHSA-mh6f-8j2x-4483" });

/**
 * Takes the canary out of one part's answer, or throws AuditDidNotRun when
 * its advisory is not there (in range for its version).
 */
export function takeCanary(answer, part, canary = CANARY) {
  const list = answer[canary.name] ?? [];
  const found = list.some((a) => a.url.toUpperCase().includes(canary.ghsa.toUpperCase()) && inRange(canary.version, a.vulnerable_versions).matches);
  if (!found) {
    throw new AuditDidNotRun(
      `the canary ${canary.name}@${canary.version} (${canary.ghsa}) came back without its advisory in part ${part}: ` +
        "the registry's answer is not trusted (if npm withdrew that advisory, swap the canary: Dependency_Updates.md, \"Security audits\")",
    );
  }
  const rest = { ...answer };
  delete rest[canary.name];
  return rest;
}

// ---------------------------------------------------------------------------
// Lockfile

const IMPORTER_GROUPS = ["dependencies", "devDependencies", "optionalDependencies"];
const IMPORTER_KNOWN = new Set([...IMPORTER_GROUPS, "dependenciesMeta", "publishDirectory"]);
const SNAPSHOT_GROUPS = ["dependencies", "optionalDependencies"];
const SNAPSHOT_KNOWN = new Set([...SNAPSHOT_GROUPS, "transitivePeerDependencies", "optional", "bundledDependencies", "id"]);

const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Reads the parts of a format-9.0 pnpm lockfile the audit needs, with the
 * `yaml` library the workspace already uses: importers (path -> group ->
 * name -> version) and snapshots (key -> group -> name -> version). Throws
 * AuditDidNotRun on another format or on a shape it does not know.
 */
export function parseLockfile(text) {
  const YAML = loadYaml();
  let doc;
  try {
    doc = YAML.parse(text);
  } catch (e) {
    throw new AuditDidNotRun(`lockfile is not valid YAML: ${e.message}`);
  }
  if (!isMap(doc) || doc.lockfileVersion !== "9.0") {
    throw new AuditDidNotRun(`lockfile format not supported (lockfileVersion ${JSON.stringify(doc?.lockfileVersion)}); this audit reads format 9.0`);
  }
  if (!isMap(doc.importers) || Object.keys(doc.importers).length === 0) throw new AuditDidNotRun("lockfile has no importers");
  const snapshotsIn = doc.snapshots ?? {};
  if (!isMap(snapshotsIn)) throw new AuditDidNotRun("lockfile snapshots are not a map");
  const importers = new Map();
  for (const [p, imp] of Object.entries(doc.importers)) {
    const groups = new Map();
    for (const [k, v] of Object.entries(imp ?? {})) {
      if (!IMPORTER_KNOWN.has(k)) throw new AuditDidNotRun(`lockfile importer ${p}: unknown key ${k}`);
      if (!IMPORTER_GROUPS.includes(k)) continue;
      if (!isMap(v)) throw new AuditDidNotRun(`lockfile importer ${p}: ${k} is not a map`);
      const m = new Map();
      for (const [name, d] of Object.entries(v)) {
        if (!isMap(d) || typeof d.version !== "string") throw new AuditDidNotRun(`lockfile importer ${p}: ${k}.${name} has no version`);
        m.set(name, d.version);
      }
      groups.set(k, m);
    }
    importers.set(p, groups);
  }
  const snapshots = new Map();
  for (const [key, snap] of Object.entries(snapshotsIn)) {
    const groups = new Map();
    for (const [k, v] of Object.entries(snap ?? {})) {
      if (!SNAPSHOT_KNOWN.has(k)) throw new AuditDidNotRun(`lockfile snapshot ${key}: unknown key ${k}`);
      if (!SNAPSHOT_GROUPS.includes(k)) continue;
      if (!isMap(v)) throw new AuditDidNotRun(`lockfile snapshot ${key}: ${k} is not a map`);
      const m = new Map();
      for (const [name, version] of Object.entries(v)) {
        if (typeof version !== "string") throw new AuditDidNotRun(`lockfile snapshot ${key}: ${k}.${name} is not a version`);
        m.set(name, version);
      }
      groups.set(k, m);
    }
    snapshots.set(key, groups);
  }
  return { importers, snapshots };
}

/** Strips the peer suffix `(...)` pnpm appends to a resolved version. */
function withoutPeers(v) {
  const i = v.indexOf("(");
  return i < 0 ? v : v.slice(0, i);
}

const REGISTRY_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
// An npm alias resolves to "<real name>@<version>": a package name (scoped or
// not, no ":" and no further "/") followed by one "@" and the version.
const ALIAS = /^((?:@[^@/:\s]+\/)?[^@/:\s]+)@([^@\s]+)$/;

/**
 * Resolves a dependency entry to the snapshot keys it may be stored under
 * and the real package name and version. Returns null for workspace links
 * (`link:`; the linked package is an importer of its own). `registry` is
 * false for a version that does not come from the registry (git, tarball,
 * `file:`): that package itself cannot be audited, but its snapshot is still
 * read for what it pulls in.
 */
export function resolveDep(name, value) {
  if (value.startsWith("link:")) return null;
  const base = withoutPeers(value);
  const alias = ALIAS.exec(base);
  const realName = alias ? alias[1] : name;
  const version = alias ? alias[2] : base;
  const keys = alias ? [value, `${name}@${value}`] : [`${name}@${value}`, value];
  return { keys, name: realName, version, registry: REGISTRY_VERSION.test(version) };
}

/**
 * The packages to audit: name -> Set(version). `includeDev` adds the
 * importers' devDependencies (and what they pull in). Every entry must have
 * a snapshot, also one that does not come from the registry (its subtree is
 * audited; it is named in `notRegistry`); an entry without one means the
 * audit did not run.
 */
export function collectPackages(lock, { includeDev = false } = {}) {
  const groups = includeDev ? ["dependencies", "optionalDependencies", "devDependencies"] : ["dependencies", "optionalDependencies"];
  const found = new Map();
  const notRegistry = new Set();
  const seen = new Set();
  const queue = [];
  for (const imp of lock.importers.values()) {
    for (const g of groups) {
      const m = imp.get(g);
      if (m) for (const [name, value] of m) queue.push([name, value]);
    }
  }
  while (queue.length > 0) {
    const [name, value] = queue.pop();
    const r = resolveDep(name, value);
    if (!r) continue;
    const key = r.keys.find((k) => lock.snapshots.has(k));
    if (key === undefined) throw new AuditDidNotRun(`lockfile inconsistent: no snapshot for ${name} (${value})`);
    if (seen.has(key)) continue;
    seen.add(key);
    if (r.registry) {
      if (!found.has(r.name)) found.set(r.name, new Set());
      found.get(r.name).add(r.version);
    } else {
      notRegistry.add(`${r.name}@${r.version}`);
    }
    const snap = lock.snapshots.get(key);
    for (const g of SNAPSHOT_GROUPS) {
      const m = snap.get(g);
      if (m) for (const [n, v] of m) queue.push([n, v]);
    }
  }
  return { packages: found, notRegistry };
}

// ---------------------------------------------------------------------------
// Versions and ranges

/**
 * A full version, or null (unread). Every numeric part, major, minor, patch
 * and each all-digit prerelease identifier, must be a safe integer without a
 * leading zero, and no identifier may be empty: two different digit
 * strings past 2^53 fall on the same number and would compare equal, so
 * such a version is refused rather than compared.
 */
function parseVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+([0-9A-Za-z.-]+))?$/.exec(v.trim());
  if (!m) return null;
  const pre = m[4] ? m[4].split(".") : [];
  // An empty identifier ("1.0.0-rc.", "1.0.0-a..b", "1.0.0+.x") is not a
  // version semver reads, so it is not compared either.
  if ([...pre, ...(m[5] ? m[5].split(".") : [])].some((id) => id === "")) return null;
  const numeric = [m[1], m[2], m[3], ...pre.filter((id) => /^\d+$/.test(id))];
  if (!numeric.every(isSafeNumber)) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], pre };
}

function isSafeNumber(digits) {
  return (digits === "0" || !digits.startsWith("0")) && Number.isSafeInteger(Number(digits));
}

export function compareVersions(a, b) {
  for (const k of ["major", "minor", "patch"]) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  if (a.pre.length === 0 || b.pre.length === 0) return a.pre.length === b.pre.length ? 0 : a.pre.length === 0 ? 1 : -1;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) return +x < +y ? -1 : 1;
    if (nx) return -1;
    if (ny) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

const V = "\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?";
/**
 * The only range forms read by hand: the five the bulk endpoint returns
 * (`<V`, `<=V`, `=V`, `>=V <V`, `>=V <=V`, V a full version), joined with
 * `||`. Any other form is "unread" and counts as matching: tilde, caret, x-
 * and hyphen ranges, `>`, partial versions, `*`, commas, extra spaces.
 */
const READABLE = [
  [new RegExp(`^<(${V})$`), (m) => [["<", m[1]]]],
  [new RegExp(`^<=(${V})$`), (m) => [["<=", m[1]]]],
  [new RegExp(`^=(${V})$`), (m) => [["=", m[1]]]],
  [new RegExp(`^>=(${V}) <(${V})$`), (m) => [[">=", m[1]], ["<", m[2]]]],
  [new RegExp(`^>=(${V}) <=(${V})$`), (m) => [[">=", m[1]], ["<=", m[2]]]],
];

function readSet(set) {
  for (const [re, make] of READABLE) {
    const m = re.exec(set);
    if (!m) continue;
    const tests = make(m).map(([op, w]) => [op, parseVersion(w)]);
    return tests.every(([, w]) => w !== null) ? tests : null;
  }
  return null;
}

/**
 * Whether `version` lies in `range`. Proves or refuses: a range set in one of
 * the five readable forms is compared by plain semver order, prereleases
 * included (as semver's `includePrerelease`, so a prerelease at a bound is
 * never missed); any other form returns `{ matches: true, unread: true }`.
 * The version itself, and each bound, must be a full version that
 * parseVersion reads, or the answer is unread as well.
 */
export function inRange(version, range) {
  const v = parseVersion(version);
  if (!v) return { matches: true, unread: true };
  const sets = String(range).split("||").map((s) => s.trim());
  const read = sets.map(readSet);
  if (read.some((t) => t === null)) return { matches: true, unread: true };
  const matches = read.some((tests) =>
    tests.every(([op, w]) => {
      const c = compareVersions(v, w);
      return op === "=" ? c === 0 : op === "<" ? c < 0 : op === "<=" ? c <= 0 : c >= 0;
    }),
  );
  return { matches, unread: false };
}

// ---------------------------------------------------------------------------
// Exceptions

const GHSA = /^GHSA(?:-[23456789cfghjmpqrvwx]{4}){3}$/;

/**
 * Reads the exception table under "## Security audits" in the given
 * Markdown. Columns: GHSA | Package | Since | Why it does not apply | Lifted
 * when. Every cell must be filled; Since is a calendar date (YYYY-MM-DD) not
 * after today, both in UTC. The table ends at the first line that is not a
 * row; a row-like line after that end, before the next "## " heading, is
 * refused rather than silently dropped.
 */
export function parseExceptions(markdown, { today = utcDate(new Date()) } = {}) {
  const lines = markdown.replaceAll("\r\n", "\n").split("\n");
  const start = lines.findIndex((l) => l.trim() === "## Security audits");
  if (start < 0) throw new AuditDidNotRun('exceptions: no "## Security audits" section');
  let i = start + 1;
  while (i < lines.length && !lines[i].startsWith("## ") && !lines[i].startsWith("| GHSA |")) i++;
  if (i >= lines.length || !lines[i].startsWith("| GHSA |")) throw new AuditDidNotRun('exceptions: no table with a "| GHSA |" header under "## Security audits"');
  const header = lines[i].split("|").slice(1, -1).map((c) => c.trim());
  const want = ["GHSA", "Package", "Since", "Why it does not apply", "Lifted when"];
  if (header.join("|") !== want.join("|")) throw new AuditDidNotRun(`exceptions: table header must be | ${want.join(" | ")} |`);
  if (!/^\|(\s*-+\s*\|)+$/.test(lines[i + 1] ?? "")) throw new AuditDidNotRun("exceptions: table separator row missing");
  const out = [];
  let j = i + 2;
  for (; j < lines.length && lines[j].startsWith("|"); j++) {
    const cells = lines[j].split("|").slice(1, -1).map((c) => c.trim().replace(/^`|`$/g, ""));
    const where = `exceptions row ${j + 1}`;
    if (cells.length !== 5 || cells.some((c) => c === "")) throw new AuditDidNotRun(`${where}: every one of the five cells must be filled`);
    const [ghsa, pkg, since] = cells;
    if (!GHSA.test(ghsa)) throw new AuditDidNotRun(`${where}: ${JSON.stringify(ghsa)} is not a GHSA id`);
    if (!isCalendarDate(since) || since > today) {
      throw new AuditDidNotRun(`${where}: Since must be a calendar date (YYYY-MM-DD) not after today (UTC)`);
    }
    if (out.some((e) => e.ghsa === ghsa && e.package === pkg)) throw new AuditDidNotRun(`${where}: duplicate entry`);
    out.push({ ghsa, package: pkg, since, reason: cells[3], lift: cells[4] });
  }
  for (; j < lines.length && !lines[j].startsWith("## "); j++) {
    if (lines[j].trimStart().startsWith("|")) {
      throw new AuditDidNotRun(`exceptions row ${j + 1}: a table row after the end of the table (a blank or indented line ended it)`);
    }
  }
  return out;
}

/** Today's date in UTC, YYYY-MM-DD. */
export function utcDate(now) {
  return now.toISOString().slice(0, 10);
}

/** YYYY-MM-DD naming a day that exists ("2026-02-30" does not). */
function isCalendarDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && utcDate(d) === s;
}

/**
 * Refuses a second, silent exception route: `auditConfig` (ignoreGhsas,
 * ignoreCves, ...) in the "pnpm" field of a workspace package.json or in
 * pnpm-workspace.yaml.
 */
export function refuseOtherExceptionRoutes({ packageJson, workspaceYaml, label = "package.json" }) {
  if (packageJson) {
    let pkg;
    try {
      pkg = JSON.parse(packageJson);
    } catch {
      throw new AuditDidNotRun(`${label} is not valid JSON`);
    }
    if (pkg?.pnpm?.auditConfig !== undefined) {
      throw new AuditDidNotRun(`${label}: "pnpm.auditConfig" is not an exception route here; record exceptions in docs/engineering/Dependency_Updates.md, "Security audits"`);
    }
  }
  if (workspaceYaml && /^auditConfig\s*:/m.test(workspaceYaml)) {
    throw new AuditDidNotRun('pnpm-workspace.yaml: "auditConfig" is not an exception route here; record exceptions in docs/engineering/Dependency_Updates.md, "Security audits"');
  }
}

// ---------------------------------------------------------------------------
// Registry

/** Waits `ms`; ends early, rejecting with the signal's reason, when `signal` aborts. */
function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * POSTs one bulk query. Retries network errors, timeouts, 429 and 5xx
 * (`attempts` in all, pauses from `pauses`); any other non-200 answer, or a
 * body that is not the expected JSON, ends at once. `signal` is the audit's
 * whole deadline: when it aborts, a running request and a pause end at once
 * with its reason. Throws AuditDidNotRun.
 */
export async function queryBulk(registry, body, { attempts = 3, timeoutMs = 20_000, pauses = [2_000, 5_000], log = () => {}, signal } = {}) {
  const url = new URL(BULK_PATH, registry.endsWith("/") ? registry : `${registry}/`).href;
  let last = "";
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      if (res.status === 200) {
        let data;
        try {
          data = JSON.parse(text);
        } catch {
          throw new AuditDidNotRun(`${url} answered 200 with a body that is not JSON`);
        }
        return validateBulk(data, url, body);
      }
      last = `${url} answered HTTP ${res.status}`;
      if (!(res.status === 429 || res.status >= 500)) throw new AuditDidNotRun(last);
    } catch (e) {
      if (e instanceof AuditDidNotRun) throw e;
      if (signal?.aborted) throw signal.reason;
      last = `${url}: ${e?.name === "TimeoutError" ? `no answer within ${timeoutMs / 1000} s` : (e?.cause?.code ?? e?.message ?? String(e))}`;
    }
    if (attempt < attempts) {
      log(`npm audit: attempt ${attempt} of ${attempts} failed (${last}); retrying`);
      await sleep(pauses[Math.min(attempt - 1, pauses.length - 1)] ?? 0, signal);
    }
  }
  throw new AuditDidNotRun(`${last} (after ${attempts} attempts)`);
}

/**
 * The bulk endpoint answers only for names that have advisories, so an
 * absent name means "none known"; everything that is there must be one of
 * the names asked and a well-formed advisory list.
 */
function validateBulk(data, url, asked) {
  if (data === null || typeof data !== "object" || Array.isArray(data)) throw new AuditDidNotRun(`${url} answered with JSON that is not an advisory map`);
  for (const [name, list] of Object.entries(data)) {
    if (!Object.hasOwn(asked, name)) throw new AuditDidNotRun(`${url} answered for ${name}, which was not asked`);
    if (!Array.isArray(list)) throw new AuditDidNotRun(`${url}: advisories for ${name} are not a list`);
    for (const a of list) {
      if (typeof a?.url !== "string" || typeof a?.severity !== "string" || typeof a?.vulnerable_versions !== "string") {
        throw new AuditDidNotRun(`${url}: an advisory for ${name} lacks url, severity or vulnerable_versions`);
      }
    }
  }
  return data;
}

// ---------------------------------------------------------------------------
// The audit

/**
 * Runs the audit. Returns { findings, excepted, unread, notRegistry,
 * packageCount }; findings are every (advisory, package, version) at any
 * severity that is not excepted. Throws AuditDidNotRun.
 */
export async function audit({ lockfileText, exceptions, includeDev = false, registry = DEFAULT_REGISTRY, chunk = 500, queryOptions = {}, deadlineMs = 100_000, canary = CANARY }) {
  const lock = parseLockfile(lockfileText);
  const { packages, notRegistry } = collectPackages(lock, { includeDev });
  const names = [...packages.keys()].sort();
  if (names.length === 0) throw new AuditDidNotRun("no registry package to audit (an audit of nothing is not a pass)");
  if (packages.has(canary.name)) throw new AuditDidNotRun(`the canary ${canary.name} is a package of the project now; swap the canary (Dependency_Updates.md, "Security audits")`);
  // One deadline for the whole query: it stops a new part from starting and
  // also ends a running request or pause, so the step ends with its own line
  // well inside the job's timeout-minutes (3 attempts of 20 s and the pauses
  // after a late start would otherwise reach about 167 s of the 180).
  const exceeded = new AuditDidNotRun(`audit exceeded ${deadlineMs / 1000} s`);
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(exceeded), deadlineMs);
  const advisories = {};
  try {
    for (let i = 0; i < names.length; i += chunk) {
      if (deadline.signal.aborted) throw exceeded;
      const body = {};
      for (const n of names.slice(i, i + chunk)) body[n] = [...packages.get(n)].sort();
      body[canary.name] = [canary.version];
      const answer = await queryBulk(registry, body, { ...queryOptions, signal: deadline.signal });
      Object.assign(advisories, takeCanary(answer, i / chunk + 1, canary));
    }
  } finally {
    clearTimeout(timer);
  }
  const findings = [];
  const excepted = [];
  const unread = [];
  for (const [name, list] of Object.entries(advisories)) {
    const versions = packages.get(name);
    if (!versions) continue;
    for (const adv of list) {
      const ghsa = /GHSA(?:-[0-9a-z]{4}){3}/i.exec(adv.url)?.[0] ?? null;
      for (const version of versions) {
        const r = inRange(version, adv.vulnerable_versions);
        if (!r.matches) continue;
        // A severity this script does not know holds like "critical".
        const f = { name, version, severity: SEVERITIES.includes(adv.severity) ? adv.severity : "critical", ghsa, title: adv.title ?? "", url: adv.url, range: adv.vulnerable_versions };
        if (r.unread) unread.push(f);
        if (ghsa && exceptions.some((e) => e.ghsa === ghsa && e.package === name)) excepted.push(f);
        else findings.push(f);
      }
    }
  }
  return { findings, excepted, unread, notRegistry: [...notRegistry].sort(), packageCount: [...packages.values()].reduce((a, s) => a + s.size, 0) };
}

export function countBySeverity(findings) {
  const c = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  for (const f of findings) c[f.severity]++;
  return c;
}

export function atOrAbove(findings, level) {
  const min = SEVERITIES.indexOf(level);
  return findings.filter((f) => SEVERITIES.indexOf(f.severity) >= min);
}

// ---------------------------------------------------------------------------
// CLI

function parseArgs(argv) {
  const o = { all: false, report: false, level: "high", registry: DEFAULT_REGISTRY, root: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--all") o.all = true;
    else if (a === "--report") o.report = true;
    else if (a === "--level") o.level = argv[++i];
    else if (a === "--registry") o.registry = argv[++i];
    else if (a === "--root") o.root = argv[++i];
    else if (a === "--exceptions") o.exceptions = argv[++i];
    else throw new Error(`unknown argument ${a}`);
  }
  if (!SEVERITIES.includes(o.level)) throw new Error(`--level must be one of ${SEVERITIES.join(", ")}`);
  return o;
}

function readIfExists(p) {
  try {
    return readFileSync(p, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

export async function main(argv, { env = process.env, out = console.log, queryOptions } = {}) {
  const o = parseArgs(argv);
  const scope = o.all ? "all dependencies (build and test tools included)" : "shipped dependencies (dependencies and optionalDependencies)";
  const summary = (line) => {
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
  };
  const annotate = (kind, text) => {
    if (env.GITHUB_ACTIONS) out(`::${kind} title=npm audit::${text}`);
  };
  try {
    refuseOtherExceptionRoutes({
      packageJson: readIfExists(path.join(o.root, "package.json")),
      workspaceYaml: readIfExists(path.join(o.root, "pnpm-workspace.yaml")),
    });
    const lockfileText = readIfExists(path.join(o.root, "pnpm-lock.yaml"));
    if (lockfileText === null) throw new AuditDidNotRun("no pnpm-lock.yaml");
    for (const importer of parseLockfile(lockfileText).importers.keys()) {
      if (importer === ".") continue;
      const label = `${importer}/package.json`;
      refuseOtherExceptionRoutes({ packageJson: readIfExists(path.join(o.root, label)), label });
    }
    const docs = readIfExists(o.exceptions ?? path.join(o.root, "docs/engineering/Dependency_Updates.md"));
    if (docs === null) throw new AuditDidNotRun("no docs/engineering/Dependency_Updates.md (the exception table)");
    const exceptions = parseExceptions(docs);
    const r = await audit({ lockfileText, exceptions, includeDev: o.all, registry: o.registry, queryOptions: { ...queryOptions, log: out } });
    const counts = countBySeverity(r.findings);
    const holding = atOrAbove(r.findings, o.level);
    for (const f of [...r.findings].sort((a, b) => SEVERITIES.indexOf(b.severity) - SEVERITIES.indexOf(a.severity) || a.name.localeCompare(b.name))) {
      out(`  ${f.severity.padEnd(8)} ${f.name}@${f.version}  ${f.ghsa ?? f.url}  ${f.title}  (vulnerable: ${f.range})`);
    }
    for (const f of r.excepted) out(`  excepted ${f.name}@${f.version}  ${f.ghsa}  (Dependency_Updates.md, "Security audits")`);
    for (const f of r.unread) out(`  range not understood, counted as matching: ${f.name}@${f.version}  ${f.ghsa ?? f.url}  ${JSON.stringify(f.range)}`);
    if (r.notRegistry.length) out(`  not audited (not a registry version): ${r.notRegistry.join(", ")}`);
    const total = r.findings.length;
    const line =
      `npm audit, ${scope}: ${r.packageCount} package versions, ${total} findings ` +
      `(critical ${counts.critical}, high ${counts.high}, moderate ${counts.moderate}, low ${counts.low})` +
      (r.excepted.length ? `, ${r.excepted.length} excepted` : "") +
      (r.unread.length ? `, ${r.unread.length} with a range not understood (counted as matching)` : "") +
      (r.notRegistry.length ? `, ${r.notRegistry.length} not audited (not from the registry)` : "");
    out(line);
    summary(line);
    if (o.report) {
      if (total > 0) annotate("warning", line);
      return 0;
    }
    if (holding.length > 0) {
      const msg = `${holding.length} findings at or above "${o.level}" in ${scope}`;
      out(`npm audit: FAILED: ${msg}`);
      summary(`**npm audit failed:** ${msg}`);
      annotate("error", msg);
      return 1;
    }
    out(`npm audit: passed (nothing at or above "${o.level}")`);
    return 0;
  } catch (e) {
    // Every way the audit could not check ends here, an unexpected error
    // included: the same line, and exit 2, never the code for a finding.
    const msg = `the audit did not run: ${e instanceof AuditDidNotRun ? e.message : `unexpected error: ${e?.stack ?? e}`}`;
    out(`npm audit, ${scope}: ${msg}`);
    summary(`**npm audit, ${scope}: ${msg}**`);
    annotate(o.report ? "warning" : "error", msg);
    return o.report ? 0 : 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.log(`npm audit: the audit did not run: unexpected error: ${e?.stack ?? e}`);
      process.exit(2);
    },
  );
}
