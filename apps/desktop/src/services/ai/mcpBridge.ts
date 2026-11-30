import { invoke } from "@tauri-apps/api/core";
import { contentPathRefusal, isDamagedFullText, isInternalSegment } from "@plainva/core";
import { FULL_TEXT_DAMAGED_TOOL_TEXT, WRITE_REFUSALS, mcpAuthorId, mcpToolKind, parseToolInput, toolByName, toolInputJsonSchema, toolsFor, withinFoldersExactly, type EgressRecipient, type ToolOutcome } from "@plainva/core/ai";
import i18n from "@plainva/ui/i18n";
import { aiVaultKey, mcpSkillPrompts, type AiSession, type AiVaultHost, type PlanQuestion, type WriteRun } from "@plainva/ui/ai";
import { samePlan, type McpPlanQuestion, type McpPlans } from "./mcpPlans";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * The main window's side of Plainva's MCP server (plan KI-Harness §17.3,
 * ADR 0022). The native side admits a client, checks the paths it names and
 * hands each call here; this module runs it with the assistant's own tools —
 * the same hard gate, the `plainva.ai` rules as for a cloud recipient that
 * may reach the internet — narrowed to the folders that client was given, and
 * reports every path that passed, which the native side checks once more
 * before the client sees anything.
 *
 * Stage 2: a client the user allowed to propose changes also reaches six
 * tools that write. None of them changes the vault — a suggestion on a note,
 * a draft, or a plan the user confirms in this window — and each is signed
 * with the client's own id.
 */

/**
 * Whether the MCP server's wall judges a vault path AS IT STANDS — the rule of `exact_rel_path` in
 * `src-tauri/src/mcp/paths.rs`: no white space a trim removes at either end, no leading `./`, NFC, at most 1024 UTF-16
 * units, no backslash, colon, NUL or leading `/`, no empty, `.` or `..` segment, no segment that ends in a dot or a
 * space or starts with a dot, no control character, none of the app's internal folders. A folder that fails it cannot
 * be granted, and a note that fails it is left out of what an app sees. Pinned against the native rule on the shared
 * list (`mcpPathSpelling.fixture.json`).
 */
export function mcpNameAccepted(path: string): boolean {
  if (!path || path !== path.trim() || path.startsWith("./") || path.length > 1024) return false;
  if (path.normalize("NFC") !== path) return false;
  if (path.startsWith("/") || path.includes("\0") || path.includes("\\") || path.includes(":")) return false;
  for (const part of path.split("/")) {
    if (!part || part === "." || part === ".." || part.endsWith(".") || part.endsWith(" ") || part.startsWith(".")) return false;
    if (/\p{Cc}/u.test(part)) return false;
  }
  return contentPathRefusal(path) !== "internal";
}

/** What an answer adds when notes were left out because their names cannot be judged as they stand. */
export const MCP_LEFT_OUT = (count: number) =>
  `${count === 1 ? "One note was" : `${count} notes were`} left out: an app cannot be given a name that ends in a space or a dot, holds a colon, or is not in composed Unicode form.`;

/** The tools as the native side serves them: the core manifests of the "mcp" surface. */
export function mcpToolSpecs() {
  return toolsFor("mcp").map((tool) => {
    const inputSchema = toolInputJsonSchema(tool);
    const keys = Object.keys((inputSchema.properties ?? {}) as Record<string, unknown>);
    return {
      name: tool.name,
      description: tool.description,
      inputSchema,
      // Arguments that name a place in the vault: checked natively before the call.
      pathArgs: keys.filter((key) => key === "path" || key === "base" || key === "folder"),
      // What a call can do decides natively who is offered the tool: every client reads, only one the user allowed proposes or plans.
      kind: mcpToolKind(tool),
      // A deletion is the one plan that takes something away.
      destructive: tool.name === "delete_note",
    };
  });
}

