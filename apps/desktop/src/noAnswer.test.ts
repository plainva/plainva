import { describe, expect, it, vi } from "vitest";
import { classifySyncError, NO_ANSWER_SENTENCES, judgeSignIn, signInVerdict } from "@plainva/core";
import { classifyAuthError, pimAccountFailure } from "@plainva/ui";
import { classifyUpdateFailure } from "./services/appUpdate";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/app", () => ({ getIdentifier: vi.fn() }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check: vi.fn() }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));

/**
 * A request that got no answer reads as "no answer" in every classifier,
 * whatever runtime worded it (finding 2026-12-29: the account surfaces did not
 * know WebKit's "Load failed" nor the desktop's "error sending request", so an
 * iPhone without a network read "Did not complete").
 *
 * Each sentence of the core's one table (`noAnswer.ts`) goes through every
 * classifier as the app meets it: as the error itself, as the text a worker
 * keeps, with the error's name in front, and inside a longer sentence. The
 * sign-in verdict says "transient", never "rejected"; the sync classifier
 * "transient"; the account surfaces "network" and "No connection"; the
 * desktop's update check "network".
 */

const forms = (sentence: string) => [
  { form: "error", value: new TypeError(sentence) as unknown, text: sentence },
  { form: "kept text", value: sentence, text: sentence },
  { form: "named", value: `TypeError: ${sentence}`, text: `TypeError: ${sentence}` },
  { form: "wrapped", value: `Google calendar list failed: ${sentence} for url (https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250)`, text: `Google calendar list failed: ${sentence} for url (https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=250)` },
];

const t = (key: string) => key;

describe("a request without an answer, as each runtime words it", () => {
  for (const { runtime, sentence, blindRetry } of NO_ANSWER_SENTENCES.filter((entry) => entry.blindRetry)) {
    for (const { form, value, text } of forms(sentence)) {
      it(`${runtime} "${sentence}", ${form}: no answer in every classifier`, () => {
        expect(blindRetry).toBe(true);
        expect(signInVerdict(value)).toBe("transient");
        expect(classifySyncError(value)).toBe("transient");
        expect(classifyAuthError(text)).toBe("network");
        expect(pimAccountFailure(text, "google", t).title).toBe("connectRun.noConnection");
        expect(classifyUpdateFailure(value)).toBe("network");
      });
    }
  }

  // An answer that broke off in its body may break off the same way every time: the sync keeps reporting such a file
  // instead of retrying it in silence, the sign-in verdict decides nothing on it, and only the update check, which
  // called it a network failure before, still does.
  for (const { runtime, sentence } of NO_ANSWER_SENTENCES.filter((entry) => !entry.blindRetry)) {
    for (const { form, value, text } of forms(sentence)) {
      it(`${runtime} "${sentence}", ${form}: a network failure not to retry blindly`, () => {
        expect(signInVerdict(value)).toBe("unknown");
        expect(classifySyncError(value)).toBe("fatal");
        expect(classifyAuthError(text)).toBe("unknown");
        expect(classifyUpdateFailure(value)).toBe("network");
      });
    }
  }

  it("a part of the app that could not be loaded is no network failure for the update check", async () => {
    const { PartLoadError } = await import("@plainva/ui/partLoad");
    const browser = new TypeError("Failed to fetch dynamically imported module: http://tauri.localhost/assets/leaveFlush-x.js");
    expect(classifyUpdateFailure(browser)).toBe("other");
    expect(classifyUpdateFailure(new PartLoadError("failed", browser))).toBe("other");
    expect(classifyUpdateFailure(new PartLoadError("timeout"))).toBe("other");
  });

  it("holds the engines the app runs in", () => {
    expect(NO_ANSWER_SENTENCES.map((entry) => entry.sentence)).toEqual(
      expect.arrayContaining(["Failed to fetch", "Load failed", "HTTP_NETWORK_ERROR", "error sending request"]),
    );
  });

  it("a certificate failure in the desktop's wrapper stays no 'no connection' for the account surfaces and the sync", () => {
    const tls = "error sending request for url (https://dav.example.org/): invalid peer certificate: UnknownIssuer";
    expect(classifyAuthError(tls)).toBe("unknown");
    expect(classifySyncError(new Error(tls))).toBe("fatal");
  });

  it("a refused sign-in stays refused, and a runtime sentence is no refusal", () => {
    expect(judgeSignIn("invalid_grant: Token has been expired or revoked.").verdict).toBe("rejected");
    expect(classifyAuthError("invalid_grant: Token has been expired or revoked.")).toBe("expired");
    for (const entry of NO_ANSWER_SENTENCES) expect(judgeSignIn(entry.sentence).verdict).toBe(entry.blindRetry ? "transient" : "unknown");
  });
});
