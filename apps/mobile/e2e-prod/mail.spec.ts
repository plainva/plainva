import { test, expect, type BrowserContext, type Page } from "./clockedTest";
import { fixtureStorage, installSqlBridge } from "../scripts/screenshot-fixture.mjs";
import { installMailFixture } from "../scripts/screenshot-services.mjs";
import { leaveApp, readVaultFile, returnToApp, waitForVaultDirectory, type MobileTestGlobals, openSettings } from "./exampleVault";

/**
 * Mail on the phone, against the locally routed Graph fixture (plan Befunde
 * 06.10., Teil M). No request leaves localhost.
 *
 *  - M1: a link in a message. The phone had no handling at all — what a tap
 *    did was up to the WebView. Now a tap opens through the app's opener and a
 *    hold shows where the link leads first.
 *  - M2/M3: remote images. "Always load" has a switch on the phone now, and it
 *    does not reach into the junk folder.
 *  - M4: the search (TestFlight 02.10., "the search field in the mails does
 *    not seem to work").
 *  - Sending: the notice that keeps "Undo" ready while a message waits. It
 *    stayed after every sent mail, over the tab bar, until it was closed by
 *    hand.
 */

const SAFE_TARGET = "https://nordlicht.example/kunden/rechnungen/2026-10";
const SAFE_LINK = "https://nam12.safelinks.protection.outlook.com/?url=" + encodeURIComponent(SAFE_TARGET) + "&data=05%7C02&reserved=0";
const PLAIN_LINK = "https://nordlicht.example/kunden/rechnungen/2026-10?ref=mail";

const EXTRA = {
  archive: [
    {
      id: "fixture-links",
      subject: "Ihre Rechnung für Oktober",
      conversationId: "invoice",
      bodyPreview: "Ihre Rechnung liegt bereit.",
      body: {
        contentType: "html",
        content:
          "<p>Ihre Rechnung liegt bereit.</p>" +
          `<p><a id="plain" href="${PLAIN_LINK}">Rechnung ansehen</a></p>` +
          `<p><a id="safe" href="${SAFE_LINK}">Rechnung im Portal</a></p>` +
          '<p><a id="odd" href="https://nordlicht-rechnung.example/login">https://nordlicht.example/rechnung</a></p>' +
          '<p><a id="mail" href="mailto:buchhaltung@nordlicht.example?subject=Frage">Buchhaltung</a></p>' +
          '<img src="https://bilder.nordlicht.example/logo.png" width="40" height="40">',
      },
    },
    {
      id: "fixture-text-links",
      subject: "Nur Text",
      conversationId: "text",
      bodyPreview: "Die Rechnung: https://nordlicht.example/r?id=1.",
      body: { contentType: "text", content: "Hallo,\n\ndie Rechnung: https://nordlicht.example/r?id=1.\n<b>kein Markup</b>\n" },
    },
  ],
  junkemail: [
    {
      id: "fixture-spam",
      subject: "Sie haben gewonnen",
      conversationId: "spam",
      bodyPreview: "Klicken Sie hier.",
      isRead: false,
      body: {
        contentType: "html",
        content:
          "<p>Klicken Sie hier, um Ihren Gewinn abzuholen.</p>" +
          '<img src="https://spam-tracker.example/a.gif"><img src="https://spam-tracker.example/b.gif"><img src="https://spam-tracker.example/c.gif">',
      },
    },
  ],
};

type TestWindow = Window & { __opened?: string[] };

type MailboxSeed = Record<string, unknown> & { id: string };

/**
 * The app with one Microsoft mailbox, signed in on this device, in English.
 * `mailboxes` lets a test change the list that mailbox is stored in — its own
 * shape, or a second mailbox beside it.
 */
async function bootMail(context: BrowserContext, page: Page, mailboxes?: (list: MailboxSeed[]) => MailboxSeed[], fixture: Record<string, unknown> = {}) {
  const origin = new URL(test.info().project.use.baseURL ?? "http://localhost:4174").origin;
  await context.route((url) => url.origin !== origin, (route) => route.abort("blockedbyclient"));
  const mail = await installMailFixture(context, { extra: EXTRA, ...fixture });
  const sql = await installSqlBridge(context);
  // The mailbox, its account record and its sign-in — the fixture's own
  // shapes, so this spec cannot drift from what the screenshot tool boots.
  const storage: Record<string, unknown> = Object.fromEntries(
    Object.entries(fixtureStorage()).filter(([key]) => key.startsWith("mailAccounts_") || key.startsWith("secret_mail_") || key === "cloudAccounts_local"),
  );
  if (mailboxes) {
    for (const [key, value] of Object.entries(storage)) {
      const list = value as MailboxSeed[];
      if (key.startsWith("mailAccounts_") && list.some((m) => m.id === "mail-fixture-1")) storage[key] = mailboxes(list);
    }
  }
  await context.addInitScript((seed) => {
    // What the app's opener ends in for a web address (`Browser.open` in the
    // web shell): recorded instead of followed.
    const w = window as Window & { __opened?: string[] };
    w.__opened = [];
    window.open = ((url?: string | URL) => {
      w.__opened!.push(String(url));
      return null;
    }) as typeof window.open;
    // Seeded ONCE: a reload has to find what the test changed.
    if (localStorage.getItem("CapacitorStorage.mobile-settings")) return;
    localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language: "en", motion: "off" }));
    for (const [key, value] of Object.entries(seed)) localStorage.setItem(`CapacitorStorage.${key}`, JSON.stringify(value));
  }, storage);
  await page.goto("/");
  await waitForVaultDirectory(page);
  await expect(page.locator("#root > *").first()).toBeVisible();
  const close = page.getByTestId("whats-new-close");
  await expect(close).toBeVisible({ timeout: 15000 });
  await close.click();
  await openMailArea(page);
  await expect(page.locator("button.m-mailrow")).toHaveCount(3, { timeout: 15000 });
  return { mail, sql };
}