/** A path without separators at either end (trimmed in code: an unanchored pattern would be quadratic). */
export function trimSlashes(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && (value[start] === "/" || value[start] === "\\")) start++;
  while (end > start && (value[end - 1] === "/" || value[end - 1] === "\\")) end--;
  return value.slice(start, end);
}

/**
 * The web view's first look at whether a vault path lies in an app's folders: "" grants the whole vault, a folder
 * grants itself and everything below it, never a sibling that only shares a prefix — compared exactly as both are
 * spelled, never case-folded, and only `/` separates (review of R19, wave 2). A fold took `projects` beside a granted
 * `Projects` for inside; the native wall refused it and withheld the whole answer, so whether an answer was withheld
 * told an app, word by word through `search_vault`, what the other folder holds. Only a first look: the native wall
 * has the last word on every path that passes it (`mcpCallScope`).
 */
export function insideFolders(path: string, folders: readonly string[]): boolean {
  return withinFoldersExactly(path, folders);
}

/**
 * The native wall's verdict on paths an answer of this call may name — the very check it runs on the answer
 * (`answer_path_allowed` in `src-tauri/src/mcp/paths.rs`): a folder link inside a granted folder that leads out of
 * it is outside. One verdict per path; a path the native side cannot judge for this call is outside.
 */
export type McpJudge = (paths: readonly string[]) => Promise<boolean[]>;

const nativeJudge = (requestId: string): McpJudge => (paths) => invoke<boolean[]>("mcp_judge_paths", { requestId, paths: [...paths] });

/** The folder a vault path lies in ("" for the vault itself). */
const parentOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/**
 * The scope of one call (`ToolScope`): the exact first look, then the native wall's verdict, asked once per path
 * and only for a path the privacy gate let through. A note whose name the wall could not judge as it stands is left
 * out of what the app sees — and counted, but only where the folder it lies in is one the wall judges inside: so
 * the count says nothing of a note kept from the app by its rules, nor of a folder outside its grant that a link
 * inside it leads to (review of R19, wave 2: it counted every such name, inside or not).
 */
export function mcpCallScope(folders: readonly string[], judge: McpJudge) {
  const verdicts = new Map<string, Promise<boolean>>();
  // Set once a verdict could not be had: the call then fails as a whole, whatever a tool made of the missing answer.
  const state = { unsure: false };
  const ask = (paths: readonly string[]): void => {
    const fresh = [...new Set(paths)].filter((path) => !verdicts.has(path));
    // In blocks the native side takes (`JUDGE_MAX`): a database of many rows is many questions, never a refusal.
    for (let at = 0; at < fresh.length; at += MCP_JUDGE_BLOCK) {
      const block = fresh.slice(at, at + MCP_JUDGE_BLOCK);
      const answer = judge(block).then((said) => {
        if (!Array.isArray(said) || said.length !== block.length) throw new Error("The native side's verdict does not fit the question.");
        return said.map((yes) => yes === true);
      });
      block.forEach((path, i) => {
        const one = answer.then((said) => said[i]!);
        verdicts.set(path, one);
        // A verdict that could not be had is never kept: the next question asks again.
        one.catch(() => {
          state.unsure = true;
          if (verdicts.get(path) === one) verdicts.delete(path);
        });
      });
    }
  };
  const verdict = (path: string): Promise<boolean> => {
    ask([path]);
    return verdicts.get(path)!;
  };
  // A name the wall cannot judge stands for itself only through the folder it lies in.
  const stand = (path: string): string | null => (mcpNameAccepted(path) ? path : parentOf(path) === "" || mcpNameAccepted(parentOf(path)) ? parentOf(path) : null);
  const leftOut = new Set<string>();
  const passed = new Set<string>();
  return {
    leftOut,
    paths: passed,
    /** Whether a verdict of the native side could not be had during the call. */
    unsure: () => state.unsure,
    scope: {
      folders: [...folders],
      linksInReach: true,
      inside: (path: string) => insideFolders(path, folders),
      prefetch: async (paths: readonly string[]) => {
        ask(paths.map(stand).filter((place): place is string => place !== null && place !== ""));
      },
      confirm: async (path: string) => {
        if (mcpNameAccepted(path)) return verdict(path);
        const parent = stand(path);
        // The vault itself lies in an app's folders only where it was given the whole vault.
        const counted = parent === "" ? folders.includes("") : parent !== null && (await verdict(parent));
        if (counted) leftOut.add(path);
        return false;
      },
      passed: (path: string) => void passed.add(path),
    },
  };
}

