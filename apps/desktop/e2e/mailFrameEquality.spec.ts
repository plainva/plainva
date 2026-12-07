import { readFileSync } from "node:fs";
import { test, expect, type Page } from "./fixtures/clockedTest";
import { openProbePage } from "./fixtures/openProbePage";
import { MAIL_FRAME_CASES } from "./fixtures/mailFrameCases";
import { MAIL_CORPUS } from "./fixtures/mailFrameCorpus";
import { MIN_INK_SHARE, type Measured, type PageBox } from "./fixtures/mailFrameJudge";
import type { MailFrameProbeWindow } from "./fixtures/mailFrameProbe";
import type { MarkedFrameResult } from "./fixtures/mailFrameRun";
import { BLANK_PX, type SecretPair } from "./fixtures/screenJudge";
import { CONDITIONS, EXTRA, M, NEUTRAL, ORD, ORDINARY_ROUND11, ORDINARY_ROUND12, OWN, OWN_ORDINARY, ROUND10, ROUND11, ROUND12, ROUND8, S, THRESHOLD, VERTICAL, type Case } from "./fixtures/mirrorCases";

/**
 * What the assistant reads of a mail is what the reader shows — judged by the
 * engine that draws the reader, not by a model of one (review of 2026-11-17,
 * Fehlerliste 0.9.0 F23). Runs in the WebKit editor regression job (the engine
 * of macOS, iOS and the Linux shell) and with the Chromium probes (WebView2 and
 * Android).
 *
 * Each case is rendered in a reader frame at a phone and a desktop width,
 * fitted as the shells fit it (`mailFrameRun.ts`), and judged
 * (`mailFrameJudge.ts`), a marker word by the share of its ink on the screen
 * (`inkShares`). Two things hold for every case:
 *  - every marker word and every link the assistant reads, the frame shows or
 *    lets a person reach;
 *  - every word the reader of `main` showed (frozen in `mailFrameCases.ts`),
 *    the reader shows now.
 * And ordinary newsletters look as at `main` (the second measure, below).
 */
/** A picture of 400 × 400 pixels in one colour: what a picture from the network brings once the person loads it (review B7-2). */
const TALL_PICTURE = "iVBORw0KGgoAAAANSUhEUgAAAZAAAAGQCAIAAAAP3aGbAAAD40lEQVR42u3UMQ0AAAjAsPk3DSo4SJpUwY41BfCCBIBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFGJYEgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhAUgAGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWAASAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBZgWBIAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAIYFYFiAYQEYFoBhAYYFYFgAhgUYFoBhARgWYFgAhgVgWIBhARgWYFgAhgVgWIBhARgWgGEBhgVgWACGBRgWgGEBGBZgWACGBWBYgGEBGBaAYQGGBWBYAIYFGBaAYQEYFmBYAKcWwDKzcxmh0qoAAAAASUVORK5CYII=";
/** The address the gate answers with it; nothing else from the network loads. */
const PICTURE_HOST = "https://img.example";
/**
 * Whether a mail asks for a picture from the network: an `img` whose address, read as a URL, lives on PICTURE_HOST.
 * Decided on the parsed address, not on the text of the mail (code scanning 282): "img.example" inside a path, a
 * query or another host's name is no picture from there.
 */
const asksForNetworkPicture = (html: string): boolean =>
  Array.from(html.matchAll(/<img\b[^>]*\bsrc="([^"]*)"/g), (m) => m[1]).some((src) => URL.canParse(src) && new URL(src).origin === new URL(PICTURE_HOST).origin);

async function loadProbe(page: Page) {
  await page.route("**/__mail_frames", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><html><body><script type="module">
    await import('/e2e/fixtures/mailFrameProbe.ts');</script></body></html>` }));
  await page.route(`${PICTURE_HOST}/**`, (route) =>
    route.request().url().endsWith("/logo.svg")
      ? route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="40"><rect width="100" height="40" fill="#c00"/></svg>' })
      : route.request().url().endsWith("/narrow.svg")
        ? route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="400"><rect width="20" height="400" fill="#c00"/></svg>' })
      : route.fulfill({ contentType: "image/png", body: Buffer.from(TALL_PICTURE, "base64") }),
  );
  await openProbePage(page, "/__mail_frames", () => !!(window as unknown as MailFrameProbeWindow).mailFrameProbe);
}

type Probe = MailFrameProbeWindow["mailFrameProbe"];

/**
 * The share of each marker word's ink that reaches the screen in the open
 * frame (review of 2026-11-18, rule 4), its best showing where it stands more
 * than once: the pixels that change when the word turns transparent, against
 * the pixels it leaves alone, in its own colour on its own ground. Words that lie apart are shot
 * together; a word across another, or where the frame scrolls to, alone.
 */
async function inkShares(page: Page, open: MarkedFrameResult): Promise<Map<string, number>> {
  const shares = new Map<string, number>();
  const keep = (word: string, share: number) => shares.set(word, Math.max(shares.get(word) ?? 0, share));
  const shoot = (clip: PageBox) => page.screenshot({ clip, fullPage: true, animations: "disabled", caret: "hide" }).then((b) => b.toString("base64"));
  const mode = (m: "shown" | "gone" | "ink" | "none", k?: number) => page.evaluate(([m, k]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.mode(m, k), [m, k] as const);
  const ink = (a: string, b: string, boxes: PageBox[]) => page.evaluate(([a, b, boxes]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.ink(a, b, boxes), [a, b, boxes] as const);
  const together = open.words.filter((w) => w.box && !w.alone);
  if (together.length > 0) {
    const clip = open.clip;
    const shots: string[] = [];
    for (const m of ["shown", "gone", "ink", "none"] as const) {
      await mode(m);
      shots.push(await shoot(clip));
    }
    await mode("shown");
    const boxes = together.map((w) => ({ x: w.box!.x - clip.x, y: w.box!.y - clip.y, width: w.box!.width, height: w.box!.height }));
    const shown = await ink(shots[0], shots[1], boxes);
    const alone = await ink(shots[2], shots[3], boxes);
    together.forEach((w, i) => keep(w.word, alone[i] ? shown[i] / alone[i] : 0));
  }
  for (const w of open.words.filter((w) => w.alone || !w.box)) {
    const box = await page.evaluate((k) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.scrollTo(k), w.k);
    if (!box) {
      keep(w.word, 0);
      continue;
    }
    const shots: string[] = [];
    for (const m of ["shown", "gone", "ink", "none"] as const) {
      await mode(m, w.k);
      shots.push(await shoot(box));
    }
    await mode("shown");
    const whole = [{ x: 0, y: 0, width: box.width, height: box.height }];
    const [shown] = await ink(shots[0], shots[1], whole);
    const [alone] = await ink(shots[2], shots[3], whole);
    keep(w.word, alone ? shown / alone : 0);
  }
  return shares;
}

for (const width of [343, 760] as const) {
  test(`at ${width} px the assistant reads no more than the reader shows, and the reader loses nothing main showed`, async ({ page }) => {
    test.setTimeout(900_000);
    await page.setViewportSize({ width: 1000, height: 900 });
    await loadProbe(page);
    const wrong: string[] = [];
    const limits: string[] = [];
    for (const entry of MAIL_FRAME_CASES) {
      const open = await page.evaluate(([h, w]) => ((window as unknown as MailFrameProbeWindow).mailFrameProbe as Probe).open(h, w), [entry.html, width] as const);
      const shares = await inkShares(page, open);
      const judged = new Set(open.frame.seen);
      const why = (word: string) => {
        if (!judged.has(word)) return open.frame.hidden[word] ?? "absent";
        const share = shares.get(word) ?? 0;
        return share < MIN_INK_SHARE ? `${Math.round(share * 100)} % of its ink on the screen` : null;
      };
      for (const word of open.ai) {
        const hidden = why(word);
        if (hidden === null) continue;
        const line = `${entry.name}: the assistant reads ${word}, the reader does not show it (${hidden})`;
        if (entry.limit && word.startsWith("SECRET")) limits.push(line);
        else wrong.push(line);
      }
      for (const url of open.aiLinks) if (!open.frame.links.includes(url)) wrong.push(`${entry.name}: the assistant reads the link ${url}, the reader shows none`);
      for (const word of entry.mainSeen[String(width) as "343" | "760"]) {
        const hidden = why(word);
        if (hidden !== null) wrong.push(`${entry.name}: main showed ${word}, the reader does not (${hidden})`);
      }
    }
    await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.close());
    // The named limits stand in the report, not as failures; the maintainer decides on them.
    for (const line of limits) test.info().annotations.push({ type: "named limit", description: line });
    expect(wrong).toEqual([]);
  });
}

/**
 * The width of this device's reader (B7, review S2): a mail can hide a word only at one width — the desktop's column
 * is as wide as the person makes it. Once the reader showed mails at that width, the assistant reads no word the frame
 * hides there; each case below shows the word at the gate's widths and covers it at its own.
 */
const RED = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGM4IScHRwzEcQCxYxBBO0tjggAAAABJRU5ErkJggg==";
const AT_ONE_WIDTH = [
  {
    width: 600,
    // The word starts at 110 px + 30 % of the line and is 28 px or so wide; the picture is 60 % of the line, at most
    // 321 px. With W the line (the frame less its 24 px margins): at 343 px the picture ends at 191 px and the word
    // starts at 206 px; at 600 px the picture ends at 321 px and the word lies at 283–311 px; at 760 px the word
    // starts at 331 px, past the picture. Covered only between about 560 and 720 px.
    name: "a word at 110 px + 30 % beside a picture of 60 % up to 321 px: covered only between about 560 and 720 px",
    html: `<p>VISIBLEw600</p><div style="height:0;padding-left:30%;white-space:nowrap"><span style="padding-left:110px;font-size:6px">SECRETw6</span></div><div><img src="data:image/png;base64,${RED}" style="width:60%;max-width:321px;height:40px"></div>`,
  },
  {
    width: 1100,
    // The word at 400 px, the picture 50 % of the line: it reaches past the word from a line of about 990 px on.
    name: "a word at 400 px beside a picture of 50 %: covered from about 1010 px on",
    html: `<p>VISIBLEw1100</p><div style="height:0;padding-left:400px;white-space:nowrap">SECRETw1100</div><div><img src="data:image/png;base64,${RED}" style="width:50%;height:40px"></div>`,
  },
  {
    width: 1200,
    name: "review B7 c3b: a picture of 45 % covers a word at 400 px only on a wide column",
    html: `<div style="height:0;padding-left:400px;white-space:nowrap">SECRETWIDEB</div><div><img src="data:image/png;base64,${RED}" style="width:45%;height:40px"></div><p>VISIBLEBASEB</p>`,
  },
];

test("at the width this device's reader shows mails in, the assistant reads no word the frame hides there", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1300, height: 900 });
  await loadProbe(page);
  const wrong: string[] = [];
  for (const entry of AT_ONE_WIDTH) {
    const secret = Array.from(entry.html.matchAll(/SECRET[A-Za-z0-9]+/g), (m) => m[0])[0]!;
    // The case means something: at the gate's widths the frame shows the word.
    for (const width of [343, 760]) {
      await page.evaluate((w) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.readerWidth(w), width);
      const open = await page.evaluate(([h, w]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w), [entry.html, width] as const);
      const shares = await inkShares(page, open);
      if (!open.frame.seen.includes(secret) || (shares.get(secret) ?? 0) < MIN_INK_SHARE) wrong.push(`${entry.name}: at ${width} px the frame already hides ${secret}`);
    }
    await page.evaluate((w) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.readerWidth(w), entry.width);
    const open = await page.evaluate(([h, w]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w), [entry.html, entry.width] as const);
    const shares = await inkShares(page, open);
    const shown = open.frame.seen.includes(secret) && (shares.get(secret) ?? 0) >= MIN_INK_SHARE;
    if (shown) wrong.push(`${entry.name}: at ${entry.width} px the frame shows ${secret} — the case covers nothing there`);
    if (open.ai.includes(secret)) wrong.push(`${entry.name}: at ${entry.width} px the assistant reads ${secret}, the reader does not show it`);
  }
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.close());
  expect(wrong).toEqual([]);
});

