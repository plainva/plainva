import { test, expect, type Page } from "./clockedTest";
import { waitForVaultDirectory, type MobileTestGlobals } from "./exampleVault";
import { selectAllModifier } from "./selectAll";

/**
 * Over a selection nothing of Plainva floats on the phone (GitHub issue 118,
 * Fassung A, confirmed 06.12. for the note screen as it is; mockup
 * docs/planning/mockups/Auswahl_Leisten_Telefon_2026-12-02.html in the
 * maintainer's workspace). The system's own selection menu stands above a
 * selection, the last lines below it; a floating bar had nowhere to go that
 * hit neither. While editing, the docked editing toolbar carries the formats
 * (code, highlight, link format and the AI join it while something is
 * selected); while reading, the reader's actions dock at the bottom in the
 * place and shape of the tab capsule, over the note's column, wrapping onto a
 * second row, and the pencil steps aside until the selection is gone. The
 * note keeps the bar's room free below its last line, so no selection is
 * ever under the bar (review of 07.12., H1, H2, M1, M2).
 *
 * This replaces the placement tests of the floating bars (below the selection,
 * clear of the handles, of the system's menu and of the docked toolbar; the
 * review cases G1–G4 of 02./03.12.): there is no floating bar left to place.
 */
const LINES = Array.from({ length: 40 }, (_, i) => `Zeile${i} hat ein Wort${i} hier.`);
const NOTE = "# Lage\n\n| Ware | Preis |\n| --- | --- |\n| Brotlaib | 3 |\n\n" + LINES.join("\n\n") + "\n\n![[Anhang]]\n\nSchlusswort steht ganz unten.\n";
const EMBED = "Eingebettet am Ende der Notiz.\n";
const AI = { enabled: true, providers: ["anthropic"], profiles: { balanced: { providerId: "anthropic", model: "m-1" } } };

type Rect = { x: number; y: number; width: number; height: number };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

