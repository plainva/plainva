import { afterEach, describe, expect, it } from "vitest";
import { resetGraphMailboxGatesForTests } from "@plainva/core";
import { graphCall, type GraphCallRuntime } from "@plainva/ui/mail";

/**
 * A 401 from Graph says the access token is no longer good: `graphCall` asks
 * again once, with a token it forces fresh (`getAccessToken(true)`), never
 * with the cached one that was just refused (review of the mail fetch
 * follow-up, round 2: no test held that, a mutant asking without `true`
 * survived).
 */

afterEach(() => resetGraphMailboxGatesForTests());

describe("a request Graph refuses with 401", () => {
  it("is sent once more, with a token forced fresh", async () => {
    let fresh = 0;
    const rt: GraphCallRuntime = {
      gateKey: "microsoft||0|me@outlook.com",
      getAccessToken: async (force) => (force ? `fresh-${++fresh}` : "cached"),
    };
    const sent: string[] = [];
    const api = async (_url: string, init: RequestInit) => {
      const token = String((init.headers as Record<string, string>).Authorization);
      sent.push(token);
      return new Response("{}", { status: token === "Bearer cached" ? 401 : 200 });
    };
    const status = await graphCall(api, rt, "https://graph.microsoft.com/v1.0/me", (token) => ({ headers: { Authorization: `Bearer ${token}` } }), async (res) => res.status);
    expect(status).toBe(200);
    expect(sent).toEqual(["Bearer cached", "Bearer fresh-1"]);
  });

  it("is not asked a third time when the fresh token is refused too", async () => {
    const rt: GraphCallRuntime = { gateKey: "k", getAccessToken: async (force) => (force ? "fresh" : "cached") };
    let calls = 0;
    const status = await graphCall(async () => (calls++, new Response("{}", { status: 401 })), rt, "u", () => ({}), async (res) => res.status);
    expect(status).toBe(401);
    expect(calls).toBe(2);
  });
});
