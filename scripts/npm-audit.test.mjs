// Tests for scripts/npm-audit.mjs against a fake registry on 127.0.0.1.
// Run: node --test scripts/npm-audit.test.mjs (CI runs it before the audit).
/* global setTimeout, process, URL */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { AuditDidNotRun, CANARY, audit, collectPackages, inRange, main, parseExceptions, parseLockfile, queryBulk, utcDate } from "./npm-audit.mjs";
import { fromHex, probeVersions } from "./npm-audit-oracle.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

// --- fixtures ---------------------------------------------------------------

const ADVISORIES = {
  lodash: [
    { id: 1, url: "https://github.com/advisories/GHSA-r5fr-rjxr-66jc", title: "lodash high", severity: "high", vulnerable_versions: ">=4.0.0 <=4.17.23" },
    { id: 2, url: "https://github.com/advisories/GHSA-xxjr-mmjv-4gpg", title: "lodash moderate", severity: "moderate", vulnerable_versions: ">=4.0.0 <=4.17.22" },
  ],
  minimist: [{ id: 3, url: "https://github.com/advisories/GHSA-xvch-5gv4-984h", title: "minimist critical", severity: "critical", vulnerable_versions: "<0.2.4 || >=1.0.0 <1.2.6" }],
  nanoid: [{ id: 4, url: "https://github.com/advisories/GHSA-mwcw-c2x4-8c55", title: "nanoid moderate", severity: "moderate", vulnerable_versions: "<3.3.8" }],
  esbuild: [{ id: 5, url: "https://github.com/advisories/GHSA-67mh-4wv8-2f99", title: "esbuild moderate", severity: "moderate", vulnerable_versions: "<=0.24.2" }],
  "@scope/vuln": [{ id: 8, url: "https://github.com/advisories/GHSA-3333-4444-5555", title: "scoped high", severity: "high", vulnerable_versions: "<2.0.0" }],
  "3d-lib": [{ id: 7, url: "https://github.com/advisories/GHSA-2222-3333-4444", title: "3d-lib critical", severity: "critical", vulnerable_versions: "<2.0.0" }],
  tar: [{ id: 6, url: "https://github.com/advisories/GHSA-8qq5-rm4j-mr97", title: "tar high", severity: "high", vulnerable_versions: "<7.5.3" }],
  // The canary's advisory, as the registry answered it on 2026-12-18.
  [CANARY.name]: [{ id: 9, url: `https://github.com/advisories/${CANARY.ghsa}`, title: "Critical severity vulnerability that affects event-stream and flatmap-stream", severity: "critical", vulnerable_versions: `=${CANARY.version}` }],
};
/** An answer with the canary's advisory added, as the registry gives it in every part. */
const withCanary = (answer) => JSON.stringify({ ...answer, [CANARY.name]: ADVISORIES[CANARY.name] });

/** Builds a format-9.0 lockfile from { importers: {path: {group: {name: version}}}, snapshots: {key: {group: {name: version}}} }. */
function lockfile({ importers, snapshots = {} }) {
  const q = (k) => (/^[A-Za-z0-9._-]+$/.test(k) ? k : `'${k}'`);
  let s = "lockfileVersion: '9.0'\n\nsettings:\n  autoInstallPeers: true\n  excludeLinksFromLockfile: false\n\nimporters:\n";
  for (const [p, groups] of Object.entries(importers)) {
    s += `\n  ${q(p)}:\n`;
    for (const [g, deps] of Object.entries(groups)) {
      s += `    ${g}:\n`;
      for (const [n, v] of Object.entries(deps)) s += `      ${q(n)}:\n        specifier: ^${v.replace(/\(.*/, "")}\n        version: ${v}\n`;
    }
  }
  s += "\npackages:\n\n  placeholder@1.0.0:\n    resolution: {integrity: sha512-x}\n\nsnapshots:\n";
  for (const [k, groups] of Object.entries(snapshots)) {
    const empty = Object.keys(groups).length === 0;
    s += `\n  ${q(k)}:${empty ? " {}" : ""}\n`;
    for (const [g, deps] of Object.entries(groups)) {
      if (g === "optional") {
        s += "    optional: true\n";
        continue;
      }
      s += `    ${g}:\n`;
      for (const [n, v] of Object.entries(deps)) s += `      ${q(n)}: ${v}\n`;
    }
  }
  return s;
}

const NO_EXCEPTIONS = "## Security audits\n\n| GHSA | Package | Since | Why it does not apply | Lifted when |\n|---|---|---|---|---|\n";

// The probes of an independent review of this script, as lockfiles.
const PROBES = {
  // lodash (2 advisories: high, moderate) in dependencies, minimist (critical) in devDependencies
  "prod-high": lockfile({
    importers: { ".": { dependencies: { lodash: "4.17.20" }, devDependencies: { minimist: "1.2.5" } } },
    snapshots: { "lodash@4.17.20": {}, "minimist@1.2.5": {} },
  }),
  // only moderate in dependencies, critical only in devDependencies
  "prod-moderate": lockfile({
    importers: { ".": { dependencies: { esbuild: "0.24.2" }, devDependencies: { minimist: "1.2.5" } } },
    snapshots: { "esbuild@0.24.2": {}, "minimist@1.2.5": {} },
  }),
  // high in the root's optionalDependencies
  "ws-opt": lockfile({ importers: { ".": { optionalDependencies: { lodash: "4.17.20" } } }, snapshots: { "lodash@4.17.20": { optional: true } } }),
  // a workspace package's dependency pulls lodash in transitively
  "ws-sub": lockfile({
    importers: { ".": {}, "packages/a": { dependencies: { wrapper: "1.0.0" } } },
    snapshots: { "wrapper@1.0.0": { dependencies: { lodash: "4.17.20" } }, "lodash@4.17.20": {} },
  }),
  // high only as a devDependency of a workspace package
  // (the harmless left-pad gives each probe a shipped package: an audit of nothing does not run)
  "ws-subdev": lockfile({
    importers: { ".": { dependencies: { "left-pad": "1.3.0" } }, "packages/a": { devDependencies: { lodash: "4.17.20" } } },
    snapshots: { "lodash@4.17.20": {}, "left-pad@1.3.0": {} },
  }),
  // a links b as a dependency; b has lodash only as a devDependency
  "ws-dep-of-ws-dev": lockfile({
    importers: { ".": { dependencies: { "left-pad": "1.3.0" } }, "packages/a": { dependencies: { b: "link:../b" } }, "packages/b": { devDependencies: { lodash: "4.17.20" } } },
    snapshots: { "lodash@4.17.20": {}, "left-pad@1.3.0": {} },
  }),
  // b has lodash as a dependency; a links b only as a devDependency (b is an importer of its own)
  "ws-dep-of-ws-prod": lockfile({
    importers: { ".": {}, "packages/a": { devDependencies: { b: "link:../b" } }, "packages/b": { dependencies: { lodash: "4.17.20" } } },
    snapshots: { "lodash@4.17.20": {} },
  }),
};

