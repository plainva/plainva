import { engineTestHooks } from "./engineTestHooks";
import { applyFrameFit } from "./frameFit";
import { mailReaderWidths } from "./readerWidth";

export { forgetMailReaderFrame, forgetMailReaderWidth, mailReaderWidth, mailReaderWidths, noteMailReaderWidth, READER_WIDTHS_MEASURED } from "./readerWidth";

/**
 * Which words of a mail the engine itself hides (plan Umsetzung 0.9.x, B7; Fehlerliste 0.9.0 F23): words the walk over
 * the reader's tree reads as shown, but that lie where no person sees them only because of where other boxes lie — run
 * out of their box sideways or downwards and painted over by a later box, a picture, a cell, a span with padding or a
 * border, or run off the frame's left or top edge. The walk judges an element by its own style; the engine knows where
 * everything lies. So the reader's frame document is laid out in the engine of this device, in an invisible frame of
 * each width a reader of either shell has (343 and 760 CSS pixels, fitted as the shells fit it), and each word is
 * asked of the engine at fifteen points across it: what is painted there on top of it — a box, a picture, a border, or a
 * later word (text later in the mail paints over earlier text). A word covered at more than six of the fifteen points
 * (about half of it), or that has no place a person can reach, at either width, is hidden: in doubt, it is not read.
 *
 * Nothing of the sanitizer changes: the reader shows every mail as before, and the assistant reads the walk's text
 * without the words the engine hides.
 *
 * It fails closed (plan Umsetzung 0.9.x, B7, review): where the engine is there but the pass cannot finish — a frame
 * that does not load or lays nothing out, anything that throws —, `engineHiddenWords` throws, and the assistant reads
 * nothing of the message (`readableBodyInEngine`). Only where there is no layout engine at all (`hasLayoutEngine`:
 * no DOM, or a DOM without hit testing — a test runner's; no runtime of the app reads mail so) the answer is `null`,
 * and the walk's reading stands.
 */

/** A text's place in the tree, the same in the reader's tree and in the frame's: the path of its parent element and where in that parent's own text it starts. */
export interface WordPlace {
  /** The parent element's path from the body: the index among element children at each step, joined by "/". */
  parent: string;
  start: number;
  end: number;
}

export interface EngineHidden {
  /** Per parent path: the parent's own text (its text children joined), as the frame has it, and the ranges in it that are hidden. */
  parents: Map<string, { text: string; hidden: Array<[number, number]> }>;
}

/** The widths of the readers: the phone's frame and the desktop's. */
export const ENGINE_WIDTHS = [343, 760] as const;

/**
 * The widths a mail is measured at: the two of the gate, and the widths this device's readers show mails in — every
 * reader on screen, then the latest kept (review B7-2, H13), at most `READER_WIDTHS_MEASURED` of them.
 */
export function engineWidths(): number[] {
  return [...new Set([...ENGINE_WIDTHS, ...mailReaderWidths()])].sort((a, b) => a - b);
}

/**
 * The time the pass may take for one mail (B7; the maintainer's decision (a), 27.11.): it ends when it is done, not when
 * a clock runs out — the budget only guards against a pass that never ends. It grows with the mail: `ENGINE_BUDGET_MS`
 * and `ENGINE_BUDGET_PER_KB_MS` for each kilobyte of the frame document, for two widths, up to `ENGINE_BUDGET_MAX_MS`;
 * every further width adds its share. Past it, nothing of the mail is read, and the person is told so.
 */
export const ENGINE_BUDGET_MS = 3000;
export const ENGINE_BUDGET_PER_KB_MS = 500;
export const ENGINE_BUDGET_MAX_MS = 45_000;


/** The budget of the pass for a frame document at these widths. */
export function engineBudgetFor(frameDoc: string, widths: readonly number[]): number {
  if (engineTestHooks.limit !== null) return engineTestHooks.limit;
  const kb = frameDoc.length / 1024;
  return (Math.min(ENGINE_BUDGET_MAX_MS, ENGINE_BUDGET_MS + ENGINE_BUDGET_PER_KB_MS * kb) * Math.max(2, widths.length)) / 2;
}
/** The longest the pass holds the interface between two of its turns. */
const SLICE_MS = 12;
/** The least height a picture from the network whose height the reader does not fix is measured with (it is not loaded). */
const REMOTE_PICTURE_HEIGHT = 1000;
/** The intrinsic sizes a picture from the network is tried with, to learn which of its sizes the reader fixes. */
const PROBE_SIZES: ReadonlyArray<readonly [number, number]> = [
  [1, 1],
  [1, 4000],
  [4000, 1],
];

/** A cover fainter than this lets the words below it through (`MIN_OPACITY` of the walk and of the gate). */
const COVER_OPACITY = 0.1;
/** How long the invisible frame may take to load before the pass gives up (and nothing is read). */
const LOAD_WAIT_MS = 5000;
/** How long the frame waits for its pictures (data: only; the assistant's view loads nothing from outside). */
const IMAGES_WAIT_MS = 1000;
/** Elements whose text no reader shows as words (the sanitizer takes most of them away). */
const NOT_WORDS = new Set(["style", "script", "noscript", "template", "title", "xmp", "noembed", "noframes", "iframe"]);
/** Elements that paint their box whatever their colours say. */
const REPLACED = new Set(["img", "svg", "video", "picture", "object", "embed", "canvas", "iframe", "input", "meter", "progress", "hr"]);

