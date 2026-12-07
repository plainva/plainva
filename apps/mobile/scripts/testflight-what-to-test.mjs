// "What to Test" for a TestFlight build, from the store notes.
//
// After `xcodebuild -exportArchive` has uploaded the build, App Store Connect
// processes it for a few minutes; only then does the build exist as an API
// object whose `betaBuildLocalizations` carry the "What to Test" text. This
// script waits for that, then writes one localisation per language from the
// files `store-whatsnew.mjs` produced — the same titles the app's What's New
// dialog shows, so testers read on the install screen what they will meet
// after the update.
//
//   BUILD_NUMBER=<CURRENT_PROJECT_VERSION> \
//   ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=…/AuthKey_X.p8 \
//   node apps/mobile/scripts/testflight-what-to-test.mjs <whatsnew-dir> [--public-group]
//
// `--public-group` additionally hands the build to the testers outside the
// team: it is added to every external beta group and submitted for Apple's
// beta review. Both, because the first without the second does nothing — a
// build in an external group that was never submitted sits at
// READY_FOR_BETA_SUBMISSION and reaches nobody (release 0.8.4: build 125 was
// in the public group and had to be submitted by hand). That is deliberately
// opt-in: an interim build exists
// for the maintainer's devices, and the public group should see a build
// somebody chose to give it.
//
// Auth: App Store Connect API, ES256 JWT signed with the team's .p8 key — the
// same key `ios.yml` already holds for the upload. No dependency beyond node.

import { createPrivateKey, sign } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const API = "https://api.appstoreconnect.apple.com/v1";
// The store app, or Plainva Labs when labs-mobile.yml sets PLAINVA_BUNDLE_BASE
// (docs/engineering/Labs_Channel.md) - its own App Store Connect app.
const BUNDLE_ID = process.env.PLAINVA_BUNDLE_BASE || "com.plainva.app";

/** Play locale (file suffix from store-whatsnew.mjs) -> App Store Connect locale. */
const ASC_LOCALES = {
  "en-US": "en-US",
  "de-DE": "de-DE",
  "es-ES": "es-ES",
  "fr-FR": "fr-FR",
  "it-IT": "it",
  "ja-JP": "ja",
  "nl-NL": "nl-NL",
  "pl-PL": "pl",
  "pt-BR": "pt-BR",
  "zh-CN": "zh-Hans",
};