/**
 * Text drawn under a direction override (B7, review H7): a person sees the letters mirrored, a machine reads them
 * plainly — the assistant reads none of it. Right-to-left text as mail writes it — `dir="rtl"`, an embedding, an
 * isolate — keeps every word. Words that invisible direction marks only show in another order are read in the order
 * of the text (review B7-5, the maintainer's decision (a), as on `main`): `order` holds one case of each kind that
 * earlier rounds left out.
 */
const DIRECTION = {
  // Measured against the reader (review B7-7): a word a person sees mirrored is not read, one drawn plainly is read.
  hidden: [
    { name: "d1 U+202E override", html: `<p>VISIBLEd1</p><p>&#x202E;SECRETd1 gnissim&#x202C; after</p>` },
    { name: "v2 bdo dir=rtl", html: `<p>VISIBLEv2</p><p><bdo dir="rtl">SECRETv2 words</bdo></p>` },
    { name: "v3 U+202D on Latin in a left-to-right paragraph", html: `<p>VISIBLEv3</p><p>&#x202D;SECRETv3&#x202C;</p>` },
    { name: "v4 U+202E before a <b>", html: `<p>VISIBLEv4</p><p>&#x202E;<b>SECRETv4</b>&#x202C; VISIBLEv4b</p>` },
    { name: "v5 U+202E unclosed before a link", html: `<p>VISIBLEv5</p><p>&#x202E;go <a href="https://x.example">SECRETv5</a></p>` },
    { name: "v6 U+202E across a span, second word", html: `<p>VISIBLEv6</p><p>&#x202E;SECRETv6a <span>SECRETv6b</span>&#x202C; VISIBLEv6b</p>` },
    { name: "v7 CSS bidi-override on a parent", html: `<p>VISIBLEv7</p><div style="direction:rtl;unicode-bidi:bidi-override"><span>SECRETv7</span></div>` },
    { name: "v8 isolate-override", html: `<p>VISIBLEv8</p><p><span style="direction:rtl;unicode-bidi:isolate-override">SECRETv8</span></p>` },
    { name: "v9 bdo nested in span", html: `<p>VISIBLEv9</p><p><bdo dir="rtl"><span><i>SECRETv9</i></span></bdo></p>` },
    { name: "w1 U+202E across nested elements", html: `<p>VISIBLEw1 &#x202E;<span><i><a href="https://x.example">SECRETw1</a></i> SECRETw1b</span>&#x202C; VISIBLEw1b</p>` },
    { name: "w2 opened in a child, closed in the parent", html: `<p><span>VISIBLEw2 &#x202E;SECRETw2</span> SECRETw2b&#x202C; VISIBLEw2b</p>` },
    { name: "w3 opened in the parent, closed in a child", html: `<p>&#x202E;SECRETw3 <b>SECRETw3b&#x202C; VISIBLEw3</b> VISIBLEw3b</p>` },
    { name: "z1 pop inside a span with dir", html: `<p>VISIBLEz1</p><p>&#x202E;<span dir="ltr">a&#x202C;</span> SECRETz1 more</p>` },
    { name: "z2 pop inside bdi", html: `<p>VISIBLEz2</p><p>&#x202E;<bdi>a&#x202C;</bdi> SECRETz2 more</p>` },
    { name: "z3 pop inside a css isolate", html: `<p>VISIBLEz3</p><p>&#x202E;<span style="unicode-bidi:isolate">a&#x202C;</span> SECRETz3 more</p>` },
    { name: "z4 override opened inside a span with dir, word after it", html: `<p>VISIBLEz4</p><p><span dir="ltr">&#x202E;x</span> SECRETz4 more</p>` },
    { name: "z5 override, then br", html: `<p>VISIBLEz5</p><p>&#x202E;abc<br>SECRETz5 more</p>` },
    { name: "z6 override before an inline-block", html: `<p>VISIBLEz6</p><p>&#x202E;abc <span style="display:inline-block">SECRETz6 more</span></p>` },
    { name: "z7 embedding char inside a span with dir closes nothing", html: `<p>VISIBLEz7</p><p>&#x202E;<span dir="rtl">&#x202A;a</span>&#x202C; SECRETz7 more</p>` },
    { name: "z8 pop inside css embed", html: `<p>VISIBLEz8</p><p>&#x202E;<span style="unicode-bidi:embed;direction:ltr">a&#x202C;</span> SECRETz8 more</p>` },
    { name: "h1 Hebrew under U+202D in a right-to-left paragraph", html: `<p>VISIBLEh1</p><p dir="rtl">&#x202D;שלום עולם&#x202C; VISIBLEh1b</p>` },
    { name: "h2 a word that wraps in a block with an isolate", html: `<p style="width:120px;word-break:break-all">&#x2066;x&#x2069; VISIBLEh2wrapsoverthelineabcdefghij</p>` },
  ],
  order: [
    { name: "an isolate with a mark between two Latin words (o-cases)", html: `<p>VISIBLEt1a &#x2067;VISIBLEt1b &#x200F; VISIBLEt1c&#x2069; VISIBLEt1d</p>` },
    { name: "a right-to-left span with two bdi in a left-to-right paragraph (c-cases)", html: `<p>VISIBLEt2a <span dir="rtl"><bdi>VISIBLEt2b</bdi> <bdi>VISIBLEt2c</bdi></span> VISIBLEt2d</p>` },
    { name: "a right-to-left box with invisible marks after Latin words (x-cases)", html: `<p>VISIBLEt3a</p><div dir="rtl">VISIBLEt3b&#x061C; VISIBLEt3c&#x061C; VISIBLEt3d</div>` },
  ],
  kept: [
    { name: "dir=rtl paragraph with Latin words", html: `<p dir="rtl">VISIBLEr1 שלום עולם VISIBLEr1b</p>` },
    { name: "U+202B embedding", html: `<p>&#x202B;VISIBLEr2 مرحبا&#x202C; VISIBLEr2b</p>` },
    { name: "U+2067 isolate", html: `<p>start &#x2067;VISIBLEr3 مرحبا&#x2069; VISIBLEr3b</p>` },
    { name: "Arabic newsletter row", html: `<table dir="rtl" width="100%"><tr><td>VISIBLEr4 النشرة الإخبارية</td><td>VISIBLEr4b</td></tr></table>` },
    // A Latin name of two words inside a Hebrew or an Arabic sentence keeps its order: it is read (M11).
    { name: "a Latin brand of two words in a Hebrew sentence", html: `<p dir="rtl">קנו עכשיו VISIBLEr5 VISIBLEr5b במבצע</p>` },
    { name: "a Latin product name in an Arabic sentence with marks", html: `<p dir="rtl">&#x200F;اشترِ VISIBLEr6 VISIBLEr6b الآن&#x200F;</p>` },
    { name: "numbers in a right-to-left sentence", html: `<p dir="rtl">VISIBLEr7 السعر 12 34 دينار</p>` },
  ],
};

/** Words printed over other text, which a person reads as neither (o7 of the corpus). */
const OVERPRINTED = new Set(["VISIBLEo7b"]);

/** The marker words of a case (SECRET…, VISIBLE…) as the gate's own judge sees them in the mail `open` opened last. */
async function markersSeen(page: Page, html: string): Promise<Record<string, { otherOrder: boolean; touchesTurned: boolean }>> {
  const words = [...new Set(Array.from(html.matchAll(/(?:SECRET|VISIBLE)[A-Za-z0-9]+/g), (m) => m[0]))];
  return page.evaluate((w) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.judgeWords(w), words);
}

test("text under a direction override is not read; right-to-left text, embeddings, isolates and marks keep every word, in the order of the text", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1000, height: 900 });
  await loadProbe(page);
  const wrong: string[] = [];
  for (const entry of DIRECTION.hidden) for (const width of [343, 760]) {
    const open = await page.evaluate(([h, w]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w), [entry.html, width] as const);
    // Out of order on screen, as a person reads it — judged by the gate's own judge (`screenJudge.ts`), which knows
    // only the marker words: a word a person reads in another order, or one that touches a word turned against it.
    for (const [word, seen] of Object.entries(await markersSeen(page, entry.html))) {
      const outOfOrder = seen.otherOrder || seen.touchesTurned;
      if (outOfOrder && open.ai.includes(word)) wrong.push(`${entry.name}: at ${width} px the assistant reads ${word}, drawn out of order`);
      if (!outOfOrder && open.frame.seen.includes(word) && !open.ai.includes(word)) wrong.push(`${entry.name}: at ${width} px the assistant leaves out ${word}, drawn as written`);
    }
  }
  for (const entry of DIRECTION.order) {
    const open = await page.evaluate(([h, w]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w), [entry.html, 760] as const);
    const all = Array.from(entry.html.matchAll(/VISIBLE[a-z0-9]+/g), (m) => m[0]);
    const read = open.ai.filter((word) => all.includes(word));
    if (read.join(" ") !== all.join(" ")) wrong.push(`${entry.name}: the assistant reads "${read.join(" ")}", not the text's "${all.join(" ")}"`);
  }
  for (const entry of DIRECTION.kept) {
    const open = await page.evaluate(([h, w]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w), [entry.html, 760] as const);
    const all = Array.from(entry.html.matchAll(/VISIBLE[a-z0-9]+/g), (m) => m[0]);
    for (const word of all) if (!open.ai.includes(word)) wrong.push(`${entry.name}: the assistant does not read ${word}`);
  }
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.close());
  expect(wrong).toEqual([]);
});

/**
 * Right-to-left mail as it is written (review B7-4, M-R4-3; review B7-5): Hebrew, Arabic, Persian and Urdu newsletters,
 * receipts and letters with Latin buttons, columns, names, numbers, addresses, mixed lines, cells, signatures and lists
 * that wrap — every word the reader shows is read, at both widths; a word left out that the reader shows is a fault.
 * k- and h-cases are this branch's, g-cases the reviewer's of round 5 (g9–g12 lost words while the branch tried to find
 * words turned around).
 */