/** How many paths one question to the native side names at most: well below its `JUDGE_MAX` (4096). */
export const MCP_JUDGE_BLOCK = 1000;

/** What a client is told when the native side's verdict on the paths of its answer could not be had. */
export const MCP_UNSURE = "Plainva could not check this answer against the folders this app was given, so nothing of it was sent. Call the tool again.";

export interface McpCallRequest {
  requestId: string;
  clientId: string;
  client: string;
  /** The vault the client's connection was admitted for (`aiVaultKey`): the call runs only while that vault is open. */
  vaultKey: string;
  tool: string;
  args: unknown;
  folders: string[];
  /** The user allows this client to propose changes in the open vault — asked natively at this call. */
  writes?: boolean;
  /** The client comes back for a plan: the handle it was given … */
  handle?: string | null;
  /** … and what its own user said to the note that input is required: "accept", "decline" or "cancel". */
  answer?: string | null;
}

export interface McpCallAnswer {
  content: string;
  isError: boolean;
  /** Every vault path that passed the gate while the call ran: the answer names no other. */
  paths: string[];
  /** A plan now waits for the user in this window: the client is told that input is required, and to come back with the handle. */
  pending?: { handle: string; message: string };
  /** The user said no — here or in the client. An answer, and the record says so; not a call that failed. */
  declined?: boolean;
}

const failed = (content: string): McpCallAnswer => ({ content, isError: true, paths: [] });

/** A tool that is not on this client's list — one that does not exist, and one it was not given: the same words as natively. */
const noTool = (name: string) => `There is no tool called ${name}.`;

/** What a client is told when it comes back for a plan that does not wait any more — the words of the native side. */
export const MCP_NOT_WAITING = "This request is not waiting in Plainva any more. Call the tool again.";

/** What a client is told when the plan would not be the one the user said yes to. */
export const MCP_PLAN_CHANGED = "What this would do has changed since the user was asked, so nothing was done. Call the tool again.";

/** How long a client that came back is kept waiting for the user's answer in Plainva before it is told again that input is required. */
export const MCP_PLAN_WAIT_MS = 20_000;

/**
 * More waiting changes of one app than this, and it is told that the user has
 * to decide first — as a full list of drafts tells its writer. A run of the
 * assistant ends by itself; a program that calls in a loop does not.
 */
export const MCP_OPEN_PROPOSALS_MAX = 300;
export const MCP_TOO_MANY_WAITING = "Too many suggestions of this app wait for the user. They have to accept or decline some of them first.";

/** The changes of one writer that still wait on the vault's notes. */
async function waitingChanges(host: AiVaultHost, authorId: string): Promise<number> {
  const open = host.proposals ? await host.proposals().catch(() => []) : [];
  return open.filter((proposal) => proposal.authorId === authorId).reduce((sum, proposal) => sum + proposal.changes, 0);
}

/**
 * Says what an app left once per note and minute: an app that lays down many
 * things in a row is one piece of news, not twenty.
 */
export function quietLeft(left: NonNullable<McpWriting["left"]>, now: () => number = () => Date.now(), quietMs = 60_000): NonNullable<McpWriting["left"]> {
  const said = new Map<string, number>();
  return (what) => {
    const key = JSON.stringify(what.kind === "proposal" ? ["proposal", what.client, what.path] : ["draft", what.client]);
    const at = now();
    const last = said.get(key);
    if (last !== undefined && at - last < quietMs) return;
    said.set(key, at);
    left(what);
  };
}