/** The 20-minute JWT App Store Connect accepts (max is 20). */
function token({ keyId, issuerId, keyPath }) {
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "ES256", kid: keyId, typ: "JWT" });
  const body = b64({ iss: issuerId, iat: now, exp: now + 19 * 60, aud: "appstoreconnect-v1" });
  const key = createPrivateKey(readFileSync(keyPath, "utf8"));
  const sig = sign("sha256", Buffer.from(`${head}.${body}`), { key, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `${head}.${body}.${sig}`;
}

async function call(jwt, method, path, body) {
  const res = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${jwt}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = json?.errors?.map((e) => `${e.code}: ${e.detail}`).join("; ") ?? res.statusText;
    throw new Error(`${method} ${path} -> ${res.status} ${detail}`);
  }
  return json;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const dir = process.argv[2];
  const publicGroup = process.argv.includes("--public-group");
  const buildNumber = process.env.BUILD_NUMBER;
  const auth = { keyId: process.env.ASC_KEY_ID, issuerId: process.env.ASC_ISSUER_ID, keyPath: process.env.ASC_KEY_PATH };
  if (!dir || !buildNumber || !auth.keyId || !auth.issuerId || !auth.keyPath) {
    console.error("usage: BUILD_NUMBER ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_PATH node testflight-what-to-test.mjs <whatsnew-dir> [--public-group]");
    process.exit(2);
  }

  const notes = {};
  for (const file of readdirSync(dir)) {
    const m = /^whatsnew-(.+)$/.exec(file);
    const locale = m && ASC_LOCALES[m[1]];
    if (locale) notes[locale] = readFileSync(join(dir, file), "utf8").trim();
  }
  if (Object.keys(notes).length === 0) throw new Error(`${dir}: no whatsnew-* files`);

  let jwt = token(auth);
  // The filter matches by prefix: com.plainva.app also returns
  // com.plainva.app.labs, and first. Only the exact bundle id is this app.
  const apps = await call(jwt, "GET", `/apps?filter[bundleId]=${BUNDLE_ID}`);
  const appId = apps?.data?.find((app) => app.attributes?.bundleId === BUNDLE_ID)?.id;
  if (!appId) throw new Error(`no app with bundle id ${BUNDLE_ID}`);

  // Processing usually takes 5–15 minutes; give it 40 and re-mint the token
  // on the way, since it is only good for 20.
  const deadline = Date.now() + 40 * 60 * 1000;
  let build = null;
  while (Date.now() < deadline) {
    jwt = token(auth);
    const res = await call(
      jwt,
      "GET",
      `/builds?filter[app]=${appId}&filter[version]=${encodeURIComponent(buildNumber)}&sort=-uploadedDate&limit=1`,
    );
    const b = res?.data?.[0];
    if (b && b.attributes?.processingState === "VALID") {
      build = b;
      break;
    }
    if (b && ["FAILED", "INVALID"].includes(b.attributes?.processingState)) {
      throw new Error(`build ${buildNumber} is ${b.attributes.processingState}`);
    }
    console.log(`build ${buildNumber}: ${b ? b.attributes?.processingState : "not visible yet"} — waiting`);
    await sleep(60 * 1000);
  }
  if (!build) throw new Error(`build ${buildNumber} was not processed within 40 minutes`);

  // Export compliance first: a build App Store Connect holds at
  // MISSING_EXPORT_COMPLIANCE reaches no tester. A failure is kept, not thrown:
  // the notes below are written in every case (whoever answers in App Store
  // Connect later must not release a build without them), the job fails after.
  const failures = [];
  let compliance = null;
  try {
    compliance = await answerExportCompliance((method, path, body) => call(jwt, method, path, body), build.id, buildNumber);
  } catch (e) {
    failures.push(e.message ?? String(e));
  }

  // One localisation per language: update the ones App Store Connect created
  // (it seeds the primary locale), create the rest.
  const existing = await call(jwt, "GET", `/builds/${build.id}/betaBuildLocalizations`);
  const byLocale = new Map((existing?.data ?? []).map((l) => [l.attributes.locale, l.id]));
  for (const [locale, whatsNew] of Object.entries(notes)) {
    const id = byLocale.get(locale);
    if (id) {
      await call(jwt, "PATCH", `/betaBuildLocalizations/${id}`, {
        data: { type: "betaBuildLocalizations", id, attributes: { whatsNew } },
      });
    } else {
      await call(jwt, "POST", `/betaBuildLocalizations`, {
        data: {
          type: "betaBuildLocalizations",
          attributes: { locale, whatsNew },
          relationships: { build: { data: { type: "builds", id: build.id } } },
        },
      });
    }
    console.log(`what to test: ${locale} (${[...whatsNew].length} chars)`);
  }

  if (publicGroup) {
    const blocked = externalBlocked(compliance, failures);
    if (blocked) failures.push(blocked);
    else await releaseToExternalTesters((method, path, body) => call(jwt, method, path, body), appId, build.id, buildNumber);
  }
  if (failures.length) throw new Error(failures.join("\n"));
}

/**
 * Answers App Store Connect's export compliance question for one build.
 *
 * The app encrypts with standard algorithms from its own libraries
 * (XChaCha20-Poly1305, HPKE with X25519, Ed25519, scrypt), not only with the
 * system's, so the honest answer is "uses non-exempt encryption: yes". It
 * cannot sit in Info.plist yet: ITSAppUsesNonExemptEncryption = YES without an
 * ITSEncryptionExportComplianceCode is refused at upload ("Invalid Export
 * Compliance Code", Labs run 2026-12-07), the code needs an approved
 * declaration, and the API refuses a declaration without the French store
 * (HTTP 409, 2026-12-07). So Info.plist leaves the key out, App Store Connect
 * asks for every build, and the workflow sends the one answer the API takes.
 *
 * Only a build whose internal state is MISSING_EXPORT_COMPLIANCE is touched,
 * and only its usesNonExemptEncryption flag, set to true. Both sides of the beta detail, the flag and the linked
 * declaration are read before and after and logged. A build whose internal
 * side still waits afterwards throws: silence would leave it hanging.
 *
 * `request(method, path, body)` is the App Store Connect call; passed in so
 * the steps can be tested without a network.
 */