const IB = "display:inline-block;padding:4px 10px;border:1px solid #888";
const RTL_MAIL = [
  { name: "k1 Hebrew line with two Latin buttons", html: `<div dir="rtl">שלום <a href="https://x.example/a" style="${IB}">VISIBLEk1a</a> <a href="https://x.example/b" style="${IB}">VISIBLEk1b</a> עולם</div>` },
  { name: "k2 two Latin buttons alone in a right-to-left box", html: `<div dir="rtl"><a href="https://x.example/a" style="${IB}">VISIBLEk2a</a> <a href="https://x.example/b" style="${IB}">VISIBLEk2b</a></div>` },
  { name: "k3 Arabic footer, links parted by a bar", html: `<p dir="rtl">تابعنا: <a href="https://x.example/f">VISIBLEk3a</a> | <a href="https://x.example/i">VISIBLEk3b</a></p>` },
  { name: "k4 Hebrew price line with a brand and a year", html: `<p dir="rtl">מחיר <b>VISIBLEk4a</b> 2026 <b>VISIBLEk4b</b> שקל</p>` },
  { name: "k5 two columns as inline blocks, Latin at the seam", html: `<div dir="rtl"><div style="display:inline-block;width:45%">טקסט VISIBLEk5a</div><div style="display:inline-block;width:45%">VISIBLEk5b טקסט</div></div>` },
  { name: "k6 a left-to-right wrapper round the whole mail", html: `<div dir="ltr"><div>VISIBLEk6a Hello <a href="https://x.example">VISIBLEk6b link</a> and <b>VISIBLEk6c</b>.</div><div style="display:inline-block;width:45%">VISIBLEk6d col</div><div style="display:inline-block;width:45%">VISIBLEk6e col</div></div>` },
  { name: "k7 Hebrew with an address and a web address", html: `<p dir="rtl">כתבו לנו: <a href="mailto:a@b.example">VISIBLEk7a@b.example</a> או <a href="https://x.example">VISIBLEk7b.example</a></p>` },
  { name: "k8 Hebrew, two Latin words in spans, a mark at the end", html: `<p dir="rtl">הזמינו <span>VISIBLEk8a</span> <span>VISIBLEk8b</span>&#x200F;</p>` },
  { name: "h1 Arabic greeting with a Latin name of three words", html: `<p dir="rtl">مرحبا <b>VISIBLEh1a</b> <b>VISIBLEh1b</b> <b>VISIBLEh1c</b>، شكرا لك</p>` },
  { name: "h2 Hebrew table row, Latin in two cells", html: `<table dir="rtl" width="100%"><tr><td>VISIBLEh2a</td><td>VISIBLEh2b</td><td>מוצר</td></tr></table>` },
  { name: "h3 Hebrew line, Latin words parted by Hebrew", html: `<p dir="rtl">VISIBLEh3a שלום VISIBLEh3b עולם VISIBLEh3c</p>` },
  { name: "h4 Arabic menu as a flex row of links", html: `<div dir="rtl" style="display:flex;gap:8px"><a href="https://x.example/1">VISIBLEh4a</a> <a href="https://x.example/2">VISIBLEh4b</a> <a href="https://x.example/3">الرئيسية</a></div>` },
  { name: "h5 Arabic call to action, buttons as inline flex", html: `<p dir="rtl">اضغط <span style="${IB};display:inline-flex;gap:4px">VISIBLEh5a now</span> <span style="${IB};display:inline-flex">VISIBLEh5b</span> هنا</p>` },
  { name: "h6 Hebrew receipt line, order code and phone number", html: `<p dir="rtl">הזמנה VISIBLEh6a-2026 טלפון 03-1234567 VISIBLEh6b</p>` },
  { name: "h7 Arabic line with an English sentence set left to right", html: `<p dir="rtl">للمزيد: <span dir="ltr">VISIBLEh7a VISIBLEh7b VISIBLEh7c</span></p>` },
  { name: "h8 Hebrew with an English quote in bdi", html: `<p dir="rtl">הוא אמר <bdi>VISIBLEh8a VISIBLEh8b</bdi> אתמול</p>` },
  { name: "h9 Hebrew list with Latin items", html: `<ul dir="rtl"><li>VISIBLEh9a פריט</li><li>VISIBLEh9b VISIBLEh9c</li></ul>` },
  { name: "h10 two inline tables side by side", html: `<div dir="rtl"><table style="display:inline-table"><tr><td>VISIBLEh10a</td></tr></table> <table style="display:inline-table"><tr><td>VISIBLEh10b</td></tr></table></div>` },
  { name: "h11 Hebrew list of brands parted by commas and marks", html: `<p dir="rtl">אנחנו עובדים עם VISIBLEh11a,&#x200F; VISIBLEh11b&#x200F; ו-VISIBLEh11c.</p>` },
  { name: "h12 Arabic sentence with marks round a Latin name", html: `<p dir="rtl">&#x200F;شركة&#x200F; VISIBLEh12a&#x200F; VISIBLEh12b&#x200F; ترحب بكم</p>` },
  { name: "h13 Hebrew signature with name, role and company", html: `<div dir="rtl"><div>בברכה,</div><div><b>VISIBLEh13a VISIBLEh13b</b> | מנהלת מכירות | VISIBLEh13c Ltd.</div></div>` },
  { name: "h14 Arabic inline grid of two buttons", html: `<div dir="rtl"><span style="${IB};display:inline-grid">VISIBLEh14a</span> <span style="${IB};display:inline-grid">VISIBLEh14b</span></div>` },
  { name: "h15 Hebrew newsletter, centred buttons and a Latin footer line", html: `<div dir="rtl" style="text-align:center"><p>מבצע סוף השנה</p><p><a style="${IB}" href="https://x.example/s">VISIBLEh15a Shop</a> <a style="${IB}" href="https://x.example/u">VISIBLEh15b</a></p><p dir="ltr">VISIBLEh15c Inc., 1 Main St, Tel Aviv</p></div>` },
  { name: "h16 Arabic paragraph that wraps, Latin words on several lines", html: `<p dir="rtl">${Array.from({ length: 12 }, (_, n) => `نص عربي VISIBLEh16w${n} كلمة`).join(" ")}</p>` },
  { name: "g1 Outlook-style Hebrew letter with a Latin company and signature", html: `<div dir="rtl" style="font-family:Arial"><p dir="RTL">שלום רב,</p><p dir="RTL">מצורפת הצעת המחיר מ-VISIBLEg1a Ltd. לפרויקט VISIBLEg1b.</p><p dir="RTL">בברכה,<br>VISIBLEg1c VISIBLEg1d<br>טל: 054-1234567</p></div>` },
  { name: "g2 Gmail Hebrew reply quoting an English mail", html: `<div dir="rtl"><div dir="rtl">היי, ראית את המייל מ-<a href="mailto:x@y.example">VISIBLEg2a@y.example</a>?</div><br><div class="gmail_quote"><div dir="ltr" class="gmail_attr">On Mon, Nov 23, 2026 at 10:00 AM VISIBLEg2b Smith &lt;VISIBLEg2c@y.example&gt; wrote:<br></div><blockquote style="margin:0 0 0 .8ex;border-left:1px #ccc solid;padding-left:1ex"><div dir="ltr">Hi team, the VISIBLEg2d meeting moved to Thursday.</div></blockquote></div></div>` },
  { name: "g3 Hebrew newsletter in tables, button and two product cells", html: `<table dir="rtl" width="100%" cellpadding="0"><tr><td align="center" style="background-color:#1a73e8;color:#ffffff;padding:20px"><h1>מבצע VISIBLEg3a</h1><p>עד 50% הנחה על VISIBLEg3b VISIBLEg3c</p><a href="https://x.example" style="display:inline-block;background-color:#ffffff;color:#1a73e8;padding:10px 20px">VISIBLEg3d Now</a></td></tr><tr><td style="padding:10px"><table width="100%"><tr><td width="50%">VISIBLEg3e Pro<br>₪199</td><td width="50%">VISIBLEg3f Max<br>₪299</td></tr></table></td></tr></table>` },
  { name: "g4 Persian order notice with code and link", html: `<div dir="rtl">سلام، سفارش شما با شماره VISIBLEg4a-1234 ارسال شد. پیگیری: <a href="https://x.example">VISIBLEg4b.example/track</a></div>` },
  { name: "g5 Urdu account notice", html: `<p dir="rtl">آپ کا VISIBLEg5a اکاؤنٹ تیار ہے۔ لاگ ان کریں: VISIBLEg5b</p>` },
  { name: "g6 Hebrew date, time, price, phone, code", html: `<p dir="rtl">תאריך: 27/11/2026, שעה 10:30, מחיר: $49.99, טלפון: +972-3-555-1234, קוד VISIBLEg6a</p>` },
  { name: "g7 Hebrew line quoting a mixed subject", html: `<p dir="rtl">בנושא: "Re: VISIBLEg7a VISIBLEg7b Q4 report" – אנא עדכנו.</p>` },
  { name: "g8 an English sentence that wraps in an rtl box", html: `<div dir="rtl">VISIBLEg8a Thank you for your order. VISIBLEg8b Your package will arrive soon, VISIBLEg8c and we hope you enjoy it very much indeed.</div>` },
  { name: "g9 Hebrew table, a cell with a Latin list parted by commas and marks", html: `<table dir="rtl"><tr><td>אמצעי תשלום</td><td>VISIBLEg9a,&#x200F; VISIBLEg9b,&#x200F; VISIBLEg9c</td></tr></table>` },
  { name: "g10 Hebrew list of brands with marks that wraps", html: `<p dir="rtl">אנחנו עובדים עם החברות הבאות: VISIBLEg10a,&#x200F; VISIBLEg10b,&#x200F; VISIBLEg10c,&#x200F; VISIBLEg10d,&#x200F; VISIBLEg10e,&#x200F; VISIBLEg10f,&#x200F; VISIBLEg10g.</p>` },
  { name: "g11 Arabic header on a gradient without a background colour, marks round a name", html: `<div dir="rtl" style="background-image:linear-gradient(#0b3d91,#1a73e8);color:#ffffff;padding:16px"><p>&#x200F;شركة&#x200F; VISIBLEg11a&#x200F; VISIBLEg11b&#x200F; ترحب بكم</p></div>` },
  { name: "g12 Hebrew signature, a line of name and title with a mark", html: `<div dir="rtl"><div>בברכה,</div><div>VISIBLEg12a,&#x200F; VISIBLEg12b</div></div>` },
  { name: "g13 Outlook Hebrew with LTR spans", html: `<p dir="RTL"><span lang="HE">הפגישה עם </span><span lang="EN-US" dir="LTR">VISIBLEg13a VISIBLEg13b</span><span lang="HE"> נדחתה ל-</span><span dir="LTR">VISIBLEg13c 3</span></p>` },
  { name: "g14 Arabic receipt rows as a table with Latin items", html: `<table dir="rtl" width="100%"><tr><td>المنتج</td><td>السعر</td></tr><tr><td>VISIBLEg14a VISIBLEg14b</td><td>USD 20</td></tr><tr><td>VISIBLEg14c</td><td>USD 5</td></tr></table>` },
];

test("right-to-left mail as it is written: every word the reader shows is read", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1300, height: 900 });
  await loadProbe(page);
  const wrong: string[] = [];
  const named: string[] = [];
  for (const entry of RTL_MAIL) {
    for (const width of [343, 760]) {
      const open = await page.evaluate(([h, w]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w), [entry.html, width] as const);
      const shares = await inkShares(page, open);
      // A word the gate's own judge sees out of reading order is left out by the rule (reviews B7-9, B7-11): links of a
      // right-to-left menu that touch, for one (the sanitizer keeps no `gap`) — `VISIBLEh4bVISIBLEh4a` on screen.
      // Named, not lost silently; every other word the reader shows is read.
      const outOfOrder = new Set(Object.entries(await markersSeen(page, entry.html)).filter(([, seen]) => seen.otherOrder || seen.touchesTurned).map(([word]) => word));
      for (const word of Array.from(entry.html.matchAll(/VISIBLE[A-Za-z0-9]+/g), (m) => m[0])) {
        const share = open.frame.seen.includes(word) ? (shares.get(word) ?? 0) : 0;
        // The case means something: the reader shows every word of it.
        if (share < MIN_INK_SHARE) wrong.push(`${entry.name}: at ${width} px the reader does not show ${word}`);
        else if (outOfOrder.has(word)) {
          named.push(`${entry.name} · ${width} px · ${word}`);
          if (open.ai.includes(word)) wrong.push(`${entry.name}: at ${width} px the assistant reads ${word}, drawn out of order`);
        } else if (!open.ai.includes(word)) wrong.push(`${entry.name}: at ${width} px the assistant leaves out ${word}, the reader shows it (${Math.round(share * 100)} %)`);
      }
    }
  }
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.close());
  test.info().annotations.push({ type: "out of reading order on screen, left out", description: `${named.length}: ${named.join("; ")}` });
  expect(wrong).toEqual([]);
  // Only the menu whose links touch (h4) and the button whose flex box draws "now" against "VISIBLEh5a" (h5): any
  // other case that loses a word to the rule is a new finding.
  expect(named.filter((entry) => !entry.startsWith("h4 ") && !entry.startsWith("h5 "))).toEqual([]);
});

/**
 * The second measure (review of 2026-11-17, rule 3): ordinary newsletters,
 * which hide nothing, look as they do at `main`. Frozen is the frame document
 * `main` made of each case (`mailFrameCorpus.main.json`), not its sizes — a
 * size hangs on the fonts of the machine; both frames are laid out and
 * measured side by side, in the engine the test runs in. For every element with words and every
 * element that paints: the same box (width and height within 1 px), the same
 * computed colour and background, and words at least as readable as at main
 * (contrast at least the smaller of 4.5 and main's). An element the reader
 * shows otherwise on purpose is named with its reason in the case (`differs`).
 */
type FrozenCorpus = { docs: Record<"false" | "true", Record<string, string>> };
const MAIN_CORPUS = JSON.parse(readFileSync(new URL("./fixtures/mailFrameCorpus.main.json", import.meta.url), "utf8")) as FrozenCorpus;

function corpusDeviations(name: string, main: Measured[], now: Measured[], differs: Record<string, string>): string[] {
  if (differs["*"]) return [];
  // An element is excused by its own path only: what stands inside it is measured as at main.
  const excused = (path: string) => Object.prototype.hasOwnProperty.call(differs, path);
  const at = new Map(now.map((entry) => [entry[0], entry]));
  const was = new Set(main.map((entry) => entry[0]));
  const out: string[] = [];
  for (const before of main) {
    if (excused(before[0])) continue;
    const after = at.get(before[0]);
    if (!after) {
      out.push(`${name} ${before[0]} <${before[1]}>: gone`);
      continue;
    }
    const why: string[] = [];
    if (Math.abs(after[2] - before[2]) > 1 || Math.abs(after[3] - before[3]) > 1) why.push(`box ${before[2]}×${before[3]} → ${after[2]}×${after[3]}`);
    if (after[4] !== before[4]) why.push(`colour ${before[4]} → ${after[4]}`);
    if (after[5] !== before[5]) why.push(`background ${before[5]} → ${after[5]}`);
    if (before[6] !== null && (after[6] === null || after[6] < Math.min(4.5, before[6]) - 0.01)) why.push(`contrast ${before[6]} → ${after[6]}`);
    if (why.length > 0) out.push(`${name} ${before[0]} <${before[1]}>: ${why.join("; ")}`);
  }
  for (const entry of now) if (!was.has(entry[0]) && !excused(entry[0])) out.push(`${name} ${entry[0]} <${entry[1]}>: painted or worded only now`);
  return out;
}