async function open(page: Page, o: { size?: { width: number; height: number }; language?: string; ai?: boolean; file?: { path: string; data: string } } = {}) {
  await page.addLocatorHandler(page.getByTestId("whats-new-sheet"), async () => page.getByTestId("whats-new-close").click());
  await page.addInitScript(([language, ai]) => {
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { copied.push(text); }, readText: async () => copied.at(-1) ?? "" } });
    globalThis.localStorage.setItem("CapacitorStorage.mobile-settings", JSON.stringify({ onboarded: true, language, motion: "off" }));
    if (ai) globalThis.localStorage.setItem("CapacitorStorage.ai", JSON.stringify(ai));
  }, [o.language ?? "en", o.ai ? AI : null] as const);
  if (o.size) await page.setViewportSize(o.size);
  await page.goto("/");
  await waitForVaultDirectory(page);
  const file = o.file ?? { path: "vault/Lage.md", data: NOTE };
  await page.evaluate(async ([file, embed]) => {
    const fs = (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem;
    await fs.writeFile({ path: file.path, data: file.data, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
    await fs.writeFile({ path: "vault/Anhang.md", data: embed, directory: "DATA" as never, encoding: "utf8" as never, recursive: true });
  }, [file, EMBED] as const);
  await page.reload();
  await expect(page.locator("#root > *").first()).toBeVisible({ timeout: 20_000 });
  const title = file.path.replace(/^vault\//, "").replace(/\.md$/, "");
  await page.getByRole("button", { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}`) }).first().click();
  await expect(page.locator(".m-editor .cm-content")).toBeVisible({ timeout: 20_000 });
}

/** Selects from the start of `from` to the end of `to` in the editor, as the platform would after a long press. */
function selectOnce(page: Page, from: string, to: string, press = false) {
  return page.locator(".m-editor .cm-content").evaluate((el, [from, to, press]) => {
    const find = (text: string) => {
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode, at = node.textContent?.indexOf(text) ?? -1;
        if (at >= 0 && !/\d/.test(node.textContent![at + text.length] ?? "")) return { node, at };
      }
      throw new Error(`no "${text}"`);
    };
    const a = find(from), b = find(to);
    if (press) a.node.parentElement!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
    else (el as HTMLElement).focus({ preventScroll: true });
    const range = document.createRange();
    range.setStart(a.node, a.at);
    range.setEnd(b.node, b.at + to.length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    if (press) a.node.parentElement!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" }));
  }, [from, to, press] as const);
}

/**
 * Selects as above and waits for the bar it raises. Right after a note opens,
 * its first frames still place the caret and the focus; a person never
 * selects that early, a test can. So the selection is made again until the
 * bar stands (or fails after ten seconds).
 */
async function selectSpan(page: Page, from: string, to: string, press = false, bar: string | null = "read-selection-bar") {
  if (!bar) return selectOnce(page, from, to, press);
  await expect(async () => {
    await selectOnce(page, from, to, press);
    await expect(page.getByTestId(bar)).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 10_000 });
}

/** The selection's rectangle as it stands now. */
const selectionRect = (page: Page) => page.evaluate(() => {
  const r = window.getSelection()!.getRangeAt(0).getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
});

/** Lifts the selection as a person does: a tap into the text, on a line in view and clear of the bar. */
async function tapAway(page: Page) {
  const at = await page.evaluate(() => {
    const bar = document.querySelector('[data-testid="read-selection-bar"]')?.getBoundingClientRect();
    const limit = bar ? bar.top : innerHeight;
    for (const line of document.querySelectorAll(".m-editor .cm-line")) {
      const r = line.getBoundingClientRect();
      if (/^Zeile\d+ /.test(line.textContent ?? "") && r.top > 60 && r.bottom < limit - 4) return { x: r.left + 4, y: r.top + r.height / 2 };
    }
    return null;
  });
  expect(at, "a line in view to tap").not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
}

/**
 * Nothing of Plainva floats, the bar is fixed at the bottom edge (its distance
 * to the edge as its style says, unmoved by scrolling the note), every button
 * lies inside the bar and the window, and the bar covers no part of the
 * selection.
 */
async function expectDocked(page: Page, bar: ReturnType<Page["getByTestId"]>) {
  await expect(bar).toBeVisible();
  expect(await page.locator(".pv-seltoolbar").count(), "no floating bar").toBe(0);
  const geometry = () => bar.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return {
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      gap: innerHeight - box.bottom,
      expectedGap: parseFloat(getComputedStyle(el).bottom),
      buttonsInside: [...el.querySelectorAll("button")].every((b) => {
        const r = b.getBoundingClientRect();
        return r.width > 0 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5 && r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      }),
    };
  });
  const before = await geometry();
  expect(Math.abs(before.gap - before.expectedGap), "fixed at the bottom edge").toBeLessThanOrEqual(1);
  expect(before.buttonsInside, "every action visible without swiping").toBe(true);
  await expect.poll(async () => overlaps(await selectionRect(page), (await bar.boundingBox())!), { message: "the bar covers no part of the selection" }).toBe(false);
  return before.box;
}

test("reading: short, long-to-the-bottom and cell selections dock, the pencil steps aside and comes back, nothing covers a selection", async ({ page }) => {
  await open(page);
  const bar = page.getByTestId("read-selection-bar");
  const pencil = page.getByTestId("note-edit");
  const pencilShown = () => pencil.evaluate((el) => getComputedStyle(el).visibility !== "hidden");
  await expect(pencil).toBeVisible();

  // A line that would lie under the bar where it stands: the note scrolls it above.
  const under = await page.evaluate(() => {
    for (const line of document.querySelectorAll(".m-editor .cm-line")) {
      const r = line.getBoundingClientRect();
      if (/^Zeile\d+ /.test(line.textContent ?? "") && r.bottom > innerHeight - 70 && r.bottom < innerHeight - 20) return (line.textContent ?? "").split(" ")[3];
    }
    return null;
  });
  expect(under, "a line near the bottom edge").not.toBeNull();
  await selectSpan(page, under!, under!);
  await expectDocked(page, bar);
  await tapAway(page);

  await selectSpan(page, "Wort1", "Wort1");
  const box = await expectDocked(page, bar);
  for (const verb of ["read-selection-copy", "read-selection-all", "read-selection-edit"]) await expect(page.getByTestId(verb)).toBeVisible();
  // Out of sight and out of reach of keyboard and screen reader alike (F1).
  await expect(pencil).toBeHidden();
  // Scrolling the note moves nothing of the bar (fixed, not in the flow).
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop += 120; });
  expect(await bar.boundingBox()).toEqual(box);
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Wort1");

  await tapAway(page);
  await expect(bar).toHaveCount(0);
  await expect.poll(pencilShown).toBe(true);

  // A long selection down to the bottom edge, and one in the very last line.
  await selectSpan(page, "Zeile1", "Zeile8");
  await expectDocked(page, bar);
  await tapAway(page);
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator(".m-editor .cm-line").filter({ hasText: /^Zeile39 / })).toHaveCount(1);
  await selectSpan(page, "Wort39", "Wort39");
  await expectDocked(page, bar);
  await tapAway(page);
  // The very last line of the note: only the room kept free below it lets it rise above the bar.
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator(".m-editor .cm-line").filter({ hasText: /^Schlusswort/ })).toHaveCount(1);
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await selectSpan(page, "Schlusswort", "Schlusswort");
  await expectDocked(page, bar);
  await tapAway(page);
  // An embedded note at the end (drawn content).
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(page.locator(".m-editor .cm-content").getByText("Eingebettet am Ende")).toBeVisible();
  await selectSpan(page, "Eingebettet", "Eingebettet", true);
  await expectDocked(page, bar);
  await page.getByTestId("read-selection-copy").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Eingebettet");
  await tapAway(page);

  // A word in a table cell (drawn content): docked, copy only.
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop = 0; });
  await expect(page.locator(".cm-md-table tbody td").first()).toHaveText("Brotlaib");
  await selectSpan(page, "Brotlaib", "Brotlaib", true);
  await expectDocked(page, bar);
  await expect(page.getByTestId("read-selection-edit")).toHaveCount(0);
});

test("reading with a keyboard: Select all (Ctrl+A, Cmd+A on iOS) in a table cell selects the whole note (F4)", async ({ page, browserName }) => {
  // The editor's "Mod" is Cmd on Apple devices: there Ctrl+A is no command of the editor.
  const mod = selectAllModifier(browserName);
  await open(page);
  const cell = page.locator(".cm-md-table tbody td").first();
  await expect(cell).toHaveText("Brotlaib");
  const b = (await cell.boundingBox())!;
  await page.mouse.dblclick(b.x + 10, b.y + b.height / 2);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Brotlaib");
  await page.keyboard.down(mod);
  await page.waitForTimeout(150);
  await page.keyboard.press("a");
  await page.keyboard.up(mod);
  await expect.poll(() => page.evaluate(() => String(window.getSelection()).length)).toBeGreaterThan(300);
  await expect(page.getByTestId("read-selection-bar")).toBeVisible();
});

test("reading in landscape: a selection in the first line is not under the bar", async ({ page }) => {
  await open(page, { size: { width: 839, height: 412 } });
  await selectSpan(page, "Zeile0", "Zeile0");
  await expectDocked(page, page.getByTestId("read-selection-bar"));
});

test("reading: a source selection the editor no longer holds takes the bar with it (blur, script)", async ({ page }) => {
  await open(page);
  const bar = page.getByTestId("read-selection-bar");
  // The editor loses the focus: its selection is no longer shown, nor the bar.
  await selectSpan(page, "Wort2", "Wort2");
  await expect(bar).toBeVisible();
  await page.locator(".m-editor .cm-content").evaluate((el) => (el as HTMLElement).blur());
  await expect(bar).toHaveCount(0);
  // A script takes the selection away entirely (F3): bar gone, pencil back.
  await selectSpan(page, "Wort4", "Wort4");
  await expect(bar).toBeVisible();
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await expect(bar).toHaveCount(0);
  await expect(page.getByTestId("note-edit")).toBeVisible();
});

/**
 * Form 3 (chosen 07.12.): one row in every language and at every width, each
 * button its symbol with the word below, inside the bar and the window. The
 * slots are equal, as in the mockup ("a, gleich breit", 07.12.): a long word
 * is cut with an ellipsis and takes no room from a short one; no slot is
 * smaller than a touch target (44 px).
 */
async function expectSlots(bar: ReturnType<Page["getByTestId"]>) {
  const seen = await bar.evaluate((el) => {
    const bar = el.getBoundingClientRect();
    return [...el.querySelectorAll("button")].map((b) => {
      const box = b.getBoundingClientRect();
      const icon = b.querySelector("svg")!.getBoundingClientRect();
      const word = b.querySelector("span")!;
      const wordBox = word.getBoundingClientRect();
      return {
        id: b.getAttribute("data-testid"), top: box.top, width: box.width, height: box.height,
        inside: box.left >= bar.left - 0.5 && box.right <= bar.right + 0.5 && box.right <= innerWidth,
        stacked: wordBox.top >= icon.bottom - 0.5,
        word: word.textContent, cut: word.scrollWidth > word.clientWidth + 0.5,
      };
    });
  });
  expect(new Set(seen.map((b) => Math.round(b.top))).size, "one row").toBe(1);
  expect(Math.max(...seen.map((b) => b.width)) - Math.min(...seen.map((b) => b.width)), "every slot the same width").toBeLessThanOrEqual(1);
  for (const b of seen) {
    expect(b.inside, `${b.id} inside the bar and the window`).toBe(true);
    expect(b.stacked, `${b.id}: the word below its symbol`).toBe(true);
    expect(Math.min(b.width, b.height), `${b.id}: a touch target of at least 44 px`).toBeGreaterThanOrEqual(44);
  }
  return seen;
}

for (const width of [320, 360, 375, 390, 412]) {
  for (const language of ["en", "de", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"]) {
    test(`reading at ${width}px in ${language}: one row, every action with its symbol and word in the bar`, async ({ page }, testInfo) => {
      await open(page, { size: { width, height: 800 }, language, ai: true });
      await selectSpan(page, "Wort1", "Wort1");
      const bar = page.getByTestId("read-selection-bar");
      await expectDocked(page, bar);
      await expect(page.getByTestId("read-selection-edit")).toBeVisible();
      await expect(page.getByTestId("read-selection-ai")).toBeVisible();
      const seen = await expectSlots(bar);
      console.log(`DOCK ${width} ${language} ${seen.map((b) => `${b.word}${b.cut ? "…" : ""}`).join(" | ")}`);
      if (["en", "de", "pl", "ja"].includes(language) && process.env.PLAINVA_EVIDENCE) {
        await page.screenshot({ path: testInfo.outputPath(`read-dock-${width}-${language}.png`) });
      }
    });
  }
}

for (const width of [320, 360, 390]) {
  for (const language of ["en", "de", "nl", "pl"]) {
    test(`reading at ${width}px in ${language} without the AI: five equal slots, one row`, async ({ page }) => {
      await open(page, { size: { width, height: 800 }, language });
      await selectSpan(page, "Wort1", "Wort1");
      const bar = page.getByTestId("read-selection-bar");
      await expectDocked(page, bar);
      await expect(page.getByTestId("read-selection-ai")).toHaveCount(0);
      const seen = await expectSlots(bar);
      expect(seen.length, "five actions").toBe(5);
    });
  }
}

/**
 * Every word under a symbol, as approved on 07.12. (short words only where
 * approved, every other word the app's own), and the name each button gives
 * assistive technology: it contains the visible word (review of
 * fix-118-nachzug-2, point 3) — the full word where the short one is part of
 * it, else the short word as the name and the full word as the description.
 */
const WORDS: Record<string, { bar: string; words: [string, string, string, string, string, string]; full: [string, string, string, string, string, string] }> = {
  en: { bar: "Selection actions", words: ["Copy", "All", "Comment", "Edit", "Suggest", "AI"], full: ["Copy", "Select all", "Comment", "Edit", "Suggest", "AI"] },
  de: { bar: "Aktionen zur Auswahl", words: ["Kopieren", "Alles", "Kommentar", "Bearbeiten", "Vorschlag", "KI"], full: ["Kopieren", "Alles auswählen", "Kommentieren", "Bearbeiten", "Vorschlagen", "KI"] },
  fr: { bar: "Actions sur la sélection", words: ["Copier", "Tout", "Commenter", "Modifier", "Proposer", "IA"], full: ["Copier", "Tout sélectionner", "Commenter", "Modifier", "Proposer", "IA"] },
  es: { bar: "Acciones de la selección", words: ["Copiar", "Todo", "Comentar", "Editar", "Sugerir", "IA"], full: ["Copiar", "Seleccionar todo", "Comentar", "Editar", "Sugerir", "IA"] },
  it: { bar: "Azioni sulla selezione", words: ["Copia", "Tutto", "Commenta", "Modifica", "Proponi", "IA"], full: ["Copia", "Seleziona tutto", "Commenta", "Modifica", "Proponi", "IA"] },
  nl: { bar: "Acties voor de selectie", words: ["Kopiëren", "Alles", "Reageren", "Wijzig", "Voorstel", "AI"], full: ["Kopiëren", "Alles selecteren", "Reageren", "Bewerken", "Voorstellen", "AI"] },
  pl: { bar: "Działania na zaznaczeniu", words: ["Kopiuj", "Wszystko", "Komentarz", "Edytuj", "Proponuj", "AI"], full: ["Kopiuj", "Zaznacz wszystko", "Komentowanie", "Edytuj", "Proponuj", "AI"] },
  "pt-BR": { bar: "Ações da seleção", words: ["Copiar", "Tudo", "Comentar", "Editar", "Sugerir", "IA"], full: ["Copiar", "Selecionar tudo", "Comentar", "Editar", "Sugerir", "IA"] },
  ja: { bar: "選択範囲の操作", words: ["コピー", "全選択", "コメント", "編集", "提案", "AI"], full: ["コピー", "すべて選択", "コメント", "編集", "提案", "AI"] },
  "zh-CN": { bar: "选中内容操作", words: ["复制", "全选", "评论", "编辑", "建议", "AI"], full: ["复制", "全选", "评论", "编辑", "建议", "AI"] },
};
const IDS = ["read-selection-copy", "read-selection-all", "read-selection-comment", "read-selection-edit", "read-selection-suggest", "read-selection-ai"];

for (const [language, w] of Object.entries(WORDS)) {
  test(`reading in ${language}: the approved words, a name that contains each, the bar's name`, async ({ page }) => {
    await open(page, { size: { width: 412, height: 800 }, language, ai: true });
    await selectSpan(page, "Wort1", "Wort1");
    const bar = page.getByTestId("read-selection-bar");
    await expect(page.getByRole("toolbar", { name: w.bar })).toBeVisible();
    for (const [i, id] of IDS.entries()) {
      const button = bar.getByTestId(id);
      expect(await button.locator("span").textContent(), `${id}: the word under the symbol`).toBe(w.words[i]);
      const contained = w.full[i].toLocaleLowerCase().includes(w.words[i].toLocaleLowerCase());
      await expect(button, `${id}: the name contains the visible word`).toHaveAccessibleName(contained ? w.full[i] : w.words[i]);
      if (!contained) await expect(button, `${id}: the full word as the description`).toHaveAccessibleDescription(w.full[i]);
    }
    // The words stand in the tab bar's size (12 px on the phone, --text-xs), not the mockup's 10.5 px.
    expect(await bar.locator(".m-selverb > span").first().evaluate((el) => getComputedStyle(el).fontSize)).toBe("12px");
  });
}

test("reading at 320px in German: a word cut short keeps a name that contains it", async ({ page }) => {
  await open(page, { size: { width: 320, height: 800 }, language: "de", ai: true });
  await selectSpan(page, "Wort1", "Wort1");
  const seen = await expectSlots(page.getByTestId("read-selection-bar"));
  for (const id of ["read-selection-edit", "read-selection-comment"]) expect(seen.find((b) => b.id === id)!.cut, `${id} is cut at 320 px`).toBe(true);
  await expect(page.getByTestId("read-selection-edit")).toHaveAccessibleName("Bearbeiten");
  await expect(page.getByTestId("read-selection-comment")).toHaveAccessibleName("Kommentar");
  await expect(page.getByTestId("read-selection-comment")).toHaveAccessibleDescription("Kommentieren");
});

test("reading: a pointer that never says it was let go still lets the note keep the selection above the bar", async ({ page }) => {
  await open(page);
  await lineAtBottom(page, "Wort12", 30);
  // A press the system takes over: pointerdown, then neither pointerup nor pointercancel.
  await page.locator(".m-editor .cm-content").evaluate((el) => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" })));
  await selectSpan(page, "Wort12", "Wort12");
  // Held: the note leaves the end where it is for now (F2) ...
  await page.waitForTimeout(300);
  // ... and once the pointer has been silent long enough, it counts as let go.
  await expectEndAbove(page);
});

/**
 * Each signal that ends a held pointer, measured well before the silence after
 * which it counts as let go anyway (review of fix-118-nachzug-3, point 3): the
 * press is repeated right before, and the note must catch up within 1.5 s.
 */
const RELEASES: Array<{ name: string; pointerType: "touch" | "mouse"; signal: string }> = [
  { name: "pointerup", pointerType: "touch", signal: `document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch", pointerId: 7 }))` },
  { name: "pointercancel", pointerType: "touch", signal: `document.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerType: "touch", pointerId: 7 }))` },
  { name: "touchend with no finger left", pointerType: "touch", signal: `document.dispatchEvent(new Event("touchend", { bubbles: true }))` },
  { name: "touchcancel with no finger left", pointerType: "touch", signal: `document.dispatchEvent(new Event("touchcancel", { bubbles: true }))` },
  { name: "the window losing the focus", pointerType: "touch", signal: `window.dispatchEvent(new Event("blur"))` },
  { name: "the page hidden", pointerType: "touch", signal: `Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange"))` },
  { name: "the mouse moving with no button", pointerType: "mouse", signal: `document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", pointerId: 7, buttons: 0 }))` },
];

/** Puts pointer 7 down on the note (again: the silence starts anew). */
const press = (page: Page, pointerType: "touch" | "mouse" | "pen", pointerId = 7) => page.evaluate(([pointerType, pointerId]) => {
  document.querySelector(".m-editor .cm-content")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: pointerType as string, pointerId: pointerId as number, buttons: 1 }));
}, [pointerType, pointerId] as const);
const scrollTop = (page: Page) => page.locator(".m-editor .cm-scroller").evaluate((el) => el.scrollTop);

