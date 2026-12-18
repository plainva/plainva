import { test, expect, type BrowserContext, type Page } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { readVaultFile, seedExampleNote, vaultFolderNames, waitForVaultDirectory } from "./exampleVault";

/**
 * "Send again" of a thread's turn answers in the thread, on the phone (plan ki-erneut-senden-in-den-faden, decision
 * "A, in den Faden"), in the production bundle: the first answer to "@AI" in the comments sheet fails, "Send again"
 * in the AI area answers, and the reply stands in the same thread — once — while the card says so. The desktop's twin:
 * apps/desktop/e2e/comments.spec.ts ("Send again" of a thread's answer …).
 *
 * The model stands in at Capacitor's seam as a server under the phone's own address (as `ai-cards.spec.ts` does): its
 * first answer fails at the network, its second answers.
 */

const MODEL = "granite3.3:8b";
const SERVER = "localhost:8080";
const NOTE = "---\ntype: Note\n---\n# Example\n\nThe contract renews itself.\n";
const ANSWER = "It renews every year.";
const chunk = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
const says = (text: string) => `${chunk({ choices: [{ delta: { content: text } }] })}${chunk({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 100, completion_tokens: 10 } })}data: [DONE]\n\n`;

async function installSeam(context: BrowserContext, script: (string | null)[]): Promise<void> {
  await context.addInitScript(
    ({ script, model, server }) => {
      localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
      if (!localStorage.getItem("CapacitorStorage.ai")) {
        localStorage.setItem(
          "CapacitorStorage.ai",
          JSON.stringify({
            enabled: true,
            providers: [],
            custom: [{ id: "custom-1", label: server, baseUrl: `http://${server}/v1`, api: "openai-chat", local: true }],
            profiles: { balanced: { providerId: "custom-1", model }, local: { providerId: "custom-1", model } },
          }),
        );
      }
      (globalThis as unknown as { __aiRequests: number }).__aiRequests = 0;
      const promise = (name: string) => ({ name, rtype: "promise" });
      (globalThis as unknown as { Capacitor: unknown }).Capacitor = {
        PluginHeaders: [{ name: "AiNet", methods: [...["cancel", "setKey", "hasKey", "deleteKey", "addEndpoint", "removeEndpoint", "setLocalOnly"].map(promise), { name: "request", rtype: "callback" }] }],
        async nativePromise(_plugin: string, method: string) {
          if (method === "hasKey") return { present: false };
          return {};
        },
        nativeCallback(_plugin: string, _method: string, options: { method: string }, callback: (chunk: unknown) => void) {
          const send = (chunks: unknown[]) => queueMicrotask(() => chunks.forEach((piece) => callback(piece)));
          if (options.method === "GET") {
            send([{ type: "open", status: 200 }, { type: "data", text: JSON.stringify({ data: [{ id: model }] }) }, { type: "done" }]);
            return Promise.resolve("ai");
          }
          (globalThis as unknown as { __aiRequests: number }).__aiRequests += 1;
          const text = script.shift();
          send(!text ? [{ type: "failed", code: "network", message: "offline" }] : [{ type: "open", status: 200 }, { type: "data", text }, { type: "done" }]);
          return Promise.resolve("ai");
        },
      };
    },
    { script, model: MODEL, server: SERVER },
  );
}

/** Into the seeded note; the file list can also contain folders. */
async function openFirstNote(page: Page) {
  const menu = page.getByTestId("note-menu");
  for (let step = 0; step < 3 && !(await menu.isVisible()); step += 1) {
    const row = page.locator(".m-swipe-front").first();
    await expect(row).toBeVisible({ timeout: 20000 });
    await row.click();
    await page.waitForTimeout(800);
  }
  await expect(menu).toBeVisible({ timeout: 20000 });
}

async function openComments(page: Page) {
  await page.getByTestId("note-menu").click();
  await page.getByRole("button", { name: /^Comments$/ }).click();
  const sheet = page.locator(".pv-sheet");
  await expect(sheet).toBeVisible({ timeout: 10000 });
  return sheet;
}