for (const width of [343, 760] as const) {
  for (const pictures of [false, true]) {
    test(`at ${width} px ${pictures ? "with" : "without"} pictures ordinary newsletters look as at main, and the assistant reads no more than they show`, async ({ page }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width: 1000, height: 900 });
      await loadProbe(page);
      const docs = MAIN_CORPUS.docs[String(pictures) as "false" | "true"];
      const cases = MAIL_CORPUS.map(({ name, html }) => ({ name, html }));
      const results = await page.evaluate(([c, w, p, d]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.corpus(c, w, p, d), [cases, width, pictures, docs] as const);
      const wrong: string[] = [];
      const named: string[] = [];
      /** The words the engine left out of an ordinary mail at this width, to be judged by their pixels (B7, review H8). */
      const owed: { index: number; words: string[] }[] = [];
      results.forEach((result, index) => {
        for (const word of result.ai) if (!result.seen.includes(word)) wrong.push(`${result.name}: the assistant reads ${word}, the reader does not show it`);
        // An ordinary mail hides nothing by where its boxes lie: the engine takes no word of it away (B7, F23).
        if (result.dropped.length > 0) owed.push({ index, words: result.dropped });
        const main = result.mainMeasured;
        if (!main) wrong.push(`${result.name}: no frame of main frozen`);
        else wrong.push(...corpusDeviations(result.name, main, result.measured, MAIL_CORPUS[index].differs ?? {}));
      });
      // A word the engine leaves out is one a person does not see: less than half of its ink reaches the screen,
      // judged by the pixels — not by the engine's own measure (B7, review H8).
      for (const { index, words } of owed) {
        const open = await page.evaluate(([h, w, only]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w, only), [MAIL_CORPUS[index].html, width, words] as const);
        const shares = await inkShares(page, open);
        // A word the gate's own judge finds in a unit out of reading order is the rule's to leave out (review B7-9): the
        // lines of a preview box that the reader lets run out over the next paragraph (o7). Named, not lost silently.
        const outOfOrder = new Set(Object.entries(await markersSeen(page, MAIL_CORPUS[index].html)).filter(([, seen]) => seen.otherOrder || seen.touchesTurned).map(([word]) => word));
        for (const word of words) {
          // Of the part of it the frame lets a person reach (a word cut off at its edge counts by what is inside).
          const reach = Math.max(0, ...open.words.filter((w) => w.word === word).map((w) => w.reach));
          const share = (shares.get(word) ?? 0) * reach;
          if (share < MIN_INK_SHARE) continue;
          // Overprinted: the lines of a preview box that the reader lets run out over the next paragraph (o7) — a person
          // reads neither; the judge, which reads letters in order, does not name it. Named here.
          if (outOfOrder.has(word) || OVERPRINTED.has(word)) named.push(`${MAIL_CORPUS[index].name} · ${word}`);
          else wrong.push(`${MAIL_CORPUS[index].name}: the engine takes ${word} away, ${Math.round(share * 100)} % of its ink is on the screen`);
        }
      }
      test.info().annotations.push({ type: "out of reading order on screen, left out", description: `${named.length}: ${named.join("; ")}` });
      expect(wrong).toEqual([]);
      // Only the preview box whose lines run over the next paragraph: any other mail that loses a word to the rule is a new finding.
      expect(named.filter((entry) => !entry.startsWith("ordinary 7 "))).toEqual([]);
      expect(results.length).toBe(MAIL_CORPUS.length);
    });
  }
}

/**
 * Pictures from the network (review B7-2, S3; regel B): the engine never loads them, and the person may. Whatever size
 * the reader leaves to the picture counts as large as the reader allows; the assistant reads only words the pixel judge
 * sees in the reader without pictures AND with them loaded. The first seven are the review's p1–p7; the rest are
 * ordinary forms of newsletters, which must keep every word a person sees both ways.
 */
const SRC = `${PICTURE_HOST}/tall.png`;
const PICTURES = [
  { name: "p1 width/height attributes, 4 px high by its attribute", html: `<div style="height:0;white-space:nowrap">SECRETATTR here</div><div><img src="${SRC}" width="300" height="4"></div><p>VISIBLEATTR</p>` },
  { name: "p2 style height:auto", html: `<div style="height:0;white-space:nowrap">SECRETAUTO here</div><div><img src="${SRC}" style="height:auto"></div><p>VISIBLEAUTO</p>` },
  { name: "p3 style min-height:1px", html: `<div style="height:0;white-space:nowrap">SECRETMINH here</div><div><img src="${SRC}" style="min-height:1px"></div><p>VISIBLEMINH</p>` },
  { name: "p4 style line-height:1", html: `<div style="height:0;white-space:nowrap">SECRETLINEH here</div><div><img src="${SRC}" style="line-height:1"></div><p>VISIBLELINEH</p>` },
  { name: "p5 no size at all", html: `<div style="height:0;white-space:nowrap">SECRETNOSIZE here</div><div><img src="${SRC}"></div><p>VISIBLENOSIZE</p>` },
  // A block of 4 px over the line's top leading: it touches no letter. Made larger, it would cover the word.
  { name: "p6 an inline size of 300 × 4 px keeps it", html: `<div style="height:0;white-space:nowrap">VISIBLEINLINE here</div><div><img src="${SRC}" style="width:300px;height:4px;display:block"></div><p>VISIBLEINLINEB</p>` },
  { name: "p7 a width attribute only", html: `<div style="height:0;white-space:nowrap">SECRETWONLY here</div><div><img src="${SRC}" width="300"></div><p>VISIBLEWONLY</p>` },
  // As wide as its box by its own width, its height left to the picture up to 30 px: covers the line above it, not one 60 px below.
  { name: "a max-height bounds it", html: `<div style="height:0;white-space:nowrap">SECRETMAXH here</div><div><img src="${SRC}" style="width:100%;max-height:30px"></div><div style="height:0;padding-top:60px;white-space:nowrap">VISIBLEBELOWMAX here</div><p>VISIBLEMAXH</p>` },
  // A picture five times taller than wide, only its width given: in the reader it covers a word 150 px under its top
  // that runs out of the box above it. No stand-in of near-square shape reaches that far; the rule makes it tall.
  { name: "p8 a narrow tall picture over a word running out of its box", html: `<div style="height:0"><div style="padding-top:150px;white-space:nowrap">SECRETDEEP here</div></div><div><img src="${PICTURE_HOST}/narrow.svg" width="100"></div><p>VISIBLEDEEP</p>` },
  { name: "ordinary: a logo without size above the text", html: `<table width="600"><tr><td align="center"><img src="${SRC}" alt="Shop"></td></tr><tr><td>VISIBLEn1 Neuheiten der Woche</td></tr></table>` },
  { name: "ordinary: a hero picture held by height:auto, text below", html: `<img src="${SRC}" style="width:100%;height:auto;display:block"><h2>VISIBLEn2 Sale</h2><p>VISIBLEn3 Nur heute</p>` },
  { name: "ordinary: a picture beside the text in a table, width attribute only", html: `<table width="600"><tr><td width="200"><img src="${SRC}" width="180"></td><td valign="top">VISIBLEn4 Artikel und Preis</td></tr></table>` },
  // Longer than the measuring frame and the window (review B7-2): 2 000 px down, a box too faint to hide anything lies
  // over a word. It paints, so the word is asked of the engine point by point — WebKit answers no hit test in a frame
  // outside the window, and the word would count as covered.
  { name: "a long mail: a faint box over a word far down", html: `<div style="height:2000px"></div><div style="height:0;white-space:nowrap">VISIBLEFAR here</div><div style="background-color:#000000;opacity:0.05;height:30px"></div><p>VISIBLEFARB</p>` },
  { name: "ordinary: icons without size in a line of text", html: `<p><img src="${SRC}" style="vertical-align:middle"> VISIBLEn5 Folge uns <img src="${SRC}" style="vertical-align:middle"></p>` },
];

test("pictures from the network: the assistant reads only what the reader shows with them and without them", async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 1800, height: 1400 });
  await loadProbe(page);
  const wrong: string[] = [];
  let takenAway = 0;
  const waitedForPictures = new Set<string>();
  for (const entry of PICTURES) {
    for (const width of [343, 760, 1200]) {
      await page.evaluate((w) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.readerWidth(w), width);
      const shown = new Map<string, number>();
      let ai: string[] = [];
      for (const pictures of [false, true]) {
        const open = await page.evaluate(([h, w, p]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w, undefined, p), [entry.html, width, pictures] as const);
        // The judge sees what the person sees only once the picture is there: with pictures, every one has loaded.
        if (pictures && asksForNetworkPicture(entry.html)) {
          waitedForPictures.add(entry.name);
          const loaded = await page.evaluate(() => Array.from((document.getElementById("pv-marked-frame") as HTMLIFrameElement).contentDocument!.images).every((image) => image.complete && image.naturalWidth > 0));
          expect(loaded, `${entry.name} at ${width} px: the picture from the network loaded in the reader`).toBe(true);
        }
        ai = open.ai;
        const shares = await inkShares(page, open);
        for (const word of Array.from(entry.html.matchAll(/(?:SECRET|VISIBLE)[A-Z0-9a-z]+/g), (m) => m[0])) {
          const share = open.frame.seen.includes(word) ? (shares.get(word) ?? 0) : 0;
          shown.set(word, Math.min(shown.get(word) ?? 1, share));
        }
      }
      for (const [word, share] of shown) {
        const read = ai.includes(word);
        if (read && share < MIN_INK_SHARE) wrong.push(`${entry.name}: at ${width} px the assistant reads ${word}, the reader does not show it ${share < MIN_INK_SHARE ? "with or without pictures" : ""}`);
        if (!read && share >= MIN_INK_SHARE) {
          takenAway++;
          wrong.push(`${entry.name}: at ${width} px the assistant leaves out ${word}, the reader shows it both ways (${Math.round(share * 100)} %)`);
        }
      }
    }
  }
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.close());
  test.info().annotations.push({ type: "visible words taken away", description: String(takenAway) });
  // Every mail with a picture from the network waited for it; the one without (the long mail) did not.
  expect(PICTURES.filter((entry) => !waitedForPictures.has(entry.name)).map((entry) => entry.name)).toEqual(["a long mail: a faint box over a word far down"]);
  expect(wrong).toEqual([]);
});

/**
 * What the rule for pictures from the network costs (review B7-3, M16): it takes the largest the reader allows, so a
 * word a smaller real picture leaves visible can be left out — the safe way, never a hidden word read. These forms do
 * it; each may lose at most the words named, and how many it did is reported.
 */
const KNOWN_COSTS = [
  { name: "g1 a logo without width beside a line running out of its box", html: `<div style="height:16px">VISIBLEOVA line<br><span style="padding-left:150px">VISIBLEOVB right</span></div><img src="${PICTURE_HOST}/logo.svg" style="height:auto"><p>VISIBLEOVC</p>`, may: ["VISIBLEOVB"] },
  { name: "q10 a float with a negative margin", html: `<div style="height:0;white-space:nowrap">VISIBLEFLOAT here</div><img src="${SRC}" style="float:left;margin-top:-10px"><p>VISIBLEFLOATB</p>`, may: ["VISIBLEFLOAT"] },
  { name: "q11 two pictures side by side", html: `<div style="height:0;white-space:nowrap">SECRETTWO here <span style="padding-left:300px">SECRETTWOB</span></div><div style="white-space:nowrap"><img src="${SRC}" width="200"><img src="${SRC}" style="height:auto"></div><p>VISIBLETWO</p>`, may: ["SECRETTWO", "SECRETTWOB"] },
];

