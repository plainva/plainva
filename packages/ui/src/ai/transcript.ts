import { sameStoredValue } from "@plainva/core";
import { calledToolName, contextStampPath, directOutcomeOf, dispatchedArgs, EFFECT_DECLINED, imagesOf, type ConversationRecord, type ImagePart, type RunMeta } from "@plainva/core/ai";

/**
 * What a reader sees of a conversation (P1a): the user's words, the answers,
 * the tool steps between them and one line per run saying what was sent where.
 * Derived on every render from the stored turns — the transcript is never a
 * second copy of the conversation.
 */
export type TranscriptItem =
  /** `images`: the pictures the message carried (plan KI-Harness P4-5), as they were sent. */
  | { kind: "user"; key: string; text: string; context: string[]; images?: ImagePart[]; imagesNotSent?: true; at?: string }
  | { kind: "answer"; key: string; text: string; at?: string }
  | { kind: "steps"; key: string; steps: TranscriptStepEntry[]; at?: string }
  | { kind: "run"; key: string; run: RunMeta };

/**
 * How a tool step ended. `declined`: the user was asked — a page to read, a search to make (plan KI-Harness P4) —
 * and said no; that is an answer, not a failure. `open`: still running, or waiting for that answer.
 */
export type StepState = "done" | "failed" | "declined" | "open";

/**
 * What became of a write the user let go directly (plan "KI direkt schreiben"): written at once, or laid down as a
 * suggestion or a draft after all. Absent for every other step. Read from the step's answer (`directOutcomeOf`).
 */
export type StepEffect = "applied" | "fallback";

/**
 * One tool step. `gave`: the notes whose text the step's answer gave the model (review ki-chat-1-turn-1, rule 7) —
 * the note a `read_note` read, the notes a `read_notes` answer carries as it named them —, never a note a tool only
 * showed to the gate (an outline, links, a history) and never one whose answer failed or was left out to fit the
 * model's window. Absent where the step gave no note's text.
 */
export interface TranscriptStepEntry {
  id: string;
  name: string;
  state: StepState;
  effect?: StepEffect;
  gave?: string[];
}

/** The path a model named, as the tools read it: trimmed, without a leading "./". */
const namedPath = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const path = raw.trim().replace(/^\.\//, "");
  return path || null;
};

/** The path of a context stamp (`path#hash`): the core's one reading of it. */
export function stampPath(stamp: string): string {
  return contextStampPath(stamp);
}

/**
 * Whether a run of the conversation gave an answer the user can take on: it answered, or it reached its limit and
 * answered from what it read in the request at the limit — its last turn is the model's words, no call. A run that
 * stopped at its limit without that answer gave none.
 */
/**
 * Where a run stands in its conversation's record: the same object, or — for a card kept from an earlier drawing of a
 * record read anew — the run that says the same. -1 where there is none.
 */
export function runIndexIn(record: ConversationRecord | null | undefined, run: RunMeta): number {
  if (!record) return -1;
  const index = record.runs.indexOf(run);
  if (index >= 0) return index;
  return record.runs.findIndex((other) => sameStoredValue(other, run));
}

export function runAnswered(record: ConversationRecord, run: RunMeta): boolean {
  if (run.stop === "answered") return true;
  if (run.stop !== "limit") return false;
  // A turn sent again in place (B7): its turns after the first run are the later run's, so an earlier run's answer
  // at the limit cannot be told from them — the answer the user takes on is the latest run's.
  const index = runIndexIn(record, run);
  if (record.runs.some((other, i) => i > index && other.userTurn === run.userTurn)) return false;
  const turns = record.conversation.turns;
  const end = Math.min(...record.runs.map((other) => other.userTurn).filter((turn) => turn > run.userTurn), turns.length) - 1;
  const last = end > run.userTurn ? turns[end] : undefined;
  return last?.role === "assistant" && !last.parts.some((p) => p.type === "tool_call") && last.parts.some((p) => p.type === "text" && p.text.trim().length > 0);
}

export interface TranscriptOptions {
  /**
   * The user turn a run under way answers, before its record is stored (review ki-gespraech-p1-nachzug-3, F1): where
   * that turn has a run already, it was sent again, and the earlier run ends at the turn as it will once the new one is
   * stored — what the new run writes is never under the failed run's card, not even for the moment it runs.
   */
  underWay?: number;
  /**
   * The user turn of a run under way that reads one note at a time (`LiveRun.oneAtATime`): a read of several notes of
   * that run that has not answered yet is named the read of one note it will be (review ki-gespraech-p1-nachzug-3, F5).
   * Only a step of that run — one after its turn —, and only while it is open (review nachzug-3, P3). Once it answered,
   * its answer names it, as the stored conversation does: `read_note` where it read the first note (`firstOnly`), and
   * where it failed before reading anything (its arguments did not hold) the name the model called it by, so such a
   * step goes back to `read_notes` as it answers (P2). One the run never let run read nothing and keeps that name too.
   */
  oneAtATime?: number;
}

