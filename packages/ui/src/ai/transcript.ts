import { calledToolName, contextStampPath, directOutcomeOf, EFFECT_DECLINED, imagesOf, type ConversationRecord, type ImagePart, type RunMeta } from "@plainva/core/ai";

/**
 * What a reader sees of a conversation (P1a): the user's words, the answers,
 * the tool steps between them and one line per run saying what was sent where.
 * Derived on every render from the stored turns — the transcript is never a
 * second copy of the conversation.
 */
export type TranscriptItem =
  /** `images`: the pictures the message carried (plan KI-Harness P4-5), as they were sent. */
  | { kind: "user"; key: string; text: string; context: string[]; images?: ImagePart[]; imagesNotSent?: true }
  | { kind: "answer"; key: string; text: string }
  | { kind: "steps"; key: string; steps: { id: string; name: string; state: StepState; effect?: StepEffect }[] }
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

/** The path of a context stamp (`path#hash`): the core's one reading of it. */
export function stampPath(stamp: string): string {
  return contextStampPath(stamp);
}

/**
 * Whether a run of the conversation gave an answer the user can take on: it answered, or it reached its limit and
 * answered from what it read in the request at the limit — its last turn is the model's words, no call. A run that
 * stopped at its limit without that answer gave none.
 */
export function runAnswered(record: ConversationRecord, run: RunMeta): boolean {
  if (run.stop === "answered") return true;
  if (run.stop !== "limit") return false;
  // A turn sent again in place (B7): its turns after the first run are the later run's, so an earlier run's answer
  // at the limit cannot be told from them — the answer the user takes on is the latest run's.
  const index = record.runs.indexOf(run);
  if (record.runs.some((other, i) => i > index && other.userTurn === run.userTurn)) return false;
  const turns = record.conversation.turns;
  const end = Math.min(...record.runs.map((other) => other.userTurn).filter((turn) => turn > run.userTurn), turns.length) - 1;
  const last = end > run.userTurn ? turns[end] : undefined;
  return last?.role === "assistant" && !last.parts.some((p) => p.type === "tool_call") && last.parts.some((p) => p.type === "text" && p.text.trim().length > 0);
}

export function transcriptOf(record: ConversationRecord): TranscriptItem[] {
  const items: TranscriptItem[] = [];
  const turns = record.conversation.turns;
  const runs = [...record.runs].sort((a, b) => a.userTurn - b.userTurn);
  // A run's line goes after the last turn before the next run began.
  // Two runs of one turn (B7, "Send again" in place) both keep their line: the first's record is not overwritten.
  const runAfter = new Map<number, RunMeta[]>();
  runs.forEach((run, i) => {
    const next = runs.slice(i + 1).find((later) => later.userTurn !== run.userTurn);
    const end = (next?.userTurn ?? turns.length) - 1;
    runAfter.set(end, [...(runAfter.get(end) ?? []), run]);
  });
  // The pictures of a turn whose last run left them out (B7): they stay in the conversation, said as not sent.
  const lastRunOf = new Map<number, RunMeta>();
  for (const run of runs) lastRunOf.set(run.userTurn, run);
  let steps: Extract<TranscriptItem, { kind: "steps" }> | null = null;
  const stepIndex = new Map<string, { name: string; state: StepState; effect?: StepEffect }>();
  // The group each step stands in: a call that never ran leaves it.
  const groupOf = new Map<string, Extract<TranscriptItem, { kind: "steps" }>>();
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
        const effect = step && !result.isError ? directOutcomeOf(result.content) : null;
        if (step && effect) step.effect = effect;
      }
      const context = texts.flatMap((p) => (p.context ? p.context.map(stampPath) : []));
      const words = texts.filter((p) => !p.context).map((p) => p.text).join("\n\n");
      const images = imagesOf(turn.parts);
      if (words || context.length || images.length) {
        steps = null;
        const notSent = images.length > 0 && Boolean(lastRunOf.get(index)?.left?.includes("image"));
        items.push({ kind: "user", key: `u${index}`, text: words, context, ...(images.length ? { images } : {}), ...(notSent ? { imagesNotSent: true as const } : {}) });
      }
    } else {
      const text = turn.parts.filter((p) => p.type === "text").map((p) => p.text).join("");
      if (text.trim()) {
        steps = null;
        items.push({ kind: "answer", key: `a${index}`, text });
      }
      for (const part of turn.parts) {
        if (part.type !== "tool_call") continue;
        if (!steps) {
          steps = { kind: "steps", key: `s${index}`, steps: [] };
          items.push(steps);
        }
        // A call through the dispatcher is shown as the tool it meant (ADR 0019).
        const step: { id: string; name: string; state: StepState; effect?: StepEffect } = { id: part.id, name: calledToolName(part), state: "open" };
        steps.steps.push(step);
        stepIndex.set(part.id, step);
        groupOf.set(part.id, steps);
      }
    }
    const ended = runAfter.get(index) ?? [];
    ended.forEach((run, n) => {
      steps = null;
      items.push({ kind: "run", key: n === 0 ? `r${index}` : `r${index}-${n}`, run });
    });
  });
  // A group of steps none of which ran says nothing.
  return items.filter((item) => item.kind !== "steps" || item.steps.length > 0);
}
