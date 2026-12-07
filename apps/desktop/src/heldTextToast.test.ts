// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { toast, toastStore } from "@plainva/ui";
import { clearDiagnosticsForTests, getDiagnostics } from "../../../packages/ui/src/services/diagnosticsLog";

/**
 * The notice that holds what a person typed into a table cell that could not
 * take it (LivePreviewPlugin.ts `carryOver`, follow-up zelle-neuzeichnen,
 * 07.12.2026): it stays until it is closed, so the text stays within reach,
 * and the text never goes into the diagnostics trail, which carries no note
 * content — every other warning is copied there.
 */
afterEach(() => {
  for (const item of toastStore.get()) toast.dismiss(item.id);
  clearDiagnosticsForTests();
  vi.useRealTimers();
});

describe("toast.heldText", () => {
  it("stays until it is closed and keeps the typed text out of the diagnostics", () => {
    vi.useFakeTimers();
    clearDiagnosticsForTests();
    const id = toast.heldText("Your text was not added: “Vollkornbrot”", { label: "Copy", run: () => {} });
    vi.advanceTimersByTime(60_000);
    expect(toastStore.get().map((item) => item.id)).toContain(id);
    expect(JSON.stringify(getDiagnostics())).not.toContain("Vollkornbrot");
  });

  it("is the exception: an ordinary warning still goes into the diagnostics", () => {
    clearDiagnosticsForTests();
    toast.warning("Something the person saw");
    expect(JSON.stringify(getDiagnostics())).toContain("Something the person saw");
  });
});