test("\"Send again\" of a thread's answer posts it into the thread on the phone, and the card says so", async ({ page, context }) => {
  test.setTimeout(120_000);
  const sql = await installSqlBridge(context);
  await installSeam(context, [null, says(ANSWER)]);
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.goto("/");
  await waitForVaultDirectory(page);
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  await seedExampleNote(page, NOTE);
  await expect.poll(() => sql.count("plainva-index", "files WHERE path = 'Example.md'"), { timeout: 20_000 }).toBe(1);
  try {
    await openFirstNote(page);
    let sheet = await openComments(page);
    await sheet.locator(".pv-comment-compose textarea").fill("@AI does it renew?");
    await sheet.locator(".pv-comment-compose button", { hasText: /^Send$/ }).click();
    const name = page.getByPlaceholder(/^Your name$/);
    await expect(name).toBeVisible();
    await name.fill("Marco");
    await page.getByRole("button", { name: /^OK$/ }).click();
    await expect(sheet.locator(".pv-comment-card__body", { hasText: "@AI does it renew?" })).toBeVisible({ timeout: 10000 });
    // The first answer failed: the sheet says why, and nothing stands in the thread.
    // The toast says that the conversation can send it again (plan ki-erneut-senden-in-den-faden).
    await expect(page.getByText(/^The AI could not answer\. You can send it again in the AI conversation\.$/)).toBeVisible({ timeout: 20000 });
    await expect(sheet.locator(".pv-comment-card__body", { hasText: ANSWER })).toHaveCount(0);
    await page.locator(".m-sheet-backdrop").click({ position: { x: 10, y: 10 } });
    await expect(page.locator(".m-sheet-backdrop")).toHaveCount(0);

    // "Send again" in the AI area, at the failed turn: out of the note to the bar first.
    const areas = page.getByTestId("tab-areas");
    for (let step = 0; step < 3 && !(await areas.isVisible()); step += 1) await page.getByRole("button", { name: /^Back$/ }).first().click();
    await areas.click();
    await page.getByTestId("areas-ai").click();
    const conversation = page.getByTestId("ai-conversation");
    await conversation.getByTestId("ai-notice-send-again").click();
    await expect(conversation.getByTestId("ai-answer-card").filter({ hasText: ANSWER })).toBeVisible({ timeout: 20_000 });
    await expect(conversation.getByTestId("ai-delivery")).toHaveText("Also posted to the comment thread.");
    expect(await page.evaluate(() => (globalThis as unknown as { __aiRequests: number }).__aiRequests)).toBe(2);

    // The reply stands in the thread, once.
    // Back to the note: the list shows it as its row.
    const menu = page.getByTestId("note-menu");
    for (let step = 0; step < 3 && !(await menu.isVisible()); step += 1) {
      const back = page.getByRole("button", { name: /^Back$/ }).first();
      const row = page.getByRole("button", { name: /^Example\b/ }).last();
      if (await row.isVisible()) await row.click();
      else if (await back.isVisible()) await back.click();
      await page.waitForTimeout(800);
    }
    await openFirstNote(page);
    sheet = await openComments(page);
    await expect(sheet.locator(".pv-comment-card__body", { hasText: ANSWER })).toHaveCount(1, { timeout: 10000 });

    // Once in this device's own file too, under the question (review ki-erneut-senden-in-den-faden-1), as on the desktop.
    const own = (await vaultFolderNames(page, ".plainva/sync")).filter((name) => /^comments\.[^.]+\.json$/.test(name));
    expect(own).toHaveLength(1);
    const bundle = JSON.parse(await readVaultFile(page, `.plainva/sync/${own[0]}`)) as { comments: Record<string, { commentId: string; parentCommentId: string | null; body: string }> };
    const remarks = Object.values(bundle.comments);
    const question = remarks.find((remark) => remark.body === "@AI does it renew?");
    expect(remarks.filter((remark) => remark.body === ANSWER).map((remark) => remark.parentCommentId)).toEqual([question?.commentId]);
  } finally {
    sql.close();
  }
});