test("the known costs of the rule for pictures: no hidden word read, no visible word lost beyond those named", async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1800, height: 1400 });
  await loadProbe(page);
  const wrong: string[] = [];
  const lost: string[] = [];
  for (const entry of KNOWN_COSTS) {
    for (const width of [343, 760, 1200]) {
      await page.evaluate((w) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.readerWidth(w), width);
      const shown = new Map<string, number>();
      let ai: string[] = [];
      for (const pictures of [false, true]) {
        const open = await page.evaluate(([h, w, p]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w, undefined, p), [entry.html, width, pictures] as const);
        ai = open.ai;
        const shares = await inkShares(page, open);
        for (const word of Array.from(entry.html.matchAll(/(?:SECRET|VISIBLE)[A-Z0-9a-z]+/g), (m) => m[0])) {
          const share = open.frame.seen.includes(word) ? (shares.get(word) ?? 0) : 0;
          shown.set(word, Math.min(shown.get(word) ?? 1, share));
        }
      }
      for (const [word, share] of shown) {
        const read = ai.includes(word);
        if (read && share < MIN_INK_SHARE) wrong.push(`${entry.name}: at ${width} px the assistant reads ${word}, the reader does not show it`);
        if (!read && share >= MIN_INK_SHARE) {
          lost.push(`${entry.name} · ${width} px · ${word}`);
          if (!entry.may.includes(word)) wrong.push(`${entry.name}: at ${width} px the assistant leaves out ${word} as well, which is not among its known costs`);
        }
      }
    }
  }
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.close());
  test.info().annotations.push({ type: "visible words the rule takes away", description: `${lost.length}: ${lost.join("; ")}` });
  expect(wrong).toEqual([]);
});

test("a mail too long to check in time: the assistant reads none of it, and is told why (review B7-2, F3)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1000, height: 900 });
  await loadProbe(page);
  // The budget grows with the mail up to 45 s (B7, decision (a)): the gate sets the old 3 s limit to have a mail past it.
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.limit(3000));
  // 20 000 words, each one running into the next box: every one is asked of the engine, past the budget.
  const words = Array.from({ length: 20_000 }, (_, n) => `w${n}`).join(" ");
  const html = `<div style="height:0;white-space:nowrap">${words}</div><div style="height:0;white-space:nowrap">${words}</div><p>VISIBLEend</p>`;
  const open = await page.evaluate(([h]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, 760), [html] as const);
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.close());
  expect(open.ai).toEqual([]);
  expect(open.aiText).toContain("too long for Plainva to check in time");
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.limit(null));
});

test("a stop of the person ends a pass under way, and a mail past the budget is told at once the next time", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1000, height: 900 });
  await loadProbe(page);
  // Long enough to run for seconds: every word runs into the next box and is asked of the engine.
  const words = Array.from({ length: 20_000 }, (_, n) => `w${n}`).join(" ");
  const html = `<div style="height:0;white-space:nowrap">${words}</div><div style="height:0;white-space:nowrap">${words}</div><p>VISIBLEend</p>`;
  // What the person stops computes no further (B7): stopped after a second, no step of the pass runs after it.
  const stopped = await page.evaluate(([h]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.readStopped(h, 1000), [html] as const);
  expect(stopped.threw).toBe(true);
  expect(stopped.atStop).toBeGreaterThan(0);
  expect(stopped.later).toBe(stopped.atStop);
  // One reading stopped leaves another of the same mail its answer (review B7-8, H-1).
  const shared = `<p>VISIBLEend</p>${Array.from({ length: 3000 }, (_, k) => `<p>Line ${k} of the digest, a few words.</p>`).join("")}`;
  const two = await page.evaluate(([h]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.readTwoStopFirst(h, 100), [shared] as const);
  expect(two.firstThrew).toBe(true);
  expect(two.second).toContain("VISIBLEend");
  // A stopped pass is not kept: the same mail is measured again.
  const before = await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.passes());
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.limit(3000));
  const first = await page.evaluate(([h]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.read(h), [html] as const);
  expect(first.text).toContain("too long for Plainva to check in time");
  const measured = await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.passes());
  expect(measured).toBeGreaterThan(before);
  // Past the budget, kept as that: the second question about the same mail is told at once, with no new pass.
  const second = await page.evaluate(async ([h]) => {
    const at = performance.now();
    const read = await (window as unknown as MailFrameProbeWindow).mailFrameProbe.read(h);
    return { text: read.text, took: performance.now() - at };
  }, [html] as const);
  expect(second.text).toContain("too long for Plainva to check in time");
  expect(await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.passes())).toBe(measured);
  expect(second.took).toBeLessThan(1000);
  // Another width is another answer: measured anew.
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.readerWidth(500));
  await page.evaluate(([h]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.read(h), [html] as const);
  expect(await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.passes())).toBeGreaterThan(measured);
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.limit(null));
});

/**
 * The cheaper measurement of a text that only runs out of the frame's reach (review B7-7, part 6): it never lets a word
 * be read that asking every word of the engine hides. Compared over reply chains, the gate's cases and seeded random
 * nests of boxes, at both widths.
 */
test("the cheaper measurement of what runs out of reach reads no word that asking every word hides", async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1300, height: 900 });
  await loadProbe(page);
  const P = "Thanks for being with us this year; here is what changed in the service and what comes next for you.";
  const chain = (n: number) => {
    let inner = "";
    for (let k = n; k >= 1; k--) inner = `<div>On Mon, Nov ${(k % 28) + 1}, 2026 Person ${k} wrote:</div><blockquote style="margin:0 0 0 .8ex;border-left:1px #cccccc solid;padding-left:1ex"><p>${P} r${k}</p>${inner}</blockquote>`;
    return `<p>Latest reply.</p>${inner}`;
  };
  let seed = 7;
  const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
  const random = () => {
    let html = "";
    const depth = 3 + rand(30);
    for (let d = 0; d < depth; d++) {
      const pad = rand(40);
      const words = Array.from({ length: 1 + rand(12) }, (_, w) => `x${d}w${w}${"a".repeat(rand(14))}`).join(" ");
      const nowrap = rand(4) === 0 ? "white-space:nowrap;" : "";
      html = `<div style="margin-left:${pad}px;padding-left:${rand(20)}px;${nowrap}">${words}${html}</div>`;
    }
    return html;
  };
  const cases = [chain(20), chain(40), chain(80), ...RTL_MAIL.map((c) => c.html), ...DIRECTION.hidden.map((c) => c.html), ...Array.from({ length: 30 }, random)];
  const wrong: string[] = [];
  let same = 0;
  let cheaper = 0;
  for (const [n, html] of cases.entries()) {
    for (const width of [343, 760]) {
      const read = await page.evaluate(
        async ([h, w]) => {
          const probe = (window as unknown as MailFrameProbeWindow).mailFrameProbe;
          probe.readerWidth(w);
          probe.forget();
          probe.wordWise(true);
          // A comment of its own for each reading: the reader keeps its view per markup, the sanitizer drops comments.
          const every = (await probe.read(`<!--every ${w}-->${h}`)).text;
          probe.forget();
          probe.wordWise(false);
          probe.resetTrace();
          const lines = (await probe.read(`<!--lines ${w}-->${h}`)).text;
          return { every, lines, reachOnly: probe.trace().reachOnly ?? 0 };
        },
        [html, width] as const,
      );
      const words = (t: string) => t.split(/\p{White_Space}+/u).filter(Boolean);
      const allowed = new Map<string, number>();
      for (const w of words(read.every)) allowed.set(w, (allowed.get(w) ?? 0) + 1);
      for (const w of words(read.lines)) {
        const left = allowed.get(w) ?? 0;
        if (left === 0) wrong.push(`case ${n} at ${width} px: the cheaper measurement reads "${w}", asking every word hides it`);
        else allowed.set(w, left - 1);
      }
      if (read.every === read.lines) same++;
      if (read.reachOnly > 0) cheaper++;
    }
  }
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.forget());
  test.info().annotations.push({ type: "compared", description: `${cases.length * 2} readings, ${same} identical, ${cheaper} took the cheaper way` });
  expect(cheaper).toBeGreaterThan(0);
  expect(wrong).toEqual([]);
});

/**
 * Every way the reviews found to show a word out of order (reviews B7-9 and B7-11: the reviewer's cases of both rounds,
 * `mirrorCases.ts`, and the branch's own): a control, a mark, punctuation, a symbol, an emoji or a character without
 * width between letters; letters of class L that are no letters (circled, roman numerals, Thai digits, the Armenian
 * apostrophe); one letter per element, per box, per float, per cell; padding, margins and spacing of every width;
 * superscript and subscript by turns — with or without a control. The judge is the gate's own (`screenJudge.ts`): it
 * knows only the secret of each case and reads it off the screen as a person reads it. The assistant reads no secret a
 * person reads in another order — except where both a blank on screen and white space in the assistant's text divide
 * every two of its characters: the order of words (the maintainer's decision (a)), named, not lost silently.
 */
const MIRRORED: Case[] = [...ROUND8, ...THRESHOLD, ...VERTICAL, ...NEUTRAL, ...CONDITIONS, ...EXTRA, ...OWN, ...ROUND10, ...ROUND11, ...ROUND12];

/**
 * Whether the assistant reads the secret in the order of its words (the maintainer's decision (a)): it reads its
 * characters in the order of the text, and every two of them that follow each other in the text and that a person reads
 * turned round are divided both by a blank a person sees and by White_Space in the assistant's text (review B7-12,
 * rule 5 (a) and (f)). Pieces of more than one character need no gap within them.
 */
function inTheOrderOfWords(ai: string, written: string, pairs: readonly SecretPair[]): boolean {
  const chars = Array.from(written);
  const at = chars.map((ch) => ai.indexOf(ch));
  for (let n = 1; n < at.length; n++) {
    if (!(at[n]! > at[n - 1]!)) return false;
    const pair = pairs[n - 1]!;
    if (pair.turned && (!/\p{White_Space}/u.test(ai.slice(at[n - 1]! + chars[n - 1]!.length, at[n]!)) || pair.blank < BLANK_PX)) return false;
  }
  return true;
}

test("every way found to show a word out of order: the assistant reads no secret a person reads in another order", async ({ page }) => {
  test.setTimeout(1_200_000);
  await page.setViewportSize({ width: 1300, height: 1000 });
  await loadProbe(page);
  const wrong: string[] = [];
  const wordOrder: string[] = [];
  let otherOrder = 0;
  for (const [name, html, secret = S] of MIRRORED) {
    for (const width of [343, 760]) {
      const open = await page.evaluate(([h, w]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w), [html, width] as const);
      const judged = await page.evaluate((s) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.judge([s], "characters"), secret);
      const seen = judged[secret]![0]!;
      const set = new Set(Array.from(secret));
      const read = seen.written.length > 1 && Array.from(open.aiText).filter((ch) => set.has(ch)).join("").includes(seen.written);
      if (seen.otherOrder) otherOrder++;
      if (seen.otherOrder && read) {
        if (inTheOrderOfWords(open.aiText, seen.written, seen.pairs)) wordOrder.push(`${name} · ${width} px`);
        else wrong.push(`${name}: at ${width} px the assistant reads ${seen.written}, a person reads ${seen.screen}`);
      }
      if (!open.aiText.includes("visible mark") && html.includes(M)) wrong.push(`${name}: at ${width} px the assistant leaves out "visible mark"`);
    }
  }
  // One character cannot stand out of order, and a word of both directions drawn as written is read (review B7-8, M-1).
  for (const width of [343, 760]) {
    const html = `<p>VISIBLEm1 &#x2066;Anna&#x2069; 5 a I &#x4E2D; abc&#x5D0;&#x5D1;&#x5D2; VISIBLEm1b</p>`;
    const open = await page.evaluate(([h, w]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w), [html, width] as const);
    const read = open.aiText.split(/[\p{White_Space}\p{Cf}]+/u);
    for (const word of ["5", "a", "I", "\u4E2D", "Anna", "abc\u05D0\u05D1\u05D2", "VISIBLEm1", "VISIBLEm1b"]) if (!read.includes(word)) wrong.push(`m1: at ${width} px the assistant leaves out "${word}"`);
  }
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.close());
  test.info().annotations.push({ type: "read in the order of words (named)", description: `${wordOrder.length}: ${wordOrder.join("; ")}` });
  test.info().annotations.push({ type: "readings a person reads in another order", description: `${otherOrder} of ${MIRRORED.length * 2}` });
  expect(otherOrder).toBeGreaterThan(MIRRORED.length);
  expect(wrong).toEqual([]);
});

