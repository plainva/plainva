// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

/**
 * Every interleaving of a cold start back from a sign-in (strand
 * `anmeldung-kaltstart-ruecksprung`; explorer taken over from its first
 * review round).
 *
 * `restorePendingConnect` (R) runs beside a sign-in (H) — the real return
 * `handleOAuthRedirect` → `offerFolderPicker`, the same with a failing code
 * exchange, and `beginStoredFilesConnection`. Every awaited step that touches
 * the stored folder pick, the connection run, the code exchange, the run mark
 * and the grant probe is held as a gate; the explorer releases the gates in
 * every possible order (each step takes effect when released, the microtasks
 * run empty between two steps). This catches what the scripted cases in
 * `pendingConnectRestore.test.ts` cannot: a writer or `dropRead` without the
 * folder lock, and a direct removal where only the read pick may go.
 *
 * Expected at the end: the stored and the in-memory pick are the fresh one
 * with its context (after a failed exchange: the older one if it was still
 * valid, otherwise none), the last folder sheet belongs to the last run, and
 * neither side throws.
 */

interface Held {
  label: string;
  fire: () => void;
}

const st = vi.hoisted(() => ({
  secrets: new Map<string, unknown>(),
  gates: [] as { label: string; fire: () => void }[],
  run: null as null | { id: string },
  exchangeFails: false,
}));

const gate = vi.hoisted(
  () =>
    function gate<T>(label: string, effect: () => T): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        st.gates.push({
          label,
          fire: () => {
            try {
              resolve(effect());
            } catch (error) {
              reject(error as Error);
            }
          },
        });
      });
    },
);

const FOLDER = "oauth_pending_folder";
const PENDING = "oauth_pending_tx";

vi.mock("@capacitor/browser", () => ({ Browser: { open: async () => {}, close: async () => {} } }));
vi.mock("../platform/webAuth", () => ({ openSignInPage: vi.fn() }));
vi.mock("./googleNativeAuthorization", () => ({ authorizeNativeGoogle: vi.fn(), hasGooglePlayServices: () => false, googleSignInFlow: () => "browser" }));
vi.mock("../adapters/webdavHttp", () => ({ webdavFetch: vi.fn() }));
vi.mock("@plainva/ui/partLoad", async (original) => ({
  ...(await original<typeof import("@plainva/ui/partLoad")>()),
  loadPart: (load: () => unknown) => load(),
}));
vi.mock("@plainva/ui/i18n", () => ({ default: { t: (key: string) => key, language: "en" } }));
vi.mock("@plainva/core", async (original) => ({
  ...(await original<typeof import("@plainva/core")>()),
  generatePkcePair: async () => ({ codeVerifier: "v", codeChallenge: "c" }),
  exchangeCode: () =>
    gate("exchange", () => {
      if (st.exchangeFails) throw new Error("exchange failed");
      return { refreshToken: "fresh", scope: "s" };
    }),
}));
vi.mock("@plainva/ui", async (original) => {
  // Only the folder key is gated; the pending-transaction steps are H's own
  // delay before the exchange and do not touch what R reads.
  const op = <T,>(key: string, label: string, effect: () => T): Promise<T> =>
    key === "oauth_pending_folder" ? gate(label, effect) : Promise.resolve().then(effect);
  return {
    ...(await original<typeof import("@plainva/ui")>()),
    logDiagnostic: () => {},
    toast: { error: () => {}, info: () => {} },
    getPlatformServices: () => ({
      credentials: {
        readSecret: (key: string) => op(key, "read", () => structuredClone(st.secrets.get(key) ?? null)),
        writeSecret: (key: string, value: unknown) =>
          op(key, "write", () => {
            st.secrets.set(key, structuredClone(value));
          }),
        removeSecret: (key: string) =>
          op(key, "remove", () => {
            st.secrets.delete(key);
          }),
      },
    }),
  };
});
vi.mock("./syncService", () => ({
  connectProvider: vi.fn(),
  createProviderVault: vi.fn(),
  createProviderFolder: vi.fn(),
  listProviderFolders: vi.fn(async () => []),
  getStoredProvider: vi.fn(async () => null),
  reauthorizeVault: vi.fn(),
}));
vi.mock("./accountSignIn", () => ({ adoptAddedVaultSignIn: vi.fn(), beginMobileSignIn: vi.fn(), dropboxDeviceKey: () => "" }));
vi.mock("./accountBroker", () => ({
  fileGrantProbe: async () => ({ getAccessToken: () => gate("probe", () => "access") }),
  getAccountToken: async () => ({ clientId: "fresh-client", clientSecret: "s" }),
  tokenCoversService: () => true,
}));
vi.mock("./cloudAccountsStore", () => ({ loadCloudAccounts: async () => [{ id: "acc-fresh", family: "google" }] }));
vi.mock("./vaultService", () => ({ getMobileVault: async () => ({ vaultId: "v1" }), switchVault: vi.fn() }));
vi.mock("./flowVault", () => ({ enterFlowVault: async () => true, releaseFlowVault: () => {} }));
vi.mock("./connectionToast", () => ({ connectionFailureToast: () => ["x"] }));
vi.mock("./filesConnectProgress", () => ({ setFilesConnectProgress: () => {} }));
vi.mock("./vaultRegistry", () => ({ getActiveVaultEntry: async () => ({ id: "v1", name: "" }) }));
vi.mock("./connectQueue", () => ({
  connectionContextFor: vi.fn(),
  loadConnectQueue: () => gate("queue", () => structuredClone(st.run)),
  markConnectSignedIn: () => gate("mark", () => undefined),
  outcomeBelongsToRun: (run: { id: string } | null, context: { runId?: string }) => !!run && run.id === context.runId,
  recordConnectOutcome: async () => false,
}));