/** Mail is an area outside the bar here: it opens on top of the notes tab. */
async function openMailArea(page: Page) {
  await page.getByTestId("tab-areas").click();
  await page.getByTestId("areas-mail").click();
  await expect(page.locator(".m-mboxline")).toBeVisible();
}

async function openFolder(page: Page, label: string) {
  await page.locator(".m-mboxline").click();
  await page.locator(".m-sheet button.m-row", { hasText: label }).click();
  await expect(page.locator(".m-mboxline-name")).toHaveText(label);
}

const back = (page: Page) => page.getByRole("button", { name: /^Back$/ }).first().click();
const srcdoc = (page: Page) => page.locator("iframe.m-mailframe").getAttribute("srcdoc");
const opened = (page: Page) => page.evaluate(() => (window as TestWindow).__opened ?? []);

/** Where an element of the message frame is on screen. The parent may read the
 *  frame's document: same origin, and the frame runs no scripts. */
async function pointInFrame(page: Page, selector: string) {
  const frame = page.locator("iframe.m-mailframe");
  await expect.poll(() => frame.evaluate((el: HTMLIFrameElement, sel) => !!el.contentDocument?.querySelector(sel), selector)).toBe(true);
  const box = (await frame.boundingBox())!;
  const rect = await frame.evaluate((el: HTMLIFrameElement, sel) => {
    const r = el.contentDocument!.querySelector(sel)!.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, selector);
  return { x: box.x + rect.x, y: box.y + rect.y };
}

/** A finger held on a point for longer than the app's hold, then lifted. */
async function hold(page: Page, at: { x: number; y: number }) {
  const cdp = await page.context().newCDPSession(page);
  const point = { x: Math.round(at.x), y: Math.round(at.y), id: 1 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await page.waitForTimeout(750);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("the list reads its mailbox again when mail may have come, not on every change of the vault (plan mail-abruf)", async ({ page, context }) => {
  const { mail } = await bootMail(context, page);
  await expect.poll(() => mail.lists).toBeGreaterThan(0);
  const lists = mail.lists;
  // A sync run, an index update, a saved note: each one read the whole
  // mailbox again before. They say nothing about it.
  await page.evaluate(() => {
    for (let i = 0; i < 3; i++) window.dispatchEvent(new CustomEvent("m-vault-changed"));
  });
  await page.waitForTimeout(1500);
  expect(mail.lists).toBe(lists);
  await expect(page.locator("button.m-mailrow")).toHaveCount(3);
  // The app coming back to the front is the moment mail can have come unseen.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("m-mail-due")));
  await expect.poll(() => mail.lists).toBe(lists + 1);
});

test("a link in a mail: a tap opens it through the app, a hold shows where it leads", async ({ page, context, browserName }, testInfo) => {
  test.skip(browserName !== "chromium", "touch is driven through the Chrome DevTools protocol");
  const { sql } = await bootMail(context, page);
  try {
    await openFolder(page, "Archiv");
    await page.locator("button.m-mailrow", { hasText: "Ihre Rechnung" }).click();
    await expect(page.locator("iframe.m-mailframe")).toBeVisible();

    // A tap opens the link — through the app's opener, not by navigating the
    // frame or the WebView.
    const plain = await pointInFrame(page, "#plain");
    await page.touchscreen.tap(plain.x, plain.y);
    await expect.poll(() => opened(page)).toEqual([PLAIN_LINK]);
    await expect(page.locator("iframe.m-mailframe")).toBeVisible();
    await expect(page.getByTestId("mail-link-sheet")).toHaveCount(0);

    // A hold shows the target first: the full address, its host singled out,
    // and the two things one may want from it.
    await hold(page, plain);
    const sheet = page.getByTestId("mail-link-sheet");
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId("link-target-url")).toHaveText(PLAIN_LINK);
    await expect(sheet.getByTestId("link-target-host")).toHaveText("nordlicht.example");
    await expect(page.getByTestId("mail-link-open")).toHaveText("Open in browser");
    await expect(page.getByTestId("mail-link-copy")).toHaveText("Copy address");
    await page.screenshot({ path: testInfo.outputPath("mail-link-sheet.png") });
    // The hold did NOT open the link.
    expect(await opened(page)).toEqual([PLAIN_LINK]);

    // "Open in browser" goes the same way as the tap.
    await page.getByTestId("mail-link-open").click();
    await expect(sheet).toHaveCount(0);
    await expect.poll(() => opened(page)).toEqual([PLAIN_LINK, PLAIN_LINK]);

    // A Safe Link shows its real target and says so; what opens is the Safe Link.
    await hold(page, await pointInFrame(page, "#safe"));
    await expect(sheet.getByTestId("link-target-url")).toHaveText(SAFE_TARGET);
    await expect(sheet.getByTestId("link-target-safelinks")).toHaveText("via Microsoft Safe Links");
    await expect(sheet).not.toHaveAttribute("data-warn", "");
    await page.getByTestId("mail-link-open").click();
    await expect.poll(() => opened(page)).toEqual([PLAIN_LINK, PLAIN_LINK, SAFE_LINK]);

    // The visible text names another host than the link leads to.
    await hold(page, await pointInFrame(page, "#odd"));
    await expect(sheet).toHaveAttribute("data-warn", "");
    await expect(sheet.getByTestId("link-target-host")).toHaveText("nordlicht-rechnung.example");
    await expect(sheet.getByTestId("link-target-mismatch")).toHaveText("the text names a different address");
    await page.screenshot({ path: testInfo.outputPath("mail-link-sheet-warning.png") });
    // Closing the sheet opens nothing.
    await page.locator(".m-sheet-backdrop").click({ position: { x: 5, y: 5 } });
    await expect(sheet).toHaveCount(0);
    expect(await opened(page)).toHaveLength(3);

    // A mail address opens the composer, addressed — not the browser.
    const mailto = await pointInFrame(page, "#mail");
    await page.touchscreen.tap(mailto.x, mailto.y);
    await expect(page.getByRole("textbox", { name: "To" })).toHaveValue("buchhaltung@nordlicht.example");
    await expect(page.getByRole("textbox", { name: "Subject" })).toHaveValue("Frage");
    expect(await opened(page)).toHaveLength(3);
  } finally {
    await sql.close();
  }
});

/**
 * Whether Send is offered follows the account (finding 2026-10-08).
 *
 * The composer asked nothing. That was right for a Microsoft mailbox, which
 * sends through Graph and carries no SMTP host — and wrong for a mailbox that
 * was connected for reading only: Send was offered, the screen closed, and the
 * refusal came seconds later with the text gone. Both shells read the one
 * shared decision now; here it is shown by switching the sender in one draft.
 */
test("the composer offers Send by the sender: a Microsoft mailbox sends, one that only reads says what is missing", async ({ page, context }, testInfo) => {
  const { sql } = await bootMail(context, page, ([microsoft]) => [
    // As connecting stores it: a kind and an address, no IMAP or SMTP host.
    { ...microsoft, host: "", port: 0, smtpHost: undefined, smtpPort: undefined },
    // Connected for reading only — a valid setup that cannot send.
    { id: "mail-fixture-readonly", label: "lesen@example.org", host: "imap.example.org", port: 993, user: "lesen@example.org" },
  ]);
  try {
    await page.getByRole("button", { name: "New message" }).click();
    await expect(page.getByRole("textbox", { name: "To" })).toBeVisible();
    // The bar's icon and the button under the body: two ways to send.
    const send = page.getByRole("button", { name: "Send", exact: true });
    const hint = page.getByTestId("compose-send-hint");
    await expect(send).toHaveCount(2);
    await expect(send.first()).toBeEnabled();
    await expect(send.last()).toBeEnabled();
    await expect(hint).toHaveCount(0);

    // The other sender: nothing to send through, and the screen says so.
    await page.getByRole("button", { name: /^From / }).click();
    await page.getByRole("button", { name: /^lesen@example\.org/ }).click();
    await expect(send.first()).toBeDisabled();
    await expect(send.last()).toBeDisabled();
    await expect(hint).toHaveText("Add an SMTP host to the account to send directly.");
    // Filing the draft needs no way to send.
    await expect(page.getByRole("button", { name: "Save draft" })).toBeEnabled();
    await send.last().scrollIntoViewIfNeeded();
    await page.screenshot({ path: testInfo.outputPath("compose-cannot-send.png") });

    // And back: the decision follows the sender, not the screen.
    await page.getByRole("button", { name: /^From / }).click();
    await page.getByRole("button", { name: /^anna@example\.org/ }).click();
    await expect(send.first()).toBeEnabled();
    await expect(send.last()).toBeEnabled();
    await expect(hint).toHaveCount(0);
  } finally {
    await sql.close();
  }
});

test("a plain-text mail has links, and they behave like the others", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "touch is driven through the Chrome DevTools protocol");
  const { sql } = await bootMail(context, page);
  try {
    await openFolder(page, "Archiv");
    await page.locator("button.m-mailrow", { hasText: "Nur Text" }).click();
    const text = page.getByTestId("mail-text");
    await expect(text).toBeVisible();
    // The text is unchanged, character for character, and never read as HTML.
    expect(await text.evaluate((el) => el.textContent)).toBe("Hallo,\n\ndie Rechnung: https://nordlicht.example/r?id=1.\n<b>kein Markup</b>\n");
    await expect(text.locator("b")).toHaveCount(0);
    const link = text.locator("a.pv-maillink");
    await expect(link).toHaveText("https://nordlicht.example/r?id=1");

    await link.tap();
    await expect.poll(() => opened(page)).toEqual(["https://nordlicht.example/r?id=1"]);
    // The app is still on the message.
    await expect(text).toBeVisible();

    const box = (await link.boundingBox())!;
    await hold(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
    await expect(page.getByTestId("mail-link-sheet").getByTestId("link-target-host")).toHaveText("nordlicht.example");
    expect(await opened(page)).toHaveLength(1);
  } finally {
    await sql.close();
  }
});

test("remote images: the phone has the switch, and it does not reach into the junk folder", async ({ page, context }, testInfo) => {
  const { sql } = await bootMail(context, page);
  try {
    // Off by default: the ordinary message offers its pictures once.
    await openFolder(page, "Archiv");
    await page.locator("button.m-mailrow", { hasText: "Ihre Rechnung" }).click();
    await expect.poll(() => srcdoc(page)).toContain("Ihre Rechnung liegt bereit");
    expect(await srcdoc(page)).not.toContain("bilder.nordlicht.example");
    await expect(page.getByTestId("mail-show-images")).toHaveText("Show images");
    await expect(page.getByTestId("mail-blocked-junk")).toHaveCount(0);
    await back(page);
    await back(page);

    // The switch — it was missing on the phone; the value could only arrive
    // through the settings sync.
    await openSettings(page);
    await page.getByTestId("settings-area-mail").click();
    const row = page.getByTestId("mail-remote-images");
    await expect(row).toContainText("Always load remote images");
    const toggle = row.getByRole("switch", { name: "Always load remote images" });
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    // The spam exception stays visible in short (settings plan 2026-10-29, 3.5).
    await expect(page.getByTestId("mail-remote-images-note")).toContainText("Does not apply to spam");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await page.screenshot({ path: testInfo.outputPath("mail-remote-images-switch.png") });
    // It is the per-vault setting the desktop writes too.
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("CapacitorStorage.mobile-vault-local") ?? "{}").mailRemoteImages)).toBe(true);
    await back(page);
    await back(page);

    // Now the ordinary message loads its pictures on its own ...
    await openMailArea(page);
    await expect(page.locator(".m-mboxline-name")).toHaveText("Archiv");
    await page.locator("button.m-mailrow", { hasText: "Ihre Rechnung" }).click();
    await expect.poll(() => srcdoc(page)).toContain("bilder.nordlicht.example");
    await expect(page.getByTestId("mail-show-images")).toHaveCount(0);
    await back(page);

    // ... and the junk folder does not: the same setting, nothing loaded, and
    // the hint says why.
    await openFolder(page, "Junk-E-Mail");
    await page.locator("button.m-mailrow", { hasText: "Sie haben gewonnen" }).click();
    await expect.poll(() => srcdoc(page)).toContain("Klicken Sie hier");
    expect(await srcdoc(page)).not.toContain("spam-tracker.example");
    await expect(page.getByTestId("mail-blocked-junk")).toHaveText(
      "In the spam folder Plainva loads no remote images, even if they are otherwise always loaded. 3 blocked.",
    );
    await expect(page.getByTestId("mail-show-images")).toHaveText("Show for this message");
    await page.screenshot({ path: testInfo.outputPath("mail-junk-images.png") });

    // The release holds for this view ...
    await page.getByTestId("mail-show-images").click();
    await expect.poll(() => srcdoc(page)).toContain("spam-tracker.example");
    await expect(page.getByTestId("mail-show-images")).toHaveCount(0);
    // ... and only for this one: opened again, the pictures are blocked again.
    await back(page);
    await page.locator("button.m-mailrow", { hasText: "Sie haben gewonnen" }).click();
    await expect.poll(() => srcdoc(page)).toContain("Klicken Sie hier");
    expect(await srcdoc(page)).not.toContain("spam-tracker.example");
    await expect(page.getByTestId("mail-blocked-junk")).toBeVisible();
  } finally {
    await sql.close();
  }
});

