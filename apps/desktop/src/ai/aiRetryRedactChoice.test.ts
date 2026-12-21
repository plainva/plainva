/**
 * "Send again" asks the gists and links of a turn by the same choice of what goes redacted as the redaction itself
 * (review of ki-erneut-senden-regel-tor-2, round 1, F2): the conversation's choice as it is stored now — another
 * window's included —, joined with this window's. Measured where it is handed on: what `contextMayGoAgain` is given.
 */
import { describe, expect, it, vi } from "vitest";
import type { AiSession } from "@plainva/ui/ai";
import { CLOUD, turn } from "./mcpSessionHarness";
import { memorySession, memoryVault } from "./memorySessionHarness";

const asked = vi.hoisted(() => ({ redact: [] as (readonly string[] | undefined)[] }));

vi.mock("@plainva/core/ai", async (original) => {
  const core = await original<typeof import("@plainva/core/ai")>();
  return {
    ...core,
    contextMayGoAgain: (input: Parameters<typeof core.contextMayGoAgain>[0], host: Parameters<typeof core.contextMayGoAgain>[1]) => {
      asked.redact.push(input.redact ? [...input.redact].sort() : undefined);
      return core.contextMayGoAgain(input, host);
    },
  };
});

const FAILED = [{ type: "failed" as const, code: "network", message: "offline" }];
type Inner = { vault: { conversations: { load(id: string): Promise<Record<string, unknown> | null>; save(r: unknown): Promise<void> } } };
const inner = (s: AiSession) => s as unknown as Inner;

describe("\"Send again\" asks gists and links by the stored choice of what goes redacted (review regel-tor-2, F2)", () => {
  it("hands the choice another window stored on, joined with this window's", async () => {
    expect.hasAssertions();
    const v = memoryVault({ "A.md": "# A\n\nNothing to hide.\n", "B.md": "# B\n\nNothing either.\n" });
    const { s } = await memorySession([FAILED, turn({ text: "A says it." })], v, CLOUD);
    await s.pin("A.md");
    await s.pin("B.md");
    expect(await s.send("What do they say?")).toEqual(expect.objectContaining({ kind: "failed" }));
    await s.toggleRedact("A.md");
    // Another window redacts B: only the stored conversation knows it.
    const id = s.getState().active!.id;
    const stored = await inner(s).vault.conversations.load(id);
    await inner(s).vault.conversations.save({ ...stored, redact: [...((stored?.redact as string[] | undefined) ?? []), "B.md"] });
    expect(s.getState().active?.redact ?? []).toEqual(["A.md"]);
    asked.redact.length = 0;
    expect(await s.retryLast()).toEqual({ kind: "answered" });
    // Asked before the send overview and again after it: each time by the same choice.
    expect(asked.redact.length).toBeGreaterThan(0);
    for (const redact of asked.redact) expect(redact).toEqual(["A.md", "B.md"]);
  });
});