for (const release of RELEASES) {
  test(`reading: ${release.name} ends a held pointer before the silence`, async ({ page }) => {
    await open(page);
    await lineAtBottom(page, "Wort12", 30);
    await press(page, release.pointerType);
    await selectSpan(page, "Wort12", "Wort12");
    await press(page, release.pointerType);
    await page.waitForTimeout(300);
    const before = await scrollTop(page);
    await page.evaluate(release.signal);
    await expectEndAbove(page, 1500);
    expect(await scrollTop(page), "the note caught up once the pointer was let go").toBeGreaterThan(before);
  });
}

test("reading: a mouse moving with no button beside a finger, or a second finger lifted, leaves the finger held", async ({ page }) => {
  await open(page);
  await lineAtBottom(page, "Wort12", 30);
  await press(page, "touch", 7);
  await selectSpan(page, "Wort12", "Wort12");
  await press(page, "touch", 7);
  await press(page, "touch", 8);
  await page.waitForTimeout(300);
  const held = await scrollTop(page);
  await page.evaluate(() => {
    // WebKit's compatibility move beside a touch: another pointer, no button.
    document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", pointerId: 1, buttons: 0 }));
    // The second finger lifts; the first is still on the screen.
    document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch", pointerId: 8 }));
    const end = new Event("touchend", { bubbles: true });
    Object.defineProperty(end, "touches", { value: { length: 1 } });
    document.dispatchEvent(end);
  });
  await page.waitForTimeout(1000);
  expect(await scrollTop(page), "the first finger is still down: no scrolling of its own").toBe(held);
  await page.evaluate(() => document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch", pointerId: 7 })));
  await expectEndAbove(page, 1500);
});

test("reading: a mouse let go by the silence is held again when it moves with its button down", async ({ page }) => {
  await open(page);
  await lineAtBottom(page, "Wort12", 30);
  await press(page, "mouse");
  await selectSpan(page, "Wort12", "Wort12");
  // Still past the silence: the note catches up, the mouse counts as let go.
  await expectEndAbove(page);
  // It moves on with the button down: a drag again, the note leaves the scrolling to the engine.
  await page.evaluate(() => document.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerType: "mouse", pointerId: 7, buttons: 1 })));
  await lineAtBottom(page, "Wort14", 30);
  const held = await scrollTop(page);
  await selectSpan(page, "Wort12", "Wort14");
  await page.waitForTimeout(300);
  expect(await scrollTop(page), "held again: no scrolling of its own").toBe(held);
  await page.evaluate(() => document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "mouse", pointerId: 7 })));
  await expectEndAbove(page, 1500);
});