test("a sent mail: the notice with Undo ends with its window, and nothing stays over the bar", async ({ page, context }, testInfo) => {
  test.setTimeout(90_000);
  const { mail, sql } = await bootMail(context, page);
  try {
    const toasts = page.locator(".pv-toast");
    const notice = toasts.filter({ hasText: /Sending in \d+ s/ });
    const confirmation = toasts.filter({ hasText: "Message sent." });
    const recipients = (index: number) => mail.sent[index].message.toRecipients.map((r: { emailAddress: { address: string } }) => r.emailAddress.address);
    /** From the folder: open the message, answer it, send. Ends on the message, the composer closed. */
    const replyAndSend = async () => {
      await page.locator("button.m-mailrow", { hasText: "Newsletter September" }).click();
      await page.getByRole("button", { name: /^Reply$/ }).click();
      await expect(page.getByRole("textbox", { name: "To" })).toHaveValue("Ben Beispiel <ben@example.org>");
      await page.getByRole("button", { name: /^Send$/ }).first().click();
      await expect(page.getByRole("textbox", { name: "To" })).toHaveCount(0);
    };

    // 1. The window runs out. While the message waits, the notice is the way
    //    back; nothing has been asked of the mailbox yet.
    await replyAndSend();
    await expect(notice).toBeVisible();
    await expect(notice.locator(".pv-toast-action")).toHaveText("Undo");
    expect(mail.sent).toEqual([]);
    if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath("mail-send-waiting.png") });

    await expect.poll(() => mail.sent.length, { timeout: 20_000 }).toBe(1);
    expect(mail.sent[0].message.subject).toBe("Re: Newsletter September");
    expect(recipients(0)).toEqual(["ben@example.org"]);
    // THE DEFECT: the notice is persistent, and the queue that raised it never
    // took it down — "Sending in 8 s · Undo" stayed after the message was out.
    await expect(notice).toHaveCount(0);
    await expect(confirmation).toBeVisible();
    if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath("mail-send-sent.png") });
    // What is said in passing fades on its own: nothing is left over the bar.
    await expect(toasts).toHaveCount(0, { timeout: 15_000 });
    await back(page);
    await expect(page.locator("button.m-mailrow")).toHaveCount(3);

    // 2. Leaving the app ends the window too. The message is sent at once
    //    rather than dropped — and the notice is not waiting for whoever comes
    //    back, counting down to something that has already happened.
    await replyAndSend();
    await expect(notice).toBeVisible();
    await leaveApp(page);
    await expect.poll(() => mail.sent.length, { timeout: 5_000 }).toBe(2);
    expect(recipients(1)).toEqual(["ben@example.org"]);
    await expect(notice).toHaveCount(0);
    await returnToApp(page);
    await expect(notice).toHaveCount(0);
  } finally {
    await sql.close();
  }
});

