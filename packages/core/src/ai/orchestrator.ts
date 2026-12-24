import { appendTurn, withoutTools, type Conversation, type Part, type ToolCallPart, type ToolResultPart, type Turn } from "./conversation.js";
import { runModelCall, type AiEgress, type ModelCallResult, type ModelFailure } from "./egress.js";
import { retryDelayMs } from "../sync/httpRetry.js";
import type { ProviderEndpoint } from "./providers.js";
import { isEffectTool, ruleOfTwo, runTraits, type RunContextTraits } from "./ruleOfTwo.js";
import type { StreamEvent } from "./streams.js";
import { DISPATCH_TOOL, dispatchedArgs, FIND_TOOL, META_TOOL_NAMES, parseToolInput, toolByName, type ToolManifest } from "./tools.js";
import { fenceUntrusted, payload, type PayloadOrigin } from "./trust.js";
import { fitsWindow, WINDOW_CALL_ROOM, WINDOW_READ_LEAST, WINDOW_READ_RESERVE } from "./window.js";
import { estimatePromptTokens } from "./platform.js";
import { toolFailureText } from "./toolFailure.js";

/**
 * The orchestrator (§20): model call → tool calls → results → model call …
 * until the model answers, a guard stops the run, or the user presses STOP.
 *
 * Guards (ADR 0019): limits for steps, tool calls and output tokens with a
 * warning at 80 %; a loop guard for the same call repeated; a circuit breaker
 * after three failing tools in a row; the Rule of Two decides whether each
 * outside effect needs its own approval. Every turn is appended, never edited.
 *
 * A run never ends with an unanswered tool call: whatever stops it, every
 * call of the last assistant turn gets a result ("not run: …" for those that
 * did not run), so the conversation stays valid for the next message.
 *
 * Further tools (ADR 0019): a conversation's tool list is fixed, so a tool it
 * names in `more` is called through `call_tool`. The call is resolved here,
 * before anything else looks at it — its arguments are validated against the
 * tool it names, and every rule that holds for a tool called directly (the
 * Rule of Two, a skill's narrowing, the approval of an outside effect) meets
 * that tool and not the dispatcher. The dispatcher is a spelling, never a way
 * around a rule.
 *
 * Named limits of answering at a stated window (review ai-window-answer
 * round 2):
 * - N3: a run that does not answer at the window but offers read_notes in its
 *   fixed list reads the first note only (`firstOnly`); at a window of 8 192
 *   the model may then fill the window note by note and the run ends with
 *   window_too_small where main answered (1 lane in 12 per door). The app never
 *   gets there: it takes read_notes out of such a run's list at a window
 *   (`answersAtWindow` in aiSession.ts). Answers equal main at the windows
 *   0, 16 384 and 32 768 only.
 * - N4: from about 20 earlier turns with ten results each, the placeholders
 *   alone fill a window of 8 192; the run then fails as main does, though
 *   leaving whole earlier turns out would fit.
 * - Every new placeholder changes the front of the request, so a local server
 *   loses its prefix cache from there: more time on the server, no tokens.
 */

/**
 * Raw third-party text a tool hands over instead of showing it to the model
 * (plan §13.4, the quarantined processor): a message's body, an appointment's
 * description. A reader without tools reports on it, further out in the
 * executor chain; a chain that has no such reader drops it. It never reaches
 * a conversation and never leaves the run loop in an event.
 */
export interface QuarantinedText {
  title: string;
  text: string;
  /** Addresses the text names, each once: only these can come back in a report. */
  links: { text: string; url: string }[];
  /** What the caller wants to know of it. */
  question: string;
  origin: PayloadOrigin;
  /** The text is the beginning of something longer. */
  truncated?: boolean;
}

export interface ToolOutcome {
  content: string;
  isError?: boolean;
  /** Where the content came from; tier 3 results are fenced as data. */
  origin?: PayloadOrigin;
  /**
   * The user was asked and said no — to a kind of data this session had not
   * approved yet, for instance. An answer, not a tool that failed: it does not
   * count towards the circuit breaker.
   */
  declined?: boolean;
  quarantine?: QuarantinedText;
  /**
   * The same result as values, for a caller that is a program (a script, plan
   * P5.5): built from the very pieces `content` is written from — each one
   * past the same gate —, so the two can never say different things. A model
   * never gets it; it reads `content`.
   */
  data?: unknown;
  /**
   * What Plainva itself found about what the tool reads (B7, review B7-8, S-3): no content of it, so no stranger's words.
   * `note` goes to the model as a fixed sentence after the fenced content; `finding` goes into the conversation as a
   * mark the interface reads — never a search in the text, which any content quoting the sentence could set off.
   */
  note?: string;
  finding?: ToolFinding;
  /**
   * The notes whose text this result carries, as the tool that read them names them (review ai-run-limit-3, F1): kept
   * on the result for what an answer rests on, never told from the text — which a note's own words could imitate.
   */
  sources?: string[];
  /**
   * read_notes read its first note only, one at a time at a stated window (`oneAtATime`): what the reader is shown is
   * one note read, as read_note would have read it — never several.
   */
  firstOnly?: true;
}

/** What Plainva found about a mail it was asked to read: too long to check in time, or not displayable safely. */
export type ToolFinding = "too_long_to_check" | "check_failed" | "unreadable";

export interface ToolExecutor {
  execute(tool: ToolManifest, args: unknown, call: ToolCallPart, signal?: AbortSignal): Promise<ToolOutcome>;
}

export interface RunLimits {
  maxSteps: number;
  maxToolCalls: number;
  maxOutputTokens: number;
}

