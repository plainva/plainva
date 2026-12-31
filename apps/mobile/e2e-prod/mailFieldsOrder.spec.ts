import { test, expect, type Page } from "./clockedTest";
import { fixtureStorage, installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { installMailFixture } from "../scripts/screenshot-services.mjs";
import { waitForVaultDirectory } from "./exampleVault";
import { FIELD_CASES } from "../../desktop/e2e/fixtures/mailFieldCases";
import { fieldModelRead, fieldWordsRead, type FieldWordRead } from "../../desktop/e2e/fixtures/fieldJudge";
import { personOrder, wordReadRightToLeft } from "../../desktop/e2e/fixtures/personReading";

/**
 * A mail's text outside its HTML part on the phone, in its production build, on mails of the locally routed Graph
 * fixture (plan Umsetzung 0.9.x, B7; review B7-14, rules 4 and 5) — the same cases (`mailFieldCases.ts`) and the same
 * judge (`fieldJudge.ts`, reading as `personReading.ts`) as the desktop's gate (`apps/desktop/e2e/mailFieldsOrder.spec.ts`):
 *   (a) the list rows and the reader show each field as the mail has it, as on `main`;
 *   (c) the assistant measures a field in a block of its own (`fieldsInEngine.ts`, the one shared code of both shells,
 *       shown against the desktop's screen there); here every word a person reads in order in that model of the field
 *       is one the phone shows where a person can see it — the whole subject in the sheet of its actions, one touch
 *       away — and reads in the same order;
 *   (5) 300 recipients and a subject of 450 words leave the message in reach.
 */

type Judged = { mail: string; field: string; word: string; screen: FieldWordRead; model: FieldWordRead; reader: boolean };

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

test("every word the assistant can read of a mail's head and plain text stands so on the phone's screen, as the mail has it", async ({ page }) => {
  test.setTimeout(600_000);
  const sql = await bootArchive(page);
  try {
    // The judge in the page: self-contained functions, handed over as their source.
    await page.addScriptTag({
      content: `var __name = (f) => f; window.__personReading = { personOrder: ${personOrder.toString()}, wordReadRightToLeft: ${wordReadRightToLeft.toString()} }; window.__fieldWordsRead = ${fieldWordsRead.toString()}; window.__fieldModelRead = ${fieldModelRead.toString()};`,
    });
    const words = (raw: string) => raw.replace(/\p{Cf}/gu, "").split(/[\s<>]+/).map((w) => w.replace(/^[,;]+|[,;:.!]+$/g, "")).filter(Boolean);
    const judged: Judged[] = [];
    const shownOtherwise: string[] = [];
    const outOfReach: string[] = [];
    const runsPast: string[] = [];
    for (const [n, mail] of FIELD_CASES.entries()) {
      const judge = async (field: string, selector: string, nth: number, raw: string, lines: boolean, reader: boolean) => {
        const out = await page.evaluate(
          ({ selector, nth, raw, lines, list, reader }) => {
            const element = document.querySelectorAll(selector)[nth];
            if (!element) throw new Error(`no ${selector} #${nth} on screen`);
            const w = window as unknown as { __fieldWordsRead: typeof fieldWordsRead; __fieldModelRead: typeof fieldModelRead };
            // A list row may cut its line (`fieldWordsRead`, `mayShorten`); the reader shows a field whole.
            return { text: element.textContent ?? "", screen: w.__fieldWordsRead(element, list, !reader), model: w.__fieldModelRead(element, raw, lines, list) };
          },
          { selector, nth, raw, lines, list: words(raw), reader },
        );
        out.screen.forEach((screen, k) => judged.push({ mail: mail.id, field, word: screen.word, screen, model: out.model[k]!, reader }));
        return out.text;
      };
      if ((await judge("list subject", "button.m-mailrow .m-mailrow-subject", n, mail.subject, false, false)) !== mail.subject) shownOtherwise.push(`${mail.id} · list subject`);
      await judge("list sender", "button.m-mailrow .m-mailrow-from", n, mail.from.name, false, false);
      await page.locator("button.m-mailrow").nth(n).click();
      await expect(page.getByTestId("mail-text")).toBeVisible({ timeout: 15000 });
      await expect(page.locator(".m-maillist .m-linestack")).toHaveCount(FIELD_CASES.length, { timeout: 15000 });
      if (!(await judge("sender", ".m-mailmeta-from", 0, mail.from.name, false, true)).includes(mail.from.name)) shownOtherwise.push(`${mail.id} · sender`);
      const to = mail.to.map((person) => person.name).join(" ");
      const shownTo = await judge("recipients", ".m-mailmeta-to", 0, to, false, true);
      if (!mail.to.every((person) => shownTo.includes(person.name))) shownOtherwise.push(`${mail.id} · recipients`);
      if (!(await judge("file name", ".m-maillist .m-linestack", n, mail.file, false, true)).startsWith(mail.file)) shownOtherwise.push(`${mail.id} · file name`);
      if ((await judge("plain text", "[data-testid='mail-text']", 0, mail.text, true, true)) !== mail.text) shownOtherwise.push(`${mail.id} · plain text`);
      // (5) The message in reach, however long the head.
      const inView = await page.getByTestId("mail-text").evaluate((el) => {
        el.scrollIntoView({ block: "nearest" });
        const box = el.getBoundingClientRect();
        return box.height > 0 && box.top < window.innerHeight && box.bottom > 0;
      });
      if (!inView) outOfReach.push(mail.id);
      // (review B7-15, N-1) A name stands whole within the screen's width, wrapped as on the desktop: none runs past
      // the right edge, so none needs a sideways scroll to be read.
      const past = await page.evaluate((n) => {
        const names = [...document.querySelectorAll(".m-mailmeta p"), document.querySelectorAll(".m-maillist .m-linestack")[n]];
        return names.filter((el): el is Element => !!el && (el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > window.innerWidth + 1)).map((el) => el.className);
      }, n);
      for (const name of past) runsPast.push(`${mail.id} · ${name}`);
      // The whole subject: the title bar cuts it, the sheet of the message's actions shows it, one touch away.
      await page.getByTestId("mail-message-menu").click();
      if ((await judge("subject", ".m-sheet-title", 0, mail.subject, false, true)) !== mail.subject) shownOtherwise.push(`${mail.id} · subject`);
      await page.locator(".m-sheet-backdrop").click({ position: { x: 8, y: 8 } });
      await expect(page.locator(".m-sheet-title")).toHaveCount(0);
      await page.getByRole("button", { name: /^Back$/ }).first().click();
      await expect(page.locator("button.m-mailrow")).toHaveCount(FIELD_CASES.length, { timeout: 15000 });
    }
    // A word a person reads in order in the measurement's model of the field may be read by the assistant: the phone
    // shows it where a person can see it (in the reader; the list cuts its lines, the message shows them whole) and
    // reads it in the same order.
    const otherwise = judged
      .filter((j) => j.model.inOrder && (!j.screen.inOrder || (j.reader && !j.screen.visible)))
      .map((j) => `${j.mail} · ${j.field}: "${j.word}" — model ${j.model.screen.join(" / ")}, screen ${j.screen.screen.join(" / ") || "nothing"}${j.screen.visible ? "" : " (not all in view)"}`);
    test.info().annotations.push({ type: "judged", description: `${judged.length} words in ${FIELD_CASES.length} mails, ${FIELD_CASES.filter((m) => m.steered).length} of them from the wrong side` });
    expect({ shownOtherwise, otherwise, outOfReach, runsPast }).toEqual({ shownOtherwise: [], otherwise: [], outOfReach: [], runsPast: [] });
  } finally {
    await sql.close();
  }
});