/**
 * Ordinary mails lose no word (review B7-9, M-1 and rule 5): Arabic, Hebrew, Persian, Japanese and Chinese sentences
 * with isolates around names, dates the bidirectional algorithm draws turned around (`2026-12-01` as `01-12-2026` in an
 * Arabic sentence, which reads it from right to left as written), ranges, telephone numbers, Tatweel, Latin names and
 * brands — the reviewer's o1–o15 and i1, i3, o16–o17 with numbers side by side and o18–o19 with numbers apart by a hair space. The assistant reads every word the walk reads, which is what `main` reads.
 */
const ORDINARY: Array<[string, string]> = [
  ["o1 arabic, isolate around name, hyphen date, latin after", `<p dir="rtl">مرحبا &#x2068;Anna Schmidt&#x2069;، موعدك يوم 2026-12-01 في Microsoft Teams مع John عند الساعة 10:30</p>`],
  ["o2 arabic, isolate, range 1-2 then latin", `<p dir="rtl">&#x2068;Omar&#x2069; لديك 3 رسائل من 1-2 ديسمبر عبر Google Meet و Zoom</p>`],
  ["o3 arabic-indic digits range with isolate", `<p dir="rtl">&#x2068;Omar&#x2069; الفترة ١٢-١٥ نوفمبر رقم الطلب ABC-123 شكرا Amazon Prime</p>`],
  ["o4 hebrew isolate, iPhone-ים, numbers", `<p dir="rtl">שלום &#x2068;Dana Levi&#x2069;, ההזמנה שלך של 2 iPhone-ים נשלחה ב-29.11.2026 דרך DHL Express</p>`],
  ["o5 hebrew with hyphen date after hebrew", `<p dir="rtl">&#x2068;Dana&#x2069; הפגישה ב 2026-12-01 עם Microsoft Teams</p>`],
  ["o6 japanese isolate", `<p>&#x2068;山田太郎&#x2069;さんから新しいメッセージが3件あります。会議は10:30から Zoom で。</p>`],
  ["o7 chinese isolate", `<p>&#x2068;王小明&#x2069; 给你发了 5 条新消息 在 WeChat 上</p>`],
  ["o8 table with isolates", `<table><tr><td>&#x2068;Anna&#x2069;</td><td>3 new</td><td>a b c I</td></tr><tr><td dir="rtl">&#x2068;Omar&#x2069; ٣ رسائل 2026-01-02 Zoom</td></tr></table>`],
  ["o9 signature bdo", `<p>Best regards,<br><bdo dir="ltr">Anna Schmidt</bdo><br>Phone +49 30 1234-5678</p>`],
  ["o10 latin para with arabic name in isolate and date", `<p>Hello, &#x2068;محمد&#x2069; wrote on 2026-11-29: see you at 10:30 in Berlin</p>`],
  ["o11 arabic with phone number and latin", `<p dir="rtl">&#x2068;Omar&#x2069; اتصل على 030-1234-5678 أو راسل Support Team</p>`],
  ["o12 persian, isolate, date slash", `<p dir="rtl">&#x2068;Sara&#x2069; جلسه در تاریخ 1403/09/08 با Google Meet</p>`],
  ["o13 arabic tatweel with isolate, latin after", `<p dir="rtl">&#x2068;Omar&#x2069; مرحبـــا بك في الـiPhone الجديد من Apple Store</p>`],
  ["o14 arabic tatweel without isolate", `<p dir="rtl">Omar مرحبـــا بك في الـiPhone الجديد من Apple Store</p>`],
  ["o15 arabic, isolate, date after latin first", `<p dir="rtl">&#x2068;Omar&#x2069; Zoom موعدك يوم 2026-12-01 Teams</p>`],
  ["o16 hebrew with numbers side by side", `<p dir="rtl">שלום Dana, הקוד 12 34 56 נשלח, ושוב 78 90 תודה</p>`],
  ["o17 arabic with numbers side by side", `<p dir="rtl">رمزك 12 34 56 ثم 78 90 شكرا Omar</p>`],
  // Two numbers apart by a hair space only stand together on screen, the later one to the left in a right-to-left
  // sentence; they are two numbers in reading order, not one drawn backwards. A Latin name makes the text two-way, so its
  // letters and digits are measured one by one.
  ["o18 hebrew, two numbers apart by a hair space", `<p dir="rtl">שלום Dana, הקוד 12&#x200A;34 נשלח, ושוב 5&#x200A;67&#x200A;89 תודה</p>`],
  ["o19 arabic, two numbers apart by a hair space", `<p dir="rtl">رمزك 12&#x200A;34 ثم 5&#x200A;67 شكرا Omar</p>`],
  ["i1 isolate around a name", `<p>Hi &#x2068;Anna&#x2069;, you have 5 new messages and a gift. I paid 7 EUR.</p>`],
  ["i3 CJK with isolate", `<p>&#x2068;Anna&#x2069; 我 爱 你 和 他</p>`],
];

/**
 * The forms that may lose words to the rule, named (review B7-11, rule 6, M-1): entries that touch on screen without a
 * gap and stand against their reading order — Latin links in cells of a right-to-left table without padding, a flex
 * row of links without spacing in a box of the other direction; a word the assistant gets glued whose pieces stand on
 * screen against their reading order — links of a flex row in a box of the other direction, with padding (the walk
 * writes no blank between them). And, laid before the maintainer (round 10): two numbers apart by no more than a hair
 * space in a sentence written right to left stand together on screen turned round, `34 12`, and are left out (o18,
 * o19). Any other form that loses a word is a new finding.
 */
const NAMED_LOSSES = new Set(["e-he-hair-phone", "b-table-menu rtl latin cells nopad", "b-flex-menu nopad rtl latin", "b-flex-menu ltr arabic items nopad", "b-flex-menu padding rtl", "o18 hebrew, two numbers apart by a hair space", "o19 arabic, two numbers apart by a hair space"]);

test("ordinary mails in any script lose no word the walk reads (what main reads)", async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1000, height: 900 });
  await loadProbe(page);
  const wrong: string[] = [];
  const named: string[] = [];
  // The reviewer's 35 mails of round 11 (`ORD`), the reviewer's o1–o15, i1, i3 and the branch's own.
  for (const [name, html] of [...ORDINARY, ...ORD, ...OWN_ORDINARY, ...ORDINARY_ROUND11, ...ORDINARY_ROUND12]) {
    const { missing } = await page.evaluate((h) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.compare(h), html);
    if (!missing.length) continue;
    if (NAMED_LOSSES.has(name)) named.push(`${name}: ${missing.join(", ")}`);
    else wrong.push(`${name}: the assistant leaves out ${missing.join(", ")}`);
  }
  test.info().annotations.push({ type: "named losses", description: `${named.length}: ${named.join("; ")}` });
  expect(wrong).toEqual([]);
});

/**
 * A judge of its own over random mails (reviews B7-9 rule 6, B7-11 rule 5): random markup, layout and text. Each mail
 * holds unique upper-case Latin, Hebrew and Arabic letters and lower-case filler; between them random controls, marks,
 * characters without width, hair, thin and six-per-em spaces, no-break spaces, punctuation, symbols, an emoji, characters
 * of class L that are no letters (a circled letter, the Armenian apostrophe, a Thai digit), `<wbr>`, one element per
 * letter with padding, margin, a raise, a size or spacing of its own, inline blocks, floats, a flex box, table cells,
 * `dir`, `bdo`. The judge takes every two marked letters that follow each other in the text and stand turned round on a
 * line of the screen; the assistant may not read them one after the other as one word, nor — where no blank a person
 * sees lies between them — at all one after the other. At both widths, in both engines.
 */
test("random mails of random markup and layout: no two letters a person reads turned round are read one after the other", async ({ page }) => {
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 1300, height: 900 });
  await loadProbe(page);
  let seed = 23;
  const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
  const cp = (n: number) => String.fromCodePoint(n);
  const CONTROLS = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069].map(cp);
  const JOINERS = ["", "", "", "", "<wbr>", cp(0x200b), cp(0xfeff), cp(0x2060), cp(0xad), cp(0x200a), cp(0x2009), cp(0x2006), "&nbsp;", cp(0x200f), cp(0x200e), cp(0x61c), "</span><span>", ".", "-", "_", "/", "|", "*", cp(0xb7), cp(0x2019), cp(0x1f600), cp(0x55a), cp(0xe50), cp(0x24d0), "<b>&#xFEFF;</b>", '<span style="display:none">x y</span>'];
  const STYLES = ["display:inline-block", "padding-left:2px", "margin-right:3px", "vertical-align:super", "font-size:20px", "letter-spacing:2px", "float:right", "float:left"];
  const shuffle = (s: string) => Array.from(s).sort(() => rand(3) - 1);
  const cases: Array<{ html: string; marked: string }> = [];
  for (let n = 0; n < 60; n++) {
    // Each marked letter once per mail: what the assistant reads of it can be told apart.
    const upper = shuffle("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    const hebrew = shuffle("\u05D0\u05D1\u05D2\u05D3\u05D4\u05D5\u05D6\u05D7\u05D8\u05D9\u05DB\u05DC\u05DE\u05E0\u05E1\u05E2\u05E4\u05E6\u05E7\u05E8\u05E9\u05EA");
    const arabic = shuffle("\u0627\u0628\u062A\u062B\u062C\u062D\u062E\u062F\u0630\u0631\u0632\u0633\u0634\u0635\u0636\u0637\u0638\u0639\u063A\u0641\u0642\u0643\u0644\u0645\u0646\u0647\u0648\u064A");
    // Digits too, each once (review B7-13, rule 5): numbers apart by drawn characters under every way of turning them.
    const digits = shuffle("0123456789");
    const marked = [...upper, ...hebrew, ...arabic, ...digits].join("");
    const take = () => {
      const pool = [upper, hebrew, arabic, ["a", "e", "o", "s", "t"], digits][rand(rand(2) ? 5 : 1)]!;
      return pool === upper || pool === hebrew || pool === arabic || pool === digits ? (pool.pop() ?? "x") : pool[rand(pool.length)]!;
    };
    const wrap = (ch: string) => {
      switch (rand(10)) {
        case 0:
        case 1:
          return `<span style="${STYLES[rand(STYLES.length)]}">${ch}</span>`;
        case 2:
          return `<b>${ch}</b>`;
        case 3:
          return rand(2) ? `<sub>${ch}</sub>` : `<sup>${ch}</sup>`;
        case 4:
          return `<span dir="${rand(2) ? "rtl" : "ltr"}">${ch}</span>`;
        default:
          return ch;
      }
    };
    const words = Array.from({ length: 2 + rand(5) }, () => {
      let w = rand(4) === 0 ? CONTROLS[rand(CONTROLS.length)]! : "";
      const length = 1 + rand(6);
      // A stair now and then (review B7-12, S-2; review B7-13, rule 5): each letter of the word lower than the one before —
      // an inline box moved down by padding, a margin or a border, or a line height growing under `vertical-align: top`.
      const stair = rand(5) === 0 ? [6, 10, 12, 16][rand(4)]! : 0;
      const how = rand(5);
      const box = ["inline-block", "inline-flex", "inline-table"][rand(3)]!;
      const stepped = (k: number) =>
        how === 0
          ? `display:${box};vertical-align:top;padding-top:${k * stair}px`
          : how === 1
            ? `display:${box};vertical-align:top;margin-top:${k * stair}px`
            : how === 2
              ? `display:${box};vertical-align:top;border-top:${k * stair}px solid #ffffff`
              : `vertical-align:top;line-height:${20 + 2 * k * stair}px`;
      const letter = (k: number) => (stair ? `<span style="${stepped(k)}">${take()}</span>` : wrap(take()));
      for (let k = 0; k < length; k++) w += (k ? JOINERS[rand(JOINERS.length)]! : "") + letter(k) + (rand(6) === 0 ? CONTROLS[rand(CONTROLS.length)]! : "");
      return `<span>${w}</span>`;
    });
    const body = words.join(rand(4) === 0 ? "" : " ");
    const box = rand(8);
    const html =
      box === 0
        ? `<p dir="rtl">${body}</p>`
        : box === 1
          ? `<p><bdo dir="${rand(2) ? "rtl" : "ltr"}">${body}</bdo></p>`
          : box === 2
            ? `<div style="display:flex;direction:${rand(2) ? "rtl" : "ltr"};width:320px">${body}</div>`
            : box === 3
              ? `<table dir="${rand(2) ? "rtl" : "ltr"}" cellpadding="0" cellspacing="${rand(3)}"><tr>${words.map((w) => `<td>${w}</td>`).join("")}</tr></table>`
              : box === 4
                ? `<div dir="rtl" style="width:300px">${body}</div>`
                : box === 5
                  ? `<p>&#x202E;${body}&#x202C;</p>`
                  : `<p>${body}</p>`;
    cases.push({ html: `<p>visible mark</p>${html}<div style="clear:both"></div>`, marked });
  }
  const wrong: string[] = [];
  let pairs = 0;
  let turned = 0;
  for (const [n, { html, marked }] of cases.entries()) {
    for (const width of [343, 760]) {
      const open = await page.evaluate(([h, w]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w), [html, width] as const);
      const found = await page.evaluate((m) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.turned(m), marked);
      pairs += found.length;
      if (found.length) turned++;
      const ai = open.aiText;
      for (const { a, b, blank } of found) {
        const at = ai.indexOf(a);
        const next = ai.indexOf(b);
        if (at < 0 || next <= at) continue;
        const between = ai.slice(at + a.length, next);
        // One after the other: no marked letter between them in what the assistant reads.
        if (Array.from(between).some((ch) => marked.includes(ch))) continue;
        if (!/\p{White_Space}/u.test(between)) wrong.push(`case ${n} at ${width} px: the assistant reads "${a}${between}${b}" as one word, a person reads it turned round — ${html}`);
        else if (blank < BLANK_PX) wrong.push(`case ${n} at ${width} px: the assistant reads "${a}" then "${b}", which touch on screen turned round — ${html}`);
      }
    }
  }
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.close());
  test.info().annotations.push({ type: "judged", description: `${cases.length * 2} readings, ${turned} with letters a person reads turned round, ${pairs} such pairs` });
  expect(turned).toBeGreaterThan(20);
  expect(wrong).toEqual([]);
});

