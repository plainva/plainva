import { describe, expect, it } from "vitest";
import { MAIL_AUTH_UNAVAILABLE, SignInLookupError, judgeSignIn, signInVerdict, type SignInVerdict } from "../src/sync/signInVerdict.ts";
import { classifySyncError, isSignInFailure } from "../src/sync/errorKind.ts";

/**
 * The guard of the one sign-in verdict (finding 2026-12-18): every way a
 * sign-in can fail, per provider path, and what it must be read as.
 *
 * "rejected" is the only verdict that tells a person to sign in again and the
 * only one that parks a calendar account. It must come from the sign-in
 * service itself, or from proof that no sign-in is stored — never from an
 * answer that did not come, a busy server or a lookup that failed.
 */
const TABLE: ReadonlyArray<readonly [path: string, error: unknown, verdict: SignInVerdict]> = [
  // Google OAuth token endpoint (oauthRefresh → formatOAuthError).
  ["google token: revoked", new Error("Drive token refresh failed: 400 Bad Request — invalid_grant: Token has been expired or revoked."), "rejected"],
  ["google token: wrong client", new Error("Drive token refresh failed: 401 Unauthorized — invalid_client: The OAuth client was not found."), "config"],
  ["google token: unauthorized client", new Error("Drive token refresh failed: 400 Bad Request — unauthorized_client: Unauthorized"), "config"],
  ["google token: server down", new Error("Drive token refresh failed: 503 Service Unavailable"), "transient"],
  ["google token: never answered", new Error("error sending request for url (https://oauth2.googleapis.com/token)"), "transient"],
  // Google REST (after the target's one forced renewal).
  ["google api: 401 after renewal", new Error("google api 401 (UNAUTHENTICATED) for https://www.googleapis.com/calendar/v3/users/me/calendarList"), "rejected"],
  ["google api: scope missing", new Error("google api 403 (insufficientPermissions) for https://www.googleapis.com/tasks/v1/users/@me/lists"), "rejected"],
  ["google api: api off", new Error("google api 403 (accessNotConfigured) Calendar API has not been used in project 123"), "config"],
  ["google api: 403 on one calendar", new Error("google api 403 forbidden for https://www.googleapis.com/calendar/v3/calendars/x/events"), "unknown"],
  ["google api: 500 with 401 in the url", new Error("google api 500 for https://www.googleapis.com/calendar/v3/calendars/401/events"), "transient"],
  ["google api: unanswered, 401 in the url", new Error("error sending request for url (https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=401)"), "transient"],
  // Microsoft identity platform.
  ["microsoft token: inactivity", new Error("OneDrive token refresh failed: 400 Bad Request — invalid_grant: AADSTS700082: The refresh token has expired due to inactivity."), "rejected"],
  ["microsoft token: password changed", new Error("AADSTS50173: The provided grant has expired due to it being revoked"), "rejected"],
  ["microsoft token: no refresh token sent", new Error("AADSTS900144: The request body must contain the following parameter: 'refresh_token'"), "rejected"],
  ["microsoft token: public client off", new Error("OneDrive token refresh failed: 400 — invalid_client: AADSTS7000218"), "config"],
  ["microsoft token: throttled", new Error("OneDrive token refresh failed: 429 Too Many Requests"), "transient"],
  // Microsoft Graph (after the target's one forced renewal).
  ["graph: 401 after renewal", Object.assign(new Error("graph list calendars: 401 Unauthorized"), { status: 401 }), "rejected"],
  ["graph: 404", new Error("graph list calendars: 404 Not Found"), "unknown"],
  ["graph: 503", new Error("graph calendarView: 503 Service Unavailable"), "transient"],
  ["graph: 429", Object.assign(new Error("graph calendarView failed"), { status: 429 }), "transient"],
  // CalDAV (basic auth; a 401 counts after the target asked twice).
  ["caldav: 401 twice", new Error("caldav propfind 401"), "rejected"],
  ["caldav: 503", new Error("caldav report 503"), "transient"],
  ["caldav: dns", new Error("getaddrinfo ENOTFOUND caldav.example.test"), "transient"],
  // The phone's native HTTP bridge.
  ["phone http: no answer", new Error("HTTP_NETWORK_ERROR: The Internet connection appears to be offline."), "transient"],
  ["phone http: timeout", Object.assign(new Error("The operation was aborted."), { name: "TimeoutError" }), "transient"],
  // The account broker and the stores behind it.
  ["broker: no grant in the slot", new Error("account is not connected"), "rejected"],
  ["broker: nothing stored", new Error("no_stored_sign_in: this account has no stored sign-in — connect it again."), "rejected"],
  ["broker: scope missing", new Error("the calendar token does not grant its required permissions"), "rejected"],
  ["broker: renewal superseded", new Error("account sign-in changed during token renewal"), "transient"],
  ["lookup: keychain unreadable", new SignInLookupError(new Error("secure store read failed")), "transient"],
  ["lookup: as stored text", new Error("sign_in_lookup_failed: settings not loaded"), "transient"],
  ["lookup: wraps a rejection word", new SignInLookupError(new Error("unauthorized: keystore locked")), "transient"],
  ["local db busy", new Error("SQLITE_BUSY: database is locked"), "transient"],
  // Mail, IMAP and SMTP with XOAUTH2 (desktop Rust and the phone's TypeScript write the same codes).
  ["mail: authenticate said no", new Error("MAIL_OAUTH_REJECTED"), "rejected"],
  ["mail: server busy during authenticate", new Error(MAIL_AUTH_UNAVAILABLE), "transient"],
  ["mail: server busy with its words", new Error(`${MAIL_AUTH_UNAVAILABLE}: 454 4.7.0 Try again later`), "transient"],
  ["mail: connection lost during authenticate", new Error("mail connection lost during authentication: connection reset by peer"), "transient"],
  ["mail: graph mailbox without sign-in", new Error("no_stored_sign_in: this mailbox has no stored sign-in."), "rejected"],
  // SMTP reply codes are not HTTP status codes (review F5).
  ["smtp: password refused", new Error("smtp error (535): 5.7.8 Username and Password not accepted"), "rejected"],
  ["smtp: xoauth2 550", new Error("SMTP XOAUTH2 authentication ended with reply 550"), "unknown"],
  ["smtp: xoauth2 504", new Error("SMTP XOAUTH2 authentication ended with reply 504"), "unknown"],
  ["smtp: message too large", new Error("smtp error (552): 5.3.4 Message size exceeds fixed maximum message size"), "unknown"],
  ["smtp: try later", new Error("smtp error (451): 4.3.0 Temporary failure"), "transient"],
  // Google: a client its owner deleted (review F6).
  ["google token: deleted client", Object.assign(new Error('Drive token refresh failed: 401 Unauthorized — {"error":"deleted_client"}'), { status: 401 }), "config"],
  // "Reconnect" is no ECONN (review F4).
  ["files: reconnect asked for", new Error("The file account changed. Reconnect file sync."), "unknown"],
  ["network: econnreset", new Error("read ECONNRESET"), "transient"],
  // File sync providers.
  ["dropbox: expired", new Error("Dropbox token refresh failed: 400 — invalid_grant: refresh token is malformed"), "rejected"],
  ["webdav: 401", new Error("WebDAV PROPFIND failed: 401 Unauthorized"), "rejected"],
  ["webdav: 507", new Error("WebDAV PUT failed: 507 Insufficient Storage"), "transient"],
  // What nobody has seen before decides nothing about the sign-in.
  ["unknown", new Error("something nobody has seen before"), "unknown"],
];

