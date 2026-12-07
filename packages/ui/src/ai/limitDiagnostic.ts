import type { RunResult } from "@plainva/core/ai";

/**
 * The diagnostics line of a run at its limit (finding 2026-12-04): which provider, which limit, and how each request
 * at the limit ended — the outcome's class, a failure's kind and HTTP status, nothing it carried. Null where the
 * first request at the limit answered: nothing to say. A report from the device then carries the evidence.
 */
export function limitDiagnosticLine(providerId: string, atLimit: RunResult["atLimit"]): string | null {
  if (!atLimit) return null;
  const tries = atLimit.tries;
  if (tries.length === 1 && tries[0]!.outcome === "answered") return null;
  const said = tries.map((t) => `${t.shape}: ${t.outcome}${t.failure ? ` ${t.failure}` : ""}${t.status !== undefined ? ` ${t.status}` : ""}`).join("; ");
  const answered = tries.some((t) => t.outcome === "answered");
  return `run limit ${atLimit.which}, provider ${providerId}: ${answered ? "answered" : "no answer"} (${said || "no request"})`;
}
