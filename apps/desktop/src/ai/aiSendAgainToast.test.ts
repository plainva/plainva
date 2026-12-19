// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import i18n from "@plainva/ui/i18n";
import { runSuggestAction } from "@plainva/ui/ai";
import { runThreadReply, toast, toastStore } from "@plainva/ui";
import { CLOUD, turn } from "./mcpSessionHarness";
import { memorySession, memoryVault } from "./memorySessionHarness";

/**
 * The toast of a failed door says that the conversation can send it again, and opens it (plan
 * ki-erneut-senden-in-den-faden) — only where the conversation offers "Send again" for that turn: not after a refusal
 * by the rules or by encryption, not with the AI off, not after a failure "Send again" is not offered for. Both shells
 * show a thread's and a selection's toast through these two functions.
 */

const FAILED = [{ type: "failed" as const, code: "network", message: "offline" }];
const TOO_LARGE = [{ type: "failed" as const, code: "too_large", message: "too large" }];
const TEXT = "# A\n\nhello there\n";
const DENIED = `---\nplainva:\n  ai:\n    cloud: deny\n---\n${TEXT}`;
const t = (key: string, vars?: Record<string, unknown>) => i18n.t(key, vars);
const ASK = { path: "A.md", rootCommentId: "n1", quote: "hello there", thread: [], question: "What?" };

beforeAll(async () => {
  await i18n.changeLanguage("en");
});

afterEach(() => toast.clearAll());

const shown = () => toastStore.get().map((item) => ({ message: item.message, action: item.action?.label ?? null }));

describe("the toast of a failed thread's reply", () => {
  it("adds \"Send again\" in the conversation, and \"Open\" opens it where the shell shows the assistant", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": TEXT });
    const { s, fake } = await memorySession([FAILED, turn({ text: "It says hello." })], v, CLOUD);
    let revealed = 0;
    s.setReveal(() => void revealed++);
    const outcome = await runThreadReply(s, t, ASK);
    expect(outcome).toMatchObject({ kind: "refused", reason: "failed" });
    expect(shown()).toEqual([{ message: "The AI could not answer. You can send it again in the AI conversation.", action: "Open" }]);
    s.newConversation();
    revealed = 0;
    await toastStore.get()[0]!.action!.run();
    expect(s.getState().active?.id).toBe((outcome as { conversationId: string }).conversationId);
    expect(revealed).toBe(1);
    // There, "Send again" goes (where it answers is aiRetryDelivery.test.ts).
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    expect(fake.sent).toHaveLength(2);
  });

  it("says only the reason where the rules refused it, where the workspace is encrypted, or where the AI is off", async () => {
    expect.hasAssertions();
    const denied = await memorySession([FAILED], memoryVault({ "A.md": DENIED }), CLOUD);
    await runThreadReply(denied.s, t, ASK);
    const encrypted = await memorySession([FAILED], memoryVault({ "A.md": TEXT }), CLOUD);
    (encrypted.s as unknown as { vault: { encrypted: () => boolean } }).vault.encrypted = () => true;
    await runThreadReply(encrypted.s, t, ASK);
    const off = await memorySession([FAILED], memoryVault({ "A.md": TEXT }), CLOUD);
    await off.s.updateSettings((settings) => ({ ...settings, enabled: false }));
    await runThreadReply(off.s, t, ASK);
    expect(shown().map((item) => item.action)).toEqual([null, null, null]);
    expect(shown().map((item) => item.message)).toEqual([t("ai.thread.refused.denied"), t("ai.thread.refused.encrypted"), t("ai.thread.refused.off")]);
  });

  it("says only the reason after a failure the conversation offers no \"Send again\" for", async () => {
    expect.hasAssertions();
    const { s } = await memorySession([TOO_LARGE], memoryVault({ "A.md": TEXT }), CLOUD);
    const outcome = await runThreadReply(s, t, ASK);
    expect(outcome).toMatchObject({ kind: "refused", reason: "failed" });
    expect(s.sendAgainOffered((outcome as { conversationId: string }).conversationId)).toBe(false);
    expect(shown()).toEqual([{ message: t("ai.thread.refused.failed"), action: null }]);
  });
});

describe("the toast of a failed selection's action", () => {
  const range = () => {
    const from = TEXT.indexOf("hello there");
    return { path: "A.md", from, to: from + "hello there".length, text: "hello there", doc: TEXT };
  };

  it("adds \"Send again\" in the conversation where the run failed; a refusal by the rules says only why", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": TEXT });
    const { s } = await memorySession([FAILED], v, CLOUD);
    (s as unknown as { vault: { propose: () => Promise<void> } }).vault.propose = async () => {};
    const outcome = await runSuggestAction(s, t, { action: "rewrite", range: range() });
    expect(outcome).toMatchObject({ kind: "refused", reason: "failed" });
    expect(shown()).toEqual([{ message: "The AI could not make a suggestion. You can send it again in the AI conversation.", action: "Open" }]);
    toast.clearAll();
    const kept = memoryVault({ "A.md": DENIED });
    const refused = await memorySession([FAILED], kept, CLOUD);
    (refused.s as unknown as { vault: { propose: () => Promise<void> } }).vault.propose = async () => {};
    await runSuggestAction(refused.s, t, { action: "rewrite", range: { ...range(), doc: DENIED, from: DENIED.indexOf("hello there"), to: DENIED.indexOf("hello there") + 11 } });
    expect(shown()).toEqual([{ message: t("ai.selection.refused.denied"), action: null }]);
  });
});
