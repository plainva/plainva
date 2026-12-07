import { test, expect, type BrowserContext, type Page } from "./clockedTest";
import { installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { seedExampleNote, waitForVaultDirectory } from "./exampleVault";

/**
 * The conversation as cards on the phone (plan KI-Gespräch, package 1; mockup KI_Gespraech_2026-12-07, section 6), in
 * the production bundle: the user's message and the answer are cards with a head, the answer's actions are icons of at
 * least 40 px with Copy first, and Copy at the answer, at a code block and under a table each put their own text on the
 * clipboard and show a check. The desktop's twin: apps/desktop/e2e/aiTurnCards.spec.ts (Chromium and WebKit).
 *
 * The model stands in at Capacitor's seam as a server under the phone's own address (as `ai-usage.spec.ts` does); the
 * clipboard is the page's own, read back through a stand-in for `navigator.clipboard.writeText`.
 */

const MODEL = "granite3.3:8b";
const NOTE = "---\ntype: Note\n---\n# Example\n\nThe launch needs screenshots and a price check.\n";
const ANSWER = "## Status\n\nThe launch stands; screenshots are missing.\n\n```js\nconst launch = \"Friday\";\n```\n\n| Page | Open |\n|---|---:|\n| Start | 2 |\n| Prices | 1 |";
const SERVER = "localhost:8080";

const chunk = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;
/** An answer whose request read 700 of its 1,000 input tokens from the server's cache. */
const says = (text: string) =>
  `${chunk({ choices: [{ delta: { content: text } }] })}${chunk({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 1000, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 700 } } })}data: [DONE]\n\n`;

async function installSeam(context: BrowserContext, script: string[]): Promise<void> {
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
          const text = script.shift();
          send(text === undefined ? [{ type: "failed", code: "network", message: "offline" }] : [{ type: "open", status: 200 }, { type: "data", text }, { type: "done" }]);
          return Promise.resolve("ai");
        },
      };
    },
    { script, model: MODEL, server: SERVER },
  );
}


async function recordClipboard(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const copied: string[] = [];
    (globalThis as unknown as { __copied: string[] }).__copied = copied;
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } });
  });
}
const copied = (page: Page) => page.evaluate(() => (globalThis as unknown as { __copied: string[] }).__copied.at(-1) ?? null);

for (const scheme of ["light", "dark"] as const) {
  test(`the conversation as cards on the phone, ${scheme}: heads, steps, actions of 40 px, Copy at the answer, the code and the table`, async ({ page, context }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: scheme });
    const sql = await installSqlBridge(context);
    await installSeam(context, [says(ANSWER)]);
    await recordClipboard(context);
    await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
    await page.goto("/");
    await waitForVaultDirectory(page);
    await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
    await seedExampleNote(page, NOTE);
    await expect.poll(() => sql.count("plainva-index", "files WHERE path = 'Example.md'"), { timeout: 20_000 }).toBe(1);
    try {
      await page.getByTestId("tab-areas").click();
      await page.getByTestId("areas-ai").click();
      const conversation = page.getByTestId("ai-conversation");
      await conversation.getByTestId("ai-input").fill("What is open for the launch?");
      await conversation.getByTestId("ai-send").click();
      const card = conversation.getByTestId("ai-answer-card").last();
      await expect(card.getByText("The launch stands; screenshots are missing.")).toBeVisible({ timeout: 20_000 });
      await expect(conversation.getByTestId("ai-user-card").locator(".pv-ai-cardhead")).toContainText("You");
      await expect(card.locator(".pv-ai-cardhead")).toContainText("Plainva AI");

      // Every action of the card is a target of at least 40 px.
      for (const action of await card.getByTestId("ai-run-actions").locator("button").all()) {
        const box = (await action.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(40);
        expect(box.height).toBeGreaterThanOrEqual(40);
      }
      for (const id of ["ai-code-copy", "ai-table-copy"]) {
        const box = (await card.getByTestId(id).boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(40);
      }
      if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath(`ai-cards-phone-${scheme}.png`), animations: "disabled" });

      await card.getByTestId("ai-copy").click();
      expect(await copied(page)).toBe(ANSWER);
      await expect(card.getByTestId("ai-copy")).toHaveAttribute("aria-label", "Copied");
      await card.getByTestId("ai-code-copy").click();
      expect(await copied(page)).toBe('const launch = "Friday";');
      await card.getByTestId("ai-table-copy").click();
      expect(await copied(page)).toBe("| Page | Open |\n|---|---:|\n| Start | 2 |\n| Prices | 1 |");
      await expect(card.getByTestId("ai-table").locator(".pv-ai-tablefoot")).toContainText("2 rows");
    } finally {
      sql.close();
    }
  });
}