/**
 * What the main window brings to a call that writes: the session that keeps
 * the drafts and knows the day, the plans that wait, and how the user hears
 * that a program left something. Absent, no tool that writes is served here.
 */
export interface McpWriting {
  session: Pick<AiSession, "outsideWriting">;
  plans: McpPlans;
  /** A program left a suggestion on a note, or a draft: said once, where the user works. Never the text. */
  left?(what: { kind: "proposal"; client: string; path: string } | { kind: "draft"; client: string }): void;
  waitMs?: number;
}

/**
 * The note for the client's own user while a plan waits (the app's language:
 * a person reads it, not a model). It names what the client itself named —
 * the note, the new name, the folder — and nothing the plan found in the
 * vault: which notes link here is for the user's eyes, in Plainva.
 */
function planNote(question: McpPlanQuestion, again: boolean): string {
  const note = question.path.replace(/\.md$/i, "");
  const text =
    question.plan === "rename"
      ? i18n.t("ai.mcp.planNote.rename", { note, title: question.title })
      : question.plan === "move"
        ? question.folder
          ? i18n.t("ai.mcp.planNote.move", { note, folder: question.folder })
          : i18n.t("ai.mcp.planNote.moveRoot", { note })
        : i18n.t("ai.mcp.planNote.delete", { note });
  return again ? `${i18n.t("ai.mcp.planNote.again")} ${text}` : text;
}

const stable = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => (item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : item));

/**
 * What a client is told while the encrypted workspace of the open vault is locked (wave 2, § 3.2): the words of the
 * native side (`LOCKED`), which refuses the same requests before they reach this window.
 */
export const MCP_LOCKED = "The encrypted workspace of this vault is locked in Plainva. Nothing of it is answered until it is unlocked there; then ask again.";

/** The same while this device holds no key for that workspace (`NO_KEY`): there is nothing to unlock here yet. */
export const MCP_NO_KEY = "This device holds no key for the encrypted workspace of this vault. Nothing of it is answered until the workspace is set up on this device in Plainva; then ask again.";

/** Why the encrypted workspace of the open vault is not open on this device (`workspaceClosedHere`); null where it is. */
export type McpWorkspaceClosed = "locked" | "no-key" | null;

const closedMessage = (closed: McpWorkspaceClosed): string | null => (closed === "locked" ? MCP_LOCKED : closed === "no-key" ? MCP_NO_KEY : null);

/** What a client is told when its call was made for a vault that is not the one open (ADR 0022). */
export const MCP_VAULT_CHANGED = "Plainva's settings or its open vault changed. Restart the connection.";