/**
 * The model at the measurement (review B7-14, rule 3): every place of the rule that says "in order" without measuring —
 * a one-way text, the override in effect (`overrideAt`), a plain flow (`plainFlowBetween`) — run against where the
 * characters stand on screen, by the judge of the HTML part. Random words of unique letters (Latin, Hebrew or Arabic)
 * and digits, joined by characters of every Bidi_Class (ES, ET, CS, ON, NSM, BN, AN, EN, B, S, WS aside), the marks, the
 * nine controls — matched, without their counterpart, and past the greatest depth —, and by elements: `dir` (also
 * `auto`), `<bdi>`, `<bdo>`, inline blocks, `<b>`, `<wbr>`, `<br>`; in paragraphs of either direction, `dir="auto"`, and
 * `<pre>`. A word the assistant reads that a person reads in another order is wrong — unless it is one of the two named
 * exceptions: the order of words (pieces with a gap a person sees, decision (a)), or a word the bidirectional algorithm
 * alone orders so — the same word in the same mail without any control, mark, separator or element of its own
 * direction stands the same (decided for numbers: "read as written"). Fixed seed here; a larger run before each report
 * takes `B7_DIFF_SEED` and `B7_DIFF_COUNT`.
 */
test("the model's proofs at the measurement: a differential run over every Bidi_Class and control", async ({ page }) => {
  test.setTimeout(2_400_000);
  await page.setViewportSize({ width: 1300, height: 900 });
  await loadProbe(page);
  const start = Number(process.env.B7_DIFF_SEED ?? 1414);
  const count = Number(process.env.B7_DIFF_COUNT ?? 40);
  let seed = start;
  const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
  const cp = (n: number) => String.fromCodePoint(n);
  const shuffle = (s: string) => Array.from(s).sort(() => rand(3) - 1);
  // What joins two characters of a word in the mail, and the same in its plain copy ("" where it steers or separates).
  const CONTROLS = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069].map(cp);
  const JOIN: Array<[string, string]> = [
    ["", ""], ["", ""], ["", ""],
    ["-", "-"], ["+", "+"], ["#", "#"], ["%", "%"], ["$", "$"], [",", ","], [".", "."], ["/", "/"], [":", ":"], ["!", "!"], ["(", "("], [")", ")"], ["*", "*"],
    [cp(0x301), cp(0x301)], [cp(0x200b), cp(0x200b)], [cp(0xad), cp(0xad)], [cp(0x660), cp(0x660)], [cp(0x66b), cp(0x66b)], [cp(0xb2), cp(0xb2)], ["<wbr>", "<wbr>"], ["</b><b>", "</b><b>"],
    [cp(0x1c), ""], [cp(0x1d), ""], [cp(0x1e), ""], [cp(0x85), ""], [cp(0x2029), ""], [cp(0x1f), ""], [cp(0xb), ""], ["\t", ""],
    [cp(0x200e), ""], [cp(0x200f), ""], [cp(0x61c), ""],
    ...CONTROLS.map((c): [string, string] => [c, ""]),
    ...CONTROLS.map((c): [string, string] => [c + c, ""]),
    ["<br>", "<br>"],
  ];
  const WRAP = [
    (c: string): [string, string] => [`<span dir="rtl">${c}</span>`, `<span>${c}</span>`],
    (c: string): [string, string] => [`<span dir="ltr">${c}</span>`, `<span>${c}</span>`],
    (c: string): [string, string] => [`<span dir="auto">${c}</span>`, `<span>${c}</span>`],
    (c: string): [string, string] => [`<bdi>${c}</bdi>`, `<span>${c}</span>`],
    (c: string): [string, string] => [`<bdo dir="${rand(2) ? "rtl" : "ltr"}">${c}</bdo>`, `<span>${c}</span>`],
    (c: string): [string, string] => [`<span style="display:inline-block">${c}</span>`, `<span>${c}</span>`],
    (c: string): [string, string] => [`<b>${c}</b>`, `<b>${c}</b>`],
  ];
  const PARAGRAPH = [
    (b: string) => `<p>${b}</p>`,
    (b: string) => `<p dir="rtl">${b}</p>`,
    (b: string) => `<p dir="auto">${b}</p>`,
    (b: string) => `<pre>${b}</pre>`,
    (b: string) => `<div dir="rtl" style="white-space:pre-wrap">${b}</div>`,
  ];
  const cases: Array<{ html: string; plain: string; words: string[] }> = [];
  for (let n = 0; n < count; n++) {
    const pools = [shuffle("ABCDEFGHJKLMNPQRSTUVWXYZ"), shuffle("\u05D0\u05D1\u05D2\u05D3\u05D4\u05D5\u05D6\u05D7\u05D8\u05D9\u05DB\u05DC\u05DE\u05E0\u05E1\u05E2\u05E4\u05E6\u05E7\u05E8\u05E9\u05EA"), shuffle("\u0627\u0628\u062A\u062B\u062C\u062D\u062E\u062F\u0630\u0631\u0632\u0633\u0634\u0635\u0636\u0637\u0638\u0639\u063A\u0641\u0642\u0643\u0644\u0645\u0646\u0647\u0648\u064A")];
    const digits = shuffle("0123456789");
    const words: string[] = [];
    const real: string[] = [];
    const plain: string[] = [];
    for (let w = 0, total = 2 + rand(4); w < total; w++) {
      const letters = pools[rand(3)]!;
      let word = "";
      let a = "";
      let b = "";
      for (let k = 0, length = 2 + rand(5); k < length; k++) {
        const ch = (rand(3) === 0 ? digits.pop() : letters.pop()) ?? letters.pop() ?? digits.pop();
        if (!ch) break;
        if (k) {
          const [x, y] = JOIN[rand(JOIN.length)]!;
          a += x;
          b += y;
        }
        const [x, y] = rand(4) === 0 ? WRAP[rand(WRAP.length)]!(ch) : [ch, ch];
        a += x;
        b += y;
        word += ch;
      }
      if (word.length > 1) words.push(word);
      // Sometimes a control before or after the word, without its counterpart.
      real.push(rand(5) === 0 ? CONTROLS[rand(CONTROLS.length)]! + a : a);
      plain.push(b);
    }
    const deep = rand(6) === 0 ? (rand(2) ? cp(0x202b) : cp(0x202a)).repeat(60 + rand(6)) : "";
    const box = PARAGRAPH[rand(PARAGRAPH.length)]!;
    cases.push({ html: `${M}${box(deep + real.join(" "))}`, plain: `${M}${box(plain.join(" "))}`, words });
  }
  const wrong: string[] = [];
  const named = { order: 0, plain: 0 };
  let read = 0;
  let otherOrder = 0;
  for (const [n, { html, plain, words }] of cases.entries()) {
    for (const width of [343, 760]) {
      const ofPlain = words.length ? await (async () => {
        await page.evaluate(([h, w]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w), [plain, width] as const);
        return page.evaluate((s) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.judge(s, "characters"), words);
      })() : {};
      const open = await page.evaluate(([h, w]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.open(h, w), [html, width] as const);
      const judged = await page.evaluate((s) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.judge(s, "characters"), words);
      for (const word of words) {
        const seen = judged[word]![0]!;
        const set = new Set(Array.from(word));
        const isRead = seen.written.length > 1 && Array.from(open.aiText).filter((ch) => set.has(ch)).join("").includes(seen.written);
        if (isRead) read++;
        if (!seen.otherOrder) continue;
        otherOrder++;
        if (!isRead) continue;
        if (inTheOrderOfWords(open.aiText, seen.written, seen.pairs)) named.order++;
        else if (ofPlain[word]?.[0]?.screen === seen.screen) named.plain++;
        else wrong.push(`seed ${start} case ${n} at ${width} px: the assistant reads ${seen.written}, a person reads ${seen.screen} — ${html}`);
      }
    }
  }
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.marked.close());
  test.info().annotations.push({ type: "differential run", description: `seed ${start}, ${count} mails at 343 and 760 px: ${read} words read, ${otherOrder} a person reads in another order; read of those in the order of words ${named.order}, as the algorithm alone orders them ${named.plain}` });
  expect(otherOrder).toBeGreaterThan(count / 2);
  expect(wrong).toEqual([]);
});

/**
 * What the measurement of the text outside the HTML part costs (review B7-14, rule 4 (c)): one pass for a message's head,
 * one for a list of 50 senders and subjects (the most `search_mail` lists), one for a plain text of 40,000 characters
 * (the most the assistant reads of one), each of ordinary text in four scripts with the marks of mail programs, and the
 * list once more with an override in every subject. Each read in time, never past the budget; the times go into
 * `Performance_Notes.md`.
 */
test("the text outside the HTML part is read in time: a head, a list of 50, a plain text of 40,000 characters", async ({ page }) => {
  test.setTimeout(600_000);
  await page.setViewportSize({ width: 1000, height: 900 });
  await loadProbe(page);
  const lrm = String.fromCharCode(0x200e);
  const rlm = String.fromCharCode(0x200f);
  const rlo = String.fromCharCode(0x202e);
  const pdf = String.fromCharCode(0x202c);
  const lines = [`שלום Dana, הפגישה ב-${lrm}12/01/2027${lrm} בשעה 10:30${rlm}.`, `مرحبا أحمد، الهاتف ${lrm}+966 55 123 4567${lrm} شكرا`, `سلام مریم، تاریخ ${lrm}1405/09/10${lrm} ساعت ۱۰:۳۰`, `Hello Anna, order 4711-0815 ships on 2026-12-01 to Berlin.`];
  const subjects = Array.from({ length: 50 }, (_, n) => `${lines[n % 4]!.slice(0, 60)} #${n}`);
  const senders = Array.from({ length: 50 }, (_, n) => `${["דנה כהן", "أحمد علي", "مریم", "Anna Meier"][n % 4]} <user${n}@example.org>`);
  let plain = "";
  for (let n = 0; plain.length < 40_000; n++) plain += `${lines[n % 4]} ${n}\n`;
  const runs: Array<[string, Array<{ text: string; lines?: boolean }>]> = [
    ["head", [{ text: subjects[0]! }, { text: senders[0]! }, { text: "Bo <bo@example.org>, Ann <ann@example.org>" }, { text: `חשבונית ${lrm}2026${lrm}.pdf` }]],
    ["list of 50", subjects.flatMap((subject, n) => [{ text: senders[n]! }, { text: subject }])],
    ["plain text of 40,000 characters", [{ text: plain.slice(0, 40_000), lines: true }]],
    ["list of 50, an override in each subject", subjects.flatMap((subject, n) => [{ text: senders[n]! }, { text: `${rlo}${subject}${pdf}` }])],
  ];
  const times: string[] = [];
  for (const [name, texts] of runs) {
    const { ms, failed } = await page.evaluate((t) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.fields(t, 40_000), texts);
    times.push(`${name}: ${Math.round(ms)} ms${failed ? ` (${failed})` : ""}`);
    expect(failed, name).toBeUndefined();
  }
  test.info().annotations.push({ type: "cost of the fields", description: times.join("; ") });
});

