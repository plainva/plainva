import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { badgingMismatch, judgeCandidate, pickCandidate, resolveVersion, SIGNER_SHA256, signerMismatch } from "../scripts/mobile-release-plan.mjs";

/**
 * The candidate (`mobile-vX.Y.Z-rc.N`) is the build Play's open test carries
 * the day before a release; the release tag on its commit must release that
 * build unchanged and never something else silently (ADR 0011).
 */

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const workflow = readFileSync(resolve(repositoryRoot, ".github/workflows/release-mobile.yml"), "utf8");

const C1 = "1111111111111111111111111111111111111111";
const C2 = "2222222222222222222222222222222222222222";

/** The text of one job of the workflow, up to the next job. */
function job(name: string): string {
  const start = workflow.indexOf(`\n  ${name}:\n`);
  expect(start).toBeGreaterThan(0);
  const next = workflow.slice(start + 1).search(/\n {2}[a-z][\w-]*:\n/);
  return next < 0 ? workflow.slice(start) : workflow.slice(start, start + 1 + next);
}

describe("tag names", () => {
  const tag = (refName: string, packageVersion = "0.9.6") =>
    resolveVersion({ refType: "tag", refName, requested: undefined, packageVersion });

  it("reads a candidate as the release version without a suffix", () => {
    expect(tag("mobile-v0.9.6-rc.1")).toEqual({ version: "0.9.6", base: "0.9.6", kind: "candidate", rc: 1 });
    expect(tag("mobile-v0.9.6-rc.12").rc).toBe(12);
  });

  it("keeps releases and interim builds as before", () => {
    expect(tag("mobile-v0.9.6")).toEqual({ version: "0.9.6", base: "0.9.6", kind: "release", rc: null });
    expect(tag("mobile-v0.9.5.3", "0.9.5")).toEqual({ version: "0.9.5.3", base: "0.9.5", kind: "interim", rc: null });
  });

  it("refuses a candidate that is not on the release commit", () => {
    // After 0.9.5, interim builds still carry 0.9.5 in package.json.
    expect(() => tag("mobile-v0.9.6-rc.1", "0.9.5")).toThrow(/package\.json at 0\.9\.6, found 0\.9\.5/);
  });

  it("refuses other tag shapes", () => {
    for (const bad of ["mobile-v0.9.6-rc.0", "mobile-v0.9.6-rc1", "mobile-v0.9.6-beta.1", "mobile-v0.9", "mobile-v0.9.6.1-rc.1"]) {
      expect(() => tag(bad)).toThrow(/tag must be/);
    }
  });

  it("never makes a candidate from a manual run", () => {
    const manual = (requested: string) => resolveVersion({ refType: "branch", refName: "main", requested, packageVersion: "0.9.6" });
    expect(manual("").kind).toBe("release");
    expect(manual("0.9.6.2").kind).toBe("interim");
    expect(() => manual("0.9.6-rc.1")).toThrow("Android version name must be X.Y.Z or X.Y.Z.N");
  });
});

describe("which candidate a release tag releases", () => {
  it("builds as before only when no candidate of the version exists", () => {
    const pick = pickCandidate("0.9.6", C1, [{ tag: "mobile-v0.9.5-rc.1", commit: C1 }]);
    expect(pick.action).toBe("build");
  });

  it("takes the highest candidate on the commit", () => {
    const pick = pickCandidate("0.9.6", C2, [
      { tag: "mobile-v0.9.6-rc.1", commit: C1 },
      { tag: "mobile-v0.9.6-rc.2", commit: C2 },
      { tag: "mobile-v0.9.6-rc.3", commit: C2 },
    ]);
    expect(pick).toEqual({ action: "candidate", tag: "mobile-v0.9.6-rc.3", rc: 3 });
  });

  it("refuses when the candidates are on another commit", () => {
    const pick = pickCandidate("0.9.6", C2, [{ tag: "mobile-v0.9.6-rc.1", commit: C1 }]);
    expect(pick.action).toBe("refuse");
    expect(pick.action === "refuse" && pick.reason).toMatch(/tag mobile-v0\.9\.6-rc\.2 at this commit/);
  });

  it("releases only the highest candidate, never a replaced one on this commit", () => {
    // Wednesday rc.1 at C1, a holding finding, rc.2 at C2: the open test carries rc.2.
    const tags = [
      { tag: "mobile-v0.9.6-rc.1", commit: C1 },
      { tag: "mobile-v0.9.6-rc.2", commit: C2 },
    ];
    const atC1 = pickCandidate("0.9.6", C1, tags);
    expect(atC1.action).toBe("refuse");
    expect(atC1.action === "refuse" && atC1.reason).toMatch(/carries mobile-v0\.9\.6-rc\.2 from 222222222, but this tag is on 111111111/);
    expect(atC1.action === "refuse" && atC1.reason).toMatch(/only the replaced mobile-v0\.9\.6-rc\.1/);
    expect(pickCandidate("0.9.6", C2, tags)).toEqual({ action: "candidate", tag: "mobile-v0.9.6-rc.2", rc: 2 });
  });
});