export function transcriptOf(record: ConversationRecord, options: TranscriptOptions = {}): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  const turns = record.conversation.turns;
  const runs = [...record.runs].sort((a, b) => a.userTurn - b.userTurn);
  // A run's line goes after the last turn before the next run began.
  // Two runs of one turn (B7, "Send again" in place) both keep their line: the first's record is not overwritten.
  const runAfter = new Map<number, RunMeta[]>();
  // A run ends before the next message of the user — the next run's, or one whose run is not recorded yet: while a
  // message is on its way its turn stands before its run, and the run before it keeps its place above it (review
  // ki-chat-1-turn-1, H1: the answer card before a new question lost its run for that moment, and was drawn anew).
  const nextMessage = (after: number) => {
    for (let index = after + 1; index < turns.length; index++) {
      const turn = turns[index]!;
      if (turn.role === "user" && turn.parts.length > 0 && !turn.parts.some((part) => part.type === "tool_result")) return index;
    }
    return turns.length;
  };
  runs.forEach((run, i) => {
    const next = runs.slice(i + 1).find((later) => later.userTurn !== run.userTurn);
    // A run of a turn sent again after it (B7, "Send again" in place) wrote nothing: the turn may only go again while it
    // is the conversation's last (`AiSession.retryable`; guarded by aiRetryPlaces.test.ts). It ends at its turn, so the
    // words and steps that follow are the later run's, under its card (review ki-gespraech-p1-nachzug-2, "Erneut
    // senden"). Only the turn's last run ends where the next message begins.
    const sentAgain = runs.slice(i + 1).some((later) => later.userTurn === run.userTurn) || options.underWay === run.userTurn;
    const end = sentAgain ? run.userTurn : Math.min(next?.userTurn ?? turns.length, nextMessage(run.userTurn)) - 1;
    runAfter.set(end, [...(runAfter.get(end) ?? []), run]);
  });
  // The pictures of a turn whose last run left them out (B7): they stay in the conversation, said as not sent.
  const lastRunOf = new Map<number, RunMeta>();
  for (const run of runs) lastRunOf.set(run.userTurn, run);
  let steps: Extract<TranscriptItem, { kind: "steps" }> | null = null;
  const stepIndex = new Map<string, TranscriptStepEntry>();
  // Each call's tool and arguments, by id: what its answer gave is told from them.
  const callOf = new Map<string, { name: string; args: unknown }>();
  // The group each step stands in: a call that never ran leaves it.
  const groupOf = new Map<string, Extract<TranscriptItem, { kind: "steps" }>>();
  // The turn each step was called in: a step of the run under way stands after its user turn.
  const turnOf = new Map<string, number>();
  turns.forEach((turn, index) => {
    if (turn.role === "user") {
      const texts = turn.parts.filter((p) => p.type === "text");
      const results = turn.parts.filter((p) => p.type === "tool_result");
      for (const result of results) {
        const step = stepIndex.get(result.callId);
        // A call the run's limit kept from running is no step of it, and no failure: the notice of the limit says it.
        // Results stored before the mark existed carry none, and stand as they did.
        if (step && result.notRun === "limit") {
          const group = groupOf.get(result.callId);
          if (group) group.steps = group.steps.filter((s) => s !== step);
          continue;
        }
        if (step) step.state = !result.isError ? "done" : result.content === EFFECT_DECLINED ? "declined" : "failed";
        // A read of several notes that read the first one only says so: one note read (review ai-run-limit-3, round 3, F3).
        if (step && result.firstOnly) step.name = "read_note";
        // The notes whose text the answer gave the model: only an answer the model saw.
        const call = callOf.get(result.callId);
        if (step && call && !result.isError && !result.leftOut) {
          const gave = call.name === "read_note" ? [namedPath((call.args as { path?: unknown } | null)?.path)].filter((path): path is string => path !== null) : call.name === "read_notes" ? [...(result.sources ?? [])] : [];
          if (gave.length) step.gave = gave;
        }
        const effect = step && !result.isError ? directOutcomeOf(result.content) : null;
        if (step && effect) step.effect = effect;
      }
      const context = texts.flatMap((p) => (p.context ? p.context.map(stampPath) : []));
      const words = texts.filter((p) => !p.context).map((p) => p.text).join("\n\n");
      const images = imagesOf(turn.parts);
      if (words || context.length || images.length) {
        steps = null;
        const notSent = images.length > 0 && Boolean(lastRunOf.get(index)?.left?.includes("image"));
        items.push({ kind: "user", key: `u${index}`, text: words, context, ...(images.length ? { images } : {}), ...(notSent ? { imagesNotSent: true as const } : {}), ...(turn.at ? { at: turn.at } : {}) });
      }
    } else {
      const text = turn.parts.filter((p) => p.type === "text").map((p) => p.text).join("");
      if (text.trim()) {
        steps = null;
        items.push({ kind: "answer", key: `a${index}`, text, ...(turn.at ? { at: turn.at } : {}) });
      }
      for (const part of turn.parts) {
        if (part.type !== "tool_call") continue;
        if (!steps) {
          steps = { kind: "steps", key: `s${index}`, steps: [], ...(turn.at ? { at: turn.at } : {}) };
          items.push(steps);
        }
        // A call through the dispatcher is shown as the tool it meant (ADR 0019).
        const step: TranscriptStepEntry = { id: part.id, name: calledToolName(part), state: "open" };
        callOf.set(part.id, { name: step.name, args: step.name === part.name ? part.args : dispatchedArgs(part.args) });
        steps.steps.push(step);
        stepIndex.set(part.id, step);
        groupOf.set(part.id, steps);
        turnOf.set(part.id, index);
      }
    }
    const ended = runAfter.get(index) ?? [];
    ended.forEach((run, n) => {
      steps = null;
      items.push({ kind: "run", key: n === 0 ? `r${index}` : `r${index}-${n}`, run });
    });
  });
  const reading = options.oneAtATime;
  if (reading !== undefined) for (const [id, step] of stepIndex) if (step.state === "open" && step.name === "read_notes" && (turnOf.get(id) ?? -1) > reading) step.name = "read_note";
  // A group of steps none of which ran says nothing.
  return items.filter((item) => item.kind !== "steps" || item.steps.length > 0);
}