/** Runs one forwarded call against the open vault — only the vault the client's connection was admitted for. */
export async function runMcpCall(host: AiVaultHost | null, request: McpCallRequest, writing?: McpWriting, judge: McpJudge = nativeJudge(request.requestId)): Promise<McpCallAnswer> {
  if (!host) return failed("Plainva has no vault open.");
  // Another vault opened since the client was admitted, and the native side has not heard of it yet: nothing of
  // this vault answers a call made for the one before.
  if (!host.key || host.key !== request.vaultKey) return failed(MCP_VAULT_CHANGED);
  const tool = toolByName(request.tool);
  if (!tool || !tool.surfaces.includes("mcp")) return failed(noTool(request.tool));
  const kind = mcpToolKind(tool);
  // The native side asked the grant at this call and says so. A tool that writes without it is no tool of this client.
  if (kind !== "read" && (request.writes !== true || !writing)) return failed(noTool(request.tool));
  const parsed = parseToolInput(tool, request.args);
  if (!parsed.ok) return failed(parsed.error);
  // An outside client is a recipient like a cloud provider that may reach the internet: a note kept from the cloud, or
  // from conversations with the internet, does not exist for it. What the program does with what it reads is not Plainva's to see.
  const recipient: EgressRecipient = { kind: "cloud", provider: `mcp:${request.client}`, model: request.client };
  const { scope, paths, leftOut, unsure } = mcpCallScope(request.folders, judge);
  const execute = async (run?: WriteRun): Promise<ToolOutcome | null> => {
    const tools = host.tools(recipient, scope, undefined, true, undefined, undefined, run);
    return tools ? tools.executor.execute(tool, parsed.value, { type: "tool_call", id: request.requestId, name: tool.name, args: parsed.value }) : null;
  };
  const answered = (outcome: ToolOutcome | null): McpCallAnswer =>
    // A verdict the native side could not give fails the call: a tool may have taken the missing answer for "no".
    unsure()
      ? failed(MCP_UNSURE)
      : outcome
      ? { content: leftOut.size && !outcome.isError ? `${outcome.content}\n\n${MCP_LEFT_OUT(leftOut.size)}` : outcome.content, isError: Boolean(outcome.isError), paths: [...paths], ...(outcome.declined ? { declined: true } : {}) }
      : failed("This vault offers no tools.");
  try {
    if (kind === "read" || !writing) return answered(await execute());
    // Signed with the app's id and the name the user paired it under — said with what it is, so that a card
    // in a note's margin never reads like a colleague's remark.
    const author = { id: mcpAuthorId(request.clientId), displayName: i18n.t("ai.mcp.author", { client: request.client }) };
    if (kind === "propose") {
      // A draft has its own list, which says when it is full; a suggestion on a note is counted here.
      if (tool.name !== "create_note" && (await waitingChanges(host, author.id)) >= MCP_OPEN_PROPOSALS_MAX) return failed(MCP_TOO_MANY_WAITING);
      // One of a note's own AI rules is the only thing such a tool would have to ask about, and no program sets those: nobody is asked.
      const run = writing.session.outsideWriting(host, author, async () => "nobody");
      const outcome = await execute(run);
      const round = run.writes.rounds[0];
      if (round) writing.left?.({ kind: "proposal", client: request.client, path: round.path });
      else if (run.writes.drafts.length > 0) writing.left?.({ kind: "draft", client: request.client });
      return answered(outcome);
    }
    return await runMcpPlan(host, request, writing, author, stable(parsed.value), execute, answered, paths);
  } catch (error) {
    // The driver's words stay inside; a damaged full-text index is said as what it is. A verdict of the native wall
    // that could not be had is said first (`MCP_UNSURE`): the tool's failure may be what the missing answer made.
    return failed(unsure() ? MCP_UNSURE : isDamagedFullText(error) ? FULL_TEXT_DAMAGED_TOOL_TEXT : "The tool failed.");
  }
}

/**
 * A rename, a move or a deletion (stage 2). The first call only finds out
 * what would happen and lays it before the user; the tool itself is told that
 * nobody answered, so it does nothing. The client comes back with the handle
 * and its own user's answer; then the tool runs again, and it is told yes only
 * if the user said yes in Plainva and what it would do now is what they saw.
 */