// --- fake registry ------------------------------------------------------------

let server;
let base;
const hits = {};
before(async () => {
  server = http.createServer((req, res) => {
    const [, mode] = req.url.split("/");
    hits[mode] = (hits[mode] ?? 0) + 1;
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (!req.url.endsWith("/-/npm/v1/security/advisories/bulk") || req.method !== "POST") {
        res.writeHead(404).end();
        return;
      }
      const status = /^s(\d{3})$/.exec(mode)?.[1];
      if (status) return res.writeHead(+status).end("{}");
      if (mode === "html") return res.writeHead(200, { "content-type": "text/html" }).end("<html>maintenance</html>");
      if (mode === "notmap") return res.writeHead(200).end("[1,2]");
      if (mode === "hang") return; // never answers
      if (mode === "flaky" && hits[mode] < 3) return res.writeHead(503).end();
      if (mode === "slow") return setTimeout(() => res.writeHead(200).end(withCanary({})), 150);
      const adv = (o) => ({ esbuild: [{ ...ADVISORIES.esbuild[0], ...o }] });
      if (mode === "weirdsev") return res.writeHead(200).end(withCanary(adv({ severity: "severe" })));
      if (mode === "nosev") return res.writeHead(200).end(JSON.stringify(adv({ severity: undefined })));
      if (mode === "norange") return res.writeHead(200).end(JSON.stringify(adv({ vulnerable_versions: undefined })));
      if (mode === "unreadhigh") return res.writeHead(200).end(withCanary(adv({ severity: "high", vulnerable_versions: "~0.24" })));
      if (mode === "bigpre") return res.writeHead(200).end(withCanary(adv({ severity: "high", vulnerable_versions: "<=1.0.0-9007199254740993" })));
      // The canary's ways to fail: an empty answer, one without it, one with another advisory, one out of its range,
      // and a split query whose second part comes back without it.
      if (mode === "empty") return res.writeHead(200).end("{}");
      if (mode === "canaryother") return res.writeHead(200).end(JSON.stringify({ [CANARY.name]: ADVISORIES.tar }));
      if (mode === "canaryrange") return res.writeHead(200).end(JSON.stringify({ [CANARY.name]: [{ ...ADVISORIES[CANARY.name][0], vulnerable_versions: "<1.0.0" }] }));
      if (mode === "extra") return res.writeHead(200).end(JSON.stringify({ lodash: ADVISORIES.lodash }));
      if (mode === "halfway" && hits[mode] >= 2) return res.writeHead(410).end();
      const asked = JSON.parse(body);
      const out = {};
      for (const name of Object.keys(asked)) if (ADVISORIES[name]) out[name] = ADVISORIES[name];
      // nocanaryP: the canary is left out of part P only (the parts are asked one after another).
      const dropAt = /^nocanary(\d)$/.exec(mode);
      if (mode === "nocanary" || (dropAt && hits[mode] === Number(dropAt[1]))) delete out[CANARY.name];
      if (mode === "canarylower" && out[CANARY.name]) out[CANARY.name] = out[CANARY.name].map((a) => ({ ...a, url: a.url.toLowerCase() }));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

const fast = { attempts: 3, timeoutMs: 500, pauses: [10, 10] };

function project(lock, { packageJson = '{"name":"p"}', docs = NO_EXCEPTIONS, workspaceYaml, files = {} } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "npm-audit-test-"));
  writeFileSync(path.join(dir, "pnpm-lock.yaml"), lock);
  writeFileSync(path.join(dir, "package.json"), packageJson);
  if (workspaceYaml) writeFileSync(path.join(dir, "pnpm-workspace.yaml"), workspaceYaml);
  mkdirSync(path.join(dir, "docs/engineering"), { recursive: true });
  writeFileSync(path.join(dir, "docs/engineering/Dependency_Updates.md"), docs);
  for (const [f, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), text);
  }
  return dir;
}

async function run(dir, mode, args = []) {
  const lines = [];
  const summaryFile = path.join(dir, "summary.md");
  const code = await main(["--root", dir, "--registry", `${base}/${mode}/`, ...args], {
    env: { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: summaryFile },
    out: (l) => lines.push(l),
    queryOptions: fast,
  });
  const summary = existsSync(summaryFile) ? readFileSync(summaryFile, "utf8") : "";
  rmSync(dir, { recursive: true, force: true });
  return { code, log: lines.join("\n"), summary };
}

// --- verdicts on the reviewer's probes ------------------------------------------

describe("verdicts match pnpm audit --prod --audit-level high", () => {
  const expected = { "prod-high": 1, "prod-moderate": 0, "ws-opt": 1, "ws-sub": 1, "ws-subdev": 0, "ws-dep-of-ws-dev": 0, "ws-dep-of-ws-prod": 1 };
  for (const [name, code] of Object.entries(expected)) {
    it(`${name} -> ${code}`, async () => {
      const r = await run(project(PROBES[name]), "ok");
      assert.equal(r.code, code, r.log);
    });
  }
  it("a critical devDependency counts only with --all", async () => {
    const lock = PROBES["prod-moderate"];
    assert.equal((await run(project(lock), "ok")).code, 0);
    const all = await run(project(lock), "ok", ["--all"]);
    assert.equal(all.code, 1);
    assert.match(all.log, /critical minimist@1\.2\.5/);
  });
  it("--level moderate holds on a moderate finding", async () => {
    assert.equal((await run(project(PROBES["prod-moderate"]), "ok", ["--level", "moderate"])).code, 1);
  });
  it("a fixed version is not a finding", async () => {
    const lock = lockfile({ importers: { ".": { dependencies: { lodash: "4.17.24" } } }, snapshots: { "lodash@4.17.24": {} } });
    const r = await run(project(lock), "ok");
    assert.equal(r.code, 0);
    assert.match(r.summary, /0 findings/);
  });
});

// --- did not run --------------------------------------------------------------

describe("an audit that did not run is never green", () => {
  for (const [mode, requests] of [
    ["s410", 1],
    ["s404", 1],
    ["s403", 1],
    ["s500", 3],
    ["s429", 3],
    ["html", 1],
    ["notmap", 1],
    ["hang", 3],
  ]) {
    it(`${mode}: exit 2 after ${requests} request(s), told apart from a finding`, async () => {
      hits[mode] = 0;
      const r = await run(project(PROBES["prod-moderate"]), mode);
      assert.equal(r.code, 2, r.log);
      assert.equal(hits[mode], requests);
      assert.match(r.log, /the audit did not run/);
      assert.match(r.summary, /the audit did not run/);
      assert.match(r.log, /::error title=npm audit::the audit did not run/);
      assert.doesNotMatch(r.log, /findings at or above/);
    });
  }
  it("a refused connection is exit 2 after three attempts", async () => {
    const lines = [];
    const dir = project(PROBES["prod-moderate"]);
    const code = await main(["--root", dir, "--registry", "http://127.0.0.1:1/"], { env: {}, out: (l) => lines.push(l), queryOptions: fast });
    rmSync(dir, { recursive: true, force: true });
    assert.equal(code, 2);
    assert.match(lines.join("\n"), /after 3 attempts/);
  });
  it("a 503 that recovers on the third attempt passes", async () => {
    hits.flaky = 0;
    const r = await run(project(PROBES["prod-moderate"]), "flaky");
    assert.equal(r.code, 0, r.log);
    assert.equal(hits.flaky, 3);
  });
  it("the default budget stays near a minute", async () => {
    // three attempts of 20 s plus pauses of 2 s and 5 s
    const t0 = Date.now();
    await assert.rejects(queryBulk(`${base}/hang/`, {}, { timeoutMs: 50, pauses: [10, 10] }), AuditDidNotRun);
    assert.ok(Date.now() - t0 < 2000);
    const src = readFileSync(path.join(here, "npm-audit.mjs"), "utf8");
    assert.match(src, /attempts = 3, timeoutMs = 20_000, pauses = \[2_000, 5_000\]/);
  });
  it("report mode never fails, also when the audit did not run", async () => {
    const r = await run(project(PROBES["prod-high"]), "s410", ["--all", "--report"]);
    assert.equal(r.code, 0);
    assert.match(r.log, /::warning title=npm audit::the audit did not run/);
    const f = await run(project(PROBES["prod-high"]), "ok", ["--all", "--report"]);
    assert.equal(f.code, 0);
    assert.match(f.summary, /3 findings \(critical 1, high 1, moderate 1, low 0\)/);
    assert.match(f.log, /::warning title=npm audit::/);
  });
  it("an unknown lockfile format did not run", async () => {
    const r = await run(project("lockfileVersion: '6.0'\n"), "ok");
    assert.equal(r.code, 2);
    assert.match(r.log, /format not supported/);
  });
  it("a lockfile key it does not know did not run", async () => {
    const lock = PROBES["prod-high"].replace("    dependencies:\n", "    peerDependencies: {}\n    dependencies:\n");
    const r = await run(project(lock), "ok");
    assert.equal(r.code, 2);
    assert.match(r.log, /unknown key peerDependencies/);
  });
  it("an answer for a name that was not asked did not run", async () => {
    const r = await run(project(PROBES["prod-moderate"]), "extra");
    assert.equal(r.code, 2, r.log);
    assert.match(r.log, /answered for lodash, which was not asked/);
  });
  it("one failing part of a split query means the whole audit did not run", async () => {
    hits.halfway = 0;
    const lock = lockfile({ importers: { ".": { dependencies: { a: "1.0.0", b: "1.0.0" } } }, snapshots: { "a@1.0.0": {}, "b@1.0.0": {} } });
    await assert.rejects(audit({ lockfileText: lock, exceptions: [], registry: `${base}/halfway/`, chunk: 1, queryOptions: fast }), AuditDidNotRun);
    assert.equal(hits.halfway, 2);
  });
  for (const [kind, value] of [
    ["git (codeload tarball)", "https://codeload.github.com/o/r/tar.gz/abc"],
    ["git+ssh", "git+ssh://git@github.com/o/s.git#def"],
    ["tarball", "https://example.com/dep-1.0.0.tgz"],
    ["file:", "file:vendor/dep"],
  ]) {
    it(`a ${kind} dependency is named as not audited, and its subtree is audited`, async () => {
      const lock = lockfile({
        importers: { ".": { dependencies: { dep: value } } },
        snapshots: { [`dep@${value}`]: { dependencies: { lodash: "4.17.20" } }, "lodash@4.17.20": {} },
      });
      const r = await run(project(lock), "ok");
      assert.equal(r.code, 1, r.log);
      assert.match(r.log, /high +lodash@4\.17\.20/);
      assert.ok(r.log.includes(`not audited (not a registry version): dep@${value}`), r.log);
      assert.match(r.summary, /1 not audited/);
    });
  }
  it("the form pnpm writes for file: and registry-tarball dependencies is read (from pnpm install --lockfile-only)", async () => {
    // pnpm 10.0.0 wrote these entries for "file:vendor/localdir", a registry tarball URL and two npm: aliases
    const lock = lockfile({
      importers: {
        ".": { dependencies: { digit: "3d-lib@1.0.0", localdir: "file:vendor/localdir", nanoalias: "nanoid@3.3.7", tgz: "minimist@1.2.5" } },
      },
      snapshots: { "3d-lib@1.0.0": {}, "localdir@file:vendor/localdir": { dependencies: { lodash: "4.17.20" } }, "lodash@4.17.20": {}, "nanoid@3.3.7": {}, "minimist@1.2.5": {} },
    });
    const { packages, notRegistry } = collectPackages(parseLockfile(lock));
    assert.deepEqual([...packages.keys()].sort(), ["3d-lib", "lodash", "minimist", "nanoid"]);
    assert.deepEqual([...notRegistry], ["localdir@file:vendor/localdir"]);
  });
  it("an alias to a package whose name starts with a digit is audited", async () => {
    const lock = lockfile({ importers: { ".": { dependencies: { digit: "3d-lib@1.0.0" } } }, snapshots: { "3d-lib@1.0.0": { dependencies: { lodash: "4.17.20" } }, "lodash@4.17.20": {} } });
    const r = await run(project(lock), "ok");
    assert.equal(r.code, 1, r.log);
    assert.match(r.log, /critical 3d-lib@1\.0\.0/);
    assert.match(r.log, /high +lodash@4\.17\.20/);
  });
  it("an entry that is neither a registry package nor a snapshot did not run", async () => {
    const lock = lockfile({ importers: { ".": { dependencies: { dep: "git+ssh://git@github.com/o/s.git#def", "left-pad": "1.3.0" } } }, snapshots: { "left-pad@1.3.0": {} } });
    const r = await run(project(lock), "ok");
    assert.equal(r.code, 2, r.log);
    assert.match(r.log, /no snapshot for dep/);
  });
  it("nothing to audit is not a pass", async () => {
    const lock = lockfile({ importers: { ".": { devDependencies: { lodash: "4.17.20" } } }, snapshots: { "lodash@4.17.20": {} } });
    const r = await run(project(lock), "ok");
    assert.equal(r.code, 2, r.log);
    assert.match(r.log, /did not run: no registry package to audit/);
  });
  it("every part of a split query counts, not only the last", async () => {
    const lock = lockfile({ importers: { ".": { dependencies: { lodash: "4.17.20", nanoid: "3.3.7", zzz: "1.0.0" } } }, snapshots: { "lodash@4.17.20": {}, "nanoid@3.3.7": {}, "zzz@1.0.0": {} } });
    const r = await audit({ lockfileText: lock, exceptions: [], registry: `${base}/ok/`, chunk: 1, queryOptions: fast });
    assert.deepEqual([...new Set(r.findings.map((f) => f.name))].sort(), ["lodash", "nanoid"]);
  });
  it("no new part starts after the deadline", async () => {
    hits.slow = 0;
    const lock = lockfile({ importers: { ".": { dependencies: { a: "1.0.0", b: "1.0.0", c: "1.0.0" } } }, snapshots: { "a@1.0.0": {}, "b@1.0.0": {}, "c@1.0.0": {} } });
    await assert.rejects(audit({ lockfileText: lock, exceptions: [], registry: `${base}/slow/`, chunk: 1, deadlineMs: 100, queryOptions: fast }), /audit exceeded/);
    assert.ok(hits.slow < 3, `asked ${hits.slow} parts`);
  });
  it("the deadline also ends a request that hangs, with its own line", async () => {
    const lock = lockfile({ importers: { ".": { dependencies: { a: "1.0.0" } } }, snapshots: { "a@1.0.0": {} } });
    const started = Date.now();
    await assert.rejects(
      audit({ lockfileText: lock, exceptions: [], registry: `${base}/hang/`, deadlineMs: 200, queryOptions: { attempts: 3, timeoutMs: 10_000, pauses: [10_000, 10_000] } }),
      (e) => e instanceof AuditDidNotRun && e.message === "audit exceeded 0.2 s",
    );
    assert.ok(Date.now() - started < 2_000, `took ${Date.now() - started} ms`);
  });
  it("the deadline also ends a pause between attempts", async () => {
    const lock = lockfile({ importers: { ".": { dependencies: { a: "1.0.0" } } }, snapshots: { "a@1.0.0": {} } });
    const started = Date.now();
    await assert.rejects(
      audit({ lockfileText: lock, exceptions: [], registry: `${base}/s500/`, deadlineMs: 200, queryOptions: { attempts: 3, timeoutMs: 10_000, pauses: [10_000, 10_000] } }),
      /audit exceeded 0\.2 s/,
    );
    assert.ok(Date.now() - started < 2_000, `took ${Date.now() - started} ms`);
  });
  it("an answer shortly before the deadline still counts (no early end)", async () => {
    const lock = lockfile({ importers: { ".": { dependencies: { a: "1.0.0" } } }, snapshots: { "a@1.0.0": {} } });
    const r = await audit({ lockfileText: lock, exceptions: [], registry: `${base}/slow/`, deadlineMs: 400, queryOptions: fast });
    assert.equal(r.packageCount, 1);
    assert.deepEqual(r.findings, []);
  });
  it("a severity it does not know holds", async () => {
    const r = await run(project(PROBES["prod-moderate"]), "weirdsev");
    assert.equal(r.code, 1, r.log);
  });
  it("a high advisory in a range form it does not read holds, named as unread", async () => {
    const r = await audit({ lockfileText: PROBES["prod-moderate"], exceptions: [], registry: `${base}/unreadhigh/`, queryOptions: fast });
    assert.deepEqual(r.findings.map((f) => `${f.name}@${f.version} ${f.severity}`), ["esbuild@0.24.2 high"]);
    assert.equal(r.unread.length, 1);
    const run1 = await run(project(PROBES["prod-moderate"]), "unreadhigh");
    assert.equal(run1.code, 1, run1.log);
    assert.match(run1.log, /1 with a range not understood \(counted as matching\)/);
  });
  it("a lockfile version and a bound past 2^53 are not compared: the finding holds", async () => {
    // As numbers both identifiers are 9007199254740992; semver says 1.0.0-9007199254740992 <= 1.0.0-9007199254740993.
    const lock = lockfile({ importers: { ".": { dependencies: { esbuild: "1.0.0-9007199254740992" } } }, snapshots: { "esbuild@1.0.0-9007199254740992": {} } });
    const r = await run(project(lock), "bigpre");
    assert.equal(r.code, 1, r.log);
    assert.match(r.log, /1 with a range not understood \(counted as matching\)/);
  });
  it("an alias to a scoped package is audited under the scoped name", async () => {
    const lock = [
      "lockfileVersion: '9.0'",
      "",
      "importers:",
      "",
      "  .:",
      "    dependencies:",
      "      vuln-alias:",
      "        specifier: npm:@scope/vuln@1.0.0",
      "        version: '@scope/vuln@1.0.0'",
      "",
      "packages:",
      "",
      "  '@scope/vuln@1.0.0':",
      "    resolution: {integrity: sha512-x}",
      "",
      "snapshots:",
      "",
      "  '@scope/vuln@1.0.0': {}",
      "",
    ].join("\n");
    assert.deepEqual([...collectPackages(parseLockfile(lock)).packages.keys()], ["@scope/vuln"]);
    const r = await run(project(lock), "ok");
    assert.equal(r.code, 1, r.log);
    assert.match(r.log, /high +@scope\/vuln@1\.0\.0/);
  });
  for (const mode of ["nosev", "norange"]) {
    it(`an advisory without ${mode === "nosev" ? "severity" : "vulnerable_versions"} means the audit did not run`, async () => {
      const r = await run(project(PROBES["prod-moderate"]), mode);
      assert.equal(r.code, 2, r.log);
      assert.match(r.log, /lacks url, severity or vulnerable_versions/);
    });
  }
  it("a dependency without a snapshot did not run", async () => {
    const lock = lockfile({ importers: { ".": { dependencies: { lodash: "4.17.20" } } } });
    const r = await run(project(lock), "ok");
    assert.equal(r.code, 2);
    assert.match(r.log, /no snapshot for lodash \(4\.17\.20\)/);
  });
});

// --- exceptions ----------------------------------------------------------------

const row = (ghsa, pkg, since = "2026-12-01") => `| ${ghsa} | ${pkg} | ${since} | not reached | lodash 4.17.24 |\n`;

describe("the canary: an answer without its advisory is not trusted", () => {
  it("with the canary's advisory the verdict is as before, and the canary is never a finding", async () => {
    const r = await run(project(PROBES["prod-high"]), "ok");
    assert.equal(r.code, 1, r.log);
    assert.ok(!r.log.includes(CANARY.name), r.log);
    assert.ok(!r.log.includes(CANARY.ghsa), r.log);
    const clean = await audit({ lockfileText: PROBES["prod-moderate"], exceptions: [], registry: `${base}/ok/`, queryOptions: fast });
    assert.ok([...clean.findings, ...clean.excepted, ...clean.unread].every((f) => f.name !== CANARY.name));
    assert.equal(clean.packageCount, 1);
  });
  it("every part of the query asks for the canary", async () => {
    const asked = [];
    const lock = lockfile({ importers: { ".": { dependencies: { a: "1.0.0", b: "1.0.0" } } }, snapshots: { "a@1.0.0": {}, "b@1.0.0": {} } });
    const fetchBefore = globalThis.fetch;
    globalThis.fetch = (url, init) => {
      asked.push(JSON.parse(init.body));
      return fetchBefore(url, init);
    };
    try {
      await audit({ lockfileText: lock, exceptions: [], registry: `${base}/ok/`, chunk: 1, queryOptions: fast });
    } finally {
      globalThis.fetch = fetchBefore;
    }
    assert.deepEqual(asked.map((b) => b[CANARY.name]), [[CANARY.version], [CANARY.version]]);
  });
  for (const [mode, what] of [
    ["nocanary", "an answer without the canary"],
    ["empty", "an empty answer"],
    ["canaryother", "the canary with another advisory"],
    ["canaryrange", "the canary's advisory with a range that leaves its version out"],
    ["nocanary2", "a split query whose second part lacks the canary"],
    ["nocanary1", "a split query whose first part lacks the canary"],
  ]) {
    it(`${what}: the audit did not run (exit 2), never a pass and never a finding`, async () => {
      hits[mode] = 0;
      const lock = lockfile({ importers: { ".": { dependencies: { lodash: "4.17.20", nanoid: "3.3.7" } } }, snapshots: { "lodash@4.17.20": {}, "nanoid@3.3.7": {} } });
      if (mode === "nocanary2" || mode === "nocanary1") {
        await assert.rejects(
          audit({ lockfileText: lock, exceptions: [], registry: `${base}/${mode}/`, chunk: 1, queryOptions: fast }),
          (e) => e instanceof AuditDidNotRun && e.message.includes(`the canary ${CANARY.name}@${CANARY.version}`) && e.message.includes(`part ${mode.at(-1)}`),
        );
        return;
      }
      const dir = project(lock);
      const lines = [];
      const code = await main(["--root", dir, "--registry", `${base}/${mode}/`], { env: {}, out: (l) => lines.push(l), queryOptions: fast });
      rmSync(dir, { recursive: true, force: true });
      const log = lines.join("\n");
      assert.equal(code, 2, log);
      assert.match(log, new RegExp(`the audit did not run: the canary ${CANARY.name}@${CANARY.version.replaceAll(".", "\\.")} \\(${CANARY.ghsa}\\) came back without its advisory`));
      assert.ok(!/FAILED|passed/.test(log), log);
    });
  }
  it("three parts, the middle one swallows the canary: the audit did not run, though the parts around it carry it", async () => {
    hits.nocanary2 = 0;
    const lock = lockfile({
      importers: { ".": { dependencies: { lodash: "4.17.20", nanoid: "3.3.7", tar: "7.0.0" } } },
      snapshots: { "lodash@4.17.20": {}, "nanoid@3.3.7": {}, "tar@7.0.0": {} },
    });
    await assert.rejects(
      audit({ lockfileText: lock, exceptions: [], registry: `${base}/nocanary2/`, chunk: 1, queryOptions: fast }),
      (e) => e instanceof AuditDidNotRun && e.message.includes("part 2"),
    );
    assert.equal(hits.nocanary2, 2, "it stops at the part that swallowed it");
  });
  it("a GHSA id in lower case in the advisory's url is the canary still", async () => {
    hits.canarylower = 0;
    const lock = lockfile({ importers: { ".": { dependencies: { nanoid: "3.3.8" } } }, snapshots: { "nanoid@3.3.8": {} } });
    const result = await audit({ lockfileText: lock, exceptions: [], registry: `${base}/canarylower/`, chunk: 1, queryOptions: fast });
    assert.ok(result, "the audit ran");
    assert.equal(hits.canarylower, 1);
  });
  it("report mode only warns when the canary is missing", async () => {
    const r = await run(project(PROBES["prod-high"]), "nocanary", ["--report"]);
    assert.equal(r.code, 0, r.log);
    assert.match(r.log, /::warning title=npm audit::the audit did not run: the canary/);
  });
  it("a project that has the canary's package refuses to run until the canary is swapped", async () => {
    const lock = lockfile({ importers: { ".": { dependencies: { [CANARY.name]: "4.0.1" } } }, snapshots: { [`${CANARY.name}@4.0.1`]: {} } });
    const r = await run(project(lock), "ok");
    assert.equal(r.code, 2, r.log);
    assert.match(r.log, /the canary event-stream is a package of the project now/);
  });
  it("the canary is in no lockfile of the repository", () => {
    for (const file of ["../pnpm-lock.yaml"]) {
      const lock = parseLockfile(readFileSync(path.join(here, file), "utf8"));
      assert.ok(![...lock.snapshots.keys()].some((k) => k.startsWith(`${CANARY.name}@`)), file);
    }
  });
  it("the canary is named in exactly one place of the script", () => {
    const text = readFileSync(path.join(here, "npm-audit.mjs"), "utf8");
    for (const part of [CANARY.name, CANARY.version, CANARY.ghsa]) assert.equal(text.split(`"${part}"`).length - 1, 1, part);
  });
});

describe("exceptions: one place, with reason and date", () => {
  it("an exception row silences exactly its GHSA and package", async () => {
    const one = await run(project(PROBES["prod-high"], { docs: NO_EXCEPTIONS + row("GHSA-r5fr-rjxr-66jc", "lodash") }), "ok");
    assert.equal(one.code, 0, one.log);
    assert.match(one.summary, /1 excepted/);
    const other = await run(project(PROBES["prod-high"], { docs: NO_EXCEPTIONS + row("GHSA-r5fr-rjxr-66jc", "underscore") }), "ok");
    assert.equal(other.code, 1);
  });
  it("excepted findings do not count in the report", async () => {
    const r = await run(project(PROBES["prod-high"], { docs: NO_EXCEPTIONS + row("GHSA-r5fr-rjxr-66jc", "lodash") }), "ok", ["--all", "--report"]);
    assert.match(r.summary, /2 findings \(critical 1, high 0, moderate 1, low 0\), 1 excepted/);
  });
  for (const [why, docs] of [
    ["an empty cell", NO_EXCEPTIONS + "| GHSA-r5fr-rjxr-66jc | lodash | 2026-12-01 |  | later |\n"],
    ["a date in the future", NO_EXCEPTIONS + row("GHSA-r5fr-rjxr-66jc", "lodash", "2999-01-01")],
    ["no date", NO_EXCEPTIONS + row("GHSA-r5fr-rjxr-66jc", "lodash", "soon")],
    ["a CVE instead of a GHSA", NO_EXCEPTIONS + row("CVE-2021-23337", "lodash")],
    ["a duplicate", NO_EXCEPTIONS + row("GHSA-r5fr-rjxr-66jc", "lodash") + row("GHSA-r5fr-rjxr-66jc", "lodash")],
    ["a day that does not exist", NO_EXCEPTIONS + row("GHSA-r5fr-rjxr-66jc", "lodash", "2026-02-30")],
    ["a month that does not exist", NO_EXCEPTIONS + row("GHSA-r5fr-rjxr-66jc", "lodash", "2026-13-01")],
    ["a row after a blank line", NO_EXCEPTIONS + row("GHSA-r5fr-rjxr-66jc", "underscore") + "\n" + row("GHSA-r5fr-rjxr-66jc", "lodash")],
    ["an indented row", NO_EXCEPTIONS + "  " + row("GHSA-r5fr-rjxr-66jc", "lodash")],
    ["no section", "# Dependency updates\n"],
    ["another header", "## Security audits\n\n| GHSA | Package | Reason |\n|---|---|---|\n"],
  ]) {
    it(`a malformed table (${why}) means the audit did not run`, async () => {
      const r = await run(project(PROBES["prod-high"], { docs }), "ok");
      assert.equal(r.code, 2, r.log);
      assert.match(r.log, /did not run: exceptions/);
    });
  }
  for (const [where, opts] of [
    ["ignoreGhsas in the root package.json", { packageJson: JSON.stringify({ pnpm: { auditConfig: { ignoreGhsas: ["GHSA-r5fr-rjxr-66jc"] } } }) }],
    ["ignoreCves in the root package.json", { packageJson: JSON.stringify({ pnpm: { auditConfig: { ignoreCves: ["CVE-2021-23337"] } } }) }],
    ["auditConfig in pnpm-workspace.yaml", { workspaceYaml: "packages:\n  - packages/*\nauditConfig:\n  ignoreGhsas:\n    - GHSA-r5fr-rjxr-66jc\n" }],
    ["auditConfig in a workspace package", { files: { "packages/a/package.json": JSON.stringify({ pnpm: { auditConfig: { ignoreGhsas: [] } } }) } }],
  ]) {
    it(`${where} is refused`, async () => {
      const lock = PROBES["ws-sub"];
      const r = await run(project(lock, opts), "ok");
      assert.equal(r.code, 2, r.log);
      assert.match(r.log, /is not an exception route here/);
    });
  }
  it("a real day, a row before the next heading and text after the table still parse (counter-probe)", () => {
    const docs = NO_EXCEPTIONS + row("GHSA-r5fr-rjxr-66jc", "lodash", "2024-02-29") + "\nText after the table.\n\n## Next section\n\n| a | b |\n|---|---|\n";
    assert.deepEqual(parseExceptions(docs, { today: "2026-12-18" }).map((e) => e.since), ["2024-02-29"]);
  });
  it("today is the date in UTC: 0:30 CET is still the day before", () => {
    assert.equal(utcDate(new Date("2026-12-18T00:30:00+01:00")), "2026-12-17");
    assert.equal(utcDate(new Date("2026-12-18T01:00:00+01:00")), "2026-12-18");
    const docs = NO_EXCEPTIONS + row("GHSA-r5fr-rjxr-66jc", "lodash", "2026-12-18");
    assert.throws(() => parseExceptions(docs, { today: "2026-12-17" }), /not after today \(UTC\)/);
    assert.equal(parseExceptions(docs, { today: "2026-12-18" }).length, 1);
  });
  it("the repository's table parses", () => {
    const docs = readFileSync(path.join(here, "../docs/engineering/Dependency_Updates.md"), "utf8");
    for (const e of parseExceptions(docs)) {
      assert.match(e.since, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(e.reason && e.lift);
    }
  });
});

// --- lockfile and ranges ----------------------------------------------------------

describe("lockfile reading", () => {
  it("follows aliases, peer suffixes and optional dependencies; skips links", () => {
    const lock = parseLockfile(
      lockfile({
        importers: { ".": { dependencies: { "katex-0.16": "katex@0.16.47", "@scope/x": "1.0.0(react@19.0.0)", y: "link:packages/y" } } },
        snapshots: {
          "katex@0.16.47": { dependencies: { "string-width-cjs": "string-width@4.2.3" } },
          "string-width@4.2.3": {},
          "@scope/x@1.0.0(react@19.0.0)": { optionalDependencies: { fsevents: "2.3.3" } },
          "fsevents@2.3.3": { optional: true },
        },
      }),
    );
    const { packages } = collectPackages(lock);
    assert.deepEqual(
      [...packages].map(([n, v]) => `${n}@${[...v].join(",")}`).sort(),
      ["@scope/x@1.0.0", "fsevents@2.3.3", "katex@0.16.47", "string-width@4.2.3"],
    );
  });
  it("reads the repository's own lockfile", () => {
    const lock = parseLockfile(readFileSync(path.join(here, "../pnpm-lock.yaml"), "utf8"));
    const prod = collectPackages(lock).packages;
    const all = collectPackages(lock, { includeDev: true }).packages;
    assert.ok(prod.size > 100 && all.size > prod.size);
    assert.ok(all.has("tar") && !prod.has("tar"), "tar comes only from build and test tools");
  });
});

describe("ranges: prove or refuse", () => {
  const read = [
    ["4.17.20", ">=4.0.0 <=4.17.23", true],
    ["4.17.24", ">=4.0.0 <=4.17.23", false],
    ["1.2.5", "<0.2.4 || >=1.0.0 <1.2.6", true],
    ["0.2.4", "<0.2.4 || >=1.0.0 <1.2.6", false],
    ["0.2.3", "<0.2.4 || >=1.0.0 <1.2.6", true],
    ["1.2.2", "<1.2.3", true],
    ["1.2.3", "<1.2.3", false],
    ["1.0.0", ">=1.0.0 <1.2.3", true],
    ["0.9.9", ">=1.0.0 <1.2.3", false],
    ["4.17.20", "<=4.17.20", true],
    ["4.17.21", "<=4.17.20", false],
    ["3.0.0", "=3.0.0", true],
    ["3.0.1", "=3.0.0", false],
    // prereleases count like semver's includePrerelease: a prerelease at a bound is never missed
    ["7.0.0-beta.1", "<7.0.0", true],
    ["2.0.0-beta.3", ">=2.0.0-beta.1 <2.0.0", true],
    ["2.0.0-alpha.9", ">=2.0.0-beta.1 <2.0.0", false],
    ["1.0.0-rc.5", "<=1.0.0-rc.5", true],
    ["1.0.0-rc.6", "<=1.0.0-rc.5", false],
  ];
  for (const [v, r, want] of read) {
    it(`${v} in ${JSON.stringify(r)} is ${want}`, () => assert.deepEqual(inRange(v, r), { matches: want, unread: false }));
  }
  // every other form is not read by hand: it counts as matching, visibly
  const refused = ["~1", "~1.x", "~0", "^0", "^0.x", "^1.2.3", "1.x", "*", "1.0.0 - 1.5.0", ">1.0.0", ">=1.0.0", ">= 1.0.0, < 2.0.0", "3.0.0", ">=0", "", "garbage", ">=1.0.0  <2.0.0", "<1.0.0 || ~2"];
  for (const r of refused) {
    it(`${JSON.stringify(r)} is unread and matches`, () => assert.deepEqual(inRange("9.9.9", r), { matches: true, unread: true }));
  }
  it("a version that is not a full version is unread and matches", () => {
    assert.deepEqual(inRange("1.2", "<1.2.3"), { matches: true, unread: true });
  });
  // prerelease order, directly: numeric identifiers by value, fewer identifiers first, numeric before alphanumeric
  const order = ["1.0.0-1", "1.0.0-alpha", "1.0.0-beta", "1.0.0-beta.7", "1.0.0-rc.1", "1.0.0-rc.3", "1.0.0-rc.10", "1.0.0"];
  for (let i = 0; i < order.length - 1; i++) {
    const [lo, hi] = [order[i], order[i + 1]];
    it(`${lo} < ${hi}`, () => {
      assert.deepEqual(inRange(lo, `<${hi}`), { matches: true, unread: false });
      assert.deepEqual(inRange(hi, `<${lo}`), { matches: false, unread: false });
      assert.deepEqual(inRange(hi, `<=${hi}`), { matches: true, unread: false });
      assert.deepEqual(inRange(hi, `=${lo}`), { matches: false, unread: false });
    });
  }
  // numbers past 2^53 or with a leading zero are refused, in the version and in a bound
  const unsafe = [
    ["1.0.0-9007199254740992", "<=1.0.0-9007199254740993"],
    ["1.0.0-9007199254740992", "=1.0.0-9007199254740993"],
    ["1.0.0-18446744073709551615", "<=1.0.0-18446744073709551616"],
    ["9007199254740992.0.0", "<9007199254740993.0.0"],
    ["9007199254740993.0.0", "<2.0.0"],
    ["1.9007199254740993.0", "<2.0.0"],
    ["1.0.9007199254740993", "<2.0.0"],
    ["1.0.0-rc.9007199254740993", "<2.0.0"],
    ["1.0.0", "<9007199254740993.0.0"],
    ["1.0.0", ">=0.0.0 <1.0.1-9007199254740993"],
    ["01.0.0", "<2.0.0"],
    ["1.0.0-01", "<2.0.0"],
    ["1.0.0", "<2.0.0-01"],
    ["1.0.0", "<02.0.0 || <3.0.0"],
    ["1.0.0-rc.", "<2.0.0"],
    ["1.0.0-a..b", "<2.0.0"],
    ["1.0.0-.rc", "<2.0.0"],
    ["1.0.0+build.", "<2.0.0"],
    ["1.0.0", "<1.0.1-rc."],
    ["1.0.0", ">=1.0.0-a..b <2.0.0"],
    ["1.0.0", "<=1.0.0+."],
    ["1.0.0", "<0.1.0 || <2.0.0-rc."],
  ];
  for (const [v, r] of unsafe) {
    it(`${v} in ${JSON.stringify(r)} is unread and matches`, () => assert.deepEqual(inRange(v, r), { matches: true, unread: true }));
  }
  it("the largest safe numbers and a lone zero are still read (counter-probe)", () => {
    assert.deepEqual(inRange("9007199254740990.0.0", "<9007199254740991.0.0"), { matches: true, unread: false });
    assert.deepEqual(inRange("9007199254740991.0.0", "<9007199254740991.0.0"), { matches: false, unread: false });
    assert.deepEqual(inRange("1.0.0-9007199254740990", "<=1.0.0-9007199254740991"), { matches: true, unread: false });
    assert.deepEqual(inRange("1.0.0-9007199254740991", "<1.0.0-9007199254740990"), { matches: false, unread: false });
    assert.deepEqual(inRange("0.0.0-0", "<0.0.0"), { matches: true, unread: false });
  });
  it("identifiers that are not empty are still read (counter-probe)", () => {
    assert.deepEqual(inRange("1.0.0-rc.1", "<1.0.0-rc.2"), { matches: true, unread: false });
    assert.deepEqual(inRange("1.0.0-a.b", ">=1.0.0-a.b <2.0.0"), { matches: true, unread: false });
    assert.deepEqual(inRange("1.0.0+build.7", "<1.0.0"), { matches: false, unread: false });
    assert.deepEqual(inRange("3.0.0", "<1.0.0-rc.1 || <2.0.0"), { matches: false, unread: false });
  });

  const oracle = JSON.parse(readFileSync(path.join(here, "npm-audit-oracle.json"), "utf8"));
  it(`agrees with semver on all ${oracle.readable.length} readable ranges of the oracle (${oracle.$comment})`, () => {
    let checks = 0;
    for (const [range, hex] of oracle.readable) {
      const versions = probeVersions(range);
      const bits = fromHex(hex, versions.length);
      versions.forEach((v, i) => {
        const r = inRange(v, range);
        assert.equal(r.unread, false, `${range} should be read`);
        assert.equal(r.matches, bits[i] === "1", `${v} in ${range}: semver says ${bits[i] === "1"}`);
        checks++;
      });
    }
    assert.ok(checks > 10_000);
  });
  it(`refuses all ${oracle.unreadable.length} other forms of the oracle`, () => {
    for (const range of oracle.unreadable) {
      for (const v of probeVersions(range)) assert.deepEqual(inRange(v, range), { matches: true, unread: true }, `${v} in ${JSON.stringify(range)}`);
    }
  });
  it("the oracle is the generated table: pinned counts and SHA-256", () => {
    // Raise these only together with a regeneration (scripts/npm-audit-oracle.mjs), in the same commit.
    const bytes = readFileSync(path.join(here, "npm-audit-oracle.json"));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), "222d0d678feabb037c32e0374f9b2b80d460095bac81e9af1496833b603f7914");
    assert.equal(oracle.readable.length, 782);
    assert.equal(oracle.unreadable.length, 1511);
  });
  it("every range the registry returned for this lockfile is in the oracle, read", () => {
    const registry = JSON.parse(readFileSync(path.join(here, "npm-audit-registry-ranges.json"), "utf8"));
    assert.equal(registry.length, 528);
    const readable = new Set(oracle.readable.map(([r]) => r));
    for (const r of registry) assert.ok(readable.has(r), `registry range ${JSON.stringify(r)} missing from the oracle`);
  });
  it("the oracle holds the forms the review named as unreadable", () => {
    const unreadable = new Set(oracle.unreadable);
    for (const r of ["~1", "~1.x", "~0", "^0", "^0.x", "1.2.x - 2", ">=1.2"]) assert.ok(unreadable.has(r), r);
  });
});

