import i18n from "@plainva/ui/i18n";
import { fetch as httpFetch } from "@tauri-apps/plugin-http";
import {
  PimCacheRepository,
  PimWorker,
  CalDavPimTarget,
  GooglePimTarget,
  GraphPimTarget,
  type IDatabaseAdapter,
  type IPimTarget,
  type PimAccountRow,
  type PimStatus,
} from "@plainva/core";
import { assertEndpointConfirmedIn, confirmationEndpoint, formatPimCycle, isEndpointConfirmedIn, isSignedOutSlot, logDiagnostic, markTaskSyncInputChanged } from "@plainva/ui";
import { getPimCredentials, type PimStoredCredentials } from "./pimCredentials";
import { buildPimAuthProvider } from "./pimAuth";
import { loadPart } from "@plainva/ui/partLoad";
import { sharedCalDavExpander } from "@plainva/ui/caldavExpander";

/**
 * Per-vault PIM runtime: cache repository + pull worker, bound to the vault's
 * index DB. Targets are built lazily per cycle from the keychain credentials
 * (never cached across cycles — a rotated Microsoft refresh token must be
 * re-read). UI refresh + status travel over window events so no component
 * tree needs re-wiring:
 *   plainva-pim-changed        — cache has fresh data, re-query
 *   plainva-pim-status         — { status, message } chip for the calendar tab
 */

/**
 * What the UI may use of the worker (multi-window P2).
 *
 * An auxiliary window has no worker of its own — a background poller per
 * window would multiply provider traffic and write the same cache from several
 * sides — so its runtime provides this surface and forwards a refresh to the
 * owner. Narrowing the type is what keeps that honest: a view reaching for a
 * worker internal stops compiling instead of failing at runtime in the second
 * window.
 */
export interface PimWorkerHandle {
  start(): void;
  stop(): void;
  /** `afterWrite`: see `PimWorker.triggerImmediate` - a running cycle cannot answer it (issue 119). */
  triggerImmediate(opts?: { afterWrite?: boolean }): Promise<void>;
}

export interface PimRuntime {
  cache: PimCacheRepository;
  worker: PimWorkerHandle;
  buildTarget: (account: PimAccountRow) => Promise<IPimTarget | null>;
  /** `buildTarget` that refuses an unconfirmed CalDAV address with its name (F57): the sync and "Check connection". */
  syncTarget: (account: PimAccountRow) => Promise<IPimTarget | null>;
  stop: () => void;
  isActive: () => boolean;
}

/**
 * The credentials shape for an account whose sign-in lives in the shared
 * account slot: an EMPTY refresh token, which is precisely what the auth
 * provider treats as "ask the broker". CalDAV never gets here — it has no
 * broker and no account slot, so a missing slot really does mean not connected.
 */
function brokerBackedCredentials(account: PimAccountRow): PimStoredCredentials | null {
  const clientId = typeof account.config.clientId === "string" ? account.config.clientId : "";
  if (account.provider === "google") {
    const clientSecret = typeof account.config.clientSecret === "string" ? account.config.clientSecret : "";
    return { kind: "google", clientId, clientSecret, refreshToken: "" };
  }
  if (account.provider === "microsoft") return { kind: "microsoft", clientId, refreshToken: "" };
  return null;
}