async function runMcpPlan(
  host: AiVaultHost,
  request: McpCallRequest,
  writing: McpWriting,
  author: { id: string; displayName: string },
  args: string,
  execute: (run?: WriteRun) => Promise<ToolOutcome | null>,
  answered: (outcome: ToolOutcome | null) => McpCallAnswer,
  paths: Set<string>,
): Promise<McpCallAnswer> {
  const { plans, session } = writing;
  const declined: McpCallAnswer = { content: WRITE_REFUSALS.declined, isError: true, paths: [], declined: true };
  if (!request.handle) {
    const asked: { question: PlanQuestion | null } = { question: null };
    const outcome = await execute(
      session.outsideWriting(host, author, async (question) => {
        asked.question = question;
        return "nobody";
      }),
    );
    const question = asked.question;
    // The tool refused before it had anything to ask — no such note, no such folder, a name no note can have: its own answer.
    if (!question || question.plan === "rule") return answered(outcome);
    const handle = plans.open({ clientId: request.clientId, client: request.client, tool: request.tool, args, question, owner: host });
    return { content: "", isError: false, paths: [...paths], pending: { handle, message: planNote(question, false) } };
  }
  const plan = plans.find(request.handle, request.clientId, host);
  // Its own plan, for this very call: a handle is no pass for another one.
  if (!plan || plan.tool !== request.tool || plan.args !== args) return failed(MCP_NOT_WAITING);
  if (request.answer !== "accept") {
    plans.drop(plan.handle);
    return declined;
  }
  const decision = plan.decision ?? (await plans.wait(plan.handle, writing.waitMs ?? MCP_PLAN_WAIT_MS));
  if (decision === null) {
    // Still open in Plainva: the client is told again. A plan that is gone meanwhile does not wait any more.
    return plans.find(plan.handle, request.clientId, host) ? { content: "", isError: false, paths: [], pending: { handle: plan.handle, message: planNote(plan.question, true) } } : failed(MCP_NOT_WAITING);
  }
  plans.drop(plan.handle);
  if (decision === "no") return declined;
  const now = { changed: false };
  const outcome = await execute(
    session.outsideWriting(host, author, async (question) => {
      if (samePlan(question, plan.question)) return "yes";
      now.changed = true;
      return "no";
    }),
  );
  if (now.changed) return failed(MCP_PLAN_CHANGED);
  // Where the note is now is part of the answer: the native side checks that place like every path an answer names.
  if (outcome && !outcome.isError && plan.question.plan !== "delete") paths.add(plan.question.target);
  return answered(outcome);
}

/**
 * One event from the native side, with a stop that cannot throw — the way the
 * tray listeners in `background.ts` do it. Tauri's `unlisten` reaches into the
 * event plugin's internals and rejects where they are missing (the browser
 * the E2E suite runs in, a window that is closing); a rejection there is a
 * page error, and five E2E runs saw exactly that (CI, 2026-09-29).
 */
export function listenQuietly<T>(event: string, handler: (payload: T) => void): () => void {
  let stop: (() => void) | null = null;
  let stopped = false;
  const quiet = (unlisten: () => void) => {
    try {
      void Promise.resolve(unlisten() as unknown).catch(() => undefined);
    } catch {
      // A listener that is already gone is not a problem.
    }
  };
  void loadPart(() => import("@tauri-apps/api/event"))
    .then(({ listen }) => listen<T>(event, (e) => handler(e.payload)))
    .then((unlisten) => {
      if (stopped) quiet(unlisten);
      else stop = () => quiet(unlisten);
    })
    .catch(() => undefined);
  return () => {
    stopped = true;
    stop?.();
  };
}

/**
 * Answers forwarded calls in the main window; returns the stop function. While the encrypted workspace is not open on
 * this device (`closed`: locked, or no key here), a call is answered with the refusal alone — also one that was
 * running when it closed: nothing it found goes.
 */
export function listenForMcpCalls(host: () => AiVaultHost | null, writing?: McpWriting, closed: () => McpWorkspaceClosed = () => null): () => void {
  const quiet = writing?.left ? { ...writing, left: quietLeft(writing.left) } : writing;
  return listenQuietly<McpCallRequest>("mcp-call", (payload) => {
    const refusal = closedMessage(closed());
    const answered = refusal
      ? Promise.resolve(failed(refusal))
      : runMcpCall(host(), payload, quiet).then((answer) => {
          const after = closedMessage(closed());
          return after ? failed(after) : answer;
        });
    void answered.then((answer) => invoke("mcp_call_answer", { requestId: payload.requestId, answer }));
  });
}

/** The vault's name: the last part of its folder path. */
export function vaultName(path: string): string {
  const trimmed = trimSlashes(path);
  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1);
}