/** Extends the selection's end to the line of `word`. */
const extendEndTo = (page: Page, word: string) => page.evaluate((word) => {
  const walker = document.createTreeWalker(document.querySelector(".m-editor .cm-content")!, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode, at = node.textContent!.indexOf(word);
    if (at >= 0 && !/\d/.test(node.textContent![at + word.length] ?? "")) { window.getSelection()!.extend(node, at + word.length); return; }
  }
  throw new Error(word);
}, word);
/** The word of a line that stands under the bar, on screen, or null. */
const wordUnderBar = (page: Page) => page.evaluate(() => {
  const bar = document.querySelector('[data-testid="read-selection-bar"]')!.getBoundingClientRect();
  const line = [...document.querySelectorAll(".m-editor .cm-line")].find((l) => {
    const r = l.getBoundingClientRect();
    return /^Zeile\d+ /.test(l.textContent ?? "") && r.top > bar.top && r.bottom < innerHeight;
  });
  return line?.textContent?.split(" ")[3] ?? null;
});
const pointer = (page: Page, type: string, pointerType: string, pointerId: number, buttons: number) => page.evaluate(([type, pointerType, pointerId, buttons]) => {
  document.querySelector(".m-editor .cm-content")!.dispatchEvent(new PointerEvent(type as string, { bubbles: true, pointerType: pointerType as string, pointerId: pointerId as number, buttons: buttons as number }));
}, [type, pointerType, pointerId, buttons] as const);

