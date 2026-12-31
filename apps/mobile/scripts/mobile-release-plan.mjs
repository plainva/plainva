// What a run of release-mobile.yml does with its tag: build, or release the
// files of the candidate that is already in Play's open test.
//
// Tags (ADR 0011):
//   mobile-vX.Y.Z        release        versionName X.Y.Z
//   mobile-vX.Y.Z.N      interim build  versionName X.Y.Z.N (counts since the last release)
//   mobile-vX.Y.Z-rc.N   candidate      versionName X.Y.Z, from the release commit
//
// A candidate is the build that goes into the open test the day before the
// release and into production unchanged the next day. So a release tag on the
// commit of a candidate does NOT build again: it releases the candidate's AAB
// and APK (the same binaries Play has) after checking the APK's name and code.
// It never ships something else silently:
//   - no candidate tag for X.Y.Z at all        → build as before (hotfix path), with a warning
//   - the highest candidate of X.Y.Z is on another commit → refuse (a lower one here was replaced)
//   - candidate run missing or not green        → refuse
//   - candidate draft missing, twice, published, not exactly one AAB and one APK, or unsigned → refuse
//   - APK signature does not verify, or not exactly one signer with our certificate (apksigner) → refuse
//   - APK package, name or code not the candidate's → refuse
//
// usage (in the workflow):
//   node mobile-release-plan.mjs resolve            → version outputs to $GITHUB_OUTPUT
//   node mobile-release-plan.mjs candidate          → reuse/rc outputs to $GITHUB_OUTPUT
//   node mobile-release-plan.mjs probe <tag>         → the same outputs for a read-only rehearsal
//   node mobile-release-plan.mjs verify-signer <apksigner-print-certs.txt>
//   node mobile-release-plan.mjs verify-apk <badging.txt> <versionName> <versionCode>
import { appendFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const PACKAGE = "com.plainva.app";

/**
 * SHA-256 of the certificate that signs the APK we build and attach to GitHub
 * (the upload key; read from the v2 signing block of the released 0.9.4 and
 * 0.9.5 APKs). Public: every shipped APK carries it. Installs from Play carry
 * Google's app signing certificate instead (Play App Signing), not this one.
 */
export const SIGNER_SHA256 = "7f94cc1b901765456beb111c78b215f097177728ceab07e1abef341b627960c1";

const TAG = /^mobile-v(\d+\.\d+\.\d+)(?:\.(\d+)|-rc\.([1-9]\d*))?$/;
const VERSION = /^(\d+\.\d+\.\d+)(?:\.(\d+))?$/;

/**
 * Reads a version from a tag name (`ref` of a tag push) or from the requested
 * / package version (manual run). Candidates exist only as tags.
 * @returns {{ version: string, base: string, kind: "release" | "interim" | "candidate", rc: number | null }}
 */
export function resolveVersion({ refType, refName, requested, packageVersion }) {
  if (refType === "tag") {
    const m = TAG.exec(refName);
    if (!m) throw new Error(`tag must be mobile-vX.Y.Z, mobile-vX.Y.Z.N or mobile-vX.Y.Z-rc.N, got '${refName}'`);
    const [, base, interim, rc] = m;
    if (rc !== undefined) {
      // The candidate is the release build: it must come from the release
      // commit, where the app's version already says X.Y.Z.
      if (packageVersion !== base) {
        throw new Error(
          `candidate ${refName} needs apps/mobile/package.json at ${base}, found ${packageVersion}: tag the release commit`,
        );
      }
      return { version: base, base, kind: "candidate", rc: Number(rc) };
    }
    if (interim !== undefined) return { version: `${base}.${interim}`, base, kind: "interim", rc: null };
    return { version: base, base, kind: "release", rc: null };
  }
  const version = requested || packageVersion;
  const m = VERSION.exec(version ?? "");
  if (!m) throw new Error(`Android version name must be X.Y.Z or X.Y.Z.N, got '${version}'.`);
  return { version, base: m[1], kind: m[2] === undefined ? "release" : "interim", rc: null };
}

/** The tag of candidate number `rc` for `base`. */
export const candidateTag = (base, rc) => `mobile-v${base}-rc.${rc}`;

/**
 * The candidate a release tag on `commit` releases.
 * @param {{ tag: string, commit: string }[]} tags  candidate tags of this base, with the commit each points to
 * @returns {{ action: "build", warning: string } | { action: "refuse", reason: string } | { action: "candidate", tag: string, rc: number }}
 */
export function pickCandidate(base, commit, tags) {
  const ofBase = tags
    .map((t) => ({ ...t, m: TAG.exec(t.tag) }))
    .filter((t) => t.m && t.m[1] === base && t.m[3] !== undefined)
    .map((t) => ({ tag: t.tag, commit: t.commit, rc: Number(t.m[3]) }));
  if (ofBase.length === 0) {
    return {
      action: "build",
      warning: `no candidate tag mobile-v${base}-rc.N exists: building a new ${base} that the open test has not carried (hotfix path)`,
    };
  }
  // The open test carries the highest candidate of the version, wherever it
  // is: only that one may be released. A lower candidate on this commit was
  // replaced (rc.2 after a holding finding) and is never released.
  const highest = ofBase.reduce((a, b) => (b.rc > a.rc ? b : a));
  if (highest.commit !== commit) {
    const here = ofBase.filter((t) => t.commit === commit).map((t) => t.tag);
    return {
      action: "refuse",
      reason:
        `the open test carries ${highest.tag} from ${highest.commit.slice(0, 9)}, but this tag is on ${commit.slice(0, 9)}` +
        (here.length ? ` (which carries only the replaced ${here.join(", ")})` : "") +
        `. Put the release tag on ${highest.commit.slice(0, 9)}, or tag ${candidateTag(base, highest.rc + 1)} ` +
        `at this commit, let its run finish, then re-run this run.`,
    };
  }
  return { action: "candidate", tag: highest.tag, rc: highest.rc };
}

/**
 * Whether the candidate's run and draft can be released.
 * @param {{ number: number, status: string, conclusion: string | null, headSha: string }[]} runs  push runs of the candidate tag
 * @param {{ tagName: string, draft: boolean, assets: { id: number, name: string }[] }[]} releases  releases carrying the candidate tag
 * @param {{ allowPublished?: boolean }} [options]  the probe reads a published release; a real candidate is a draft
 * @returns {{ ok: true, versionCode: number, aab: { id: number, name: string }, apk: { id: number, name: string } } | { ok: false, reason: string }}
 */
export function judgeCandidate(tag, commit, runs, releases, { allowPublished = false } = {}) {
  const ofCommit = runs.filter((r) => r.headSha === commit).sort((a, b) => b.number - a.number);
  if (ofCommit.length === 0) return { ok: false, reason: `no run of release-mobile.yml for ${tag} at ${commit.slice(0, 9)}` };
  const run = ofCommit[0];
  if (run.status !== "completed" || run.conclusion !== "success") {
    return { ok: false, reason: `the run of ${tag} (#${run.number}) is ${run.status}/${run.conclusion ?? "none"}, not a green build` };
  }
  const own = releases.filter((r) => r.tagName === tag);
  if (own.length !== 1) return { ok: false, reason: `expected one draft for ${tag}, found ${own.length}` };
  if (!own[0].draft && !allowPublished) return { ok: false, reason: `the release of ${tag} is published; a candidate stays a draft` };
  const aabs = own[0].assets.filter((a) => a.name.endsWith(".aab"));
  const apks = own[0].assets.filter((a) => a.name.endsWith(".apk"));
  if (aabs.length !== 1 || apks.length !== 1) {
    return { ok: false, reason: `the draft of ${tag} carries ${aabs.length} AAB and ${apks.length} APK, expected one of each` };
  }
  // Without the signing secrets the build is unsigned (app-release-unsigned.apk):
  // a build check, never a release. The workflow also runs apksigner on it.
  if (apks[0].name !== "app-release.apk" || aabs[0].name !== "app-release.aab") {
    return { ok: false, reason: `the draft of ${tag} carries ${aabs[0].name} and ${apks[0].name}, not the signed app-release.aab and app-release.apk` };
  }
  return { ok: true, versionCode: run.number, aab: aabs[0], apk: apks[0] };
}

/**
 * Checks `apksigner verify --print-certs` (stdout): every line that names a
 * "certificate SHA-256 digest" must carry ours, whatever stands before it.
 * The prefix depends on the build-tools version: build-tools 37.0.0 printed
 * "V2 Signer:" for our APK (probe run 52962061657); the AOSP source of
 * ApkSignerTool.java prints "Signer #N", "Signer (minSdkVersion=…, maxSdkVersion=…)"
 * and "Source Stamp Signer". Several schemes with our certificate (V1, V2, V3
 * once each) are one signer. Refused: no such line; any such line with another
 * digest or without 64 hex digits; the same prefix twice, or "Signer #2" and
 * higher (a second signer). The line with the certificate's name is not read.
 * @returns {string | null} the mismatch, or null when the APK is signed by us alone
 */
export function signerMismatch(printed, expected = SIGNER_SHA256) {
  const named = printed.split("\n").map((l) => l.trim()).filter((l) => l.includes("certificate SHA-256 digest"));
  if (named.length === 0) return "apksigner printed no certificate SHA-256 digest";
  const prefixes = new Set();
  for (const line of named) {
    const m = /^(.*?)\s*certificate SHA-256 digest:\s*([0-9a-fA-F]{64})$/.exec(line);
    if (!m) return `cannot read the digest in '${line}'`;
    const [, prefix, digest] = m;
    if (digest.toLowerCase() !== expected) return `${prefix || "a signer"} has certificate SHA-256 ${digest.toLowerCase()}, expected ${expected}`;
    const number = /#(\d+)/.exec(prefix);
    if (number && Number(number[1]) >= 2) return `a second signer: ${prefix}`;
    if (prefixes.has(prefix)) return `a second signer: ${prefix} twice`;
    prefixes.add(prefix);
  }
  return null;
}

/**
 * Checks `aapt2 dump badging` of the APK against the candidate's name and code.
 * @returns {string | null} the mismatch, or null when the APK is the candidate
 */
export function badgingMismatch(badging, versionName, versionCode) {
  const line = badging.split("\n").find((l) => l.startsWith("package:"));
  if (!line) return "aapt2 printed no package line";
  const field = (k) => new RegExp(`\\b${k}='([^']*)'`).exec(line)?.[1];
  const found = { name: field("name"), versionName: field("versionName"), versionCode: field("versionCode") };
  if (found.name !== PACKAGE) return `package is ${found.name}, expected ${PACKAGE}`;
  if (found.versionName !== versionName) return `versionName is ${found.versionName}, expected ${versionName}`;
  if (found.versionCode !== String(versionCode)) return `versionCode is ${found.versionCode}, expected ${versionCode}`;
  return null;
}

// ---------- CLI (the workflow) ----------

function output(values) {
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v}`);
  for (const l of lines) console.log(l);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines.join("\n") + "\n");
}

const run = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

/** The push runs of release-mobile.yml for `tag` and the releases carrying it. */
function lookUp(repo, tag) {
  if (!TAG.test(tag)) throw new Error(`not a mobile tag: ${tag}`);
  const runs = JSON.parse(
    run("gh", ["run", "list", "--repo", repo, "--workflow", "release-mobile.yml", "--event", "push", "--branch", tag,
      "--limit", "20", "--json", "number,status,conclusion,headSha"]),
  );
  // Drafts are not found by tag (GET releases/tags/… skips them): list all
  // and keep those of this tag. `tag` passed the TAG pattern, so it is safe
  // inside the jq string.
  const releases = run("gh", ["api", "--paginate", `repos/${repo}/releases?per_page=100`, "--jq",
    `.[] | select(.tag_name == "${tag}") | {tagName: .tag_name, draft: .draft, assets: [.assets[] | {id, name}]}`])
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  return [runs, releases];
}

function main(argv) {
  const [mode, ...rest] = argv;
  if (mode === "resolve") {
    const packageVersion = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
    const r = resolveVersion({
      refType: process.env.GITHUB_REF_TYPE,
      refName: process.env.GITHUB_REF_NAME,
      requested: process.env.REQUESTED_VERSION,
      packageVersion,
    });
    output({
      version: r.version,
      release_base: r.base,
      kind: r.kind,
      // Interim builds and candidates are drafts that stay drafts.
      interim: String(r.kind !== "release"),
      release_name: r.kind === "candidate" ? `Plainva Mobile ${r.version} (rc.${r.rc})` : `Plainva Mobile ${r.version}`,
    });
    return;
  }
  if (mode === "candidate") {
    const { RELEASE_BASE: base, GITHUB_SHA: commit, GITHUB_REPOSITORY: repo } = process.env;
    // --depth=1: the runner's checkout is shallow; a tag on another commit would
    // otherwise fetch its whole history. Only the commit each tag names is read.
    run("git", ["fetch", "--depth=1", "--no-tags", "--force", "origin", `+refs/tags/mobile-v${base}-rc.*:refs/tags/mobile-v${base}-rc.*`]);
    const tags = run("git", ["for-each-ref", "--format=%(refname:short) %(*objectname) %(objectname)", `refs/tags/mobile-v${base}-rc.*`])
      .split("\n")
      .filter(Boolean)
      .map((l) => {
        const [tag, peeled, object] = l.split(" ");
        return { tag, commit: peeled || object };
      });
    const pick = pickCandidate(base, commit, tags);
    if (pick.action === "build") {
      console.log(`::warning::${pick.warning}`);
      output({ reuse: "false" });
      return;
    }
    if (pick.action === "refuse") throw new Error(pick.reason);
    const judged = judgeCandidate(pick.tag, commit, ...lookUp(repo, pick.tag));
    if (!judged.ok) throw new Error(judged.reason);
    console.log(`::notice::releasing ${pick.tag} (versionCode ${judged.versionCode}) — the build the open test carries; nothing is built`);
    output({
      reuse: "true",
      rc_tag: pick.tag,
      version_code: judged.versionCode,
      aab_id: judged.aab.id,
      aab_name: judged.aab.name,
      apk_id: judged.apk.id,
      apk_name: judged.apk.name,
    });
    return;
  }
  if (mode === "probe") {
    // Read-only rehearsal of the release from a candidate against a tag that
    // was built and released before (e.g. mobile-v0.9.5): the same lookup,
    // download and APK check, but no draft is made (job release-candidate
    // skips its release step when probe=true).
    const [tag] = rest;
    const m = TAG.exec(tag ?? "");
    if (!m || m[2] !== undefined) throw new Error(`probe needs a release or candidate tag, got '${tag}'`);
    const repo = process.env.GITHUB_REPOSITORY;
    run("git", ["fetch", "--depth=1", "--no-tags", "--force", "origin", `+refs/tags/${tag}:refs/tags/${tag}`]);
    const commit = run("git", ["rev-parse", `${tag}^{commit}`]).trim();
    const judged = judgeCandidate(tag, commit, ...lookUp(repo, tag), { allowPublished: true });
    if (!judged.ok) throw new Error(judged.reason);
    console.log(`::notice::probe: ${tag} at ${commit.slice(0, 9)}, versionCode ${judged.versionCode}; nothing is built or released`);
    output({
      reuse: "true",
      probe: "true",
      version: m[1],
      release_base: m[1],
      rc_tag: tag,
      version_code: judged.versionCode,
      aab_id: judged.aab.id,
      aab_name: judged.aab.name,
      apk_id: judged.apk.id,
      apk_name: judged.apk.name,
    });
    return;
  }
  if (mode === "verify-signer") {
    const [file] = rest;
    const mismatch = signerMismatch(readFileSync(file, "utf8"));
    if (mismatch) throw new Error(`the candidate's APK is not signed by us: ${mismatch}`);
    console.log(`APK signed by one signer, certificate SHA-256 ${SIGNER_SHA256}`);
    return;
  }
  if (mode === "verify-apk") {
    const [file, versionName, versionCode] = rest;
    const mismatch = badgingMismatch(readFileSync(file, "utf8"), versionName, versionCode);
    if (mismatch) throw new Error(`the candidate's APK is not the build to release: ${mismatch}`);
    console.log(`APK is ${PACKAGE} ${versionName} (${versionCode})`);
    return;
  }
  throw new Error("usage: mobile-release-plan.mjs resolve | candidate | probe <tag> | verify-signer <certs> | verify-apk <badging> <name> <code>");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.log(`::error::${e instanceof Error ? e.message : String(e)}`);
    process.exit(1);
  }
}