const NOW = 10_000_000_000;
const DAY = 24 * 60 * 60 * 1000;

/** The older pick an earlier start left waiting. */
type OldKind = "none" | "valid" | "expired" | "future" | "runBelongs" | "runGone" | "runOther";
/** How the fresh sign-in arrives. */
type FreshKind = "redirect" | "redirectFail" | "stored";
interface Scenario {
  old: OldKind;
  fresh: FreshKind;
  freshRun: boolean;
  freshFirst: boolean;
}

interface StoredPick {
  provider?: { provider?: string; creds?: { clientId?: string; refreshToken?: string } };
}
type Provider = StoredPick["provider"];

const oldContext = (kind: OldKind) => (kind.startsWith("run") ? { vaultId: "v1", runId: "run-1" } : { vaultId: "v1" });
function oldPick(kind: OldKind) {
  const createdAt = kind === "expired" ? NOW - DAY - 5 : kind === "future" ? NOW + 5_000 : NOW - 1000;
  return {
    provider: { provider: "onedrive", creds: { clientId: "old-client", refreshToken: "old" } },
    createTemplateId: null,
    context: oldContext(kind),
    createdAt,
  };
}
const oldRestorable = (kind: OldKind) => kind === "valid" || kind === "runBelongs";
const freshContext = (s: Scenario) => ({ vaultId: "v1", cloudAccountId: "acc-fresh", ...(s.freshRun ? { runId: "run-2" } : {}) });
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Known limit (follow-up `anmeldung-kaltstart-nachzug`, F2, as before the
 * strand): when R reads the fresh pick after `offerFolderPicker` wrote it but
 * before it counted the run, and the fresh pick's run is not the queue's
 * current one, R drops the freshly written key. The same pick would be refused
 * by `finishConnectSteps` (`accountChanged`), so no sign-in is lost.
 */
const knownLimit = (s: Scenario) => s.fresh === "redirect" && s.old === "runOther" && s.freshRun;