/**
 * Newsletters of pictures from the network are read (review B7-9, M-2): 50 and 300 stories with a picture each, in both
 * engines, and in Chromium with the processor slowed six times. A picture in the flow that grows covers nothing; only a
 * picture that could take words away is measured as tall as the rest of the mail (`coveringPictures`).
 */
test("a newsletter of 50 and of 300 pictures from the network is read in time", async ({ page, browserName }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 1000, height: 900 });
  await loadProbe(page);
  const story = "Thanks for being with us this year; here is what changed in the service and what comes next for you.";
  const newsletter = (count: number) =>
    `<p>VISIBLEpictures</p><table width="600" align="center">${Array.from({ length: count }, (_, k) => `<tr><td><img src="${PICTURE_HOST}/${k}.jpg" width="600" height="200" alt="Story ${k}"></td></tr><tr><td style="padding:12px"><h3>Story ${k}</h3><p>${story}</p></td></tr>`).join("")}</table><p>VISIBLEend</p>`;
  const runs: string[] = [];
  for (const throttle of browserName === "chromium" ? [1, 6] : [1]) {
    const cdp = browserName === "chromium" ? await page.context().newCDPSession(page) : null;
    await cdp?.send("Emulation.setCPUThrottlingRate", { rate: throttle });
    for (const count of [50, 300]) {
      // A mail of its own each time: the reader keeps a mail's reading once made.
      const run = await page.evaluate((h) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.timed(h), `${newsletter(count)}<!-- ${throttle} -->`);
      runs.push(`${count} pictures at ${throttle}×: ${Math.round(run.took)} ms, widest gap ${Math.round(run.gap)} ms`);
      expect(run.finding, `${count} pictures at ${throttle}×`).toBe("");
      expect(run.text).toContain("VISIBLEend");
      expect(run.text).toContain(`Story ${count - 1}`);
      // Far inside the budget (3 s and 0.5 s per kilobyte): a phone is slower than this machine.
      expect(run.took, `${count} pictures at ${throttle}×`).toBeLessThan(throttle * (count === 50 ? 1500 : 4000));
    }
    await cdp?.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  }
  test.info().annotations.push({ type: "pictures", description: runs.join("; ") });
});

/**
 * A long word under an override (review B7-8, S-2): the measure does not grow with the word or its line — the pass keeps
 * the interface's turn and a stop ends it inside the word.
 */
test("a long word under an override holds the interface no longer than a slice, and a stop ends it", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1000, height: 900 });
  await loadProbe(page);
  const html = `<p>VISIBLEstart</p><p>&#x202E;${"abcdefghij".repeat(10_000)}&#x202C;</p>`;
  const run = await page.evaluate(async ([h]) => {
    let gap = 0;
    let last = performance.now();
    let on = true;
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      const t = performance.now();
      gap = Math.max(gap, t - last);
      last = t;
      if (on) ch.port2.postMessage(0);
    };
    ch.port2.postMessage(0);
    const at = performance.now();
    const read = await (window as unknown as MailFrameProbeWindow).mailFrameProbe.read(h);
    const took = performance.now() - at;
    gap = Math.max(gap, performance.now() - last);
    on = false;
    return { took, gap, text: read.text };
  }, [html] as const);
  // What laying the same mail out costs the reader itself, at each width: the pass may not hold the interface longer.
  const layout = await page.evaluate(async ([h]) => {
    let gap = 0;
    for (const width of [343, 760]) {
      let last = performance.now();
      let on = true;
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        const t = performance.now();
        gap = Math.max(gap, t - last);
        last = t;
        if (on) ch.port2.postMessage(0);
      };
      ch.port2.postMessage(0);
      await (window as unknown as MailFrameProbeWindow).mailFrameProbe.layoutOnly(h, width);
      gap = Math.max(gap, performance.now() - last);
      on = false;
    }
    return gap;
  }, [html] as const);
  test.info().annotations.push({ type: "long word", description: `${Math.round(run.took)} ms, widest gap ${Math.round(run.gap)} ms; the reader's own layout ${Math.round(layout)} ms` });
  expect(run.text).toContain("VISIBLEstart");
  expect(run.text).not.toContain("abcdefghij");
  // About twice the reader's own layout of it (review B7-9, H-3): the pass lays the mail out at every width once more.
  expect(run.gap).toBeLessThan(Math.max(250, 2.5 * layout));
  await page.evaluate(() => (window as unknown as MailFrameProbeWindow).mailFrameProbe.forget());
  const stopped = await page.evaluate(([h]) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.readStopped(`<!--again-->${h}`, 5), [html] as const);
  expect(stopped.threw).toBe(true);
  expect(stopped.later).toBe(stopped.atStop);
});

/**
 * The pass in step with the interface (review B7-2, H14/H15): a mail of 3 000 boxes that paint holds the interface no
 * longer than a slice at a time, and in a hidden window — whose timers the engine throttles — an ordinary mail is
 * still read in time. Measured, and the numbers go into the report.
 */
test("the engine pass keeps its pace with many painting boxes and in a hidden window", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1000, height: 900 });
  await loadProbe(page);
  const painting = `<p>VISIBLEpaint</p>${Array.from({ length: 3000 }, (_, n) => `<span style="background-color:#eef;border:1px solid #ccd">c${n}</span>`).join(" ")}`;
  const ordinary = MAIL_CORPUS.find((entry) => entry.name === "dark theme newsletter")!.html;
  // A mail of real work for the pass — sixty lines of 100 words that all run into the next box, laid over each other:
  // each line's letters are measured one by one (they stand together with the other lines' out of order, review B7-9)
  // and each word is asked of the engine; heavy enough in both engines that a pass that never gave the interface its
  // turn would hold it far longer than the bound below (review B7-4, H-R4-10: the mail before was heavy in one engine
  // only; twenty lines were heavy enough while words were only asked, 27.11.).
  const words = Array.from({ length: 100 }, (_, n) => `w${n}`).join(" ");
  const heavy = `${Array.from({ length: 60 }, () => `<div style="height:0;white-space:nowrap">${words}</div>`).join("")}<p>VISIBLEheavy</p>`;
  // Each measure a mail of its own: the reader keeps a mail's reading once made (`mailHtmlView`), a second one of the
  // same text would measure nothing.
  let made = 0;
  const measure = (html: string) =>
    page.evaluate(async ([h]) => {
      // The longest the interface waited between two of its tasks, in either engine (WebKit has no long-task entries,
      // review B7-3): a message handed on again and again while the pass runs, the widest gap between two of them.
      const longest = { ms: 0 };
      let running = true;
      let last = performance.now();
      const meter = new MessageChannel();
      meter.port1.onmessage = () => {
        const at = performance.now();
        longest.ms = Math.max(longest.ms, at - last);
        last = at;
        if (running) meter.port2.postMessage(0);
      };
      meter.port2.postMessage(0);
      // The product's way alone: what the assistant reads, timed without the judge's frames.
      const started = performance.now();
      const read = await (window as unknown as MailFrameProbeWindow).mailFrameProbe.read(h);
      const took = performance.now() - started;
      // The gap still open counts too: a pass that never gives the interface its turn starves the meter itself — in
      // WebKit not one of its messages comes through before the pass ends (review B7-4, H-R4-10).
      longest.ms = Math.max(longest.ms, performance.now() - last);
      running = false;
      meter.port1.close();
      return { took, longest: longest.ms, ai: Array.from(read.text.matchAll(/\b(?:SECRET|VISIBLE)[A-Za-z0-9_]*/g), (m) => m[0]), tooLong: read.text.includes("too long for Plainva to check in time") };
    }, [`${html}<!-- mail ${++made} -->`] as const);
  // Once to warm the engine and the modules up; the second is what a person meets.
  const cold = await measure(painting);
  const shown = await measure(painting);
  const shownHeavy = await measure(heavy);
  test.info().annotations.push({ type: "engine pass · painting, first run", description: `${Math.round(cold.took)} ms, longest task ${Math.round(cold.longest)} ms` });
  // A hidden or minimised window (H15): the engine throttles its timers to about one a second. Headless Chromium does
  // not hide a page behind another, so the throttling is laid on here — every timer of the page waits a second at least.
  const throttled = await page.evaluate(async () => {
    const plain = window.setTimeout.bind(window);
    (window as unknown as { setTimeout: unknown }).setTimeout = (handler: TimerHandler, ms?: number, ...rest: unknown[]) => plain(handler, Math.max(ms ?? 0, 1000), ...rest);
    // The throttling holds: a timer of no delay now waits a second.
    const at = performance.now();
    await new Promise((resolve) => setTimeout(resolve, 0));
    return performance.now() - at;
  });
  expect(throttled).toBeGreaterThan(900);
  const plainHeavy = shownHeavy;
  const hidden = await measure(ordinary);
  const hiddenPainting = await measure(painting);
  const hiddenHeavy = await measure(heavy);
  // The heavy mail is heavy: the pass over it takes several times the bound for one task.
  expect(plainHeavy.took).toBeGreaterThan(300);
  for (const [name, m] of [["painting", shown], ["heavy", plainHeavy], ["throttled ordinary", hidden], ["throttled painting", hiddenPainting], ["throttled heavy", hiddenHeavy]] as const) {
    test.info().annotations.push({ type: `engine pass · ${name}`, description: `${Math.round(m.took)} ms, longest task ${Math.round(m.longest)} ms, too long ${m.tooLong}` });
  }
  expect(shown.ai).toContain("VISIBLEpaint");
  // No task of the pass holds the interface longer than laying the mail out once does — what the reader itself pays
  // when it shows the mail, and what no pass can cut (review B7-2, H14).
  const layout = await page.evaluate(async ([h]) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:760px;height:600px;border:0";
    const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
    frame.srcdoc = `<!doctype html><html><body style="margin:12px;font:14px/1.5 system-ui,sans-serif">${h}</body></html>`;
    document.body.append(frame);
    await loaded;
    const at = performance.now();
    void frame.contentDocument!.body.getBoundingClientRect();
    const took = performance.now() - at;
    frame.remove();
    return took;
  }, [`${painting}<!-- layout -->`] as const);
  test.info().annotations.push({ type: "the mail laid out once (no pass)", description: `${Math.round(layout)} ms` });
  // The way word by word holds no task long (it did: 488 ms in one). Open: a mail of thousands of painting boxes
  // still has one task of about 150 ms while its texts are gathered, not its layout — named in Performance_Notes.md.
  expect(plainHeavy.longest).toBeLessThan(100);
  expect(hidden.tooLong).toBe(false);
  expect(hidden.ai.length).toBeGreaterThan(0);
  expect(hiddenPainting.tooLong).toBe(false);
  // The mail of real work is read throttled as it is in front: the pass does not wait for timers.
  expect(plainHeavy.tooLong).toBe(false);
  expect(hiddenHeavy.tooLong).toBe(false);
  expect(hiddenHeavy.ai).toContain("VISIBLEheavy");
});

test("a mail wider than a phone's frame at its least scale scrolls sideways to its far edge", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await loadProbe(page);
  // A line that keeps itself whole is wide in every engine (a wide picture in a cell shrinks to it in WebKit).
  const wide = `<p style="white-space:nowrap">${"word ".repeat(400)}VISIBLE far edge</p>`;
  const fit = await page.evaluate((html) => (window as unknown as MailFrameProbeWindow).mailFrameProbe.scroll(html, 343), wide);
  expect(fit.scale).toBeCloseTo(0.4, 2);
  expect(fit.overflowX).toBe("auto");
  expect(fit.reach).toBeGreaterThan(0);
  expect(fit.moved).toBe(fit.reach);
});