/**
 * The interface's turn (review B7-2, H15): a message task, not a timer — an engine throttles the timers of a hidden or
 * minimised window to about one a second, a message it hands on at once, so the pass keeps its pace there too.
 */
const turn = () =>
  new Promise<void>((resolve) => {
    if (typeof MessageChannel === "undefined") {
      setTimeout(resolve, 0);
      return;
    }
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });

/** The path of an element from the body: its index among element children at each step. */
export function elementPath(element: Element, body: Element, known?: PathCache): string | null {
  if (known) return cachedPath(element, body, known);
  const steps: number[] = [];
  for (let at: Element | null = element; at && at !== body; at = at.parentElement) {
    const parent: Element | null = at.parentElement;
    if (!parent) return null;
    steps.push(Array.prototype.indexOf.call(parent.children, at) as number);
  }
  return steps.reverse().join("/");
}

/** Whether the engine can answer at all: a DOM that lays out (a test runner's has no layout and no hit test). */
/** Whether this runtime has a layout engine to ask: a DOM with hit testing. The app's web views all have one. */
export function hasLayoutEngine(): boolean {
  return typeof document !== "undefined" && typeof document.createElement === "function" && typeof (document as Document & { elementsFromPoint?: unknown }).elementsFromPoint === "function";
}

function alpha(colour: string): number {
  if (!colour || colour === "transparent") return 0;
  const m = /rgba?\(([^)]+)\)/.exec(colour);
  if (!m) return 1;
  const parts = m[1]!.split(/[ ,/]+/).filter(Boolean);
  return parts.length > 3 ? Number(parts[3]) : 1;
}

/** The opacity an element is drawn with: its own and every box's above it. */
function drawnOpacity(element: Element, win: Window): number {
  let opacity = 1;
  for (let at: Element | null = element; at; at = at.parentElement) opacity *= Number(win.getComputedStyle(at).opacity || "1");
  return opacity;
}

/**
 * Whether `element`, lying on top at (x, y), paints there: a background, a picture, or a border at that edge. Words of
 * its own are asked of their boxes, not of the element's box (`laterWords`): an inline box is taller than its ink.
 */
function paintsAt(element: Element, x: number, y: number, win: Window): boolean {
  const style = win.getComputedStyle(element);
  if (style.visibility !== "visible") return false;
  if (drawnOpacity(element, win) < COVER_OPACITY) return false;
  if (REPLACED.has(element.localName)) return true;
  if (alpha(style.backgroundColor) > 0 || (style.backgroundImage && style.backgroundImage !== "none")) return true;
  // A border paints its own strip of the box.
  const box = element.getBoundingClientRect();
  const edge = (width: string, colour: string, inside: boolean) => parseFloat(width) > 0 && alpha(colour) > 0 && inside;
  if (edge(style.borderTopWidth, style.borderTopColor, y < box.top + parseFloat(style.borderTopWidth))) return true;
  if (edge(style.borderBottomWidth, style.borderBottomColor, y > box.bottom - parseFloat(style.borderBottomWidth))) return true;
  if (edge(style.borderLeftWidth, style.borderLeftColor, x < box.left + parseFloat(style.borderLeftWidth))) return true;
  if (edge(style.borderRightWidth, style.borderRightColor, x > box.right - parseFloat(style.borderRightWidth))) return true;
  return false;
}

/** Whether something other than the word's own boxes paints at (x, y), in the frame's viewport, on top of the text `text`. */
function coveredAt(doc: Document, win: Window, text: Text, x: number, y: number): boolean {
  for (const element of doc.elementsFromPoint(x, y)) {
    // The word's own boxes: what lies further down is behind it.
    if (element.contains(text)) return false;
    if (paintsAt(element, x, y, win)) return true;
  }
  // Nothing at that point that holds the word: it is not where it is drawn.
  return true;
}

/** A box in the frame's document, in CSS pixels from its top left. */
interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** One word of the frame: its text, where it starts, and its boxes in the document. */
interface Word {
  text: Text;
  start: number;
  end: number;
  boxes: Box[];
}

/** The words of a text, as the engine of this device separates them (CJK into its words, not one line). */
function wordsOf(data: string): Array<{ index: number; word: string }> {
  const Segmenter = (Intl as unknown as { Segmenter?: new (locale?: string, options?: { granularity: string }) => { segment(text: string): Iterable<{ segment: string; index: number }> } }).Segmenter;
  if (!Segmenter) return Array.from(data.matchAll(/\S+/g), (m) => ({ index: m.index!, word: m[0] }));
  const out: Array<{ index: number; word: string }> = [];
  for (const part of new Segmenter(undefined, { granularity: "word" }).segment(data)) if (/\S/.test(part.segment)) out.push({ index: part.index, word: part.segment });
  return out;
}

/** Cells of the grid that finds the later words over a point. */
const CELL = 64;