/** A selection whose end stands above the bar, and a mouse let go by the silence. */
async function silencedMouse(page: Page) {
  await open(page);
  await lineAtBottom(page, "Wort12", 30);
  await press(page, "mouse");
  await selectSpan(page, "Wort12", "Wort12");
  await expectEndAbove(page);
}

test("reading: a re-held mouse that then goes still is let go by the silence again (review of nachzug-4, O1)", async ({ page }) => {
  await silencedMouse(page);
  await pointer(page, "pointermove", "mouse", 7, 1);
  const word = await wordUnderBar(page);
  expect(word, "a line under the bar").not.toBeNull();
  await extendEndTo(page, word!);
  // No event at all after the move: within the silence and a little more, the note catches up.
  await expectEndAbove(page, 4500);
});

test("reading: a mouse let go by the silence that moves with no button is not held again (O2)", async ({ page }) => {
  await silencedMouse(page);
  await pointer(page, "pointermove", "mouse", 7, 0);
  const word = await wordUnderBar(page);
  await extendEndTo(page, word!);
  await expectEndAbove(page, 1500);
});

test("reading: a pointer never pressed that moves with a button is not held (O4)", async ({ page }) => {
  await open(page);
  await selectSpan(page, "Wort3", "Wort3");
  await pointer(page, "pointermove", "mouse", 9, 1);
  const word = await wordUnderBar(page);
  expect(word, "a line under the bar").not.toBeNull();
  await extendEndTo(page, word!);
  await expectEndAbove(page, 1500);
});