describe("whether the candidate can be released", () => {
  const green = [{ number: 280, status: "completed", conclusion: "success", headSha: C1 }];
  const draft = (assets: string[], isDraft = true) => [
    { tagName: "mobile-v0.9.6-rc.1", draft: isDraft, assets: assets.map((name, i) => ({ id: i + 1, name })) },
  ];
  const both = ["app-release.aab", "app-release.apk"];

  it("releases the files of a green run with the run number as versionCode", () => {
    expect(judgeCandidate("mobile-v0.9.6-rc.1", C1, green, draft(both))).toEqual({
      ok: true,
      versionCode: 280,
      aab: { id: 1, name: "app-release.aab" },
      apk: { id: 2, name: "app-release.apk" },
    });
  });

  it("refuses a missing, unfinished or red run", () => {
    expect(judgeCandidate("mobile-v0.9.6-rc.1", C1, [], draft(both)).ok).toBe(false);
    expect(judgeCandidate("mobile-v0.9.6-rc.1", C1, [{ ...green[0], headSha: C2 }], draft(both)).ok).toBe(false);
    expect(judgeCandidate("mobile-v0.9.6-rc.1", C1, [{ ...green[0], status: "in_progress", conclusion: null }], draft(both)).ok).toBe(false);
    // The newest run of the tag decides, not an older green one.
    const newerRed = [...green, { number: 281, status: "completed", conclusion: "failure", headSha: C1 }];
    expect(judgeCandidate("mobile-v0.9.6-rc.1", C1, newerRed, draft(both)).ok).toBe(false);
  });

  it("refuses a missing, published, doubled or incomplete draft", () => {
    expect(judgeCandidate("mobile-v0.9.6-rc.1", C1, green, []).ok).toBe(false);
    expect(judgeCandidate("mobile-v0.9.6-rc.1", C1, green, draft(both, false)).ok).toBe(false);
    expect(judgeCandidate("mobile-v0.9.6-rc.1", C1, green, [...draft(both), ...draft(both)]).ok).toBe(false);
    expect(judgeCandidate("mobile-v0.9.6-rc.1", C1, green, draft(["app-release.aab"])).ok).toBe(false);
    expect(judgeCandidate("mobile-v0.9.6-rc.1", C1, green, draft([...both, "app-release-unsigned.apk"])).ok).toBe(false);
  });

  it("refuses an unsigned candidate", () => {
    const unsigned = judgeCandidate("mobile-v0.9.6-rc.1", C1, green, draft(["app-release.aab", "app-release-unsigned.apk"]));
    expect(unsigned.ok).toBe(false);
    expect(!unsigned.ok && unsigned.reason).toMatch(/not the signed app-release\.aab and app-release\.apk/);
  });

  it("reads a published release only for the read-only probe", () => {
    expect(judgeCandidate("mobile-v0.9.6-rc.1", C1, green, draft(both, false), { allowPublished: true }).ok).toBe(true);
  });
});

describe("the candidate's APK", () => {
  const badging = (name: string, code: string, versionName: string) =>
    `package: name='${name}' versionCode='${code}' versionName='${versionName}' platformBuildVersionName='16'\nsdkVersion:'24'\n`;

  it("passes only with the package, name and code of the candidate", () => {
    expect(badgingMismatch(badging("com.plainva.app", "280", "0.9.6"), "0.9.6", 280)).toBeNull();
    expect(badgingMismatch(badging("com.plainva.app", "281", "0.9.6"), "0.9.6", 280)).toMatch(/versionCode is 281/);
    expect(badgingMismatch(badging("com.plainva.app", "280", "0.9.5.4"), "0.9.6", 280)).toMatch(/versionName is 0\.9\.5\.4/);
    expect(badgingMismatch(badging("com.plainva.labs", "280", "0.9.6"), "0.9.6", 280)).toMatch(/package is com\.plainva\.labs/);
    expect(badgingMismatch("", "0.9.6", 280)).toMatch(/no package line/);
  });
});