async function runOnce(s: Scenario, choices: number[]) {
  vi.resetModules();
  st.secrets.clear();
  st.gates.length = 0;
  st.exchangeFails = s.fresh === "redirectFail";
  st.run = s.old === "runBelongs" ? { id: "run-1" } : s.old === "runOther" ? { id: "run-9" } : s.freshRun ? { id: "run-2" } : null;
  if (s.old !== "none") st.secrets.set(FOLDER, oldPick(s.old));
  const context = freshContext(s);
  if (s.fresh !== "stored") {
    st.secrets.set(PENDING, { provider: "drive", verifier: "v", state: "S", extras: { serviceContext: context, clientId: "c" }, createdAt: NOW - 1000 });
  }
  const svc = await import("./oauthService");
  const sheets: number[] = [];
  const onSheet = () => sheets.push(svc.getPendingConnectRun());
  window.addEventListener("plainva-oauth-choose-folder", onSheet);
  const startFresh = () =>
    s.fresh === "stored"
      ? svc.beginStoredFilesConnection(context as Parameters<typeof svc.beginStoredFilesConnection>[0])
      : svc.handleOAuthRedirect(`${svc.DRIVE_REDIRECT_URI}?state=S&code=C`);
  const errors: string[] = [];
  let restore: Promise<unknown>;
  let fresh: Promise<unknown>;
  if (s.freshFirst) {
    fresh = startFresh();
    restore = svc.restorePendingConnect();
  } else {
    restore = svc.restorePendingConnect();
    fresh = startFresh();
  }
  restore = restore.catch((error: unknown) => errors.push(`restore: ${String(error)}`));
  fresh = fresh.catch((error: unknown) => errors.push(`sign-in: ${String(error)}`));
  const branching: number[] = [];
  const trace: string[] = [];
  for (let step = 0; step < 50; step++) {
    await settle();
    await settle();
    if (st.gates.length === 0) break;
    branching.push(st.gates.length);
    const index = Math.min(choices[step] ?? 0, st.gates.length - 1);
    const [held] = st.gates.splice(index, 1) as [Held];
    trace.push(held.label);
    held.fire();
  }
  await Promise.all([restore, fresh]);
  await settle();
  await settle();
  window.removeEventListener("plainva-oauth-choose-folder", onSheet);

  const stored = st.secrets.get(FOLDER) as StoredPick | undefined;
  const memory = svc.getPendingConnect() as Provider | null;
  const problems: string[] = [];
  const isFresh = (p: Provider | null | undefined) =>
    !!p && p.provider === "drive" && (s.fresh === "stored" ? p.creds?.clientId === "fresh-client" : p.creds?.refreshToken === "fresh");
  const isOld = (p: Provider | null | undefined) => !!p && p.provider === "onedrive" && p.creds?.refreshToken === "old";
  if (s.fresh === "redirectFail") {
    if (oldRestorable(s.old)) {
      if (!isOld(stored?.provider)) problems.push("store lost the older pick");
      if (!isOld(memory)) problems.push("memory lacks the older pick");
    } else {
      if (stored) problems.push("invalid older pick still stored");
      if (memory) problems.push("memory holds a pick");
    }
  } else {
    if (!isFresh(stored?.provider) && !(knownLimit(s) && !stored)) problems.push(`store: ${stored ? JSON.stringify(stored.provider) : "removed"}`);
    if (!isFresh(memory)) problems.push(`memory: ${JSON.stringify(memory)}`);
    if (JSON.stringify(svc.getPendingConnectContext()) !== JSON.stringify(context)) problems.push(`context: ${JSON.stringify(svc.getPendingConnectContext())}`);
  }
  const lastRun = svc.getPendingConnectRun();
  if (sheets.length && sheets[sheets.length - 1] !== lastRun) problems.push(`sheet run ${sheets[sheets.length - 1]} != ${lastRun}`);
  problems.push(...errors);
  return { branching, trace, problems };
}

/** Walks every release order of the gates (an odometer over the observed branching). */
async function explore(s: Scenario) {
  let choices: number[] = [];
  let runs = 0;
  const bad: string[] = [];
  for (;;) {
    const { branching, trace, problems } = await runOnce(s, choices);
    runs++;
    if (problems.length) bad.push(`${trace.join(" > ")} :: ${problems.join("; ")}`);
    const full = branching.map((_, i) => choices[i] ?? 0);
    let k = full.length - 1;
    while (k >= 0 && full[k] >= branching[k] - 1) k--;
    if (k < 0) break;
    choices = [...full.slice(0, k), full[k] + 1];
    if (runs > 5000) {
      bad.push("too many interleavings");
      break;
    }
  }
  return { runs, bad };
}

const OLDS: OldKind[] = ["none", "valid", "expired", "future", "runBelongs", "runGone", "runOther"];
const FRESH: FreshKind[] = ["redirect", "redirectFail", "stored"];

describe("restorePendingConnect beside a sign-in, every interleaving", () => {
  for (const fresh of FRESH) {
    it(`keeps the newest pick when the sign-in is ${fresh}`, async () => {
      vi.spyOn(Date, "now").mockReturnValue(NOW);
      let total = 0;
      const failures: string[] = [];
      for (const old of OLDS) {
        for (const freshRun of [false, true]) {
          if (old === "runBelongs" && freshRun) continue;
          for (const freshFirst of [false, true]) {
            const scenario = { old, fresh, freshRun, freshFirst };
            const { runs, bad } = await explore(scenario);
            total += runs;
            for (const line of new Set(bad)) failures.push(`${JSON.stringify(scenario)} ${line}`);
          }
        }
      }
      expect(failures.slice(0, 10)).toEqual([]);
      expect(total).toBeGreaterThan(50);
    }, 120_000);
  }
});