export async function answerExportCompliance(request, buildId, buildNumber, log = console.log, { tries = 6, pause = (ms) => sleep(ms) } = {}) {
  const read = async () => {
    const detail = (await request("GET", `/builds/${buildId}/buildBetaDetail`))?.data?.attributes ?? {};
    const b = await request("GET", `/builds/${buildId}?fields[builds]=usesNonExemptEncryption,appEncryptionDeclaration&include=appEncryptionDeclaration`);
    return {
      internal: detail.internalBuildState ?? null,
      external: detail.externalBuildState ?? null,
      usesNonExemptEncryption: b?.data?.attributes?.usesNonExemptEncryption ?? null,
      declaration: b?.data?.relationships?.appEncryptionDeclaration?.data ? "linked" : "none",
    };
  };
  const show = (when, x) => log(`export compliance, ${when}: build ${buildNumber} internal=${x.internal} external=${x.external} usesNonExemptEncryption=${x.usesNonExemptEncryption} declaration=${x.declaration}`);
  const before = await read();
  show("before", before);
  if (before.internal !== "MISSING_EXPORT_COMPLIANCE") return { answered: false, before, after: before };
  await request("PATCH", `/builds/${buildId}`, {
    data: { type: "builds", id: buildId, attributes: { usesNonExemptEncryption: true } },
  });
  log(`export compliance: sent usesNonExemptEncryption=true for build ${buildNumber}`);
  let after = before;
  for (let i = 0; i < tries; i++) {
    await pause(20 * 1000);
    after = await read();
    if (after.internal !== "MISSING_EXPORT_COMPLIANCE") break;
  }
  show("after", after);
  if (after.internal === "MISSING_EXPORT_COMPLIANCE") {
    throw new Error(`export compliance: build ${buildNumber} is still MISSING_EXPORT_COMPLIANCE after usesNonExemptEncryption=true — it reaches no tester until someone answers the export compliance questions in App Store Connect`);
  }
  return { answered: true, before, after };
}

/**
 * Whether a build may go to the external groups: not when export compliance
 * failed or its external side still waits for it. Returns the reason, or null.
 */
export function externalBlocked(compliance, failures) {
  if (failures.length) return "public group: not handed to external testers — export compliance is unresolved (see above)";
  if (compliance?.after?.external === "MISSING_EXPORT_COMPLIANCE") {
    return "public group: not handed to external testers — the external side is still MISSING_EXPORT_COMPLIANCE; answer the export compliance questions in App Store Connect";
  }
  return null;
}

/**
 * Hands a processed build to the testers outside the team.
 *
 * Order matters: the groups first, then the submission. Apple reviews a build
 * for the groups it is in, and a build submitted before it is in any external
 * group is approved for nobody.
 *
 * A build is submitted only from READY_FOR_BETA_SUBMISSION. Every other state
 * means there is nothing to submit — it is already waiting, in review or
 * approved (a later build of the same version usually needs no new review),
 * or Apple has not finished with it — and is reported instead of forced.
 *
 * `request(method, path, body)` is the App Store Connect call; passed in so
 * the order can be tested without a network.
 */
export async function releaseToExternalTesters(request, appId, buildId, buildNumber, log = console.log) {
  const groups = await request("GET", `/betaGroups?filter[app]=${appId}&filter[isInternalGroup]=false`);
  const targets = groups?.data ?? [];
  if (targets.length === 0) {
    log("no external beta group — nothing added, nothing submitted");
    return { groups: [], submitted: false, state: null };
  }
  for (const g of targets) {
    await request("POST", `/betaGroups/${g.id}/relationships/builds`, {
      data: [{ type: "builds", id: buildId }],
    });
    log(`added build ${buildNumber} to the external group "${g.attributes?.name}"${g.attributes?.publicLinkEnabled ? " (public link)" : ""}`);
  }
  const detail = await request("GET", `/builds/${buildId}/buildBetaDetail`);
  const state = detail?.data?.attributes?.externalBuildState ?? null;
  if (state !== "READY_FOR_BETA_SUBMISSION") {
    log(`build ${buildNumber} is ${state ?? "in an unknown state"} — not submitted for beta review`);
    return { groups: targets.map((g) => g.id), submitted: false, state };
  }
  await request("POST", `/betaAppReviewSubmissions`, {
    data: { type: "betaAppReviewSubmissions", relationships: { build: { data: { type: "builds", id: buildId } } } },
  });
  log(`submitted build ${buildNumber} for beta review`);
  return { groups: targets.map((g) => g.id), submitted: true, state };
}

// Only when run as a script: the test imports this file for the function above.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
}
