import {
  appendTurn,
  assistantSystemPrompt,
  BUILTIN_ENDPOINTS,
  DEFAULT_RUN_LIMITS,
  effectivePolicy,
  notePolicyFrom,
  runAgent,
  startConversation,
  type AiEgress,
  type EgressChunk,
  type HttpRequestSpec,
  type ToolExecutor,
} from "@plainva/core/ai";
import { type PlannerRow } from "@plainva/ui";
import { CHAT_TOOL_NAMES, createVaultToolExecutor, type VaultToolDeps } from "@plainva/ui/ai";

/**
 * How far an ordinary broad question gets within a run's limits (finding 2026-12-04: "Gib mir eine Einschätzung zu
 * meiner Person und was gerade alles bei mir offen ist" ended at 24 tool calls). Played models of three habits ask it
 * against a generated vault through the app's own vault tools and the orchestrator with the default limits; each
 * model reads every hit of its searches and then answers, and calls whenever a tool can be called.
 */

// ---- a seeded vault --------------------------------------------------------------------------------------------
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const WORDS = "und der die das mit für auf ist nicht auch noch wieder dann heute morgen woche termin besprechung kunde angebot rechnung ziel plan idee frage antwort entwurf notiz lesen schreiben arbeit haus garten familie reise buch film sport laufen kochen einkauf budget zahl liste ordner team kollege anruf mail nachricht stand ergebnis".split(" ");
function words(r: () => number, n: number) {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(WORDS[Math.floor(r() * WORDS.length)]!);
  return out.join(" ");
}
function vault(n: number, long = false, seed = 7): Map<string, string> {
  const r = rng(seed + n);
  const files = new Map<string, string>();
  files.set("Über mich.md", `# Über mich\n\nIch arbeite als Entwickler. Ich mag ${words(r, 60)}.\n\n## Ziele\n\nIch will ${words(r, 80)}.\n`);
  for (let i = 0; i < n - 1; i++) {
    const kind = r();
    // Words: about 0.5 to 5 KB a note; long notes about 3 to 30 KB.
    const len = long ? 500 + Math.floor(r() * 4500) : 80 + Math.floor(r() * 700);
    if (kind < 0.4) {
      // A day key of 2026 for each journal note: the month and the day of the month from its number.
      const day = `2026-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (Math.floor(i / 12) % 28)).padStart(2, "0")}`;
      const tasks = Array.from({ length: Math.floor(r() * 4) }, () => `- [${r() < 0.4 ? " " : "x"}] ${words(r, 5)}`).join("\n");
      files.set(`Journal/${day} ${i}.md`, `# ${day}\n\nHeute ${words(r, 10)}. Ich ${words(r, len)}\n\n${tasks}\n`);
    } else if (kind < 0.55) {
      const tasks = Array.from({ length: 2 + Math.floor(r() * 5) }, () => `- [${r() < 0.6 ? " " : "x"}] ${words(r, 6)}`).join("\n");
      files.set(`Projekte/Projekt ${i}.md`, `---\nstatus: ${r() < 0.5 ? "offen" : "fertig"}\n---\n# Projekt ${i}\n\nZiel: ${words(r, 20)}\n\n## Offen\n\n${tasks}\n\n${words(r, len)}\n`);
    } else if (kind < 0.6) {
      files.set(`Personen/Person ${i}.md`, `# Person ${i}\n\n${words(r, len)}\n`);
    } else {
      files.set(`Notizen/Notiz ${i}.md`, `# Notiz ${i}\n\n${words(r, len)}\n`);
    }
  }
  return files;
}

