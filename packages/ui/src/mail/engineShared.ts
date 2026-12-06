import { engineTestHooks } from "./engineTestHooks";
import { mailReaderWidths } from "./readerWidth";

export { forgetMailReaderFrame, forgetMailReaderWidth, mailReaderWidth, mailReaderWidths, noteMailReaderWidth, READER_WIDTHS_MEASURED } from "./readerWidth";

/*
 * What the reader and the assistant's path share of the mail engine pass (review B7-13, rule 6): its types, its widths,
 * its budget and its error, and the blanking of what it hides. The pass itself (`engineVisibility.ts`, `screenOrder.ts`,
 * `bidiClasses.ts`) loads only with the assistant, through `loadPart`.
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

/** The pass ran out of its budget (B7, review M4): the mail is too long to check in time, not unsafe. */
export class EngineBudgetError extends Error {
  constructor() {
    super("the mail's engine pass ran out of time");
    this.name = "EngineBudgetError";
  }
}

/** A text the walk writes, by place (`path:offset` of its start and end in its parent's own text), and whether its first
 * character stands in one word with the last of the text the walk wrote before it. */
export interface WalkText {
  start: string;
  end: string;
  glued: boolean;
}

/**
 * How the walk joins the texts of the sanitized tree into the assistant's words (`walkWords` in `mailSanitize`), by
 * place — a text's parent's path from the body and where the text starts or ends in that parent's own text, as the
 * engine's answer finds texts. `shown`: per path, where the texts of it that stand in the assistant's text start;
 * `order`: the texts the walk writes, in the order it writes them.
 */
export interface WalkWords {
  shown: ReadonlyMap<string, readonly number[]>;
  order: readonly WalkText[];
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