/**
 * Tells the native side what to serve: on or off, the open vault, the tools. In an encrypted workspace (`sealed`),
 * which takes no suggestion, draft or plan of anyone outside it yet (E32), only the tools that read: a tool that
 * would be refused at every call is not offered at all, as the assistant offers none there (`writeTools.ts`).
 * While that workspace is not open on this device (`closed`), the native side answers nothing of the vault at all
 * (wave 2, § 3.2).
 */
export function configureMcp(enabled: boolean, vault: { path: string; name: string } | null, options: { sealed?: boolean; closed?: McpWorkspaceClosed } = {}): Promise<void> {
  return invoke("mcp_configure", {
    locked: options.closed ?? null,
    enabled,
    vault: vault ? { key: aiVaultKey(vault.path), name: vault.name, root: vault.path } : null,
    tools: mcpToolSpecs().filter((spec) => !options.sealed || spec.kind === "read"),
    // The core skills as prompts (plan P1.5), in the app's language.
    prompts: mcpSkillPrompts((key, vars) => i18n.t(key, vars)),
  });
}

export interface McpPairRequest {
  requestId: string;
  client: string;
  version: string;
  program: string;
  /** Paired before: this asks only for folders of the vault open now. */
  known: boolean;
}

export interface McpClientView {
  id: string;
  name: string;
  program: string;
  createdAt: string;
  lastSeen: string;
  folders: string[];
  /** The user allows this client to propose changes in the vault open now. */
  writes: boolean;
  /** Stored folders of the vault open now that grant nothing any more: the user has to choose them again (review of R19, wave 2). */
  stale?: number;
}

export interface McpAuditEntry {
  at: string;
  clientId: string;
  client: string;
  tool: string;
  ok: boolean;
  notes: number;
  /** What became of a call that was not carried out at once: "asked" (a plan waits for the user) or "declined". */
  note?: string;
}

export interface McpStatus {
  running: boolean;
  helperPath: string | null;
  identifier: string;
  clients: McpClientView[];
  audit: McpAuditEntry[];
}

export const mcpStatus = () => invoke<McpStatus>("mcp_status");
export const mcpAnswerPairing = (requestId: string, allow: boolean, folders: string[], writes = false) => invoke("mcp_pair_answer", { requestId, allow, folders, writes });
export const mcpSetFolders = (clientId: string, folders: string[]) => invoke("mcp_set_folders", { clientId, folders });
/** Whether this client may propose changes in the vault open now (stage 2): off until the user switches it on. */
export const mcpSetWrites = (clientId: string, allowed: boolean) => invoke("mcp_set_writes", { clientId, allowed });
export const mcpRevoke = (clientId: string) => invoke("mcp_revoke", { clientId });
export const mcpWritePackage = (target: string) => invoke("mcp_write_package", { target });

/** The folders a pairing can grant: the vault's top-level folders, sorted. */
export function topLevelFolders(all: readonly string[]): string[] {
  const top = new Set<string>();
  for (const folder of all) {
    const first = folder.replace(/^\/+/, "").split("/")[0];
    // Plainva's own and the tools' folders (`node_modules`, `$RECYCLE.BIN`, …) are no folder an app can be given:
    // the native side refuses such a grant (review of R19).
    // Nor one the native side could not keep as it is named (` Notes`, `Notes.`, a colon): it would refuse the grant.
    if (first && !first.startsWith(".") && !isInternalSegment(first) && mcpNameAccepted(first)) top.add(first);
  }
  return [...top].sort((a, b) => a.localeCompare(b));
}

/** The command a user pastes into a terminal to add Plainva to Claude Code. */
export function claudeCodeCommand(helperPath: string, identifier: string): string {
  return `claude mcp add plainva -- "${helperPath}" --app ${identifier}`;
}

/** The JSON most MCP clients take in their configuration file. */
export function mcpClientConfig(helperPath: string, identifier: string): string {
  return JSON.stringify({ mcpServers: { plainva: { command: helperPath, args: ["--app", identifier] } } }, null, 2);
}