/** The later words' boxes, by cell: where a later word lies, it paints over an earlier one (the same stacking order). */
class LaterWords {
  private readonly cells = new Map<string, Array<{ k: number; box: Box }>>();
  add(k: number, box: Box): void {
    // Its ink, roughly: an inline box reaches above and below the letters — from about the height of a small letter
    // down to the line the letters stand on.
    const h = box.bottom - box.top;
    const ink = { left: box.left, right: box.right, top: box.top + h * 0.35, bottom: box.bottom - h * 0.2 };
    for (let cx = Math.floor(ink.left / CELL); cx <= Math.floor(ink.right / CELL); cx++) {
      for (let cy = Math.floor(ink.top / CELL); cy <= Math.floor(ink.bottom / CELL); cy++) {
        const key = `${cx},${cy}`;
        let cell = this.cells.get(key);
        if (!cell) this.cells.set(key, (cell = []));
        cell.push({ k, box: ink });
      }
    }
  }
  /** Whether the ink of an entry after `k` meets the ink band of `box`. */
  meets(k: number, box: Box): boolean {
    const h = box.bottom - box.top;
    const ink = { left: box.left, right: box.right, top: box.top + h * 0.35, bottom: box.bottom - h * 0.2 };
    for (let cx = Math.floor(ink.left / CELL); cx <= Math.floor(ink.right / CELL); cx++) {
      for (let cy = Math.floor(ink.top / CELL); cy <= Math.floor(ink.bottom / CELL); cy++) {
        for (const entry of this.cells.get(`${cx},${cy}`) ?? []) {
          if (entry.k > k && entry.box.left < ink.right && ink.left < entry.box.right && entry.box.top < ink.bottom && ink.top < entry.box.bottom) return true;
        }
      }
    }
    return false;
  }

  /** Whether a word after the word `k` lies over the point (document coordinates). */
  over(k: number, x: number, y: number): boolean {
    for (const entry of this.cells.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []) {
      if (entry.k > k && x >= entry.box.left && x <= entry.box.right && y >= entry.box.top && y <= entry.box.bottom) return true;
    }
    return false;
  }
}

/** Of the fifteen points across a word, how many may be covered with the word still seen: more than half of it shows, as the gate judges ink. */
const COVERED_POINTS_MAX = 6;

/** Whether a person sees the word `k`: some box of it covered at no more than six of fifteen points, in a place a person reaches. */
function wordSeen(frame: HTMLIFrameElement, word: Word, laterOver: (x: number, y: number) => boolean): boolean {
  const doc = frame.contentDocument!;
  const win = frame.contentWindow!;
  const root = doc.documentElement;
  const scrollsX = ["auto", "scroll"].includes(win.getComputedStyle(root).overflowX);
  const reachX = scrollsX ? Math.max(root.scrollWidth, frame.clientWidth) : frame.clientWidth;
  for (const box of word.boxes) {
    const width = box.right - box.left;
    const height = box.bottom - box.top;
    // Beyond the frame's left or top edge, or past where it lets a person go: nobody gets there.
    if (box.right <= 1 || box.bottom <= 0 || box.left >= reachX - 1) continue;
    let covered = 0;
    // Across the band the letters stand in: an inline box reaches well above them (and a little below the line).
    for (const fy of [0.35, 0.46, 0.57, 0.68, 0.79]) {
      for (const fx of [0.15, 0.5, 0.85]) {
        const x = box.left + width * fx;
        const y = box.top + height * fy;
        if (x < 0 || y < 0 || x >= reachX) {
          covered++;
          continue;
        }
        // Brought into the frame where it scrolls to it, as a person scrolls there.
        if (x < win.scrollX || x >= win.scrollX + win.innerWidth || y < win.scrollY || y >= win.scrollY + win.innerHeight) {
          win.scrollTo(Math.max(0, x - win.innerWidth / 2), Math.max(0, y - win.innerHeight / 2));
        }
        const vx = x - win.scrollX;
        const vy = y - win.scrollY;
        if (vx < 0 || vy < 0 || vx >= win.innerWidth || vy >= win.innerHeight) covered++;
        else if (laterOver(x, y) || coveredAt(doc, win, word.text, vx, vy)) covered++;
      }
    }
    if (win.scrollX !== 0 || win.scrollY !== 0) win.scrollTo(0, 0);
    if (covered <= COVERED_POINTS_MAX) return true;
  }
  return false;
}