test("mail search: the hits stay through a background reload and through opening one", async ({ page, context }) => {
  const { mail, sql } = await bootMail(context, page);
  try {
    const rows = page.locator("button.m-mailrow");
    await page.getByTestId("mail-search-toggle").click();
    const field = page.getByTestId("mail-search");
    await field.fill("Newsletter");
    await field.press("Enter");

    // The server was asked about the open folder, and its answer is on screen.
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Newsletter September");
    expect(mail.searches).toEqual([{ folder: "inbox", term: "newsletter" }]);

    // THE DEFECT (TestFlight 02.10.): anything that reads the folder again in
    // the background — then every change of the vault, now the return of the
    // app (`m-mail-due`, plan `mail-abruf`) — reloads it. The hits lived in
    // the folder's own list, so the folder came back over them while the field
    // still showed the question.
    const lists = mail.lists;
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("m-mail-due")));
    await expect.poll(() => mail.lists).toBeGreaterThan(lists);
    await page.waitForTimeout(500);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Newsletter September");

    // Opening a hit and coming back keeps the search — the list is rebuilt
    // after the reader closes, and used to come back as the plain folder.
    await rows.first().click();
    await expect(page.locator(".m-mailtext")).toContainText("Unsere Nachrichten aus dem September");
    await back(page);
    await expect(page.getByTestId("mail-search")).toHaveValue("Newsletter");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Newsletter September");
    // ...and it was asked again, because the message just read may have changed.
    await expect.poll(() => mail.searches.length).toBe(2);
    await expect(rows).toHaveCount(1);

    // A search without a hit says so — it is not an empty folder.
    await page.getByTestId("mail-search").fill("gibtesnicht");
    await page.getByTestId("mail-search").press("Enter");
    await expect(page.getByText("No matches in this folder.")).toBeVisible();
    await expect(rows).toHaveCount(0);

    // Emptying the field ends the search: the folder is back, without a request.
    const before = mail.lists;
    await page.getByTestId("mail-search").fill("");
    await expect(rows).toHaveCount(3);
    expect(mail.lists).toBe(before);
  } finally {
    await sql.close();
  }
});

