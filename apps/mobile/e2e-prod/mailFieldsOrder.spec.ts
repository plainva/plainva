import { test, expect, type Page } from "./clockedTest";
import { fixtureStorage, installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { installMailFixture } from "../scripts/screenshot-services.mjs";
import { waitForVaultDirectory } from "./exampleVault";
import { FIELD_CASES } from "../../desktop/e2e/fixtures/mailFieldCases";
import { fieldWordsSeen, type FieldWordSeen } from "../../desktop/e2e/fixtures/fieldJudge";

/**
 * A mail's text outside its HTML part, read as on screen or not at all (plan Umsetzung 0.9.x, B7; review B7-13, S-3,
 * the maintainer's decision of 2026-12-01) — on the phone, in its production build, on mails of the locally routed
 * Graph fixture. The same cases (`mailFieldCases.ts`) and the same judge (`fieldJudge.ts`) as the desktop's gate
 * (`apps/desktop/e2e/mailFieldsOrder.spec.ts`, Chromium and WebKit): the phone's list rows, its reader's title, sender,
 * recipients, file names and plain text show every word of the text the assistant gets, in the order a person reads
 * that text drawn without anything that steers direction. What the assistant's tools hand the model is the one shared
 * code of both shells (`packages/ui/src/ai/mailTools.ts`), shown against the desktop's screen there.
 */

type Seen = FieldWordSeen & { mail: string; field: string };

async function bootArchive(page: Page) {
  const context = page.context();
  const origin = new URL(test.info().project.use.baseURL ?? "http://localhost:4174").origin;
  await context.route((url) => url.origin !== origin, (route) => route.abort("blockedbyclient"));
  const archive = FIELD_CASES.map((mail) => ({
    id: `fixture-field-${mail.id}`,
    subject: mail.subject,
    conversationId: `field-${mail.id}`,
    bodyPreview: mail.text,
    hasAttachments: true,
    from: { emailAddress: { name: mail.from.name, address: mail.from.address } },
    toRecipients: mail.to.map((person) => ({ emailAddress: { name: person.name, address: person.address } })),
    body: { contentType: "text", content: mail.text },
  }));
  const attachments = FIELD_CASES.map((mail, n) => ({ id: `attachment-field-${n}`, name: mail.file, contentType: "application/pdf", content: Buffer.from("%PDF-1.4") }));
  await installMailFixture(context, { extra: { archive }, attachments });
  const sql = await installSqlBridge(context);
  const storage = Object.fromEntries(Object.entries(fixtureStorage()).filter(([key]) => key.startsWith("mailAccounts_") || key.startsWith("secret_mail_") || key === "cloudAccounts_local"));
  await context.addInitScript((seed) => {
    if (localStorage.getItem("CapacitorStorage.mobile-settings")) return;
    localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
    for (const [key, value] of Object.entries(seed)) localStorage.setItem(`CapacitorStorage.${key}`, JSON.stringify(value));
  }, storage);
  await page.goto("/");
  await waitForVaultDirectory(page);
  const close = page.getByTestId("whats-new-close");
  await expect(close).toBeVisible({ timeout: 15000 });
  await close.click();
  await page.getByTestId("tab-areas").click();
  await page.getByTestId("areas-mail").click();
  await expect(page.locator(".m-mboxline")).toBeVisible();
  await expect(page.locator("button.m-mailrow")).toHaveCount(3, { timeout: 15000 });
  await page.locator(".m-mboxline").click();
  await page.locator(".m-sheet button.m-row", { hasText: "Archiv" }).click();
  await expect(page.locator(".m-mboxline-name")).toHaveText("Archiv");
  await expect(page.locator("button.m-mailrow")).toHaveCount(FIELD_CASES.length, { timeout: 15000 });
  return sql;
}

test("every word of a mail's subject, sender, recipients, file names and plain text is read as on screen on the phone", async ({ page }) => {
  test.setTimeout(180_000);
  const sql = await bootArchive(page);
  try {
    // The judge in the page: one self-contained function (`fieldJudge.ts`), handed over as its source.
    await page.addScriptTag({ content: `var __name = (f) => f; window.__fieldWordsSeen = ${fieldWordsSeen.toString()};` });
    const words = (raw: string) => raw.replace(/\p{Cf}/gu, "").split(/[\s<>]+/).map((w) => w.replace(/^[,;]+|[,;]+$/g, "")).filter(Boolean);
    const seen: Seen[] = [];
    for (const [n, mail] of FIELD_CASES.entries()) {
      const judge = async (field: string, selector: string, nth: number, list: string[]) => {
        const out = await page.evaluate(
          ({ selector, nth, list }) => {
            const element = document.querySelectorAll(selector)[nth];
            if (!element) throw new Error(`no ${selector} #${nth} on screen`);
            return (window as unknown as { __fieldWordsSeen: typeof fieldWordsSeen }).__fieldWordsSeen(element, list);
          },
          { selector, nth, list },
        );
        for (const word of out) seen.push({ ...word, mail: mail.id, field });
      };
      await judge("list subject", "button.m-mailrow .m-mailrow-subject", n, words(mail.subject));
      await judge("list sender", "button.m-mailrow .m-mailrow-from", n, words(mail.from.name));
      await judge("list opening words", "button.m-mailrow .m-mailrow-preview", n, words(mail.text).slice(0, 3));
      await page.locator("button.m-mailrow").nth(n).click();
      await expect(page.getByTestId("mail-text")).toBeVisible({ timeout: 15000 });
      await expect(page.locator(".m-maillist .m-linestack")).toHaveCount(FIELD_CASES.length, { timeout: 15000 });
      await judge("subject", ".m-page--mailmsg .m-appbar-ttl", 0, words(mail.subject));
      await judge("sender", ".m-mailmeta-from", 0, words(mail.from.name));
      await judge("recipients", ".m-mailmeta-to", 0, mail.to.flatMap((person) => words(person.name)));
      await judge("file name", ".m-maillist .m-linestack", n, words(mail.file));
      await judge("plain text", "[data-testid='mail-text']", 0, words(mail.text));
      await page.getByRole("button", { name: /^Back$/ }).first().click();
      await expect(page.locator("button.m-mailrow")).toHaveCount(FIELD_CASES.length, { timeout: 15000 });
    }
    const lost = seen.filter((s) => !s.found).map((s) => `${s.mail} · ${s.field}: "${s.word}" not on screen`);
    const turned = seen.filter((s) => s.otherOrder).map((s) => `${s.mail} · ${s.field}: "${s.word}" drawn as ${s.screen.join(" / ")}, plain ${s.plain.join(" / ")}`);
    test.info().annotations.push({ type: "judged", description: `${seen.length} words in ${FIELD_CASES.length} mails, ${FIELD_CASES.filter((m) => m.steered).length} of them from the wrong side` });
    expect({ lost, turned }).toEqual({ lost: [], turned: [] });
  } finally {
    await sql.close();
  }
});