export const DEFAULT_RUN_LIMITS: RunLimits = { maxSteps: 12, maxToolCalls: 24, maxOutputTokens: 32_000 };

/**
 * What the model is told when the user said no to an outside effect. A "no" is an answer, not a tool that
 * failed: it does not count towards the circuit breaker, and a transcript shows the step as not allowed.
 */
export const EFFECT_DECLINED = "The user did not approve this action.";

/**
 * A rate limit or an overloaded provider is the provider asking to come back
 * later, not a failed request: the call is tried up to three times before the
 * run fails, as the providers' own SDKs do. Never when the provider asks for
 * a longer pause than this — the user hears about it instead of watching a
 * spinner — and never once any output has arrived.
 */
export const MODEL_CALL_ATTEMPTS = 3;
export const MAX_RETRY_WAIT_MS = 20_000;

/** How long to wait before attempt `attempt + 1`, or null when not to retry. */
export function retryWaitMs(failure: ModelFailure | undefined, attempt: number, random: () => number = Math.random): number | null {
  if (!failure || (failure.kind !== "rate_limited" && failure.kind !== "overloaded") || attempt >= MODEL_CALL_ATTEMPTS) return null;
  if (failure.kind === "rate_limited" && failure.retryAfterSeconds !== undefined) {
    const asked = failure.retryAfterSeconds * 1000;
    return asked > MAX_RETRY_WAIT_MS ? null : asked;
  }
  return retryDelayMs(attempt, null, { baseDelayMs: 2000, maxDelayMs: MAX_RETRY_WAIT_MS, random });
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

export type RunStop =
  /**
   * `window`: the request that answered had to leave results of earlier turns out to fit the stated window
   * (`answerAtWindow`, strand ai-window-answer) — the answer rests on part of what was read; `needed` is what the
   * request would have taken with them.
   */
  | { kind: "answered"; window?: { needed: number; window: number } }
  | { kind: "cancelled" }
  | { kind: "failed"; failure: ModelFailure }
  /**
   * `window`: the model's stated window holds no more of what the run read (`answerAtLimit` only). `window` (the
   * field): the request that answered had to leave results out to fit the stated window — what the answer rests on is
   * not all the run read; `needed` is what the request would have taken with them.
   */
  | { kind: "limit"; which: keyof RunLimits | "window"; window?: { needed: number; window: number } }
  | { kind: "loop"; tool: string }
  | { kind: "circuit_breaker"; tool: string }
  | { kind: "max_tokens" }
  | { kind: "refusal" };

export type RunEvent =
  | { type: "model"; event: StreamEvent }
  | { type: "tool_start"; call: ToolCallPart }
  | { type: "tool_done"; call: ToolCallPart; outcome: ToolOutcome; ms: number }
  | { type: "budget_warning"; which: keyof RunLimits; used: number; limit: number }
  /** The provider asked to come back later; the same call goes out again after `waitMs`. */
  | { type: "retry"; attempt: number; waitMs: number; failure: ModelFailure }
  /**
   * The conversation with a turn more. `shown`: where the turn calls tools, each call as the run will start it
   * (`tool_start`'s call) — a read of several notes that reads the first one only is the read of one note from the turn
   * that makes it, not only from its start (review ki-gespraech-p1-nachzug-4, b).
   */
  | { type: "turn"; conversation: Conversation; shown?: ToolCallPart[] };

export interface RunInput {
  conversation: Conversation;
  egress: AiEgress;
  endpoint: ProviderEndpoint;
  model: string;
  executor: ToolExecutor;
  context: RunContextTraits;
  limits?: RunLimits;
  signal?: AbortSignal;
  onEvent?: (event: RunEvent) => void;
  /**
   * Asked before an effect tool runs — one that changes something or whose
   * call leaves the device (a page fetched, a search) — when the Rule of Two
   * demands it. `call.args` are the validated arguments. Without this callback
   * such a call is refused: nobody was there to approve it.
   */
  approveEffect?: (call: ToolCallPart, tool: ToolManifest) => Promise<boolean>;
  /**
   * Tools of foreign MCP servers for this run (plan KI-Harness P4.5): built
   * from the listings the user approved, never part of the registry. They
   * count only where the conversation's `more` list names them, are reached
   * only through the dispatcher, and never go to a provider as tools.
   */
  foreign?: readonly ToolManifest[];
  /**
   * The vault's scripts as tools of this run (plan KI-Harness P5.5): built
   * from the scripts the user approved on this device. Like a foreign tool,
   * a script counts only under a name the conversation was started with and
   * is reached only through the dispatcher.
   */
  scripts?: readonly ToolManifest[];
  newRequestId?: () => string;
  now?: () => string;
  /** Mark the stable prefix for provider-side prompt caching. */
  cache?: boolean;
  /** The model's window, where it is small (platform models, plan P2c): the request is cut to it. */
  contextTokens?: number;
  /**
   * The model takes no tools — its user said so of a model on this device
   * (plan P7): none are sent, whatever the conversation was started with.
   */
  toolless?: boolean;
  /**
   * The window the user stated for a model on this device (plan P7): a
   * request that cannot fit it is not sent — a local server would cut it
   * without a word.
   */
  window?: number;
  /**
   * A run that reaches its limit of steps or tool calls gets one more request, offered no tool to run, to answer
   * from what it read and to say what it could not look at — and is told of its budget at 80 %. For the
   * conversation with the user only: whoever else reads `limit` (a routine, a regression run) sees no change.
   */
  answerAtLimit?: boolean;
  /**
   * With `answerAtLimit` and a stated `window` (review ai-run-limit-3, strand ai-window-answer): a request that does
   * not fit the window leaves the results of earlier turns out first — the model saw them when they came —, the
   * largest first; a run that has read something and whose next request does not fit even so answers as at a limit
   * instead of failing, and the request at any limit is fitted to the window. Results are left out for the model in
   * what goes out only, never in the conversation as stored. Without it, a run meets the window as it always did.
   */
  answerAtWindow?: boolean;
  /** Test seams: the pause before a retried call, and its jitter. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  random?: () => number;
}

export interface RunUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  toolCalls: number;
  steps: number;
}

/**
 * How a request at the limit ended (`answerAtLimit`), without anything it carried: `answered` with words;
 * `calls-only` wrote calls and no words; `failed` with the failure's kind and, where there is one, its HTTP status;
 * `window` was not sent, it does not fit the stated window; `budget` was not sent, the output budget is spent;
 * `refusal`; `empty` brought nothing, or only reasoning.
 */
export interface LimitTry {
  /** `no-tool`: the conversation as it is, every tool forbidden; `text`: the conversation as words, no tool at all. */
  shape: "no-tool" | "text";
  outcome: "answered" | "calls-only" | "failed" | "window" | "budget" | "refusal" | "empty";
  failure?: string;
  status?: number;
}

export interface RunResult {
  conversation: Conversation;
  stop: RunStop;
  usage: RunUsage;
  /** The requests at the limit, where a run with `answerAtLimit` reached one and was not stopped: for the diagnostics. */
  atLimit?: { which: "maxSteps" | "maxToolCalls" | "window"; tries: LimitTry[] };
}

/** A tool result as the words a request without tools carries it in (`conversationAsWords`). */
function resultAsWords(part: ToolResultPart): string {
  return `[Result of ${part.tool ?? part.name}${part.isError ? " (an error)" : ""}]\n${part.content}`;
}

/**
 * A conversation as words for a request that offers no tool at all (the second try at a limit): every call and
 * every result is said as text in its turn, so the model still has what it read. Results were fenced as data when
 * they came back, and stay so. Pictures stay; reasoning goes — it belongs to the request that made it.
 */
export function conversationAsWords(conversation: Conversation): Conversation {
  const turns: Turn[] = [];
  for (const turn of conversation.turns) {
    const parts: Part[] = [];
    for (const part of turn.parts) {
      if (part.type === "text" || part.type === "image") parts.push(part.type === "text" ? { type: "text", text: part.text } : part);
      else if (part.type === "tool_call") parts.push({ type: "text", text: `[Called the tool ${part.name} with ${JSON.stringify(part.args)}]` });
      else if (part.type === "tool_result") parts.push({ type: "text", text: resultAsWords(part) });
    }
    if (!parts.length) continue;
    const before = turns[turns.length - 1];
    if (before && before.role === turn.role) turns[turns.length - 1] = { ...before, parts: [...before.parts, ...parts] };
    else turns.push({ role: turn.role, parts, at: turn.at });
  }
  return { id: conversation.id, system: conversation.system, tools: [], turns };
}

function notRun(call: ToolCallPart, why: string, limit = false): ToolResultPart {
  return { type: "tool_result", callId: call.id, name: call.name, content: `Not run: ${why}.`, isError: true, ...(limit ? { notRun: "limit" as const } : {}) };
}

/**
 * What the model is told where a run with `answerAtLimit` reaches a limit: words to the model, never shown to the
 * user, sent with the last request only and never stored — a later run of the same conversation does not hear them.
 */
export const LIMIT_REACHED_NOTE =
  "This run has reached its limit: no more tools can run. Answer the user now from what you have read so far, and say briefly what you could not look at.";

/** The run's budget, said to the model once per limit at 80 % where a run has `answerAtLimit`. */
export function budgetNote(which: "maxSteps" | "maxToolCalls", used: number, limit: number): string {
  return `Budget of this run: ${used} of ${limit} ${which === "maxSteps" ? "model steps" : "tool calls"} used. Come to an end: answer soon with what you have.`;
}

/**
 * What a tool that counts by what it returns is answered with where the model's stated window holds no more of it
 * (plan ai-run-limit-3): no error — the run goes on and answers from what it has.
 */
export const WINDOW_FULL =
  "Not run: the model's window holds no more text in this run. Answer from what you have read, and say what you could not read.";

/**
 * What stands for a tool result in a request at a limit that would not fit the model's stated window with it
 * (review ai-run-limit-3, H1 as a class): words to the model in the request that goes out, never stored.
 */
export const WINDOW_LEFT_OUT = "[Left out: this result no longer fits the model's window. Answer without it, and say that you could not use it.]";

/**
 * How a request is held against a stated window while results give way: what the whole request takes (`needed`, the
 * answer's room included), and what one result takes of it in the form it goes out in (`result`). A request's tokens
 * are the sum of its parts' (`estimateRequestTokens`), so leaving a result out takes off exactly what it took less what
 * its placeholder takes — the whole request is estimated once, not once per result that gives way (review
 * ai-window-answer round 1, F5: a long conversation and a small window).
 */
interface WindowMeasure {
  window: number;
  needed: (conversation: Conversation) => number;
  result: (part: ToolResultPart) => number;
}

/**
 * A request fitted to a stated window: tool results stand as `WINDOW_LEFT_OUT` — first those of earlier turns (the
 * turns before `earlier`), then those the model never saw, then the largest —, one at a time until it fits. With
 * `onlyEarlier`, no result of the run itself gives way. Null where it does not fit even so.
 */
function fittedToWindow(sent: Conversation, measure: WindowMeasure, fresh: ReadonlySet<string>, earlier: number, onlyEarlier = false): { conversation: Conversation; left: string[] } | null {
  let needed = measure.needed(sent);
  if (needed <= measure.window) return { conversation: sent, left: [] };
  const candidates = sent.turns
    .flatMap((turn, t) =>
      t >= earlier && onlyEarlier
        ? []
        : turn.parts.flatMap((part, i) => (part.type === "tool_result" && part.content.length > WINDOW_LEFT_OUT.length ? [{ t, i, size: part.content.length, old: t < earlier, fresh: fresh.has(part.callId) }] : [])),
    )
    .sort((a, b) => Number(b.old) - Number(a.old) || Number(b.fresh) - Number(a.fresh) || b.size - a.size);
  const turns = sent.turns.map((turn) => ({ ...turn, parts: [...turn.parts] }));
  const left: string[] = [];
  for (const { t, i } of candidates) {
    const part = turns[t]!.parts[i] as ToolResultPart;
    const placeholder = { ...part, content: WINDOW_LEFT_OUT };
    turns[t]!.parts[i] = placeholder;
    left.push(part.callId);
    needed -= measure.result(part) - measure.result(placeholder);
    if (needed > measure.window) continue;
    // Held against the whole request once it should fit: what goes out is never sent on the sum alone.
    const conversation = { ...sent, turns };
    needed = measure.needed(conversation);
    if (needed <= measure.window) return { conversation, left };
  }
  return null;
}

/**
 * What a tool held to a stated window (`weighs.window`, read_notes) adds to its result in a run that does not answer
 * at the window (no `answerAtWindow`): it read the first note only, as read_note would have — such a run reads one
 * note at a time there, whatever its conversation offers (the list is fixed, ADR 0018) —, and the model is told how
 * to read the rest. Words to the model only, no error (review ai-run-limit-3, round 3, F2 and F3).
 */
export const oneAtATime = (rest: readonly string[]): string =>
  `[Read the first note only: with this model's window, notes are read one at a time.${rest.length ? ` Read the others with read_note: ${rest.map((path) => JSON.stringify(path)).join(", ")}.` : ""}]`;
/** The characters a note read one at a time gets: read_note's own default. */
export const ONE_AT_A_TIME_CHARS = 8_000;

/** The arguments of a read of several notes, read one at a time: its first path, at read_note's characters. */
function oneAtATimeArgs(args: unknown): { args: unknown; rest: string[] } | null {
  const value = (args ?? {}) as Record<string, unknown>;
  const paths = Array.isArray(value.paths) ? value.paths.filter((p): p is string => typeof p === "string") : [];
  if (!paths.length) return null;
  const asked = typeof value.maxChars === "number" ? value.maxChars : ONE_AT_A_TIME_CHARS;
  return { args: { ...value, paths: [paths[0]], maxChars: Math.min(asked, ONE_AT_A_TIME_CHARS) }, rest: paths.slice(1) };
}

/** The arguments of a tool that counts by what it returns, its character argument capped to the calls left. */
function weighedArgs(args: unknown, weighs: { arg: string; unit: number }, room: number): unknown {
  const value = (args ?? {}) as Record<string, unknown>;
  const asked = typeof value[weighs.arg] === "number" ? (value[weighs.arg] as number) : Number.POSITIVE_INFINITY;
  return { ...value, [weighs.arg]: Math.min(asked, room * weighs.unit) };
}

export type ResolvedCall = { tool: ToolManifest; args: unknown; dispatched: boolean } | { error: string };

/**
 * The tool a call means: one of the conversation's own, or — through
 * `call_tool` — one of its further tools. Anything else is answered with what
 * the model can do instead, never run.
 */
export function resolveToolCall(call: Pick<ToolCallPart, "name" | "args">, tools: readonly ToolManifest[], more: readonly ToolManifest[]): ResolvedCall {
  const own = tools.find((t) => t.name === call.name);
  if (!own) {
    // A further tool called by its own name: say how it is called.
    if (more.some((t) => t.name === call.name) && tools.some((t) => t.name === DISPATCH_TOOL)) {
      return { error: `${call.name} is called through ${DISPATCH_TOOL}, with its name and its arguments as ${DISPATCH_TOOL}'s arguments.` };
    }
    return { error: `Unknown tool "${call.name}". Available: ${tools.map((t) => t.name).join(", ")}.` };
  }
  if (own.name !== DISPATCH_TOOL) return { tool: own, args: call.args, dispatched: false };
  const parsed = parseToolInput(own, call.args);
  if (!parsed.ok) return { error: `Invalid arguments: ${parsed.error}` };
  const name = (parsed.value as { name: string }).name.trim();
  // One of the conversation's own tools named here runs as well: the same tool, the same rules.
  const target = more.find((t) => t.name === name) ?? tools.find((t) => t.name === name && !META_TOOL_NAMES.includes(t.name));
  if (!target) return { error: `No tool "${name}" can be called here. ${tools.some((t) => t.name === FIND_TOOL) ? `${FIND_TOOL} lists what there is.` : `Available: ${tools.map((t) => t.name).join(", ")}.`}` };
  return { tool: target, args: dispatchedArgs(parsed.value), dispatched: true };
}

export async function runAgent(input: RunInput): Promise<RunResult> {
  const limits = input.limits ?? DEFAULT_RUN_LIMITS;
  const now = input.now ?? (() => new Date().toISOString());
  const newId = input.newRequestId ?? (() => `ai-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
  const known = (names: readonly string[] | undefined) => (names ?? []).map((name) => toolByName(name)).filter((t): t is ToolManifest => Boolean(t));
  const tools = input.toolless ? [] : known(input.conversation.tools);
  // Further tools are only reachable where the dispatcher is one of the conversation's tools. A foreign tool is one of
  // them only under a name the conversation was started with, and never under the name of a tool of the app's own.
  const named = new Set(input.conversation.more ?? []);
  const foreign = (input.foreign ?? []).filter((t) => Boolean(t.foreign) && named.has(t.name) && !toolByName(t.name));
  // A script is one of them on the same terms; a foreign tool that took a script's name does not stand in for it.
  const scripts = (input.scripts ?? []).filter((t) => Boolean(t.script) && named.has(t.name) && !toolByName(t.name) && !foreign.some((f) => f.name === t.name));
  const more = tools.some((t) => t.name === DISPATCH_TOOL) ? [...known(input.conversation.more).filter((t) => !tools.includes(t)), ...foreign, ...scripts] : [];
  /**
   * What a call is, as everything outside the wire sees it (`meant`: a dispatched call under the name and arguments of
   * its tool), and how the run shows it (`shown`): a read of several notes that reads the first one only (`oneAtATime`)
   * is shown as the read of one note it is. Resolving reads only what the run was given, so the turn that makes a call
   * and the start of the call show it alike.
   */
  const showCall = (call: ToolCallPart, resolved: ResolvedCall) => {
    const meant: ToolCallPart = "tool" in resolved && resolved.dispatched ? { ...call, name: resolved.tool.name, args: resolved.args } : call;
    const firstOnly = "tool" in resolved && Boolean(resolved.tool.weighs?.window && input.window && !input.answerAtWindow);
    const shown: ToolCallPart = firstOnly ? { ...meant, name: "read_note" } : meant;
    return { meant, shown };
  };
  // What the run can reach decides its class, however a tool is spelled.
  const verdict = ruleOfTwo(runTraits([...tools, ...more], input.context));
  const usage: RunUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, toolCalls: 0, steps: 0 };
  const warned = new Set<keyof RunLimits>();
  const seenCalls = new Map<string, number>();
  let failuresInRow = 0;
  let conversation = input.conversation;
  // The turns before this run: their results the model saw when they came, and they give way first at a stated window.
  const earlier = conversation.turns.length;
  /** The conversation with every result of an earlier turn left out: what a run at a stated window can count on. */
  const withoutEarlier = (c: Conversation): Conversation =>
    input.window && input.answerAtWindow
      ? { ...c, turns: c.turns.map((turn, t) => (t < earlier ? { ...turn, parts: turn.parts.map((p) => (p.type === "tool_result" && p.content.length > WINDOW_LEFT_OUT.length ? { ...p, content: WINDOW_LEFT_OUT } : p)) } : turn)) }
      : c;

  // Words for the model's next request (`answerAtLimit`): sent with it once, never stored as the user's.
  const notes: string[] = [];
  const warn = (which: keyof RunLimits, used: number) => {
    if (!warned.has(which) && used >= limits[which] * 0.8) {
      warned.add(which);
      input.onEvent?.({ type: "budget_warning", which, used, limit: limits[which] });
      if (input.answerAtLimit && which !== "maxOutputTokens") notes.push(budgetNote(which, used, limits[which]));
    }
  };
  const answerAll = (calls: readonly ToolCallPart[], results: ToolResultPart[], why: string, limit = false) => {
    const answered = new Set(results.map((r) => r.callId));
    const all = [...results, ...calls.filter((c) => !answered.has(c.id)).map((c) => notRun(c, why, limit))];
    conversation = appendTurn(conversation, { role: "user", parts: all, at: now() });
    input.onEvent?.({ type: "turn", conversation });
  };

  /**
   * The tokens a stated window still holds for the answer of `call`: the conversation with the results of its step so
   * far, what the run has to say to the model and the words at a limit, `WINDOW_READ_RESERVE`, and room for each call
   * of the step still to run.
   */
  const windowRoom = (window: number, call: ToolCallPart, calls: readonly ToolCallPart[], results: ToolResultPart[]): number => {
    // Results of earlier turns give way to what this run reads: they are not counted against it.
    const pending = withoutEarlier(results.length ? appendTurn(conversation, { role: "user", parts: results, at: now() }) : conversation);
    const later = calls.length - 1 - calls.indexOf(call);
    const said = estimatePromptTokens([...notes, LIMIT_REACHED_NOTE].join("\n\n"));
    return window - fitsWindow(pending, tools, window).needed - said - WINDOW_READ_RESERVE - later * WINDOW_CALL_ROOM;
  };
  /** One request to the model, asked again where the provider asks to come back later; `last`: no call of it runs. */
  const callModel = async (sent: Conversation, last: boolean, shape?: LimitTry["shape"]): Promise<{ parts: Part[]; result: ModelCallResult; wroteCalls: boolean }> => {
    const parts: Part[] = [];
    let wroteCalls = false;
    let text = "";
    const flushText = () => {
      if (text) parts.push({ type: "text", text });
      text = "";
    };
    let result: ModelCallResult;
    for (let attempt = 1; ; attempt++) {
      let heard = false;
      result = await runModelCall(
        input.egress,
        input.endpoint,
        {
          model: input.model,
          conversation: sent,
          // At a limit, the conversation as it is goes with every tool forbidden; as words, it goes with none.
          tools: shape === "text" ? [] : tools,
          ...(shape === "no-tool" && tools.length ? { toolChoice: "none" as const } : {}),
          maxOutputTokens: Math.max(256, limits.maxOutputTokens - usage.outputTokens),
          cache: input.cache,
          ...(input.contextTokens ? { contextTokens: input.contextTokens } : {}),
        },
        (event) => {
          heard = true;
          if (event.type === "text") text += event.text;
          else if (event.type === "reasoning") {
            flushText();
            parts.push(event.part);
          } else if (event.type === "tool_call") {
            flushText();
            // A call written in the last request is not one: nothing runs, nothing waits for it.
            if (last) {
              wroteCalls = true;
              return;
            }
            parts.push(event.call);
          }
          input.onEvent?.({ type: "model", event });
        },
        { requestId: newId(), signal: input.signal },
      ).catch((error: unknown): ModelCallResult => ({
        // The egress itself can break (the key store refuses, the bridge
        // fails): a failed call like any other, never a run that throws.
        stop: null,
        failure: { kind: "offline", message: error instanceof Error ? error.message : String(error) },
        usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      }));
      const waitMs = heard || input.signal?.aborted ? null : retryWaitMs(result.failure, attempt, input.random);
      if (waitMs === null) break;
      input.onEvent?.({ type: "retry", attempt, waitMs, failure: result.failure! });
      await (input.sleep ?? pause)(waitMs, input.signal);
      if (input.signal?.aborted) break;
    }
    flushText();
    usage.inputTokens += result.usage.inputTokens;
    usage.outputTokens += result.usage.outputTokens;
    usage.cacheReadTokens += result.usage.cacheReadTokens;
    usage.cacheWriteTokens += result.usage.cacheWriteTokens;
    warn("maxOutputTokens", usage.outputTokens);
    return { parts, result, wroteCalls };
  };
  // A model that takes no tools reads the conversation's words: what was called earlier is not sent to it again.
  // What the run has to say to the model goes with this request only, as words of a turn of its own.
  /** What `toSend` would send, without taking the run's words to the model from it. */
  const toSendPeek = (note?: string): Conversation => {
    const words = [...notes, ...(note ? [note] : [])];
    const sent = input.toolless ? withoutTools(conversation) : conversation;
    return words.length ? appendTurn(sent, { role: "user", parts: [{ type: "text", text: words.join("\n\n") }], at: now() }) : sent;
  };
  const toSend = (note?: string): Conversation => {
    const words = [...notes.splice(0), ...(note ? [note] : [])];
    const sent = input.toolless ? withoutTools(conversation) : conversation;
    return words.length ? appendTurn(sent, { role: "user", parts: [{ type: "text", text: words.join("\n\n") }], at: now() }) : sent;
  };
  /**
   * The run reached a limit (`answerAtLimit`): one more request, whose calls never run, to answer from what was
   * read. It ends the run as the limit does — a failure, a STOP, a refusal or no words leave it as it was.
   */
  // How many turns the conversation had when its last request went out: a result after them the model never saw.
  let sentTurns = conversation.turns.length;
  const atLimit = async (which: "maxSteps" | "maxToolCalls" | "window"): Promise<RunResult> => {
    let stop: RunStop = { kind: "limit", which };
    if (!input.answerAtLimit || input.signal?.aborted) return { conversation, stop, usage };
    const tries: LimitTry[] = [];
    // What the request would take with every result, where a window is stated: said with an answer that had to leave
    // some out, and in the failure where none came at the window — as main says it there.
    const needed = input.window ? fitsWindow(toSendPeek(LIMIT_REACHED_NOTE), tools, input.window).needed : 0;
    // The results the model has not seen yet, by their calls: those of the turns after the run's last request. Each
    // request at the limit that goes out with one of them shows it; one that no request showed is marked when the run
    // ends, and only then — a later, smaller form may carry what an earlier one left out (review ai-run-limit-3).
    const unseen = new Set(conversation.turns.slice(sentTurns).flatMap((turn) => turn.parts.flatMap((p) => (p.type === "tool_result" ? [p.callId] : []))));
    const shown = new Set<string>();
    const marked = () => {
      const never = new Set([...unseen].filter((id) => !shown.has(id)));
      if (!never.size || !input.answerAtWindow) return;
      conversation = { ...conversation, turns: conversation.turns.map((turn) => ({ ...turn, parts: turn.parts.map((p) => (p.type === "tool_result" && never.has(p.callId) ? { ...p, leftOut: "window" as const } : p)) })) };
    };
    const ended = (): RunResult => {
      marked();
      // At the window with no answer, the run ends as it always did there: the request did not fit.
      if (which === "window" && input.window && !tries.some((t) => t.outcome === "answered")) {
        return { conversation, stop: { kind: "failed", failure: { kind: "window_too_small", needed, window: input.window } }, usage, atLimit: { which, tries } };
      }
      return { conversation, stop, usage, atLimit: { which, tries } };
    };
    // First the conversation as it is, every tool forbidden; where that brings no words, once more as words with no
    // tool at all — the form a server that refuses the switch takes, and one no model can answer with a call.
    for (const shape of ["no-tool", "text"] as const) {
      const noted = toSend(LIMIT_REACHED_NOTE);
      let sent = shape === "text" ? conversationAsWords(noted) : noted;
      let left: string[] = [];
      if (input.window && !input.answerAtWindow && !fitsWindow(sent, shape === "text" ? [] : tools, input.window).fits) {
        tries.push({ shape, outcome: "window" });
        continue;
      }
      if (input.window && input.answerAtWindow) {
        // Fitted to the stated window in what goes out only: the conversation as stored keeps every result
        // (review ai-run-limit-3, H1 as a class).
        const window = input.window;
        const measure: WindowMeasure = {
          window,
          needed: (c) => fitsWindow(shape === "text" ? conversationAsWords(c) : c, shape === "text" ? [] : tools, window).needed,
          result: (part) => estimatePromptTokens(shape === "text" ? resultAsWords(part) : part.content),
        };
        const fitted = fittedToWindow(noted, measure, unseen, earlier);
        if (!fitted) {
          tries.push({ shape, outcome: "window" });
          continue;
        }
        sent = shape === "text" ? conversationAsWords(fitted.conversation) : fitted.conversation;
        left = fitted.left;
      }
      if (shape === "text" && usage.outputTokens >= limits.maxOutputTokens) {
        tries.push({ shape, outcome: "budget" });
        break;
      }
      // This request goes out: what it carries of the unseen results, the model now has.
      for (const id of unseen) if (!left.includes(id)) shown.add(id);
      usage.steps++;
      const { parts, result, wroteCalls } = await callModel(sent, true, shape);
      // STOP during a request at the limit is the user's stop, as anywhere else in a run.
      if (result.stop === "cancelled" || input.signal?.aborted) return { conversation, stop: { kind: "cancelled" }, usage };
      const said = parts.some((p) => p.type === "text" && p.text.trim());
      const outcome: LimitTry = result.failure
        ? { shape, outcome: "failed", failure: result.failure.kind, ...("status" in result.failure ? { status: result.failure.status } : {}) }
        : result.stop === "refusal"
          ? { shape, outcome: "refusal" }
          : said
            ? { shape, outcome: "answered" }
            : { shape, outcome: wroteCalls ? "calls-only" : "empty" };
      tries.push(outcome);
      if (outcome.outcome === "answered") {
        // Said only where this request left something out: an answer at the window that carries all the run read
        // rests on all of it (review ai-run-limit-3, round 2, F2).
        if (left.length && input.window) stop = { kind: "limit", which, window: { needed, window: input.window } };
        // The answer to words keeps its words only: reasoning belongs to the request that made it.
        const kept = shape === "text" ? parts.filter((p) => p.type === "text") : parts;
        conversation = appendTurn(conversation, { role: "assistant", parts: kept, provider: input.endpoint.id, model: input.model, at: now() });
        input.onEvent?.({ type: "turn", conversation });
        return ended();
      }
      // A refusal is the model's answer; asking it again in other words would be asking past it.
      if (outcome.outcome === "refusal") break;
    }
    return ended();
  };

  while (true) {
    if (input.signal?.aborted) return { conversation, stop: { kind: "cancelled" }, usage };
    if (usage.steps >= limits.maxSteps) return atLimit("maxSteps");
    // Looked at before it is taken: a run that ends at the window here still tells the model what this request would
    // have (review ai-run-limit-3, round 2, F7).
    let sent = toSendPeek();
    // What this request left out of earlier turns to fit the window, and what it would have taken with them.
    let leftEarlier: { needed: number; window: number } | null = null;
    if (input.window) {
      // Held against the stated window before every call: tool results grow a conversation within one run. Results
      // of earlier turns give way first (strand ai-window-answer: the next question after an answer that had to leave
      // results out, a model with a smaller window later in a conversation). A run that has read something and still
      // does not fit answers from it as at a limit, fitted to the window (review ai-run-limit-3, H1 as a class); one
      // that has not — the question and its instructions alone do not fit — fails as before.
      const window = input.window;
      const fit = fitsWindow(sent, tools, window);
      const fitted = fit.fits || !input.answerAtLimit || !input.answerAtWindow ? null : fittedToWindow(sent, { window, needed: (c) => fitsWindow(c, tools, window).needed, result: (part) => estimatePromptTokens(part.content) }, new Set(), earlier, true);
      if (fitted) {
        sent = fitted.conversation;
        leftEarlier = { needed: fit.needed, window };
      } else if (!fit.fits) {
        if (input.answerAtLimit && input.answerAtWindow && usage.toolCalls > 0) return atLimit("window");
        return { conversation, stop: { kind: "failed", failure: { kind: "window_too_small", needed: fit.needed, window } }, usage };
      }
    }
    // Taken now: the words go out with this request.
    notes.splice(0);
    sentTurns = conversation.turns.length;
    usage.steps++;
    warn("maxSteps", usage.steps);
    const { parts, result } = await callModel(sent, false);

    const calls = parts.filter((p): p is ToolCallPart => p.type === "tool_call");
    if (parts.length > 0) {
      conversation = appendTurn(conversation, { role: "assistant", parts, provider: input.endpoint.id, model: input.model, at: now() });
      input.onEvent?.({ type: "turn", conversation, ...(calls.length ? { shown: calls.map((call) => showCall(call, resolveToolCall(call, tools, more)).shown) } : {}) });
    }
    const stopEarly = (stop: RunStop, why: string): RunResult => {
      if (calls.length) answerAll(calls, [], why);
      return { conversation, stop, usage };
    };
    if (result.stop === "cancelled" || input.signal?.aborted) return stopEarly({ kind: "cancelled" }, "the user stopped the run");
    if (result.failure) return stopEarly({ kind: "failed", failure: result.failure }, "the request failed");
    if (result.stop === "refusal") return stopEarly({ kind: "refusal" }, "the model refused");
    if (calls.length === 0) {
      return { conversation, stop: result.stop === "max_tokens" ? { kind: "max_tokens" } : leftEarlier ? { kind: "answered", window: leftEarlier } : { kind: "answered" }, usage };
    }

    const results: ToolResultPart[] = [];
    for (const call of calls) {
      if (input.signal?.aborted) {
        answerAll(calls, results, "the user stopped the run");
        return { conversation, stop: { kind: "cancelled" }, usage };
      }
      if (usage.toolCalls >= limits.maxToolCalls) {
        answerAll(calls, results, "the tool-call limit of this run is reached", input.answerAtLimit);
        return atLimit("maxToolCalls");
      }
      const signature = `${call.name}:${JSON.stringify(call.args)}`;
      const repeats = (seenCalls.get(signature) ?? 0) + 1;
      seenCalls.set(signature, repeats);
      if (repeats >= 3) {
        answerAll(calls, results, "the same call was repeated too often");
        return { conversation, stop: { kind: "loop", tool: call.name }, usage };
      }
      usage.toolCalls++;
      warn("maxToolCalls", usage.toolCalls);

      const resolved = resolveToolCall(call, tools, more);
      const { meant, shown } = showCall(call, resolved);
      input.onEvent?.({ type: "tool_start", call: shown });
      const started = Date.now();
      let outcome: ToolOutcome;
      // A "no" from the user is an answer, not a tool that failed: it does not count towards the circuit breaker.
      let declined = false;
      if ("error" in resolved) {
        outcome = { content: resolved.error, isError: true };
      } else {
        const tool = resolved.tool;
        const parsed = parseToolInput(tool, resolved.args);
        if (!parsed.ok) {
          outcome = { content: `Invalid arguments${resolved.dispatched ? ` for ${tool.name}` : ""}: ${parsed.error}`, isError: true };
        } else if (isEffectTool(tool) && verdict.approvalPerEffect && !(await input.approveEffect?.({ ...meant, args: parsed.value }, tool))) {
          declined = true;
          outcome = { content: EFFECT_DECLINED, isError: true };
        } else {
          // A tool that counts by what it returns may return no more than the run's calls have left (this one
          // included), and is counted by what it did return: the most a run reads stays what its calls could read one
          // by one (plan ai-run-limit-3).
          const room = limits.maxToolCalls - usage.toolCalls + 1;
          let args = tool.weighs ? weighedArgs(parsed.value, tool.weighs, room) : parsed.value;
          // Where the model's window is stated, such a tool returns no more than the window still holds, the next
          // request and an answer at the limit kept free: a read never ends a run at the window where reading one
          // note at a time would have let it answer (review ai-run-limit-3, H1).
          const held = Boolean(tool.weighs?.window && input.window);
          const windowLeft = held && input.answerAtWindow ? windowRoom(input.window!, call, calls, results) : null;
          // A run that does not answer at a stated window reads one note at a time there, whatever its conversation
          // offers and however the call came — by its name or through call_tool: the first note as read_note would
          // read it, and the model is told how to read the rest (review ai-run-limit-3, round 3, F2 and F3).
          const one = held && !input.answerAtWindow ? oneAtATimeArgs(args) : null;
          if (one) {
            try {
              const read = await input.executor.execute(tool, one.args, meant, input.signal);
              outcome = read.isError ? { ...read, firstOnly: true } : { ...read, content: `${read.content}\n\n${oneAtATime(one.rest)}`, firstOnly: true };
            } catch (error) {
              outcome = { content: toolFailureText(error), isError: true, firstOnly: true };
            }
          } else if (windowLeft !== null && windowLeft < WINDOW_READ_LEAST) {
            outcome = { content: WINDOW_FULL };
          } else {
            if (windowLeft !== null) args = { ...(args as Record<string, unknown>), [tool.weighs!.window!]: windowLeft };
            try {
              outcome = await input.executor.execute(tool, args, meant, input.signal);
            } catch (error) {
              outcome = { content: toolFailureText(error), isError: true };
            }
          }
          // Counted by what it returned, never less: the tool keeps to the characters it was given, so this stays
          // within the calls the run had left.
          if (tool.weighs && !outcome.isError) {
            usage.toolCalls += Math.max(1, Math.ceil(outcome.content.length / tool.weighs.unit)) - 1;
            warn("maxToolCalls", usage.toolCalls);
          }
        }
      }
      // Text handed over for a reader in quarantine stays behind here, whoever did or did not read it.
      if (outcome.quarantine) {
        outcome = { ...outcome };
        delete outcome.quarantine;
      }
      if (outcome.declined) declined = true;
      if (!declined) failuresInRow = outcome.isError ? failuresInRow + 1 : 0;
      input.onEvent?.({ type: "tool_done", call: shown, outcome, ms: Date.now() - started });
      // What names an origin is fenced as data — a failure too: one that quotes a stranger (the head of a message whose text
      // no reader could report on) is still a stranger's words, and a failed tool is no way around the fence.
      const fenced = outcome.origin ? fenceUntrusted(payload(outcome.content, outcome.origin)) : outcome.content;
      const content = outcome.note ? `${fenced}\n\n${outcome.note}` : fenced;
      results.push({
        type: "tool_result",
        callId: call.id,
        name: call.name,
        content,
        ...(outcome.isError ? { isError: true } : {}),
        ...(outcome.finding ? { finding: outcome.finding } : {}),
        ...(outcome.sources ? { sources: outcome.sources } : {}),
        ...(outcome.firstOnly ? { firstOnly: true as const } : {}),
        ...(meant.name !== call.name ? { tool: meant.name } : {}),
      });
      if (failuresInRow >= 3) {
        answerAll(calls, results, "three tools in a row failed");
        return { conversation, stop: { kind: "circuit_breaker", tool: meant.name }, usage };
      }
    }
    answerAll(calls, results, "");
  }
}