function depsOf(files: Map<string, string>): VaultToolDeps {
  const lower = new Map([...files].map(([p, t]) => [p, t.toLowerCase()]));
  return {
    async search(query, limit, offset) {
      const terms = query.toLowerCase().split(/\s+/).filter((t) => t && !t.startsWith("path:"));
      const hits: { path: string; score: number; snippet: string }[] = [];
      for (const [path, text] of lower) {
        if (!terms.every((t) => text.includes(t))) continue;
        let score = 0;
        for (const t of terms) score += text.split(t).length - 1;
        const raw = files.get(path)!;
        const at = text.indexOf(terms[0]!);
        const before = raw.slice(0, at).split(/\s+/).slice(-6).join(" ");
        const after = raw.slice(at + terms[0]!.length).split(/\s+/).slice(0, 6).join(" ");
        hits.push({ path, score, snippet: `…${before}\u0001${raw.slice(at, at + terms[0]!.length)}\u0002${after}…` });
      }
      hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
      return hits.slice(offset, offset + limit).map((h) => ({ path: h.path, title: h.path.replace(/^.*\//, "").replace(/\.md$/, ""), snippet: h.snippet }));
    },
    readNote: async (path) => files.get(path) ?? null,
    resolveLink: async (target) => (files.has(`${target}.md`) ? `${target}.md` : null),
    policyOf: async (path) => effectivePolicy(path, notePolicyFrom({}), []),
    async taskRows(): Promise<PlannerRow[]> {
      const rows: PlannerRow[] = [];
      for (const [path, text] of files) {
        let ordinal = 0;
        for (const m of text.matchAll(/^- \[( |x)\] (.*)$/gm)) {
          rows.push({ id: `${path}#${ordinal}`, source: "note", path, noteTitle: path.replace(/^.*\//, "").replace(/\.md$/, ""), ordinal: ordinal++, title: m[2]!, state: m[1] === " " ? "open" : "done", due: null, dueMinutes: null, priority: 0, tags: [] });
        }
      }
      return rows;
    },
    notesAsSeen: async () => new Map(),
    todayKey: () => "2026-12-06",
    commands: () => [],
  };
}

// ---- models of different habits --------------------------------------------------------------------------------
export type Habit = { name: string; searchesPerStep: number; readsPerStep: number; usesBundle: boolean };
export const HABITS: Habit[] = [
  // reads one note per step, like the eager model of orchestratorEagerModel.test.ts
  { name: "one per step", searchesPerStep: 1, readsPerStep: 1, usesBundle: true },
  // writes every call it can in one step
  { name: "all in one step", searchesPerStep: 99, readsPerStep: 99, usesBundle: true },
  // searches first, one search a step, then reads four a step
  { name: "searches first", searchesPerStep: 1, readsPerStep: 4, usesBundle: true },
];
const QUERIES = ["ich", "offen", "projekt", "ziel"];


interface Call { id: string; name: string; args: unknown }

function model(habit: Habit, results: Map<string, string>) {
  let bundleWith: string | null = null;
  let n = 0;
  const issued: Call[] = [];
  let tasksAsked = false;
  let searchesAsked = 0;
  const readIssued = new Set<string>();
  const next = (): Call[] | null => {
    if (!tasksAsked) {
      tasksAsked = true;
      const calls: Call[] = [{ id: `c${++n}`, name: "get_tasks", args: { range: "all", limit: 50 } }];
      if (habit.searchesPerStep > 1) for (; searchesAsked < QUERIES.length; searchesAsked++) calls.push({ id: `c${++n}`, name: "search_vault", args: { query: QUERIES[searchesAsked], limit: 10 } });
      return calls;
    }
    if (searchesAsked < QUERIES.length) {
      const calls: Call[] = [];
      for (let k = 0; k < habit.searchesPerStep && searchesAsked < QUERIES.length; k++, searchesAsked++) calls.push({ id: `c${++n}`, name: "search_vault", args: { query: QUERIES[searchesAsked], limit: 10 } });
      return calls;
    }
    const found: string[] = [];
    for (const call of issued) {
      if (call.name !== "search_vault") continue;
      for (const m of (results.get(call.id) ?? "").matchAll(/\(([^()\n]+\.md)\)/g)) if (!found.includes(m[1]!)) found.push(m[1]!);
    }
    const toRead = found.filter((p) => !readIssued.has(p));
    if (!toRead.length) return null;
    const batch = toRead.slice(0, habit.readsPerStep * (bundleWith ? 10 : 1));
    batch.forEach((p) => readIssued.add(p));
    if (bundleWith) {
      const calls: Call[] = [];
      for (let i = 0; i < batch.length; i += 10) calls.push({ id: `c${++n}`, name: bundleWith, args: { paths: batch.slice(i, i + 10) } });
      return calls;
    }
    return batch.map((path) => ({ id: `c${++n}`, name: "read_note", args: { path } }));
  };
  return {
    turn(callable: boolean, offered: readonly string[]): Call[] | null {
      if (!callable) return null;
      // A model that bundles where it can: read_notes when the request offers it, one read_note per note otherwise.
      bundleWith = habit.usesBundle && offered.includes("read_notes") ? "read_notes" : null;
      const calls = next();
      if (calls) issued.push(...calls);
      return calls;
    },
  };
}

function offeredTools(spec: HttpRequestSpec): string[] {
  return ((spec.body as { tools?: { name: string }[] }).tools ?? []).map((tool) => tool.name);
}

function callable(spec: HttpRequestSpec): boolean {
  const body = spec.body as Record<string, unknown>;
  if (!body.tools) return false;
  const choice = body.tool_choice as { type?: string } | undefined;
  return choice?.type !== "none";
}

function sse(spec: HttpRequestSpec, calls: Call[] | null): EgressChunk[] {
  const input = Math.ceil(JSON.stringify(spec.body).length / 4);
  const events: Array<[string, unknown]> = [["message_start", { type: "message_start", message: { usage: { input_tokens: input } } }]];
  let index = 0;
  if (!calls) {
    events.push(["content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } }]);
    events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: "Here is what I found." } }]);
    events.push(["content_block_stop", { type: "content_block_stop", index }]);
  }
  for (const call of calls ?? []) {
    events.push(["content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: call.id, name: call.name, input: {} } }]);
    events.push(["content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(call.args) } }]);
    events.push(["content_block_stop", { type: "content_block_stop", index }]);
    index++;
  }
  events.push(["message_delta", { type: "message_delta", delta: { stop_reason: calls ? "tool_use" : "end_turn" }, usage: { output_tokens: 20 } }]);
  events.push(["message_stop", { type: "message_stop" }]);
  return [{ type: "open", status: 200 }, { type: "data", text: events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("") }, { type: "done" }];
}

export interface Reach {
  vault: number;
  habit: string;
  calls: number;
  steps: number;
  notesRead: number;
  /** Notes read to their end in this run (a cut note's rest was never read). */
  notesWhole: number;
  readChars: number;
  inputTokens: number;
  end: string;
  answered: boolean;
  /** An answer came: before any limit, or at one. */
  answeredAny: boolean;
}

/** How a run is set up beyond its tools: a model's stated window (a model on this device), notes of 3 to 30 KB. */
export interface ReachOptions {
  window?: number;
  long?: boolean;
}

/** One run of the broad question from the finding against a generated vault, with a conversation's own tools. */
export async function measure(size: number, habit: Habit, tools: readonly string[] = CHAT_TOOL_NAMES, options: ReachOptions = {}): Promise<Reach> {
  const files = vault(size, Boolean(options.long));
  const results = new Map<string, string>();
  let readChars = 0;
  let notesRead = 0;
  let notesCut = 0;
  const inner = createVaultToolExecutor(depsOf(files), { recipient: { kind: "cloud", provider: "anthropic", model: "m" }, webTools: false });
  const executor: ToolExecutor = {
    async execute(tool, args, call, signal) {
      const out = await inner.execute(tool, args, call, signal);
      if (call) results.set(call.id, out.content);
      if (tool.name === "read_note" || tool.name === "read_notes") {
        readChars += out.content.length;
        notesCut += out.content.split("[The note continues").length - 1;
        // Paths a read had no room for were not read at all.
        notesCut += Number(/\[The last (\d+) of the paths asked were not read/.exec(out.content)?.[1] ?? 0);
        notesRead += Array.isArray((args as { paths?: unknown[] }).paths) ? (args as { paths: unknown[] }).paths.length : 1;
      }
      return out;
    },
  };
  const m = model(habit, results);
  const egress: AiEgress = {
    async send(_id, spec, onChunk) {
      for (const chunk of sse(spec, m.turn(callable(spec), offeredTools(spec)))) onChunk(chunk);
    },
    async cancel() {},
    async setKey() {},
    hasKey: async () => true,
    async deleteKey() {},
    addEndpoint: async () => true,
    async removeEndpoint() {},
  };
  // Within a stated window the real system prompt counts: it takes a part of the window.
  const system = options.window ? assistantSystemPrompt({ language: "German", today: "2026-12-06", tools: [...tools] }) : "You are the vault's assistant.";
  const conversation = appendTurn(startConversation("c", system, [...tools]), {
    role: "user",
    parts: [{ type: "text", text: "Gib mir eine Einschätzung zu meiner Person und was gerade alles bei mir offen ist." }],
    at: "2026-12-06T10:00:00Z",
  });
  const result = await runAgent({
    conversation,
    egress,
    endpoint: BUILTIN_ENDPOINTS.find((e) => e.id === "anthropic")!,
    model: "m",
    executor,
    context: { privateContext: true, untrustedContext: true },
    limits: DEFAULT_RUN_LIMITS,
    answerAtLimit: true,
    ...(options.window ? { window: options.window } : {}),
    now: () => "2026-12-06T10:00:00Z",
    newRequestId: () => "r",
  });
  return {
    vault: size,
    habit: habit.name,
    calls: result.usage.toolCalls,
    steps: result.usage.steps,
    notesRead,
    notesWhole: notesRead - notesCut,
    readChars,
    inputTokens: result.usage.inputTokens,
    end: result.stop.kind === "limit" ? `limit ${result.stop.which}` : result.stop.kind === "failed" ? `failed ${result.stop.failure.kind}` : result.stop.kind,
    answered: result.stop.kind === "answered",
    answeredAny: result.stop.kind === "answered" || (result.atLimit?.tries.some((t) => t.outcome === "answered") ?? false),
  };
}