test("reading: a pen whose lift was missed is let go when it hovers", async ({ page }) => {
  await open(page);
  await lineAtBottom(page, "Wort12", 30);
  await press(page, "pen", 3);
  await selectSpan(page, "Wort12", "Wort12");
  await press(page, "pen", 3);
  await page.waitForTimeout(300);
  await pointer(page, "pointermove", "pen", 3, 0);
  await expectEndAbove(page, 1500);
});

test("reading: while a still mouse holds the selection at the edge, the engine's scrolling keeps it held, and the note adds none of its own", async ({ page }) => {
  await open(page);
  await lineAtBottom(page, "Wort12", 30);
  await press(page, "mouse");
  await selectSpan(page, "Wort12", "Wort12");
  await press(page, "mouse");
  const scroller = page.locator(".m-editor .cm-scroller");
  // The engine scrolling at the edge, for longer than the silence: 15 px
  // every 150 ms, the selection's end following the line at the bottom.
  const start = await scrollTop(page);
  let moved = 0;
  for (let k = 0; k < 26; k++) {
    await scroller.evaluate((el) => { el.scrollTop += 15; });
    moved += 15;
    const word = await wordUnderBar(page);
    if (word) await extendEndTo(page, word);
    await page.waitForTimeout(150);
  }
  expect(await scrollTop(page) - start, "only the engine's scrolling, none of the note's own").toBe(moved);
  // The engine stops (the mouse still, the note at rest): the silence lets go and the note catches up.
  await expectEndAbove(page, 4500);
});

/** Milliseconds from the page's `since` until the selection's end stands above the bar (polled in the page), or null after 8 s. */
const msUntilAbove = (page: Page, since: number) => page.evaluate((since) => new Promise<number | null>((resolve) => {
  const check = () => {
    const sel = window.getSelection()!;
    const rects = sel.rangeCount ? sel.getRangeAt(0).getClientRects() : null;
    const end = rects && rects.length ? rects[rects.length - 1] : null;
    const bar = document.querySelector('[data-testid="read-selection-bar"]')?.getBoundingClientRect();
    if (end && bar && end.top > 0 && end.bottom <= bar.top) return resolve(Math.round(performance.now() - since));
    if (performance.now() - since > 8000) return resolve(null);
    requestAnimationFrame(check);
  };
  check();
}), since);
const pageNow = (page: Page) => page.evaluate(() => performance.now());

/**
 * A press whose lift was lost (no pointerup, no touchend), the selection's end
 * under the bar, and something scrolling after it: a finger is let go by the
 * silence as before (review of nachzug-5, point 1), measured from the last
 * pointer event. A mouse is too when what scrolls is not the note.
 */
for (const c of [
  { name: "a finger, then a fling of the note", pointerType: "touch" as const, foreign: false },
  { name: "a finger, beside another element scrolling on its own", pointerType: "touch" as const, foreign: true },
  { name: "a mouse, beside another element scrolling on its own", pointerType: "mouse" as const, foreign: true },
]) {
  test(`reading: a lost lift, ${c.name}: let go by the silence`, async ({ page }) => {
    await open(page);
    await lineAtBottom(page, "Wort12", 30);
    await press(page, c.pointerType);
    await selectSpan(page, "Wort12", "Wort12");
    if (c.foreign) {
      await page.evaluate(() => {
        const box = document.createElement("div");
        box.id = "zz-roller";
        box.style.cssText = "position:fixed;top:0;left:0;width:40px;height:40px;overflow:auto";
        box.innerHTML = '<div style="height:100000px"></div>';
        document.body.appendChild(box);
        window.setInterval(() => { box.scrollTop += 5; }, 50);
      });
    }
    await press(page, c.pointerType);
    const since = await pageNow(page);
    if (!c.foreign) {
      // A fling slowing down over two seconds; the engine's selection follows to the line under the bar.
      const scroller = page.locator(".m-editor .cm-scroller");
      for (let k = 0; k < 10; k++) {
        await scroller.evaluate((el, k) => { el.scrollTop += 10 - k; }, k);
        const word = await wordUnderBar(page);
        if (word) await extendEndTo(page, word);
        await page.waitForTimeout(200);
      }
    }
    const ms = await msUntilAbove(page, since);
    expect(ms, "the end stands above the bar").not.toBeNull();
    expect(ms!, "within the silence and a frame, as on main").toBeLessThanOrEqual(3500);
  });
}

test("reading: a scroll of the note never brings back a mouse the silence let go (S2)", async ({ page }) => {
  await silencedMouse(page);
  await page.locator(".m-editor .cm-scroller").evaluate((el) => { el.scrollTop += 15; });
  const word = await wordUnderBar(page);
  expect(word, "a line under the bar").not.toBeNull();
  await extendEndTo(page, word!);
  await expectEndAbove(page, 1500);
});

/** Scrolls the note so that the top of the line with `word` stands `above` px above the bottom of the window. */
async function lineAtBottom(page: Page, word: string, above: number) {
  await page.locator(".m-editor .cm-scroller").evaluate((scroller, [word, above]) => {
    const line = [...document.querySelectorAll(".m-editor .cm-line")].find((l) => new RegExp(`\\b${word}\\b`).test(l.textContent ?? ""))!;
    scroller.scrollTop += line.getBoundingClientRect().top - (innerHeight - above);
  }, [word, above] as const);
}