describe("the candidate's signer", () => {
  const OURS = SIGNER_SHA256;
  const OTHER = "0".repeat(64);
  /** One block of `apksigner verify --print-certs` for one prefix. */
  const block = (prefix: string, digest = OURS) =>
    `${prefix} certificate DN: CN=Test\n${prefix} certificate SHA-256 digest: ${digest}\n${prefix} certificate SHA-1 digest: ${"1".repeat(40)}\n${prefix} certificate MD5 digest: ${"2".repeat(32)}\n`;

  // stdout of build-tools 37.0.0 for the released 0.9.5 APK (probe run
  // 52962061657), verbatim but for the certificate's name.
  const REAL_37 = [
    "V2 Signer: certificate DN: CN=Test",
    "V2 Signer: certificate SHA-256 digest: 7f94cc1b901765456beb111c78b215f097177728ceab07e1abef341b627960c1",
    "V2 Signer: certificate SHA-1 digest: 35cbe51e9a54e3f068afb06343f4a99c2483777f",
    "V2 Signer: certificate MD5 digest: 0119ada8d363c66752623c9a58def111",
    "",
  ].join("\n");

  it("pins the certificate of the released APKs", () => {
    expect(SIGNER_SHA256).toBe("7f94cc1b901765456beb111c78b215f097177728ceab07e1abef341b627960c1");
  });

  it("passes the real output of build-tools 37 and the older format", () => {
    expect(signerMismatch(REAL_37)).toBeNull();
    expect(signerMismatch(block("Signer #1"))).toBeNull();
    expect(signerMismatch(block("Signer (minSdkVersion=24, maxSdkVersion=2147483647)"))).toBeNull();
  });

  it("passes several schemes with our certificate as one signer", () => {
    expect(signerMismatch(block("V1 Signer:") + block("V2 Signer:") + block("V3 Signer:"))).toBeNull();
  });

  it("refuses an output without a digest line", () => {
    expect(signerMismatch("")).toMatch(/no certificate SHA-256 digest/);
    expect(signerMismatch("V2 Signer: certificate DN: CN=Test\nVerifies\n")).toMatch(/no certificate SHA-256 digest/);
  });

  it("refuses any line with another digest", () => {
    expect(signerMismatch(block("V2 Signer:", OTHER))).toMatch(/has certificate SHA-256 0{64}/);
    expect(signerMismatch(REAL_37 + block("Source Stamp Signer", OTHER))).toMatch(/Source Stamp Signer has certificate SHA-256 0{64}/);
    expect(signerMismatch(REAL_37.replace("7f94cc1b", "7f94cc1c"))).toMatch(/expected 7f94cc1b/);
  });

  it("refuses a second signer", () => {
    expect(signerMismatch(block("V2 Signer:") + block("V2 Signer:"))).toMatch(/a second signer: V2 Signer: twice/);
    expect(signerMismatch(block("Signer #1") + block("Signer #2"))).toMatch(/a second signer: Signer #2/);
    expect(signerMismatch(block("V2 Signer #2:"))).toMatch(/a second signer/);
  });

  it("refuses a digest line without 64 hex digits", () => {
    expect(signerMismatch(REAL_37.replace(OURS, OURS.slice(0, 63)))).toMatch(/cannot read the digest/);
    expect(signerMismatch(REAL_37.replace(OURS, `${OURS}ab`))).toMatch(/cannot read the digest/);
    expect(signerMismatch(REAL_37.replace(OURS, OURS.replace("7", "g")))).toMatch(/cannot read the digest/);
  });
});

describe("release-mobile.yml", () => {
  it("decides in the plan job and asks for the candidate only on a release tag", () => {
    const plan = job("plan");
    expect(plan).toContain("node apps/mobile/scripts/mobile-release-plan.mjs resolve");
    expect(plan).toContain("node apps/mobile/scripts/mobile-release-plan.mjs candidate");
    expect(plan).toContain("if: github.ref_type == 'tag' && steps.mobile_version.outputs.kind == 'release'");
    expect(plan).toContain("Refuse commits that are not on main");
  });

  it("does not build again when a candidate is on the commit", () => {
    const android = job("android");
    expect(android).toContain("needs: plan");
    expect(android).toContain("if: needs.plan.outputs.reuse != 'true'");
    expect(android).toContain("bundleRelease");
    expect(android).toContain("Upload AAB to the Play internal test track");

    const release = job("release-candidate");
    expect(release).toContain("if: needs.plan.outputs.reuse == 'true'");
    expect(release).not.toContain("gradlew");
    expect(release).not.toContain("upload-google-play");
  });

  it("checks the candidate's APK before it releases the files", () => {
    const release = job("release-candidate");
    const check = release.indexOf("mobile-release-plan.mjs verify-apk");
    expect(release.indexOf("apksigner")).toBeLessThan(check);
    const publish = release.indexOf("softprops/action-gh-release");
    expect(release).toContain("dump badging");
    expect(release).toContain("apksigner\" verify");
    // The signer is checked from a file; the certificate's name is not printed.
    expect(release).toContain('verify --print-certs "$RUNNER_TEMP/candidate/${APK_NAME}" > "$RUNNER_TEMP/signer.txt"');
    expect(release.indexOf("mobile-release-plan.mjs verify-signer")).toBeGreaterThan(release.indexOf("apksigner"));
    expect(release.indexOf("mobile-release-plan.mjs verify-signer")).toBeLessThan(release.indexOf("mobile-release-plan.mjs verify-apk"));
    expect(release).toContain("VERSION_CODE: ${{ needs.plan.outputs.version_code }}");
    expect(check).toBeGreaterThan(0);
    expect(publish).toBeGreaterThan(check);
  });

  it("lets the probe check a released tag without building or releasing", () => {
    const plan = job("plan");
    expect(plan).toContain("if: github.event_name == 'workflow_dispatch' && inputs.probe_candidate != ''");
    expect(plan).toContain('mobile-release-plan.mjs probe "$PROBE_TAG"');
    const release = job("release-candidate");
    const step = release.slice(release.indexOf("Prepare GitHub release with the candidate's files"));
    expect(step).toMatch(/^[^\n]*\n\s*if: needs\.plan\.outputs\.probe != 'true'\n/);
  });
});