/**
 * The folder's list belongs to the folder it was asked about (finding
 * 2026-10-11, the desktop's "All inboxes"; the phone had the same gap in its
 * list). A list that answered late came in under the folder chosen after it,
 * and its rows carry no folder of their own: a tap or a swipe acted in the
 * next folder on numbers that name other messages there.
 */
test("a folder whose list is still on its way when another is chosen does not land under it", async ({ page, context }) => {
  const delays: Record<string, number> = {};
  const { mail, sql } = await bootMail(context, page, undefined, { listDelay: delays });
  try {
    const rows = page.locator("button.m-mailrow");
    await openFolder(page, "Archiv");
    await expect(rows).toHaveCount(2);
    // The inbox takes its time now: chosen, and left again once it is asked for.
    delays.inbox = 6000;
    const asked = mail.listed.length;
    const inboxAsked = page.waitForRequest((r) => /\/me\/mailFolders\/inbox\/messages\?/.test(r.url()) && !r.url().includes("flagStatus"), { timeout: 20000 });
    // The list decides once the folder's count has come too, right after the list.
    const inboxDone = page.waitForResponse((r) => r.url().includes("/me/mailFolders/inbox?") && r.url().includes("unreadItemCount"), { timeout: 30000 });
    await openFolder(page, "Posteingang");
    await inboxAsked;
    // Back in Archiv, watched from the tap on: Archiv has been read before and
    // is never called empty on the way back …
    await page.evaluate(() => {
      const w = window as Window & { __saidEmpty?: boolean };
      w.__saidEmpty = false;
      new MutationObserver(() => {
        if (document.body.textContent?.includes("No messages in this folder")) w.__saidEmpty = true;
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await openFolder(page, "Archiv");
    await expect(rows).toHaveCount(2);
    expect(mail.listed.slice(asked).includes("inbox"), "the inbox was still on its way").toBe(false);
    // … and from here on, nothing of the inbox stands under it.
    await page.evaluate(() => {
      const w = window as Window & { __wrongRows?: boolean };
      w.__wrongRows = false;
      new MutationObserver(() => {
        if ([...document.querySelectorAll("button.m-mailrow")].some((row) => row.textContent?.includes("Projektübersicht"))) w.__wrongRows = true;
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    // The inbox's list comes …
    await inboxDone;
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))));
    // … and nothing of it stood under Archiv, which was never called empty.
    expect(await page.evaluate(() => (window as Window & { __wrongRows?: boolean }).__wrongRows)).toBe(false);
    expect(await page.evaluate(() => (window as Window & { __saidEmpty?: boolean }).__saidEmpty)).toBe(false);
    await expect(rows).toHaveCount(2);
    await expect(page.locator(".m-mboxline-name")).toHaveText("Archiv");
  } finally {
    await sql.close();
  }
});

test("the folder that is shown, chosen again, keeps its list", async ({ page, context }) => {
  // It used to empty the list and read nothing again: "No messages in this
  // folder" over a folder with mail in it, until something else reloaded it.
  const { sql } = await bootMail(context, page);
  try {
    const rows = page.locator("button.m-mailrow");
    await openFolder(page, "Posteingang");
    await page.waitForTimeout(500);
    await expect(rows).toHaveCount(3);
    await expect(page.getByText("No messages in this folder")).toHaveCount(0);
  } finally {
    await sql.close();
  }
});

test("a folder whose list is on its way is not called empty", async ({ page, context }) => {
  // "No messages in this folder" is a claim about a list that has been read.
  const delays: Record<string, number> = {};
  const { sql } = await bootMail(context, page, undefined, { listDelay: delays });
  try {
    delays.archive = 2500;
    await page.evaluate(() => {
      const w = window as Window & { __saidEmpty?: boolean };
      w.__saidEmpty = false;
      new MutationObserver(() => {
        if (document.body.textContent?.includes("No messages in this folder")) w.__saidEmpty = true;
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    await openFolder(page, "Archiv");
    await expect(page.locator("button.m-mailrow")).toHaveCount(2, { timeout: 10000 });
    expect(await page.evaluate(() => (window as Window & { __saidEmpty?: boolean }).__saidEmpty)).toBe(false);
  } finally {
    await sql.close();
  }
});

test("a folder with no messages says so — again after another folder", async ({ page, context }) => {
  // "No messages in this folder" waits for the list of the folder that is
  // shown; once that list is in, it must come, every time.
  const { sql } = await bootMail(context, page);
  try {
    const rows = page.locator("button.m-mailrow");
    const empty = page.getByText("No messages in this folder");
    await openFolder(page, "Entwürfe");
    await expect(empty).toBeVisible();
    await openFolder(page, "Archiv");
    await expect(rows).toHaveCount(2);
    await expect(empty).toHaveCount(0);
    await openFolder(page, "Entwürfe");
    await expect(empty).toBeVisible();
  } finally {
    await sql.close();
  }
});

/**
 * "+ .eml" on a message filed before (open-items plan 3.77): the raw copy goes
 * into the note that is there, once. Both shells call one rule for it now
 * (`addEmlToMailNote`); the desktop added it to a new note only.
 */
test("+ .eml gives a note filed before its raw copy, once", async ({ page, context }) => {
  test.setTimeout(90_000);
  const { mail, sql } = await bootMail(context, page);
  try {
    await openFolder(page, "Archiv");
    const row = page.locator("button.m-mailrow", { hasText: "Nur Text" });
    await row.click();
    await expect(page.getByTestId("mail-text")).toBeVisible();
    const filed = (ending: string) =>
      page.evaluate(async (end) => {
        try {
          const listing = await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readdir({ path: "vault/Mail", directory: "DATA" });
          return listing.files.map((file) => file.name).filter((name) => name.endsWith(end)).sort();
        } catch {
          return [];
        }
      }, ending);

    // Filed without the raw copy first.
    await page.getByRole("button", { name: /^Save as note$/ }).click();
    await expect.poll(() => filed(".md"), { timeout: 15_000 }).toHaveLength(1);
    const [note] = await filed(".md");
    await expect(page.locator(".cm-content")).toBeVisible({ timeout: 15_000 });
    await back(page);
    await expect(page.getByTestId("mail-text")).toBeVisible();

    // "+ .eml" now: the note is there, and gets the raw copy.
    await page.getByTestId("mail-message-menu").click();
    await page.getByRole("button", { name: "+ .eml" }).click();
    await expect.poll(() => filed(".eml"), { timeout: 15_000 }).toHaveLength(1);
    const [eml] = await filed(".eml");
    await expect.poll(() => readVaultFile(page, `Mail/${note}`)).toContain(`[[Mail/${eml}]]`);
    await expect(page.locator(".pv-toast").filter({ hasText: "Raw copy added" })).toHaveCount(1);
    expect(mail.raws).toEqual(["fixture-text-links"]);

    // Once: a second "+ .eml" fetches nothing and adds nothing.
    await back(page);
    await expect(page.getByTestId("mail-text")).toBeVisible();
    await page.getByTestId("mail-message-menu").click();
    await page.getByRole("button", { name: "+ .eml" }).click();
    await expect(page.locator(".pv-toast").filter({ hasText: "A note for this email already exists" })).toHaveCount(1, { timeout: 15_000 });
    expect(await filed(".eml")).toEqual([eml]);
    expect(mail.raws).toEqual(["fixture-text-links"]);
    expect((await readVaultFile(page, `Mail/${note}`)).split(`[[Mail/${eml}]]`)).toHaveLength(2);
  } finally {
    await sql.close();
  }
});

// Findings X3 and X9 (review 2026-11-10). X3: in the dark design every HTML
// mail was a white sheet, also one that sets no colours of its own and reads
// in the theme's colours like a plain-text mail. X9: Mail, opened from
// "Areas", left "Home" lit in the bar.
test("X9: Mail opened from Areas lights Areas in the bar, not Home", async ({ page, context }) => {
  const { sql } = await bootMail(context, page);
  try {
    await expect(page.getByTestId("tab-areas")).toHaveClass(/is-active/);
    await expect(page.locator(".m-tabbar .m-tab.is-active")).toHaveCount(1);
  } finally {
    sql.close();
  }
});

test.describe("on a 12-hour device", () => {
  test.use({ deviceHourCycle: "h12" });
  test("X4: the reader's head writes its clock time in the device's cycle, without seconds", async ({ page, context }) => {
    const { sql } = await bootMail(context, page);
    try {
      await openFolder(page, "Archiv");
      await page.locator("button.m-mailrow", { hasText: "Ihre Rechnung" }).click();
      // en-US here: it said "9/13/2026, 11:00:00 AM".
      await expect(page.locator(".m-mailmeta-date")).toHaveText(/^\d{1,2}\/\d{1,2}\/\d{4}, \d{1,2}:\d{2}\s?[AP]M$/);
    } finally {
      sql.close();
    }
  });
});

test("X3: in the dark design a mail without colours of its own reads on the dark canvas", async ({ page, context }, testInfo) => {
  const { sql } = await bootMail(context, page);
  try {
    // The dark design chosen in the app's settings: the app sets the theme on
    // its own, and a test that only flips the attribute is overruled by it.
    await page.evaluate(() => {
      const key = "CapacitorStorage.mobile-settings";
      localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? "{}"), themeMode: "dark", themeName: "petrol" }));
    });
    await page.reload();
    await expect(page.locator(".m-tabbar")).toBeVisible({ timeout: 20_000 });
    await openMailArea(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await openFolder(page, "Archiv");
    await page.locator("button.m-mailrow", { hasText: "Ihre Rechnung" }).click();
    const frame = page.locator("iframe.m-mailframe");
    await expect(frame).toBeVisible();
    const colours = () => frame.evaluate((el: HTMLIFrameElement) => {
      const body = el.contentDocument?.body;
      const root = getComputedStyle(document.documentElement);
      return {
        body: body ? getComputedStyle(body).backgroundColor : "",
        text: body ? getComputedStyle(body).color : "",
        theme: root.getPropertyValue("--bg-primary").trim(),
      };
    });
    // The frame's body takes the theme's background: not white.
    await expect.poll(async () => (await colours()).body).not.toBe("rgb(255, 255, 255)");
    const dark = await colours();
    const luminance = (rgb: string) => {
      const [r, g, b] = (rgb.match(/\d+/g) ?? ["255", "255", "255"]).map(Number);
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    expect(luminance(dark.body), "a dark canvas").toBeLessThan(80);
    expect(luminance(dark.text), "light text on it").toBeGreaterThan(150);
    if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath("mail-dark-canvas.png") });

  } finally {
    sql.close();
  }
});

/**
 * What the mailbox line does wrong in rank, as sentences (empty when right): the
 * account gives way wholly before the folder's name shortens, and an account too
 * narrow to read is not drawn at all — no stub like "a." beside a shortened name.
 */
async function mailboxLineRanks(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const wrong: string[] = [];
    const name = document.querySelector<HTMLElement>(".m-mboxline-name");
    const acct = document.querySelector<HTMLElement>(".m-mboxline-acct");
    const text = document.querySelector<HTMLElement>(".m-mboxline-acct-text");
    if (!name || !acct || !text) return ["no mailbox line"];
    const shown = getComputedStyle(text).visibility !== "hidden" && acct.getBoundingClientRect().width > 0;
    const nameShort = name.scrollWidth > name.clientWidth + 1;
    if (nameShort && shown) wrong.push(`the name is shortened (${name.textContent}) while the account still shows (${acct.getBoundingClientRect().width}px)`);
    if (shown && acct.scrollWidth > acct.clientWidth + 1 && acct.getBoundingClientRect().width < 3.5 * parseFloat(getComputedStyle(acct).fontSize)) wrong.push(`a stub of the account is drawn (${acct.getBoundingClientRect().width}px)`);
    return wrong;
  });
}

test("Conversations live in the View sheet: a switch, the bar keeps filters and search without a gap, and the choice survives a reload", async ({ page, context }, testInfo) => {
  // The switch left the mailbox line for a sheet of its own (maintainer,
  // 2026-12-08, form C): a button in the bar, a sheet from below with a switch.
  await bootMail(context, page);
  await expect(page.getByTestId("mail-threads-toggle")).toHaveCount(0);

  // The mailbox line carries the mailbox, the filters and search — evenly, at every phone width.
  for (const width of [320, 360, 390, 412]) {
    await page.setViewportSize({ width, height: 800 });
    const boxes = await page.locator(".m-mailbar > button").evaluateAll((buttons) =>
      buttons.map((b) => { const r = b.getBoundingClientRect(); return { left: r.left, right: r.right, id: b.getAttribute("data-testid") ?? b.className }; }),
    );
    expect(boxes.map((b) => b.id), `at ${width}px`).toEqual(["m-mboxline", "mail-filter-unread", "mail-filter-attachments", "mail-filter-flagged", "mail-search-toggle"]);
    const gaps = boxes.slice(2).map((b, i) => Math.round(b.left - boxes[i + 1].right));
    expect(new Set(gaps).size, `even gaps between the icons at ${width}px: ${gaps.join(", ")}`).toBe(1);
    const bar = (await page.locator(".m-mailbar").boundingBox())!;
    expect(boxes[boxes.length - 1].right, `nothing leaves the bar at ${width}px`).toBeLessThanOrEqual(bar.x + bar.width + 1);
    // Nothing of the mailbox line runs over the filters: its name gives way, its count stays whole and inside.
    const line = boxes[0];
    const inside = await page.locator(".m-mboxline > *").evaluateAll((parts) =>
      parts.filter((p) => p.getBoundingClientRect().width > 0).map((p) => ({ cls: p.getAttribute("class") ?? p.tagName, right: p.getBoundingClientRect().right })),
    );
    for (const part of inside) expect(part.right, `${part.cls} at ${width}px`).toBeLessThanOrEqual(line.right + 0.5);
    const badge = page.locator(".m-mboxline-badge");
    if (await badge.count()) expect((await badge.boundingBox())!.width, `the count stays whole at ${width}px`).toBeGreaterThanOrEqual(16);
    await expect.poll(() => mailboxLineRanks(page), { message: `the account gives way wholly before the name at ${width}px` }).toEqual([]);
  }

  // A folder without a count, and the line with a fifth button (Snoozed): 48 px less for the mailbox, measured as the same line narrower by one button.
  await openFolder(page, "Archiv");
  for (const width of [320, 360, 412, 272, 312, 364]) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => mailboxLineRanks(page), { message: `Archiv at ${width}px` }).toEqual([]);
  }
  await page.locator(".m-mboxline").click();
  await page.locator(".m-sheet button.m-row", { hasText: "Posteingang" }).click();
  await page.setViewportSize({ width: 412, height: 800 });

  // The folder sheet, opened from the keyboard, gives the focus back to the line that opened it.
  await page.locator(".m-mboxline").focus();
  await page.keyboard.press("Enter");
  await page.locator(".m-sheet-backdrop").click({ position: { x: 8, y: 8 } });
  await expect(page.locator(".m-mboxline")).toBeFocused();

  const button = page.getByTestId("mail-view-menu");
  await expect(button).toHaveAttribute("aria-label", "View");
  await expect(button).not.toHaveAttribute("aria-pressed", /.*/);
  await button.click();
  const sheet = page.getByRole("dialog", { name: "View" });
  await expect(sheet).toBeVisible();
  await expect(sheet.locator(".m-sheet-title")).toHaveText("View");
  const toggle = sheet.getByRole("switch", { name: "Conversations" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  // A switch takes effect at once: the list behind the open sheet is grouped already.
  await expect(page.getByTestId("mail-thread-row")).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath("mail-view-sheet.png") });
  await page.locator(".m-sheet-backdrop").click({ position: { x: 8, y: 8 } });
  await expect(sheet).toHaveCount(0);
  // Opened by a tap, closing hands no focus back (a tap leaves none a person follows); opened from the keyboard, it does.
  await expect(button).not.toBeFocused();
  await button.focus(); await page.keyboard.press("Enter");
  await expect(sheet).toBeVisible();
  await page.locator(".m-sheet-backdrop").click({ position: { x: 8, y: 8 } });
  await expect(sheet).toHaveCount(0);
  await expect(button).toBeFocused();
  // No standing colour on the button while Conversations are on.
  await expect(button).not.toHaveAttribute("aria-pressed", /.*/);
  await page.screenshot({ path: testInfo.outputPath("mail-view-closed.png") });

  // Remembered where it always was (the vault's `mailThreads`): on after a reload.
  await page.reload();
  await waitForVaultDirectory(page);
  await openMailArea(page);
  await expect(page.getByTestId("mail-thread-row")).toHaveCount(1);
  await page.getByTestId("mail-view-menu").click();
  await expect(page.getByRole("switch", { name: "Conversations" })).toHaveAttribute("aria-checked", "true");
});