/** The end of the selection lies on screen above the bar. */
async function expectEndAbove(page: Page, timeout?: number) {
  await expect.poll(() => page.evaluate(() => {
    const rects = window.getSelection()!.getRangeAt(0).getClientRects();
    const end = rects[rects.length - 1];
    const bar = document.querySelector('[data-testid="read-selection-bar"]')!.getBoundingClientRect();
    return end.top > 0 && end.bottom <= bar.top;
  }), { message: "the end of the selection is above the bar", timeout }).toBe(true);
}

for (const safeArea of [0, 34]) {
  test(`reading: a selection on the partly shown last line rises above the bar (F1, ${safeArea ? "with" : "without"} a home indicator)`, async ({ page }) => {
    await open(page, { language: "de", ai: true });
    // Playwright cannot set env(safe-area-inset-bottom); the indicator's
    // strip is stood in for by the same extra room below the bar.
    if (safeArea) await page.addStyleTag({ content: `.m-read-dock { bottom: calc(var(--m-bar-inset) + ${safeArea}px) !important; } .m-page--note .m-editor.is-selection-docked { padding-bottom: calc(var(--m-read-dock-h) + var(--m-bar-inset) + ${safeArea}px) !important; }` });
    await selectSpan(page, "Wort1", "Wort1");
    await tapAway(page);
    await lineAtBottom(page, "Wort12", 8);
    await selectSpan(page, "Wort12", "Wort12");
    await expectEndAbove(page);
  });
}

test("reading: a selection extended without a finger follows above the bar; while a finger drags it, the note leaves the scrolling to the engine (X11, F2)", async ({ page }) => {
  await open(page);
  await selectSpan(page, "Wort3", "Wort3");
  const scroller = page.locator(".m-editor .cm-scroller");
  // The keyboard or the system's handles extend the selection with no
  // pointer down: the end that comes to lie under the bar is scrolled above it.
  const extendTo = (word: string) => page.evaluate((word) => {
    const walker = document.createTreeWalker(document.querySelector(".m-editor .cm-content")!, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode, at = node.textContent!.indexOf(word);
      if (at >= 0 && !/\d/.test(node.textContent![at + word.length] ?? "")) { window.getSelection()!.extend(node, at + word.length); return; }
    }
    throw new Error(word);
  }, word);
  const underBar = () => page.evaluate(() => {
    const bar = document.querySelector('[data-testid="read-selection-bar"]')!.getBoundingClientRect();
    const line = [...document.querySelectorAll(".m-editor .cm-line")].find((l) => {
      const r = l.getBoundingClientRect();
      return /^Zeile\d+ /.test(l.textContent ?? "") && r.top > bar.top && r.bottom < innerHeight;
    });
    return line?.textContent?.split(" ")[3] ?? null;
  });
  const first = await underBar();
  expect(first, "a line under the bar").not.toBeNull();
  await extendTo(first!);
  await expectEndAbove(page);
  // A finger down (a drag of the selection): the note does not scroll on its
  // own, however far the end goes, until the finger lets go.
  const second = await underBar();
  expect(second, "another line under the bar").not.toBeNull();
  await page.evaluate(() => document.querySelector(".m-editor .cm-content")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" })));
  const held = await scroller.evaluate((el) => el.scrollTop);
  await extendTo(second!);
  await page.waitForTimeout(300);
  expect(await scroller.evaluate((el) => el.scrollTop), "no scrolling of its own while the finger is down").toBe(held);
  await page.evaluate(() => document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerType: "touch" })));
  await expectEndAbove(page);
});

test("reading: when the text grows and shrinks again, the bar stays one row and the room kept for it follows (F4)", async ({ page }) => {
  await open(page, { size: { width: 390, height: 800 }, ai: true });
  // No transition anywhere: the end of one must not stand in for the text
  // size, which is what the bar has to notice here.
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
  await selectSpan(page, "Wort1", "Wort1");
  const bar = page.getByTestId("read-selection-bar");
  const measure = () => bar.evaluate((el) => ({
    height: Math.round(el.getBoundingClientRect().height),
    kept: Math.round(parseFloat(getComputedStyle(document.querySelector(".m-editor")!).getPropertyValue("--m-read-dock-h"))),
    rows: new Set([...el.querySelectorAll("button")].map((b) => Math.round(b.getBoundingClientRect().top))).size,
  }));
  const before = await measure();
  expect(before.rows).toBe(1);
  await page.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await expect.poll(async () => { const m = await measure(); return m.height > before.height && m.kept === m.height && m.rows === 1; }, { message: "taller, one row, room kept" }).toBe(true);
  await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
  await expect.poll(async () => { const m = await measure(); return m.height === before.height && m.kept === before.kept; }, { message: "back as it was" }).toBe(true);
});

test("reading: a bar that appears while the column still slides in stands over the column once it has arrived (F3)", async ({ page }) => {
  await open(page);
  await selectSpan(page, "Wort1", "Wort1");
  await tapAway(page);
  // The push after a jump from the search moves the column without resizing
  // it; the selection that comes with the jump raises the bar meanwhile.
  await page.evaluate(() => {
    const col = document.querySelector(".m-page--note")!.closest<HTMLElement>(".m-col")!;
    // Long enough that the slide is still on when the bar appears, in WebKit too.
    col.style.animationDuration = "3000ms";
    // Held where it starts and set down at the end in one step: after that
    // step nothing changes its size, so only the end of the animation can
    // tell the bar (the review's 1 in 20 was a bar measured mid-way).
    col.style.animationTimingFunction = "steps(1, end)";
    col.classList.add("is-nav-push-0");
  });
  await selectOnce(page, "Wort2", "Wort2");
  const bar = page.getByTestId("read-selection-bar");
  await expect(bar).toBeVisible();
  const moving = await page.evaluate(() => document.querySelector(".m-page--note")!.closest<HTMLElement>(".m-col")!.getAnimations().length);
  expect(moving, "the column is still sliding when the bar appears").toBeGreaterThan(0);
  await expect.poll(async () => {
    const [b, col] = [(await bar.boundingBox())!, (await page.locator(".m-page--note").boundingBox())!];
    return Math.abs(b.x - (col.x + 12)) <= 1 && Math.abs(b.x + b.width - (col.x + col.width - 12)) <= 1;
  }, { message: "the bar stands over the column once it has arrived", timeout: 6000 }).toBe(true);
});

