/**
 * What a runtime says when a request got no answer, or the answer broke off:
 * no connection, a name that did not resolve, a connection refused, dropped or
 * timed out (finding 2026-12-29). The same failure reads differently in every
 * engine, and the classifiers read it from the text, because a kept failure is
 * only text.
 *
 * Before, four lists named these sentences, and they had drifted: the sync
 * classifier (`classifySyncError`) and the sign-in verdict (`judgeSignIn`) knew
 * WebKit's "Load failed", the account surfaces (`classifyAuthError` in the UI)
 * did not, nor the desktop's "error sending request"; the desktop's update
 * check (`classifyUpdateFailure`) knew only the desktop's. On the iPhone, where
 * a request runs through the web view's own `fetch` (the CapacitorHttp patch is
 * off on purpose), a calendar account without a network read "Did not
 * complete" instead of "No connection" and offered no retry.
 *
 * This table is the one place for these sentences; each of the four reads it.
 * Their own words for everything else stay theirs. A certificate failure
 * arrives in the desktop's same wrapper ("error sending request … invalid peer
 * certificate"): each classifier asks `connectionFailureCode` for it as before,
 * and a sentence here never makes a sign-in `rejected`; it only says that no
 * answer came.
 *
 * Only sentences measured in the engine named, or written by code this repo
 * builds or pins. The guard `apps/desktop/src/noAnswer.test.ts` sends each
 * through every classifier.
 */
export interface NoAnswerSentence {
  readonly runtime: string;
  readonly sentence: string;
  readonly source: string;
  /**
   * `false`: the network failed, but asking again the same way may fail the same
   * way for good (an answer that breaks off in its body: a server that cuts every
   * download of one file, or names a wrong length). The sync and the sign-in
   * verdict keep reading such a sentence as before (a file that cannot be pulled
   * is reported, not "retried next cycle" in silence, SyncWorker's pull
   * failures); only a surface that already called it a network failure (the
   * desktop's update check) reads it so through `breaksOff`.
   */
  readonly blindRetry: boolean;
}

export const NO_ANSWER_SENTENCES: readonly NoAnswerSentence[] = [
  // `fetch` to a refused port, to a name that does not resolve, to a port
  // nothing answers on and a request routed to abort: all four "TypeError:
  // Failed to fetch" in Chromium 160 (Playwright; Android's web view).
  { runtime: "Chromium (Android web view)", sentence: "Failed to fetch", source: "measured 2026-12-30, Chromium 160", blindRetry: true },
  // The same four, all "TypeError: Load failed" in WebKit 27.2 (Playwright; the
  // iPhone's WKWebView, the desktop's web view on macOS and Linux).
  { runtime: "WebKit (iPhone, desktop web view on macOS and Linux)", sentence: "Load failed", source: "measured 2026-12-30, WebKit 27.2", blindRetry: true },
  // The phone's native HTTP layers name no connection and a time-out with a code
  // of their own (`HttpFailure.java`, `WebDavHttpPlugin.swift`; finding 2026-10-30).
  { runtime: "Capacitor native HTTP (Android, iOS)", sentence: "HTTP_NETWORK_ERROR", source: "apps/mobile android HttpFailure.java, ios WebDavHttpPlugin.swift", blindRetry: true },
  { runtime: "Capacitor native HTTP (Android, iOS)", sentence: "HTTP_TIMEOUT", source: "apps/mobile android HttpFailure.java, ios WebDavHttpPlugin.swift", blindRetry: true },
  // The desktop's HTTP stack (reqwest 0.12, through the HTTP plugin and the
  // updater): a request that failed before any answer, an answer that broke
  // off, a time-out (`impl Display for Error` and `TimedOut` in reqwest's error.rs).
  { runtime: "desktop HTTP stack (reqwest)", sentence: "error sending request", source: "reqwest 0.12.28 src/error.rs, Kind::Request", blindRetry: true },
  { runtime: "desktop HTTP stack (reqwest)", sentence: "request or response body error", source: "reqwest 0.12.28 src/error.rs, Kind::Body", blindRetry: false },
  { runtime: "desktop HTTP stack (reqwest)", sentence: "operation timed out", source: "reqwest 0.12.28 src/error.rs, TimedOut", blindRetry: true },
];

const words = (blindRetry: boolean) => NO_ANSWER_SENTENCES.filter((entry) => entry.blindRetry === blindRetry).map((entry) => entry.sentence.toLowerCase());
const RETRY_WORDS = words(true);
const BROKE_OFF_WORDS = words(false);

/**
 * Does the text carry a sentence above that asking again can cure? Any case; a
 * certificate failure is the caller's to rule out first.
 */
export function saysNoAnswer(text: string): boolean {
  const lower = text.toLowerCase();
  return RETRY_WORDS.some((word) => lower.includes(word));
}

/** Does the text carry a sentence above whose answer broke off (`blindRetry: false`)? */
export function breaksOff(text: string): boolean {
  const lower = text.toLowerCase();
  return BROKE_OFF_WORDS.some((word) => lower.includes(word));
}