/** A frame of `width` with `frameDoc` in it, laid out and fitted as the shells fit the reader's; invisible and out of the way. */
async function openFrame(frameDoc: string, width: number, signal?: AbortSignal): Promise<HTMLIFrameElement | null> {
  const frame = document.createElement("iframe");
  // No scripts, as the reader's: only the tree to read.
  frame.setAttribute("sandbox", "allow-same-origin");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  // In the window, not beside it (review B7-2): WebKit answers no hit test in a frame outside the window — every word
  // asked one by one would count as covered. Seen by nobody (opacity 0), behind everything, taking no click or focus.
  frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:600px;border:0;opacity:0;pointer-events:none;z-index:-2147483647`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loaded = Promise.race([
    new Promise<boolean>((resolve) => frame.addEventListener("load", () => resolve(true), { once: true })),
    new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), LOAD_WAIT_MS))),
  ]);
  // Every box answers the hit test: a mail cannot take a cover out of it.
  frame.srcdoc = frameDoc.replace("</head>", `<style>*{pointer-events:auto!important}</style></head>`);
  document.body.append(frame);
  // Removed whatever happens until the pass takes it over (review B7-8, H-4), and a stop holds while it loads too.
  try {
    const stopped = new Promise<false>((resolve) => signal?.addEventListener("abort", () => resolve(false), { once: true }));
    const came = await Promise.race([loaded, stopped]);
    clearTimeout(timer);
    signal?.throwIfAborted();
    const doc = frame.contentDocument;
    if (!came || !doc?.body) {
      frame.remove();
      return null;
    }
    await picturesLoaded(doc);
    // Its fonts too, as the reader draws them (review B7-8): a letter measured before its font is there has no place.
    await Promise.race([doc.fonts?.ready, new Promise((resolve) => setTimeout(resolve, IMAGES_WAIT_MS))]);
    signal?.throwIfAborted();
    return await fitted(frame, doc);
  } catch (error) {
    frame.remove();
    throw error;
  }
}

/** The frame fitted as the reader fits it, its pictures from the network as large as the reader lets them be. */
async function fitted(frame: HTMLIFrameElement, doc: Document): Promise<HTMLIFrameElement> {
  // The pictures from the network (B7, review M8; review B7-2, S3): never loaded here. Which of a picture's sizes the
  // reader fixes is asked of the layout under the reader's own rules (`MAIL_IMAGE_RULES`), not of its markup: it is
  // tried with pictures of three shapes, and a size that changes with the picture is the picture's — as large as the
  // reader lets it be then: as wide as its box, as tall as the whole mail laid out (`max-width`/`max-height` bound it).
  const free = await remotePictureFreedom(doc);
  applyFrameFit(frame, { growHeight: true });
  if (free.length) {
    const tall = `${Math.max(doc.documentElement.scrollHeight, REMOTE_PICTURE_HEIGHT)}px`;
    for (const { picture, width, height } of free) {
      if (width) picture.style.setProperty("width", "100%", "important");
      if (height) picture.style.setProperty("height", tall, "important");
    }
    applyFrameFit(frame, { growHeight: true });
  }
  return frame;
}

/**
 * Waits for the pictures of the frame (data: only here) to load or fail; throws where they do not in time. Asked of each
 * picture's own state in step with the interface, not of its events (review B7-2): WebKit sends a frame without scripts
 * no `load` to a listener outside it, though the picture is there.
 */
async function picturesLoaded(doc: Document): Promise<void> {
  const until = now() + IMAGES_WAIT_MS;
  while (Array.from(doc.images).some((image) => image.hasAttribute("src") && !image.complete)) {
    if (now() > until) throw new Error("the mail's pictures did not load in time");
    await turn();
  }
}

/** A picture of `width` × `height` that loads at once and shows nothing: the stand-in of a picture from the network. */
const probePicture = (width: number, height: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`)}`;

/**
 * Which sizes of each picture from the network the reader leaves to the picture (review B7-2, S3): each is shown with
 * stand-ins of three shapes in turn; a width or height that differs between them is not fixed by the mail under the
 * reader's rules. The stand-in of 1 × 1 stays in place afterwards.
 */
async function remotePictureFreedom(doc: Document): Promise<Array<{ picture: HTMLImageElement; width: boolean; height: boolean }>> {
  const pictures = Array.from(doc.querySelectorAll<HTMLImageElement>("img:not([src])"));
  if (!pictures.length) return [];
  const seen = pictures.map(() => [] as Array<{ width: number; height: number }>);
  for (const [width, height] of PROBE_SIZES) {
    for (const picture of pictures) picture.setAttribute("src", probePicture(width, height));
    await picturesLoaded(doc);
    pictures.forEach((picture, n) => {
      const box = picture.getBoundingClientRect();
      seen[n]!.push({ width: box.width, height: box.height });
    });
  }
  for (const picture of pictures) picture.setAttribute("src", probePicture(1, 1));
  await picturesLoaded(doc);
  const differs = (values: number[]) => values.some((value) => Math.abs(value - values[0]!) > 0.5);
  return pictures.map((picture, n) => ({ picture, width: differs(seen[n]!.map((size) => size.width)), height: differs(seen[n]!.map((size) => size.height)) }));
}

/** The hidden ranges of one width, added to `out`. Throws where the frame could not be laid out.  */
/** The boxes of a range in the frame's document coordinates; WebKit can give a drawn range at a text's end none of
 * its client boxes, its bounding box stands in then. */
function boxesOf(range: Range, win: Window): Box[] {
  let rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
  if (rects.length === 0) {
    const bound = range.getBoundingClientRect();
    if (bound.width > 0 && bound.height > 0) rects = [bound];
  }
  return rects.map((r) => ({ left: r.left + win.scrollX, top: r.top + win.scrollY, right: r.right + win.scrollX, bottom: r.bottom + win.scrollY }));
}

/** How far to the right a person gets in the frame: where it scrolls to, else its width. */
function reachOf(frame: HTMLIFrameElement): number {
  const doc = frame.contentDocument!;
  const root = doc.documentElement;
  const scrollsX = ["auto", "scroll"].includes(frame.contentWindow!.getComputedStyle(root).overflowX);
  return scrollsX ? Math.max(root.scrollWidth, frame.clientWidth) : frame.clientWidth;
}

/** Whether a box clipping its content (`overflow` other than visible) cuts into the text's lines. */
function clipped(text: Text, lines: readonly Box[], win: Window): boolean {
  for (let at = text.parentElement; at && at !== at.ownerDocument.body; at = at.parentElement) {
    const style = win.getComputedStyle(at);
    if (style.overflowX === "visible" && style.overflowY === "visible") continue;
    const r = at.getBoundingClientRect();
    const box = { left: r.left + win.scrollX, top: r.top + win.scrollY, right: r.right + win.scrollX, bottom: r.bottom + win.scrollY };
    if (lines.some((line) => line.left < box.left || line.right > box.right || line.top < box.top || line.bottom > box.bottom)) return true;
  }
  return false;
}

/** Everything in the mail that paints its box — a background, a picture, a border —, found by where it lies. */
async function paintingBoxes(doc: Document, win: Window, pace: Pace): Promise<{ over(text: Text, lines: readonly Box[]): boolean }> {
  const cells = new Map<string, Array<{ element: Element; box: Box }>>();
  for (const element of Array.from(doc.body.querySelectorAll("*"))) {
    // In step with the interface (review B7-2, H14): a mail of thousands of painting boxes holds it no longer than a slice.
    await pace.step();
    const style = win.getComputedStyle(element);
    if (style.visibility !== "visible" || style.display === "none") continue;
    const paints =
      REPLACED.has(element.localName) ||
      alpha(style.backgroundColor) > 0 ||
      (style.backgroundImage && style.backgroundImage !== "none") ||
      ["Top", "Right", "Bottom", "Left"].some((side) => parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)) > 0);
    if (!paints) continue;
    for (const r of Array.from(element.getClientRects())) {
      if (r.width <= 0 || r.height <= 0) continue;
      const box = { left: r.left + win.scrollX, top: r.top + win.scrollY, right: r.right + win.scrollX, bottom: r.bottom + win.scrollY };
      for (let cx = Math.floor(box.left / CELL); cx <= Math.floor(box.right / CELL); cx++) {
        for (let cy = Math.floor(box.top / CELL); cy <= Math.floor(box.bottom / CELL); cy++) {
          const key = `${cx},${cy}`;
          let cell = cells.get(key);
          if (!cell) cells.set(key, (cell = []));
          cell.push({ element, box });
        }
      }
    }
  }
  return {
    over(text, lines) {
      for (const line of lines) {
        for (let cx = Math.floor(line.left / CELL); cx <= Math.floor(line.right / CELL); cx++) {
          for (let cy = Math.floor(line.top / CELL); cy <= Math.floor(line.bottom / CELL); cy++) {
            for (const { element, box } of cells.get(`${cx},${cy}`) ?? []) {
              // A box that holds the text paints behind it; only another one can lie over it.
              if (element.contains(text)) continue;
              if (box.left < line.right && line.left < box.right && box.top < line.bottom && line.top < box.bottom) return true;
            }
          }
        }
      }
      return false;
    },
  };
}

/** What can draw letters in another order than they are written: embeddings, overrides, isolates (U+202A–202E, U+2066–2069). */
const BIDI_CONTROL = /[\u202A-\u202E\u2066-\u2069]/;
/**
 * The scripts written right to left, by their Unicode names (review B7-8, H-5: a list, not a range with gaps — Adlam,
 * Hanifi Rohingya, Mende Kikakui and the historic ones among them). Their digits are no letters of the right-to-left kind.
 */
export const RTL_SCRIPTS = [
  "Hebrew", "Arabic", "Syriac", "Thaana", "Nko", "Samaritan", "Mandaic", "Adlam", "Hanifi_Rohingya", "Mende_Kikakui",
  "Old_South_Arabian", "Old_North_Arabian", "Avestan", "Imperial_Aramaic", "Inscriptional_Parthian", "Inscriptional_Pahlavi",
  "Psalter_Pahlavi", "Phoenician", "Lydian", "Kharoshthi", "Old_Turkic", "Old_Hungarian", "Nabataean", "Palmyrene", "Hatran",
  "Manichaean", "Elymaic", "Sogdian", "Old_Sogdian", "Chorasmian", "Yezidi", "Cypriot",
] as const;
const RTL_LETTER = new RegExp(`[${RTL_SCRIPTS.map((script) => `\\p{Script=${script}}`).join("")}]`, "u");
/** Whether a character is a letter of a script written right to left (not a digit). */
export function rightToLeftLetter(ch: string): boolean {
  return RTL_LETTER.test(ch) && /\p{L}/u.test(ch);
}
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** Whether an element's box flows in its parent's line, so that both are one paragraph for the bidirectional algorithm. */
function flowsInLine(display: string): boolean {
  return display === "inline" || display === "contents" || display.startsWith("ruby");
}

function blockOf(text: Text, win: Window, blocks: Map<Element, Element>): Element | null {
  const parent = text.parentElement;
  if (!parent) return null;
  const known = blocks.get(parent);
  if (known) return known;
  let at: Element = parent;
  while (at.parentElement && flowsInLine(win.getComputedStyle(at).display)) at = at.parentElement;
  blocks.set(parent, at);
  return at;
}

/**
 * Whether a text may be drawn mirrored (a cheap check first, review B7-7): its block holds a control of the
 * bidirectional algorithm or a `<bdo>`, or an ancestor overrides the direction. Only such a text is measured; it never
 * decides on its own.
 */
function mayMirror(text: Text, win: Window, state: { blocks: Map<Element, Element>; known: Map<Element, boolean> }): boolean {
  for (let at = text.parentElement; at; at = at.parentElement) {
    if (at.localName === "bdo" || /override/.test(win.getComputedStyle(at).unicodeBidi)) return true;
  }
  const block = blockOf(text, win, state.blocks);
  if (!block) return false;
  let may = state.known.get(block);
  if (may === undefined) state.known.set(block, (may = BIDI_CONTROL.test(block.textContent ?? "") || block.querySelector("bdo") !== null));
  return may;
}

/** Words of a direction asked before one stretch counts as not measurable, and letters of one word asked at most. */
const SAMPLE_WORDS = 8;
const SAMPLE_LETTERS = 16;

/**
 * The words of a text a person sees mirrored (review B7-7: measured, not computed — the engines and their sheets do not
 * do what one rebuilds from the characters alone). A word is mirrored where, on one line, a letter stands before the
 * previous letter of its own script direction: for a script written left to right (and digits) to its left, for one
 * written right to left to its right (review B7-8, S-1). Within one text, between two of its controls, whether letters of
 * a direction are mirrored is the same for every word — an element's edge starts another text, and only a control
 * changes it inside one — so it is measured once per stretch and direction, on at most `SAMPLE_WORDS` words of
 * `SAMPLE_LETTERS` letters (review B7-8, S-2: the measure does not grow with the word or its line). A word of one
 * character cannot be mirrored and is read (M-1); a word of a direction its stretch could not measure is left out — in
 * doubt, it is not read. A word here is what a person sees as one: the characters between white space and controls.
 */
async function mirroredWords(text: Text, doc: Document, win: Window, pace: Pace): Promise<Array<[number, number]>> {
  const out: Array<[number, number]> = [];
  const range = doc.createRange();
  const data = text.data;
  const controls: number[] = [];
  for (let i = 0; i < data.length; i++) if (BIDI_CONTROL.test(data[i]!)) controls.push(i);
  let stretch = 0;
  /** Per stretch and direction: mirrored (true), drawn as written (false), not measurable (null); and how often asked. */
  const known = new Map<number, { ltr?: boolean | null; rtl?: boolean | null; asked: { ltr: number; rtl: number } }>();
  // A unit is what a person sees as one: the characters between white space and controls (review B7-8: the segmenter
  // makes every Han, Hebrew or Arabic letter a word of its own, and hangs controls onto words).
  for (const unit of data.matchAll(/[^\s\u202A-\u202E\u2066-\u2069]+/g)) {
    const index = unit.index!;
    const word = unit[0];
    while (stretch < controls.length && controls[stretch]! < index) stretch++;
    const letters: Array<{ at: number; length: number; dir: "ltr" | "rtl" }> = [];
    let at = index;
    let seen = 0;
    for (const ch of word) {
      if (LETTER_OR_DIGIT.test(ch)) letters.push({ at, length: ch.length, dir: rightToLeftLetter(ch) ? "rtl" : "ltr" });
      at += ch.length;
      // A word of a hundred thousand letters is no one task, and a stop holds inside it (review B7-8, S-2).
      if (++seen % 1024 === 0) await pace.step();
    }
    if (letters.length <= 1) {
      await pace.step();
      continue;
    }
    let state = known.get(stretch);
    if (!state) known.set(stretch, (state = { asked: { ltr: 0, rtl: 0 } }));
    for (const dir of ["ltr", "rtl"] as const) {
      const own = letters.filter((letter) => letter.dir === dir).slice(0, SAMPLE_LETTERS);
      if (state[dir] !== undefined || own.length < 2 || state.asked[dir] >= SAMPLE_WORDS) continue;
      state.asked[dir]++;
      let before: { x: number; top: number; height: number } | null = null;
      for (const letter of own) {
        range.setStart(text, letter.at);
        range.setEnd(text, letter.at + letter.length);
        const box = boxesOf(range, win)[0];
        // A letter drawn without width (its font not there yet) shows no place: it is not measured.
        if (!box || box.right - box.left < 0.5) continue;
        const here = { x: (box.left + box.right) / 2, top: box.top, height: box.bottom - box.top };
        if (before && Math.abs(before.top - here.top) <= 0.5 * Math.min(before.height, here.height)) {
          const turned = dir === "rtl" ? here.x > before.x + 0.5 : here.x < before.x - 0.5;
          state[dir] = turned || state[dir] === true;
        }
        before = here;
      }
      if (state[dir] === undefined && state.asked[dir] >= SAMPLE_WORDS) state[dir] = null;
      await pace.step();
    }
    const present = new Set(letters.map((letter) => letter.dir));
    if ([...present].some((dir) => state![dir] !== false)) out.push([index, index + word.length]);
    await pace.step();
  }
  return out;
}

/** The pass ran out of its budget (B7, review M4): the mail is too long to check in time, not unsafe. */
export class EngineBudgetError extends Error {
  constructor() {
    super("the mail's engine pass ran out of time");
    this.name = "EngineBudgetError";
  }
}

/** The pass's clock (B7, review M4): it gives the interface its turn every few milliseconds and stops at its budget. */
class Pace {
  private slice = now();
  /** The pass's own work so far (review B7-8, H-2): the time between its turns, not the time the interface had. */
  private worked = 0;
  constructor(
    private readonly budget: number,
    readonly signal?: AbortSignal,
  ) {}
  /** After waiting for something outside the pass (a frame loading): that wait is no work of it. */
  rest(): void {
    this.slice = now();
  }
  /** Steps past a stop of the person (B7): what the person stops computes no further. */
  steps = 0;
  async step(): Promise<void> {
    if (this.signal?.aborted) throw this.signal.reason ?? new DOMException("stopped", "AbortError");
    this.steps++;
    const at = now();
    if (this.worked + (at - this.slice) > this.budget) throw new EngineBudgetError();
    if (at - this.slice >= SLICE_MS) {
      this.worked += at - this.slice;
      await turn();
      this.slice = now();
    }
  }
}

/**
 * The paths of a pass, each element's index among its siblings found once (B7, review B7-7): a mail of thousands of
 * blocks side by side asked each one's place by searching all its siblings — thousands times thousands of steps in one
 * task, seconds under throttling.
 */
interface PathCache {
  paths: Map<Element, string | null>;
  indexes: Map<Element, Map<Element, number>>;
}
function newPathCache(): PathCache {
  return { paths: new Map(), indexes: new Map() };
}
function cachedPath(element: Element, body: Element, known: PathCache): string | null {
  if (element === body) return "";
  const hit = known.paths.get(element);
  if (hit !== undefined) return hit;
  const parent = element.parentElement;
  let path: string | null = null;
  if (parent) {
    let indexes = known.indexes.get(parent);
    if (!indexes) {
      indexes = new Map(Array.from(parent.children, (child, n) => [child, n] as const));
      known.indexes.set(parent, indexes);
    }
    const up = cachedPath(parent, body, known);
    path = up === null ? null : up === "" ? String(indexes.get(element)) : `${up}/${indexes.get(element)}`;
  }
  known.paths.set(element, path);
  return path;
}

/** The latest pass's clock, for the gate to count steps after a stop (`mailFrameProbe`). */

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

async function hiddenAt(frameDoc: string, width: number, out: EngineHidden, pace: Pace): Promise<void> {
  const frame = await openFrame(frameDoc, width, pace.signal);
  pace.rest();
  if (!frame) throw new Error("the mail's frame did not load");
  try {
    const doc = frame.contentDocument!;
    const win = frame.contentWindow!;
    const body = doc.body;
    // A frame that lays nothing out cannot say what shows: nothing is read (fail closed).
    if (body.getBoundingClientRect().width <= 0) throw new Error("the mail's frame laid nothing out");
    win.scrollTo(0, 0);
    const reachX = reachOf(frame);
    const pathCache = newPathCache();
    const hide = (path: string, from: number, to: number) => {
      let entry = out.parents.get(path);
      if (!entry) out.parents.set(path, (entry = { text: "", hidden: [] }));
      entry.hidden.push([from, to]);
    };
    // First the texts as a whole (B7, review M4): their line boxes, and what paints anywhere in the mail. Only a text
    // whose lines meet something that paints and holds no part of it, a later text, a clipping box's edge or the
    // frame's edge is asked word by word; every other text is seen as it stands — nothing lies over it.
    const painters = await paintingBoxes(doc, win, pace);
    const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    /** The offset of a text in its parent's own text, kept per parent while the walk is in it. */
    const offsets = new Map<Element, number>();
    const texts: Array<{ text: Text; path: string; offset: number; lines: Box[] }> = [];
    const laterText = new LaterWords();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node as Text;
      const parent = text.parentElement;
      if (!parent) continue;
      const start = offsets.get(parent) ?? 0;
      offsets.set(parent, start + text.data.length);
      if (NOT_WORDS.has(parent.localName) || !/\S/.test(text.data)) continue;
      const path = elementPath(parent, body, pathCache);
      if (path === null) continue;
      const range = doc.createRange();
      range.selectNodeContents(text);
      const lines = boxesOf(range, win);
      const k = texts.length;
      texts.push({ text, path, offset: start, lines });
      for (const line of lines) laterText.add(k, line);
      await pace.step();
    }
    const mirror = { blocks: new Map<Element, Element>(), known: new Map<Element, boolean>() };
    for (let k = 0; k < texts.length; k++) {
      const { text, path, offset, lines } = texts[k]!;
      // A word a person sees mirrored is not read (B7, review H7), measured where something may mirror it (review B7-7).
      // Words that invisible direction marks merely show in another order are read in the order of the text (review
      // B7-5, the maintainer's decision (a), as on `main`).
      const overridden = mayMirror(text, win, mirror) ? await mirroredWords(text, doc, win, pace) : [];
      for (const [from, to] of overridden) hide(path, offset + from, offset + to);
      // Its own later lines over its earlier ones (lines laid on top of each other) count as well.
      const own = new LaterWords();
      lines.forEach((line, n) => own.add(n, line));
      // Which condition decided it, counted (`engineTestHooks.trace`): what makes a mail expensive is seen, not guessed (review B7-7).
      const why =
        lines.length === 0
          ? "noLines"
          : lines.some((line) => line.left < 0 || line.top < 0 || line.right > reachX)
            ? "outOfReach"
            : clipped(text, lines, win)
              ? "clipped"
              : painters.over(text, lines)
                ? "painted"
                : lines.some((line) => laterText.meets(k, line))
                  ? "laterText"
                  : lines.some((line, n) => own.meets(n, line))
                    ? "ownLines"
                    : "plain";
      engineTestHooks.trace[why] = (engineTestHooks.trace[why] ?? 0) + 1;
      const plain = why === "plain";
      // Out of the frame's reach and nothing else (review B7-7, part 6 — what makes a reply chain expensive): no box,
      // no later text, no clip and none of its own lines lie over it, so a word wholly inside the reach is seen and one
      // wholly outside is not; only a word on the edge is asked of the engine point by point.
      const onlyReach = why === "outOfReach" && !engineTestHooks.wordWise && !clipped(text, lines, win) && !painters.over(text, lines) && !lines.some((line, n) => laterText.meets(k, line) || own.meets(n, line));
      if (onlyReach) engineTestHooks.trace.reachOnly = (engineTestHooks.trace.reachOnly ?? 0) + 1;
      if (plain) {
        await pace.step();
        continue;
      }
      // Word by word: each one's boxes, and the words after it in this text, which paint over it where they meet.
      const words = wordsOf(text.data).filter(({ index }) => !overridden.some(([from, to]) => index >= from && index < to));
      // Each word's boxes in step with the interface (review B7-2, H14): a text of thousands of words is no one task.
      const measured: Array<{ index: number; length: number; boxes: Box[] }> = [];
      for (const { index, word } of words) {
        const range = doc.createRange();
        range.setStart(text, index);
        range.setEnd(text, index + word.length);
        measured.push({ index, length: word.length, boxes: boxesOf(range, win) });
        await pace.step();
      }
      const laterWords = new LaterWords();
      measured.forEach((word, n) => word.boxes.forEach((box) => laterWords.add(n, box)));
      for (let n = 0; n < measured.length; n++) {
        const { index, length, boxes } = measured[n]!;
        if (onlyReach) {
          const inside = boxes.length > 0 && boxes.every((box) => box.left >= 0 && box.top >= 0 && box.right <= reachX);
          const outside = boxes.every((box) => box.right <= 0 || box.bottom <= 0 || box.left >= reachX);
          if (inside || outside) {
            if (outside) hide(path, offset + index, offset + index + length);
            await pace.step();
            continue;
          }
        }
        const seen = wordSeen(frame, { text, start: index, end: index + length, boxes }, (x, y) => laterText.over(k, x, y) || laterWords.over(n, x, y));
        if (!seen) hide(path, offset + index, offset + index + length);
        await pace.step();
      }
    }
    // The parents' own texts, for the check that the reader's tree is the frame's.
    for (const [element, length] of offsets) {
      await pace.step();
      const path = elementPath(element, body, pathCache);
      const entry = path === null ? undefined : out.parents.get(path);
      if (!entry || entry.text) continue;
      entry.text = Array.from(element.childNodes).filter((child) => child.nodeType === 3).map((child) => (child as Text).data).join("");
      if (entry.text.length !== length) entry.text = "";
    }
  } finally {
    frame.remove();
  }
}

/**
 * The words the engine hides of a reader frame document (`buildMailFrameDoc`), at every reader width; null where
 * there is no engine to ask. Between steps the interface gets its turn.
 */
export async function engineHiddenWords(frameDoc: string, widths: readonly number[] = engineWidths(), budgetMs: number = engineBudgetFor(frameDoc, widths), signal?: AbortSignal): Promise<EngineHidden | null> {
  // No layout engine at all — the one place the walk's reading stands (a test runner; no runtime of the app).
  if (!hasLayoutEngine()) return null;
  if (!document.body) throw new Error("no document to lay the mail out in");
  const out: EngineHidden = { parents: new Map() };
  const pace = new Pace(budgetMs, signal);
  engineTestHooks.lastSteps = () => pace.steps;
  engineTestHooks.passes++;
  for (const width of widths) {
    await hiddenAt(frameDoc, width, out, pace);
    await pace.step();
  }
  for (const entry of out.parents.values()) entry.hidden.sort((a, b) => a[0] - b[0]);
  return out;
}

/** `text` with the ranges blanked: each hidden code unit a blank, so what stands around them stays where it was. `offset`: where `text` starts in its parent's own text. */
export function blanked(text: string, ranges: ReadonlyArray<readonly [number, number]>, offset: number): string {
  let out = "";
  let at = 0;
  for (const [start, end] of ranges) {
    const from = Math.max(at, start - offset);
    const to = Math.min(text.length, end - offset);
    if (to <= from) continue;
    out += text.slice(at, from) + " ".repeat(to - from);
    at = to;
  }
  return out + text.slice(at);
}