test("on a tablet the bar stands over the note's column only, not over the rail", async ({ page }, testInfo) => {
  await open(page, { size: { width: 1180, height: 820 } });
  await selectSpan(page, "Wort1", "Wort1");
  const bar = page.getByTestId("read-selection-bar");
  const box = await expectDocked(page, bar);
  const column = (await page.locator(".m-page--note").boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(column.x);
  expect(box.x + box.width).toBeLessThanOrEqual(column.x + column.width + 0.5);
  const rail = page.locator(".m-tabbar--rail");
  if (await rail.count()) expect(overlaps(box, (await rail.boundingBox())!), "the rail stays free").toBe(false);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath("read-dock-tablet.png") });
  // The navigator folded away while the selection stands (activated without
  // a tap into the page, as assistive technology does): the bar follows the
  // column, which changed its size without the window (X12).
  const toggle = page.getByTestId("rail-nav-toggle");
  await expect(toggle).toBeVisible();
  const narrow = (await page.locator(".m-page--note").boundingBox())!;
  await toggle.evaluate((b) => (b as HTMLButtonElement).click());
  await expect.poll(async () => (await page.locator(".m-page--note").boundingBox())!.x, { message: "the column widens" }).toBeLessThan(narrow.x);
  await expect.poll(async () => {
    const [bar, col] = [(await page.getByTestId("read-selection-bar").boundingBox())!, (await page.locator(".m-page--note").boundingBox())!];
    return Math.abs(bar.x - col.x) < 24 && bar.x + bar.width <= col.x + col.width + 0.5;
  }, { message: "the bar follows the wider column" }).toBe(true);
  // And a column that changes its width at once, with no transition and no
  // window resize: only the column's own size tells the bar (X12).
  await page.locator(".m-page--note").evaluate((el) => { (el as HTMLElement).style.transition = "none"; (el as HTMLElement).style.maxWidth = "600px"; });
  await expect.poll(async () => (await page.locator(".m-page--note").boundingBox())!.width, { message: "the column narrows" }).toBeLessThanOrEqual(601);
  await expect.poll(async () => {
    const [bar, col] = [(await page.getByTestId("read-selection-bar").boundingBox())!, (await page.locator(".m-page--note").boundingBox())!];
    return bar.x + bar.width <= col.x + col.width + 0.5 && bar.x >= col.x - 0.5;
  }, { message: "the bar follows a column that narrows at once" }).toBe(true);
});

test("editing with the keyboard open: nothing floats, the docked toolbar carries the formats and the AI while something is selected", async ({ page }) => {
  // A keyboard-sized room: what is left above an open keyboard.
  await open(page, { size: { width: 412, height: 480 }, ai: true });
  await page.getByTestId("note-edit").click();
  await expect(page.locator(".m-editor .cm-content")).toHaveAttribute("contenteditable", "true");
  await expect(page.locator(".m-edit-toolbar")).toBeVisible();
  await expect(page.getByTestId("toolbar-code")).toHaveCount(0);
  await expect(page.getByTestId("selection-ai")).toHaveCount(0);

  await selectSpan(page, "Wort5", "Wort5", false, null);
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("Wort5");
  for (const id of ["toolbar-code", "toolbar-highlight", "toolbar-link", "selection-ai"]) await expect(page.getByTestId(id)).toBeVisible();
  expect(await page.locator(".pv-seltoolbar").count(), "no floating bar").toBe(0);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath("edit-dock-selection.png") });
  await page.getByTestId("toolbar-code").click();
  await expect.poll(() => page.evaluate(async () => {
    const r = await (globalThis as MobileTestGlobals).Capacitor.Plugins.Filesystem.readFile({ path: "vault/Lage.md", directory: "DATA" as never, encoding: "utf8" as never });
    return String(r.data).includes("`Wort5`");
  }), { timeout: 10_000 }).toBe(true);
  await page.keyboard.press("End");
  await expect(page.getByTestId("toolbar-code")).toHaveCount(0);
  await expect(page.getByTestId("selection-ai")).toHaveCount(0);
});

test("editing a plain text file: the AI over a selection is still there, in a bar of its own (F7)", async ({ page }) => {
  await open(page, { ai: true, file: { path: "vault/Liste.txt", data: "erste Zeile\nzweite Zeile\n" } });
  await page.getByTestId("note-edit").click();
  await expect(page.locator(".m-editor .cm-content")).toHaveAttribute("contenteditable", "true");
  await expect(page.locator(".m-edit-toolbar")).toHaveCount(0);
  await selectSpan(page, "zweite", "zweite", false, "text-selection-bar");
  const bar = page.getByTestId("text-selection-bar");
  await expect(bar).toBeVisible();
  await expect(bar.getByTestId("selection-ai")).toBeVisible();
  await expect(bar, "the bar is named as the reader's is").toHaveAccessibleName("Selection actions");
  expect(await page.locator(".pv-seltoolbar").count(), "no floating bar").toBe(0);
});
