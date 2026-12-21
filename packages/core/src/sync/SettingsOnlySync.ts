import type { IVaultAdapter } from "../vault/IVaultAdapter.js";
import type { ISyncTarget } from "./ISyncTarget.js";
import type { SettingsSyncRunner } from "./SyncWorker.js";
import { FatalSyncProtocolError } from "../settingsSync/errors.js";
import { signInVerdict } from "./signInVerdict.js";
import { refusedSignInRetryDelayMs, syncBackoffDelayMs } from "./retryPause.js";

/**
 * The sync of a vault whose FILES are switched off (plan "Verbinden", E3;
 * second review, B3): on the normal interval it pulls and pushes the settings
 * profile and nothing else - no file is listed, downloaded, uploaded or
 * queued from here.
 *
 * The switch itself lives in that profile. With no sync at all while files
 * were off, "off" left the device by one best-effort push and "on" never came
 * back to it: a stopped device cannot learn anything. This keeps the profile
 * moving, so "off" and "on" - and the calendar and mail switches made in the
 * meantime - reach every device. A device the person paused ("Pause sync"), or
 * one signed out, runs nothing at all: that stop is meant.
 *
 * Runs are serialised: a timer tick and `pushSettingsNow` never sync the
 * profile side by side. A failed run is reported and tried again on its own
 * after a pause (`retryPause.ts`; finding `einstellungs-abgleich-sturm`, before
 * it was the next tick: with a wrong password 5 760 sign-ins a day at the
 * 15 s interval, ten in two and a half minutes):
 *
 * - a sign-in the provider refused (`signInVerdict` = `rejected`) after 1, 6
 *   and 24 hours, the plan the calendar accounts follow;
 * - any other failure after a pause that doubles from the interval up to five
 *   minutes; the interval returns with the first run that goes through.
 *
 * A run the person asked for (`pushSettingsNow`) goes at once. Refused there
 * before the plan's time, the plan stays where it was; through, the interval
 * returns.
 *
 * A named limit: the plan lives in memory. Every opening of the vault on the
 * desktop and every start of the app on the phone builds a new sync and asks
 * once at once (two to three requests: the manifest, the keyfile and, once a
 * session, the look at the folder). Who opens a vault with a refused password
 * four times in 30 minutes still reaches Nextcloud's ten. What is stored per
 * target comes with `abgelehnte-anmeldung-alle-konten`.
 */
export class SettingsOnlySync {
  private running = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly runner: SettingsSyncRunner,
    private readonly target: ISyncTarget,
    private readonly vault: IVaultAdapter,
    private readonly intervalMs: number,
    private readonly onError: (error: unknown) => void = (error) => console.error("[SettingsOnlySync] settings sync failed:", error),
    /**
     * Asked once per session before the first run (R8): the profile is plain
     * text, and never goes next to an encrypted workspace this device may not
     * sync next to. There is no file listing here to show one, so this is the
     * one look at the folder - never one per run. A `FatalSyncProtocolError`
     * ("encrypted-workspace") stops the interval and is handed to `onHeld`;
     * any other error skips this run and asks again on the next.
     */
    private readonly sessionCheck?: () => Promise<void>,
    private readonly onHeld?: (error: FatalSyncProtocolError) => void,
  ) {}

  private sessionChecked = false;
  /** Failed runs in a row that may pass; their pause grows (`syncBackoffDelayMs`). */
  private failures = 0;
  /** Refused sign-ins in a row the plan has counted (`refusedSignInRetryDelayMs`). */
  private refusals = 0;
  /** When the plan asks a refused sign-in again; 0 = no refusal standing. */
  private refusedUntil = 0;

  /** Starts the interval with a run right away (the device may have missed "on"). */
  start(): void {
    if (this.running) return;
    this.running = true;
    void this.tick();
  }

  stop(): void {
    this.running = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Stops, then waits for a run still in flight. */
  async stopAndDrain(): Promise<void> {
    this.stop();
    await this.chain;
  }

  /** One run now, after any run in flight; failures are reported, never thrown. */
  async pushSettingsNow(): Promise<"pushed" | "held"> {
    await this.runSerially(true);
    // The timer's next run follows from this one: through, the interval
    // returns now, not when a pause ends; refused, the plan's time, never a
    // tick planned before it (that tick would knock again on a no).
    if (this.running && !this.held && this.timer) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.tick(), this.nextDelayMs());
    }
    return this.held ? "held" : "pushed";
  }

  /** The wait before the timer's next run, from how the runs before it went. */
  private nextDelayMs(): number {
    const wait = this.refusedUntil - Date.now();
    // A refusal stands: its plan. Its time passed and the run then failed for a
    // reason that may pass (nobody answered): the growing pause, never zero.
    // Never shorter than the interval: an interval above the cap (the phone
    // offers 15 minutes) must not make a failure ask more often than success.
    return wait > 0 ? wait : Math.max(this.intervalMs, syncBackoffDelayMs(this.intervalMs, this.failures));
  }

  /** What a failed run means for the next one (see the class comment). */
  private noteFailure(error: unknown, asked: boolean): void {
    if (signInVerdict(error) !== "rejected") {
      this.failures++;
      return;
    }
    const now = Date.now();
    // Refused before the plan's time, by a hand: the plan stays (as for the calendar accounts).
    if (asked && this.refusedUntil > now) return;
    this.refusals++;
    this.refusedUntil = now + refusedSignInRetryDelayMs(this.refusals);
  }

  private noteSuccess(): void {
    this.failures = 0;
    this.refusals = 0;
    this.refusedUntil = 0;
  }

  private held = false;

  private runSerially(asked = false): Promise<"ok" | "failed" | "held" | "skipped"> {
    const run = this.chain.then(async (): Promise<"ok" | "failed" | "held" | "skipped"> => {
      // The timer's run waited behind one by hand that was refused meanwhile:
      // the plan's time stands, the timer does not knock again right after.
      if (!asked && this.refusedUntil > Date.now()) return "skipped";
      try {
        if (this.sessionCheck && !this.sessionChecked) {
          await this.sessionCheck();
          this.sessionChecked = true;
        }
        if (this.runner.guardBeforeCycle) await this.runner.guardBeforeCycle(this.target, this.vault);
        await this.runner.run(this.target, this.vault);
        this.noteSuccess();
        return "ok";
      } catch (error) {
        if (error instanceof FatalSyncProtocolError && error.reason === "encrypted-workspace") {
          this.held = true;
          this.stop();
          this.onHeld?.(error);
          return "held";
        }
        this.noteFailure(error, asked);
        this.onError(error);
        return "failed";
      }
    });
    this.chain = run.then(() => undefined);
    return run;
  }

  private async tick(): Promise<void> {
    if (!this.running) return;
    await this.runSerially();
    if (!this.running) return;
    // A run by hand during this one may have planned the next already: one timer, never two.
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tick(), this.nextDelayMs());
  }
}