export function createPimRuntime(opts: {
  db: IDatabaseAdapter;
  vaultPath: string;
  /** Fires after every completed worker cycle (idle OR error) — the stage-3
   * task reconciler hangs here (local edits must push even when no remote
   * data changed). */
  onCycleEnd?: () => void;
  /** The worker saw a return (a timer tick long after the last: a wake from sleep) — `PimWorkerOptions.onResume`. */
  onResume?: () => void;
}): PimRuntime {
  let active = true;
  const cache = new PimCacheRepository(opts.db);

  const buildTarget = async (account: PimAccountRow): Promise<IPimTarget | null> => {
    // An account connected through the union consent has NO per-service slot —
    // its one sign-in lives in the account slot and is read through the broker.
    // Treating a missing slot as "cannot be served" therefore skipped exactly
    // those accounts, every cycle, in silence: no target, no error, and an empty
    // calendar list that looked like the account had nothing (finding
    // 2026-07-30). The row itself carries what is needed to ask the broker.
    const stored = await getPimCredentials(opts.vaultPath, account.id);
    // Signed out on this device (review of plan "Verbinden", finding 3): no
    // target, so no request goes out with an emptied password - a provider
    // locks an account out after a run of them (iCloud, Nextcloud).
    if (stored && isSignedOutSlot(stored)) return null;
    const creds = stored ?? brokerBackedCredentials(account);
    if (!creds) return null;
    if (creds.kind === "caldav") {
      // An address without TLS or in a private network that this device never
      // confirmed gets no target, like a sign-out: the stored password stays
      // here (F57). The sync and "Check connection" say why (`syncTarget`).
      if (!(await isEndpointConfirmedIn(opts.vaultPath, confirmationEndpoint(creds.url)))) return null;
      // A series the expansion could not finish is said in the diagnostics log.
      // Its objects are expanded off this thread, by the session's one worker.
      return new CalDavPimTarget({ url: creds.url, user: creds.user, pass: creds.pass }, httpFetch, undefined, { onDiagnostic: (line) => logDiagnostic("pim", line), expander: sharedCalDavExpander() });
    }
    const auth = buildPimAuthProvider(opts.vaultPath, account.id, creds);
    return creds.kind === "google" ? new GooglePimTarget(auth, httpFetch) : new GraphPimTarget(auth, httpFetch);
  };

  /**
   * `buildTarget` for the sync and "Check connection": a CalDAV address this
   * device has not confirmed is refused with its name instead of no target,
   * so the account waits visibly — the calendar's notice, the account's row
   * and the check say Confirm address (review of F57, O-5). Everyone else
   * keeps "no target" and its own answer for it.
   */
  const syncTarget = async (account: PimAccountRow): Promise<IPimTarget | null> => {
    if (account.provider === "caldav") {
      const stored = await getPimCredentials(opts.vaultPath, account.id);
      if (stored?.kind === "caldav" && !isSignedOutSlot(stored)) await assertEndpointConfirmedIn(opts.vaultPath, confirmationEndpoint(stored.url));
    }
    return buildTarget(account);
  };

  const worker = new PimWorker({
    cache,
    buildTarget: syncTarget,
    accountAuthRevision: async (account) => (await getPimCredentials(opts.vaultPath, account.id))?.loginRevision,
    // The settings sync's device id: under it the worker records how THIS
    // device reached a password account (GitHub issue 174). Imported lazily,
    // as main.tsx does, to keep the settings profile out of this module's graph.
    deviceId: () => loadPart(() => import("../settingsProfile")).then((m) => m.getDeviceId()),
    // What the status says when every account sits on a dead sign-in (N1/S2):
    // asking again costs a network round and answers the same way every time.
    parkedMessage: i18n.t("pim.signInRequired"),
    // Why each cycle ran and how long it took (finding 2026-09-20: a second
    // provider pull 14 s after the first, and nothing on record to explain it).
    onCycle: (info) => logDiagnostic("pim", formatPimCycle(info)),
    ...(opts.onResume ? { onResume: opts.onResume } : {}),
    onDataChanged: () => {
      // The reconcile after this cycle is news for the task views (F21).
      markTaskSyncInputChanged(cache);
      window.dispatchEvent(new CustomEvent("plainva-pim-changed"));
    },
    onStatusChange: (status: PimStatus, message?: string) => {
      window.dispatchEvent(new CustomEvent("plainva-pim-status", { detail: { status, message } }));
      if (status !== "syncing") opts.onCycleEnd?.();
    },
  });

  return {
    cache,
    worker,
    buildTarget,
    syncTarget,
    stop: () => { active = false; worker.stop(); },
    isActive: () => active,
  };
}

/** A login finishing after a vault closes must not restart its disposed worker.
 * Its persisted revision still wakes the new runtime on the next open. */
export async function restartPimAccountAfterLogin(runtime: PimRuntime | null, accountId: string): Promise<void> {
  if (!runtime?.isActive()) return;
  try { await runtime.cache.setScopeState(accountId, "account", { lastError: null }); }
  catch (error) { if (runtime.isActive()) throw error; }
  if (!runtime.isActive()) return;
  runtime.worker.start();
  void runtime.worker.triggerImmediate();
}