describe("audit()", () => {
  it("asks the bulk endpoint with every shipped name and version", async () => {
    const r = await audit({ lockfileText: PROBES["prod-high"], exceptions: [], registry: `${base}/ok/`, queryOptions: fast });
    assert.equal(r.packageCount, 1);
    assert.deepEqual(r.findings.map((f) => `${f.ghsa} ${f.severity}`).sort(), ["GHSA-r5fr-rjxr-66jc high", "GHSA-xxjr-mmjv-4gpg moderate"]);
  });
});

// --- the script as a process ------------------------------------------------------

function runProcess(script, args, cwd) {
  return new Promise((resolve) => {
    execFile(process.execPath, [script, ...args], { cwd, env: { ...process.env, GITHUB_ACTIONS: "", GITHUB_STEP_SUMMARY: "" }, timeout: 30_000 }, (error, stdout, stderr) => {
      resolve({ code: error ? error.code : 0, log: `${stdout}${stderr}` });
    });
  });
}

describe("every way it could not check ends in exit 2 and the did-not-run line", () => {
  const script = path.join(here, "npm-audit.mjs");
  it("a yaml library that cannot be loaded", async () => {
    const dir = project(PROBES["prod-high"]);
    const copy = mkdtempSync(path.join(tmpdir(), "npm-audit-noyaml-"));
    mkdirSync(path.join(copy, "scripts"));
    copyFileSync(script, path.join(copy, "scripts/npm-audit.mjs"));
    const r = await runProcess(path.join(copy, "scripts/npm-audit.mjs"), ["--root", dir, "--registry", `${base}/ok/`], copy);
    rmSync(copy, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
    assert.equal(r.code, 2, r.log);
    assert.match(r.log, /the audit did not run: cannot load the yaml library/);
  });
  it("an unknown argument", async () => {
    const r = await runProcess(script, ["--levle", "high"], here);
    assert.equal(r.code, 2, r.log);
    assert.match(r.log, /the audit did not run: unexpected error: Error: unknown argument --levle/);
  });
  it("an unexpected error while reading (a lockfile that is a directory)", async () => {
    const dir = project(PROBES["prod-high"]);
    rmSync(path.join(dir, "pnpm-lock.yaml"));
    mkdirSync(path.join(dir, "pnpm-lock.yaml"));
    const r = await runProcess(script, ["--root", dir, "--registry", `${base}/ok/`], here);
    rmSync(dir, { recursive: true, force: true });
    assert.equal(r.code, 2, r.log);
    assert.match(r.log, /the audit did not run: unexpected error: .*EISDIR/);
  });
  it("a finding through the same process path still ends in 1 (counter-probe)", async () => {
    const dir = project(PROBES["prod-high"]);
    const r = await runProcess(script, ["--root", dir, "--registry", `${base}/ok/`], here);
    rmSync(dir, { recursive: true, force: true });
    assert.equal(r.code, 1, r.log);
    assert.match(r.log, /npm audit: FAILED: 1 findings/);
  });
});

// --- the CI steps ---------------------------------------------------------------

describe("the CI steps that run the audit", () => {
  const YAML = createRequire(new URL("../packages/core/package.json", import.meta.url))("yaml");
  const ci = YAML.parse(readFileSync(path.join(here, "../.github/workflows/ci.yml"), "utf8"));
  const steps = Object.values(ci.jobs).flatMap((job) => job.steps ?? []);
  const step = (name) => {
    const found = steps.filter((s) => s.name === name);
    assert.equal(found.length, 1, `exactly one step named ${JSON.stringify(name)}`);
    return found[0];
  };
  it("the holding step runs the script as it is, and nothing can make it pass", () => {
    const s = step("npm audit (shipped dependencies)");
    assert.equal(s.run, "node scripts/npm-audit.mjs");
    assert.equal(s["continue-on-error"], undefined);
    assert.equal(s.if, undefined);
    assert.equal(s.env, undefined);
    assert.ok(!/\|\|/.test(s.run) && !/;\s*true|\bexit 0\b/.test(s.run));
  });
  it("the report step runs over all dependencies and only reports", () => {
    const s = step("npm audit (all dependencies, report only)");
    assert.equal(s.run, "node scripts/npm-audit.mjs --all --report");
    assert.equal(s["continue-on-error"], true);
  });
  it("the daily run on main runs the holding step as it is, and nothing can make it pass", () => {
    const daily = YAML.parse(readFileSync(path.join(here, "../.github/workflows/npm-audit-daily.yml"), "utf8"));
    assert.deepEqual(Object.keys(daily.on).sort(), ["schedule", "workflow_dispatch"]);
    assert.ok(daily.on.schedule.every((s) => !/^0 /.test(s.cron)), "not on the full hour");
    assert.deepEqual(daily.permissions, { contents: "read" });
    const jobs = Object.values(daily.jobs);
    assert.equal(jobs.length, 1);
    const [job] = jobs;
    assert.equal(job.if, "github.ref == 'refs/heads/main'");
    // A job without a limit may run 360 minutes; and the checkout keeps no token in the working copy.
    assert.ok(Number.isInteger(job["timeout-minutes"]) && job["timeout-minutes"] <= 15, `timeout-minutes ${job["timeout-minutes"]}`);
    const checkout = job.steps.find((x) => String(x.uses).startsWith("actions/checkout@"));
    assert.equal(checkout.with?.["persist-credentials"], false);
    assert.equal(job["continue-on-error"], undefined);
    const audits = job.steps.filter((s) => /npm-audit/.test(s.run ?? ""));
    assert.equal(audits.length, 1, "exactly one step runs the audit");
    const [s] = audits;
    assert.equal(s.run, "node scripts/npm-audit.mjs");
    assert.equal(s["continue-on-error"], undefined);
    assert.equal(s.if, undefined);
    assert.equal(s.env, undefined);
    // Same Node version and step timeout as the holding step in ci.yml.
    const node = (steps) => steps.find((x) => String(x.uses).startsWith("actions/setup-node@")).with["node-version"];
    const ciJob = Object.values(ci.jobs).find((j) => (j.steps ?? []).some((x) => x.name === "npm audit (shipped dependencies)"));
    assert.equal(node(job.steps), node(ciJob.steps));
    assert.equal(s["timeout-minutes"], step("npm audit (shipped dependencies)")["timeout-minutes"]);
    // It runs nothing else: no tests, no build, and no lifecycle script in the install.
    assert.deepEqual(job.steps.filter((x) => x.run).map((x) => x.run), ["pnpm install --frozen-lockfile --ignore-scripts", "node scripts/npm-audit.mjs"]);
  });
  it("the script tests run before the audit", () => {
    const names = steps.map((s) => s.name);
    assert.equal(step("npm audit script tests").run, "node --test scripts/npm-audit.test.mjs");
    assert.ok(names.indexOf("npm audit script tests") < names.indexOf("npm audit (shipped dependencies)"));
  });
});
