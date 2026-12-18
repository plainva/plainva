import { sameStoredValue } from "@plainva/core";
import type { RunMeta } from "@plainva/core/ai";
import type { TranscriptItem } from "./transcript";

/**
 * The transcript as cards (plan KI-Gespräch, package 1, direction 2): each of the user's messages is a card of its
 * own, and everything a run did after it — its steps, its words, its line — is one answer card. A turn that went
 * again in place (B7) gets one answer card per run. Derived from the transcript on every render, like it.
 */
export type TurnCard =
  | { kind: "user"; key: string; item: Extract<TranscriptItem, { kind: "user" }> }
  | AnswerCard;

export type TranscriptStep = Extract<TranscriptItem, { kind: "steps" }>["steps"][number];

export interface AnswerCard {
  kind: "answer";
  key: string;
  /** Every step of the card, in order. */
  steps: TranscriptStep[];
  /** The model's words, in order: a run can say something, call a tool and say more. */
  answers: { key: string; text: string }[];
  /** The run whose card this is; null while it runs (and for a turn no run closed). */
  run: RunMeta | null;
  /** The transcript item of the run, for the run's own state (details, menu). */
  runKey: string | null;
  /** When the card's last turn was written, where the conversation kept it. */
  at: string | null;
}

/**
 * The key of an answer card: named after the message it answers, and how many answers to it came before (a run sent
 * again after a failed one is the second). So the card of a run under way has its key before the run wrote anything,
 * and stays the same element when its first words or steps arrive (review ki-gespraech-p1-nachzug-1, B1).
 */
const answerKey = (asked: string, since: number) => (since === 0 ? `c${asked}` : `c${asked}-${since}`);

/** The key the next answer card will have: that of a run under way that has not written anything yet (B1). */
export function nextAnswerKey(cards: readonly TurnCard[]): string {
  let since = 0;
  for (let index = cards.length - 1; index >= 0; index--) {
    const card = cards[index]!;
    if (card.kind === "user") return answerKey(card.key, since);
    since++;
  }
  // Before any message of the user's: counted from "", as turnCards names them (review ki-gespraech-p1-nachzug-2, N2).
  return answerKey("", since);
}

export function turnCards(items: readonly TranscriptItem[]): TurnCard[] {
  const cards: TurnCard[] = [];
  let open: AnswerCard | null = null;
  // Answers before any message of the user's (a start without words) count from "": "c", "c-1" (N2).
  let asked = "";
  let since = 0;
  const card = (): AnswerCard => {
    if (!open) {
      open = { kind: "answer", key: answerKey(asked, since), steps: [], answers: [], run: null, runKey: null, at: null };
      since++;
      cards.push(open);
    }
    return open;
  };
  for (const item of items) {
    if (item.kind === "user") {
      open = null;
      asked = item.key;
      since = 0;
      cards.push({ kind: "user", key: item.key, item });
    } else if (item.kind === "steps") {
      const into = card();
      into.steps.push(...item.steps);
      if (item.at) into.at = item.at;
    } else if (item.kind === "answer") {
      const into = card();
      into.answers.push({ key: item.key, text: item.text });
      if (item.at) into.at = item.at;
    } else {
      const into = card();
      into.run = item.run;
      into.runKey = item.key;
      open = null;
    }
  }
  return cards;
}

/** Tools that search: the vault, the mail, the memory, the web. */
const SEARCH_TOOLS = new Set(["search_vault", "search_mail", "search_memory", "web_search"]);
/** Tools that read notes whole. */
const NOTE_TOOLS = new Set(["read_note", "read_notes"]);
/** Tools that read a web page. */
const PAGE_TOOLS = new Set(["fetch_url"]);

/** What the steps line of a finished card says, part by part (plan KI-Gespräch, package 1). Zero counts are left out. */
export interface StepsSummary {
  notes: number;
  searches: number;
  pages: number;
  /** Every other step that was done. */
  more: number;
  failed: number;
  declined: number;
}

/** What a run's record vouches for as read: the notes whose text a tool read (`readHashes`) or that passed its gate (`read`). */
type ReadRecord = Pick<RunMeta, "readHashes" | "read">;

/**
 * The notes whose text the card's steps gave the model (review ki-chat-1-turn-1, rule 7), each once, in the order they
 * came: what a `read_note` read and what a `read_notes` answer carried (`TranscriptStepEntry.gave`) — never an outline,
 * links or a history, never an answer that failed or was left out —, and of those only the ones the run's record
 * keeps as read, so a chip never names more than the source check counts as had. Empty without a run's record.
 */
export function givenNotes(steps: readonly TranscriptStep[], run: ReadRecord | null): string[] {
  if (!run) return [];
  const had = new Set([...(run.readHashes ?? []).map((entry) => entry.path), ...(run.read ?? [])]);
  const out: string[] = [];
  for (const step of steps) {
    if (step.state !== "done") continue;
    for (const path of step.gave ?? []) if (had.has(path) && !out.includes(path)) out.push(path);
  }
  return out;
}

/**
 * Counts what a card's steps did. "Notes read" are the different notes whose text a step gave the model in this run
 * (`givenNotes`): one note read in two calls is one note, a hit of a search is none, an outline is none. Each call is
 * counted once: a call that gave a note's text is in the number of notes, any other call that read — an outline, one
 * whose notes were all left out — is a step. A step that failed or was not allowed is counted as that, never as done.
 */
