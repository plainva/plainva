// Tests for scripts/npm-audit.mjs against a fake registry on 127.0.0.1.
// Run: node --test scripts/npm-audit.test.mjs (CI runs it before the audit).
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { AuditDidNotRun, audit, collectPackages, inRange, main, parseExceptions, parseLockfile, queryBulk } from "./npm-audit.mjs";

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
  tar: [{ id: 6, url: "https://github.com/advisories/GHSA-8qq5-rm4j-mr97", title: "tar high", severity: "high", vulnerable_versions: "<7.5.3" }],
};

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

// The reviewer's probes (review ci-npm-audit-holds-1, probes/projects), as lockfiles.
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
  "ws-subdev": lockfile({ importers: { ".": {}, "packages/a": { devDependencies: { lodash: "4.17.20" } } }, snapshots: { "lodash@4.17.20": {} } }),
  // a links b as a dependency; b has lodash only as a devDependency
  "ws-dep-of-ws-dev": lockfile({
    importers: { ".": {}, "packages/a": { dependencies: { b: "link:../b" } }, "packages/b": { devDependencies: { lodash: "4.17.20" } } },
    snapshots: { "lodash@4.17.20": {} },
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
      if (mode === "extra") return res.writeHead(200).end(JSON.stringify({ lodash: ADVISORIES.lodash }));
      if (mode === "halfway" && hits[mode] >= 2) return res.writeHead(410).end();
      const asked = JSON.parse(body);
      const out = {};
      for (const name of Object.keys(asked)) if (ADVISORIES[name]) out[name] = ADVISORIES[name];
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
  it("a git or tarball source is counted and named, not silently dropped", async () => {
    const lock = lockfile({
      importers: { ".": { dependencies: { gitdep: "https://codeload.github.com/o/r/tar.gz/abc" } } },
      snapshots: { "gitdep@https://codeload.github.com/o/r/tar.gz/abc": {} },
    });
    const r = await run(project(lock), "ok");
    assert.match(r.log, /not audited \(not a registry version\): gitdep@https:\/\/codeload/);
    assert.match(r.summary, /1 not audited/);
  });
  it("a dependency without a snapshot did not run", async () => {
    const lock = lockfile({ importers: { ".": { dependencies: { lodash: "4.17.20" } } } });
    const r = await run(project(lock), "ok");
    assert.equal(r.code, 2);
    assert.match(r.log, /no snapshot for lodash@4\.17\.20/);
  });
});

// --- exceptions ----------------------------------------------------------------

const row = (ghsa, pkg, since = "2026-12-01") => `| ${ghsa} | ${pkg} | ${since} | not reached | lodash 4.17.24 |\n`;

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

describe("ranges", () => {
  const cases = [
    ["4.17.20", ">=4.0.0 <=4.17.23", true],
    ["4.17.24", ">=4.0.0 <=4.17.23", false],
    ["1.2.5", "<0.2.4 || >=1.0.0 <1.2.6", true],
    ["0.2.4", "<0.2.4 || >=1.0.0 <1.2.6", false],
    ["0.2.3", "<0.2.4 || >=1.0.0 <1.2.6", true],
    ["2.0.0", ">= 1.0.0, < 2.0.0", false],
    ["1.5.0", ">= 1.0.0, < 2.0.0", true],
    ["1.5.0", "1.x", true],
    ["2.0.0", "1.x", false],
    ["1.2.9", "~1.2.3", true],
    ["1.3.0", "~1.2.3", false],
    ["1.9.0", "^1.2.3", true],
    ["0.3.0", "^0.2.3", false],
    ["1.5.0", "1.0.0 - 1.5.0", true],
    ["1.5.1", "1.0.0 - 1.5.0", false],
    ["7.0.0-beta.1", "<7.0.0", true],
    ["7.0.0", "<7.0.0", false],
    ["3.0.0", "*", true],
    ["3.0.0", "=3.0.0", true],
    ["3.0.1", "3.0.0", false],
    // forms as the bulk endpoint returns them
    ["1.2.2", "<1.2.3", true],
    ["1.2.3", "<1.2.3", false],
    ["1.0.0", ">=1.0.0 <1.2.3", true],
    ["0.9.9", ">=1.0.0 <1.2.3", false],
    ["2.5.0", "<1.0.0 || >=2.0.0 <2.5.1", true],
    ["1.5.0", "<1.0.0 || >=2.0.0 <2.5.1", false],
    ["2.0.0-beta.3", ">=2.0.0-beta.1 <2.0.0", true],
    ["2.0.0-alpha.9", ">=2.0.0-beta.1 <2.0.0", false],
    ["1.0.0-rc.5", "<=1.0.0-rc.5", true],
    ["1.0.0-rc.6", "<=1.0.0-rc.5", false],
    ["1.0.0-rc.10", ">1.0.0-rc.9", true],
    ["0.0.1", "*", true],
    ["1.0.0", ">=0", true],
    ["4.17.20", "<=4.17.20", true],
    ["5.0.0", ">=4.0.0 <=4.17.23", false],
  ];
  for (const [v, r, want] of cases) {
    it(`${v} in ${JSON.stringify(r)} is ${want}`, () => assert.equal(inRange(v, r).matches, want));
  }
  it("a range it cannot read counts as matching", () => {
    assert.deepEqual(inRange("1.0.0", ">=1.0.0 <2.0.0 && something"), { matches: true, unread: true });
  });
});

describe("audit()", () => {
  it("asks the bulk endpoint with every shipped name and version", async () => {
    const r = await audit({ lockfileText: PROBES["prod-high"], exceptions: [], registry: `${base}/ok/`, queryOptions: fast });
    assert.equal(r.packageCount, 1);
    assert.deepEqual(r.findings.map((f) => `${f.ghsa} ${f.severity}`).sort(), ["GHSA-r5fr-rjxr-66jc high", "GHSA-xxjr-mmjv-4gpg moderate"]);
  });
});
