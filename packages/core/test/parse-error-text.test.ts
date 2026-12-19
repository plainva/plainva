import { describe, expect, it } from "vitest";
import { mayQuoteParseInput, withoutParseExcerpt } from "../src/parseErrorText.js";
import { openWorkspaceRecoveryPackage } from "../src/workspace/recoveryPackage.js";

/**
 * The words of a parse failure without what it quoted (finding 2026-12-19,
 * `geheimnis-im-parse-fehler`). Node speaks V8, the engine of the Android
 * WebView and WebView2; JavaScriptCore's messages (WebKit on the Mac, iOS,
 * Linux) are written down as measured there. Invented data only.
 */
const SECRET = "Geheim-Passwort-4711";
const carriesSecret = (text: string) => text.includes(SECRET.slice(0, 6)) || text.includes("'G'");

function v8MessageOf(input: string): string {
  try {
    JSON.parse(input);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("parsed");
}

describe("withoutParseExcerpt", () => {
  it("cuts every V8 form that quotes its input, the token character included", () => {
    const inputs = [
      `{"pass":${SECRET}}`,
      `{"kind":"caldav","url":"https://dav.example.test/","user":"u","pass":${SECRET}}`,
      SECRET,
      `{"a":"b","c":"d","e":"f","g":"h","i":"j","pass":${SECRET},"z":1}`,
    ];
    for (const input of inputs) {
      const message = `calendar: ${v8MessageOf(input)}`;
      expect(carriesSecret(message), message).toBe(true);
      expect(mayQuoteParseInput(message)).toBe(true);
      const cut = withoutParseExcerpt(message);
      expect(carriesSecret(cut), cut).toBe(false);
      expect(cut).toMatch(/^calendar: Unexpected token \[REDACTED\] is not valid JSON$/);
    }
    expect(withoutParseExcerpt(`"${SECRET}" is not valid JSON`)).toBe("[REDACTED] is not valid JSON");
  });

  it("cuts JavaScriptCore's quoted word and character", () => {
    for (const message of [
      `JSON Parse error: Unexpected identifier "${SECRET.slice(0, 6)}"`,
      `sign-in: JSON Parse error: Unrecognized token '${SECRET[0]}'`,
    ]) {
      const cut = withoutParseExcerpt(message);
      expect(carriesSecret(cut), cut).toBe(false);
      expect(cut).toMatch(/JSON Parse error: [A-Za-z ]+ \[REDACTED\]$/);
    }
  });

  it("leaves a message that quotes nothing as it is", () => {
    for (const message of [
      "HTTP 503",
      v8MessageOf(`{"pass":"${SECRET}`),
      v8MessageOf("{\"a\":1}x"),
      "Unexpected end of JSON input",
      "JSON Parse error: Unterminated string",
      "the JSON body was empty",
    ]) {
      expect(withoutParseExcerpt(message), message).toBe(message);
      expect(mayQuoteParseInput(message)).toBe(false);
    }
  });

  it("a workspace parse failure keeps no cause: its words would quote the package", () => {
    expect.hasAssertions();
    try {
      openWorkspaceRecoveryPackage(new TextEncoder().encode(`{"key":${SECRET}}`), "code");
    } catch (error) {
      expect((error as Error).message).toBe("recovery package is not JSON");
      expect((error as Error).cause).toBeUndefined();
    }
  });
});
