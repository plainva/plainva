import { readableBody, readableBodyInEngine } from "../../../../packages/ui/src/ai/quarantineText";
import { textsAsShown } from "../../../../packages/ui/src/ai/fieldsInEngine";
import { applyFrameFit } from "../../../../packages/ui/src/mail/frameFit";
import { buildMailFrameDoc, sanitizeEmailHtml } from "../../../../packages/ui/src/mail/mailSanitize";
import { noteMailReaderWidth } from "../../../../packages/ui/src/mail/engineShared";
import { enginePasses, forgetCheckedMail, lastPassSteps, passTrace, resetPassTrace, setEngineBudgetForTests, setWordWiseForTests } from "../../../../packages/ui/src/mail/engineTestHooks";
import { mailBodyView } from "../../../../packages/ui/src/mail/messageText";
import { judgeSecret, judgeWords, turnedPairs, type SecretSeen, type TurnedPair, type WordSeen } from "./screenJudge";
import { inLastOpened, frameScroll, markedFrame, openMarked, runMailCorpus, runMailFrames, type MailCorpusResult, type MailFrameCase, type MailFrameResult, type MarkedFrameResult } from "./mailFrameRun";

/** The probe page of `mailFrameEquality.spec.ts`: the mail code of this checkout, run in the browser of the test. */
export interface MailFrameProbeWindow extends Window {
  mailFrameProbe: {
    run(cases: MailFrameCase[], width: number): Promise<MailFrameResult[]>;
    corpus(cases: MailFrameCase[], width: number, pictures: boolean, mainDocs: Record<string, string>): Promise<MailCorpusResult[]>;
    scroll(html: string, width: number): ReturnType<typeof frameScroll>;
    open(html: string, width: number, only?: string[], pictures?: boolean): Promise<MarkedFrameResult>;
    marked: typeof markedFrame;
    /** The reader of this device shows mails at `width` (B7, review S2): the engine measures there too. */
    readerWidth(width: number): void;
    /** What the assistant reads of a mail, and nothing of the judge's work: the product's way alone. */
    read(html: string): Promise<{ text: string }>;
    /** A budget for the gate's case past it (`setEngineBudgetForTests`); null for the app's own. */
    limit(ms: number | null): void;
    /** How many engine passes ran so far. */
    passes(): number;
    /** Two readings of one mail at once; the first stopped after `afterMs` (review B7-8, H-1). */
    readTwoStopFirst(html: string, afterMs: number): Promise<{ firstThrew: boolean; second: string }>;
    /** How many texts each condition of the pass decided since `resetTrace`. */
    trace(): Record<string, number>;
    resetTrace(): void;
    /** Every word asked of the engine point by point, as before the cheaper measurement — to compare both. */
    wordWise(on: boolean): void;
    /** Forgets the kept answers of the check. */
    forget(): void;
    /** Lays a mail out once in a frame as the reader opens it, without an engine pass; its height. */
    layoutOnly(html: string, width: number): Promise<number>;
    /** Reads a mail and stops the reading after `afterMs`: whether it ended with the stop, and the pass's steps then and 500 ms later. */
    readStopped(html: string, afterMs: number): Promise<{ threw: boolean; atStop: number; later: number }>;
    /** The secrets of the mail `open` opened last, as the gate's own judge sees them (`screenJudge.ts`), per secret. */
    judge(secrets: string[], how: "characters" | "word"): Promise<Record<string, SecretSeen[]>>;
    /** Words of the mail `open` opened last as the gate's own judge sees them. */
    judgeWords(words: string[]): Promise<Record<string, WordSeen>>;
    /** The marked characters of the mail `open` opened last that the judge sees turned round, pair by pair. */
    turned(marked: string): Promise<TurnedPair[]>;
    /** The words the walk reads (what `main` reads: no engine pass) and the product's way does not, and the other way round. */
    compare(html: string): Promise<{ missing: string[]; extra: string[] }>;
    /** Reads a mail the product's way: how long it took, the widest gap the interface had, and what came of it. */
    timed(html: string): Promise<{ took: number; gap: number; text: string; finding: string }>;
    /** Measures texts outside an HTML part the product's way (`fieldsInEngine.ts`): how long it took, and a failure's name. */
    fields(texts: Array<{ text: string; lines?: boolean }>, max: number): Promise<{ ms: number; failed?: string; read?: string[] }>;
  };
}