describe("the sign-in verdict", () => {
  it.each(TABLE)("%s", (_path, error, verdict) => {
    expect(signInVerdict(error)).toBe(verdict);
    // The worker parks on exactly this verdict and on no other.
    expect(isSignInFailure(error)).toBe(verdict === "rejected");
  });

  it("names its rule, without the error's words", () => {
    expect(judgeSignIn(new SignInLookupError(new Error("secure store read failed for vault /home/someone")))).toEqual({ verdict: "transient", reason: "lookup" });
    expect(judgeSignIn(new Error("invalid_grant"))).toEqual({ verdict: "rejected", reason: "invalid_grant" });
    expect(judgeSignIn(new Error("caldav propfind 401")).reason).toBe("http_401");
  });

  it("a lookup that failed, a busy mail server or a superseded renewal is waited out, not given up", () => {
    for (const error of [new SignInLookupError(new Error("secure store read failed")), new Error(MAIL_AUTH_UNAVAILABLE), new Error("account sign-in changed during token renewal")]) {
      expect(classifySyncError(error)).toBe("transient");
    }
    // A revoked sign-in stays an answer.
    expect(classifySyncError(new Error("invalid_grant"))).toBe("fatal");
  });

  it("keeps the lookup's cause short", () => {
    const long = new SignInLookupError(new Error("x".repeat(1000)));
    expect(long.message.length).toBeLessThan(200);
  });

  // Review F3: a damaged keychain entry fails in JSON.parse, whose message
  // quotes the start of the stored secret.
  it("never carries the words of the cause, only its kind", () => {
    let parseError: unknown;
    try { JSON.parse('ya29.a0AfB_secret-access-token-value"refresh":"1//0gSECRET'); } catch (e) { parseError = e; }
    const error = new SignInLookupError(parseError);
    expect(error.message).toBe("sign_in_lookup_failed: SyntaxError");
    expect(error.message).not.toMatch(/ya29|SECRET|secret/);
    expect(new SignInLookupError(Object.assign(new Error("Keychain item for refresh 1//0gSECRET not readable"), { code: "errSecInteractionNotAllowed" })).message)
      .toBe("sign_in_lookup_failed: Error (errSecInteractionNotAllowed)");
    expect(new SignInLookupError("raw 1//0gSECRET").message).toBe("sign_in_lookup_failed: string");
    expect(judgeSignIn(error)).toEqual({ verdict: "transient", reason: "lookup" });
  });
});
