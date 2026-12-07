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

export function turnCards(items: readonly TranscriptItem[]): TurnCard[] {
  const cards: TurnCard[] = [];
  let open: AnswerCard | null = null;
  const card = (key: string): AnswerCard => {
    if (!open) {
      open = { kind: "answer", key: `c${key}`, steps: [], answers: [], run: null, runKey: null, at: null };
      cards.push(open);
    }
    return open;
  };
  for (const item of items) {
    if (item.kind === "user") {
      open = null;
      cards.push({ kind: "user", key: item.key, item });
    } else if (item.kind === "steps") {
      const into = card(item.key);
      into.steps.push(...item.steps);
      if (item.at) into.at = item.at;
    } else if (item.kind === "answer") {
      const into = card(item.key);
      into.answers.push({ key: item.key, text: item.text });
      if (item.at) into.at = item.at;
    } else {
      const into = card(item.key);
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

/**
 * Counts what a card's steps did. "Notes read" are the different notes whose text a tool gave the model in this run,
 * whole or in part (`RunMeta.readHashes`): one note read in two calls is one note, a hit of a search is none. Where the
 * run cannot say which notes those were — a run under way, a conversation kept before the record had them, a run that
 * read more than its record keeps (`readUnhashed`) —, a call that read is counted as a step, never as a number of
 * notes the line cannot know. A step that failed or was not allowed is counted as that, never as done.
 */
export function stepsSummary(steps: readonly TranscriptStep[], run: Pick<RunMeta, "readHashes" | "readUnhashed"> | null): StepsSummary {
  const summary: StepsSummary = { notes: 0, searches: 0, pages: 0, more: 0, failed: 0, declined: 0 };
  const known = Boolean(run?.readHashes?.length) && !run?.readUnhashed;
  for (const step of steps) {
    if (step.state === "failed") summary.failed++;
    else if (step.state === "declined") summary.declined++;
    else if (NOTE_TOOLS.has(step.name)) {
      if (!known) summary.more++;
    } else if (SEARCH_TOOLS.has(step.name)) summary.searches++;
    else if (PAGE_TOOLS.has(step.name)) summary.pages++;
    else summary.more++;
  }
  if (known) summary.notes = new Set(run!.readHashes!.map((entry) => entry.path)).size;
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
 * The sources of an answer, as chips (plan KI-Gespräch, package 1; decided 7.12.2026): the notes whose text the model
 * saw for it — the notes that went with the request (a picture is none), and the notes a tool gave the model text of,
 * whole or in part (`RunMeta.readHashes`) —, each once, in the order they first came. A note that was only a hit of a
 * search is no source: its steps say it. Each chip lies within what the source check of an answer counts as had
 * (`conversationGrounding`), so no chip is ever "neither sent nor read" in the warning. Where the run read more than
 * its record keeps (`readUnhashed`), the chips show what is recorded.
 */
export function answerSources(run: Pick<RunMeta, "sent" | "manifest" | "readHashes">): { path: string; title: string }[] {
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
  for (const entry of run.readHashes ?? []) add(entry.path);
  return out;
}