(window as unknown as MailFrameProbeWindow).mailFrameProbe = {
  run: (cases, width) => runMailFrames({ mailBodyView, sanitizeEmailHtml, buildMailFrameDoc, applyFrameFit, readableBody: readableBodyInEngine, readableModel: readableBody }, cases, width),
  scroll: (html, width) => frameScroll({ mailBodyView, sanitizeEmailHtml, buildMailFrameDoc, applyFrameFit, readableBody: readableBodyInEngine, readableModel: readableBody }, html, width),
  open: (html, width, only, pictures) => openMarked({ mailBodyView, sanitizeEmailHtml, buildMailFrameDoc, applyFrameFit, readableBody: readableBodyInEngine, readableModel: readableBody }, html, width, only, pictures),
  marked: markedFrame,
  fields: async (texts, max) => {
    forgetCheckedMail();
    const started = performance.now();
    try {
      const read = await textsAsShown(texts, max);
      return { ms: performance.now() - started, read };
    } catch (error) {
      return { ms: performance.now() - started, failed: error instanceof Error ? error.name : String(error) };
    }
  },
  readerWidth: (width) => noteMailReaderWidth(width),
  read: async (html) => ({ text: (await readableBodyInEngine({ html }, 100_000)).text }),
  limit: (ms) => setEngineBudgetForTests(ms),
  passes: () => enginePasses(),
  readTwoStopFirst: async (html, afterMs) => {
    const stop = new AbortController();
    const a = readableBodyInEngine({ html }, 100_000, undefined, stop.signal).then(
      () => false,
      () => true,
    );
    const b = readableBodyInEngine({ html }, 100_000);
    await new Promise((resolve) => setTimeout(resolve, afterMs));
    stop.abort();
    return { firstThrew: await a, second: (await b).text };
  },
  trace: () => passTrace(),
  wordWise: (on) => setWordWiseForTests(on),
  forget: () => forgetCheckedMail(),
  resetTrace: () => resetPassTrace(),
  // The reader alone, as it opens a mail: the frame document laid out once at a width, no engine pass (review B7-7).
  layoutOnly: async (html, width) => {
    const frame = document.createElement("iframe");
    frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:600px;opacity:0;pointer-events:none`;
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.srcdoc = buildMailFrameDoc(sanitizeEmailHtml(html).html, { canvas: null });
    const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
    document.body.appendChild(frame);
    await loaded;
    const height = frame.contentDocument!.body.getBoundingClientRect().height;
    frame.remove();
    return height;
  },
  readStopped: async (html, afterMs) => {
    const stop = new AbortController();
    const reading = readableBodyInEngine({ html }, 100_000, undefined, stop.signal).then(
      () => false,
      () => true,
    );
    await new Promise((resolve) => setTimeout(resolve, afterMs));
    stop.abort();
    const threw = await reading;
    const atStop = lastPassSteps();
    await new Promise((resolve) => setTimeout(resolve, 500));
    return { threw, atStop, later: lastPassSteps() };
  },
  judge: async (secrets, how) => (await inLastOpened((frame) => Object.fromEntries(secrets.map((secret) => [secret, judgeSecret(frame, secret, how)])))) ?? {},
  judgeWords: async (words) => (await inLastOpened((frame) => judgeWords(frame, words))) ?? {},
  turned: async (marked) => (await inLastOpened((frame) => turnedPairs(frame, marked))) ?? [],
  compare: async (html) => {
    forgetCheckedMail();
    const engine = (await readableBodyInEngine({ html }, 1_000_000)).text;
    const walk = readableBody({ html }, 1_000_000).text;
    // Words as a person reads them: invisible marks and the punctuation around a word aside.
    const words = (t: string) => t.split(/\s+/).map((w) => w.replace(/[\p{Cf}.,\u060C;:!?()]/gu, "")).filter(Boolean);
    const count = (list: string[]) => list.reduce((m, w) => m.set(w, (m.get(w) ?? 0) + 1), new Map<string, number>());
    const e = count(words(engine));
    const w = count(words(walk));
    return {
      missing: [...w].filter(([k, n]) => n > (e.get(k) ?? 0)).map(([k]) => k),
      extra: [...e].filter(([k, n]) => n > (w.get(k) ?? 0)).map(([k]) => k),
    };
  },
  timed: async (html) => {
    forgetCheckedMail();
    let gap = 0;
    let last = performance.now();
    let on = true;
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      const t = performance.now();
      gap = Math.max(gap, t - last);
      last = t;
      if (on) channel.port2.postMessage(0);
    };
    channel.port2.postMessage(0);
    const at = performance.now();
    const read = await readableBodyInEngine({ html }, 1_000_000);
    const took = performance.now() - at;
    gap = Math.max(gap, performance.now() - last);
    on = false;
    return { took, gap, text: read.text, finding: read.finding ?? "" };
  },
  corpus: (cases, width, pictures, mainDocs) => runMailCorpus({ mailBodyView, sanitizeEmailHtml, buildMailFrameDoc, applyFrameFit, readableBody: readableBodyInEngine, readableModel: readableBody }, cases, width, pictures, mainDocs),
};