export function stepsSummary(steps: readonly TranscriptStep[], run: ReadRecord | null): StepsSummary {
  const summary: StepsSummary = { notes: 0, searches: 0, pages: 0, more: 0, failed: 0, declined: 0 };
  const given = new Set(givenNotes(steps, run));
  for (const step of steps) {
    if (step.state === "failed") summary.failed++;
    else if (step.state === "declined") summary.declined++;
    else if (NOTE_TOOLS.has(step.name) && step.state === "done" && (step.gave ?? []).some((path) => given.has(path))) continue;
    else if (SEARCH_TOOLS.has(step.name)) summary.searches++;
    else if (PAGE_TOOLS.has(step.name)) summary.pages++;
    else summary.more++;
  }
  summary.notes = given.size;
  return summary;
}

/** The parts of the steps line, as translation keys with their counts, in the order they are said. */
export function stepsLineParts(summary: StepsSummary): { key: string; count: number }[] {
  const parts: { key: string; count: number }[] = [];
  if (summary.notes) parts.push({ key: "ai.turn.steps.notes", count: summary.notes });
  if (summary.searches) parts.push({ key: "ai.turn.steps.searches", count: summary.searches });
  if (summary.pages) parts.push({ key: "ai.turn.steps.pages", count: summary.pages });
  // Other steps beside the named ones are "more steps"; alone, they are simply steps.
  if (summary.more) parts.push({ key: parts.length ? "ai.turn.steps.more" : "ai.turn.steps.only", count: summary.more });
  if (summary.failed) parts.push({ key: "ai.turn.steps.failed", count: summary.failed });
  if (summary.declined) parts.push({ key: "ai.turn.steps.declined", count: summary.declined });
  return parts;
}

/** How many source chips stand before the rest is folded into "+N". */
export const SOURCES_SHOWN = 5;

/**
 * The sources of an answer, as chips (plan KI-Gespräch, package 1; decided 7.12.2026; review ki-chat-1-turn-1, rule 7):
 * the notes whose text the model got for it — the notes that went with the request (a picture is none), and the notes
 * a step gave the model the text of (`givenNotes`) —, each once, in the order they first came. A note that was only a
 * hit of a search, an outline, a backlink, is no source: its steps say it. Each chip lies within what the source check
 * of an answer counts as had (`conversationGrounding`), so no chip is ever "neither sent nor read" in the warning.
 */
export function answerSources(run: Pick<RunMeta, "sent" | "manifest" | "readHashes" | "read">, steps: readonly TranscriptStep[]): { path: string; title: string }[] {
  const seen = new Set<string>();
  const out: { path: string; title: string }[] = [];
  const titles = new Map<string, string>();
  for (const source of run.manifest?.sources ?? []) if (!source.image && source.title) titles.set(source.path, source.title);
  const add = (path: string) => {
    if (seen.has(path)) return;
    seen.add(path);
    out.push({ path, title: titles.get(path) || path.replace(/^.*\//, "").replace(/\.md$/i, "") });
  };
  for (const source of run.manifest?.sources ?? []) if (!source.image) add(source.path);
  for (const path of run.sent) add(path);
  for (const path of givenNotes(steps, run)) add(path);
  return out;
}

/** Whether two runs' records say the same: the same object, or the same content (a record read anew carries new objects). */
function sameRun(a: RunMeta | null, b: RunMeta | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return sameStoredValue(a, b);
}

const sameSteps = (a: readonly TranscriptStep[], b: readonly TranscriptStep[]) =>
  a.length === b.length &&
  a.every((step, i) => {
    const other = b[i]!;
    return step.id === other.id && step.name === other.name && step.state === other.state && step.effect === other.effect && (step.gave ?? []).join("\n") === (other.gave ?? []).join("\n");
  });

/** Whether a card says the same as one drawn before: then the one drawn before is kept, and drawn no more. */
export function sameCard(a: TurnCard, b: TurnCard): boolean {
  if (a.key !== b.key || a.kind !== b.kind) return false;
  if (a.kind === "user" && b.kind === "user") {
    const x = a.item;
    const y = b.item;
    return x.text === y.text && x.at === y.at && x.imagesNotSent === y.imagesNotSent && x.context.join("\n") === y.context.join("\n") && (x.images ?? []).length === (y.images ?? []).length && (x.images ?? []).every((image, i) => image === y.images![i] || sameStoredValue(image, y.images![i]));
  }
  if (a.kind === "answer" && b.kind === "answer") {
    return a.runKey === b.runKey && a.at === b.at && a.answers.length === b.answers.length && a.answers.every((part, i) => part.key === b.answers[i]!.key && part.text === b.answers[i]!.text) && sameSteps(a.steps, b.steps) && sameRun(a.run, b.run);
  }
  return false;
}

/**
 * The cards of a transcript drawn anew, with each card that says the same as before kept as the object it was
 * (review ki-chat-1-turn-1, H1): a message sent or a run ended touches the conversation's record, and every card was a
 * new object — and so drawn again — though only the last ones changed. `before`: the cards of the last drawing. Where
 * every card is kept, the list of the last drawing itself.
 */
export function keepUnchanged(next: readonly TurnCard[], before: readonly TurnCard[]): readonly TurnCard[] {
  const byKey = new Map(before.map((card) => [card.key, card]));
  const kept = next.map((card) => {
    const old = byKey.get(card.key);
    return old && sameCard(old, card) ? old : card;
  });
  return kept.length === before.length && kept.every((card, i) => card === before[i]) ? before : kept;
}
