// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

/**
 * A mermaid diagram whose renderer did not load (review of B1b, rounds 3 and 4): the failure is said in the app's
 * words and not kept for that code, so the next drawing of the same diagram loads again and draws it.
 */
const loads = vi.hoisted(() => ({ refuse: true }));
vi.mock("@plainva/ui/partLoad", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@plainva/ui/partLoad")>();
  return {
    ...actual,
    loadPart: <T,>(load: () => Promise<T>) =>
      loads.refuse && /mermaid/.test(load.toString()) ? Promise.reject(new actual.PartLoadError("failed", new TypeError("Failed to fetch dynamically imported module"))) : actual.loadPart(load),
  };
});
vi.mock("mermaid", () => ({ default: { initialize: () => undefined, render: async () => ({ svg: "<svg>drawn</svg>" }) } }));

import { renderMermaidDiagram } from "../../../packages/ui/src/services/mermaidRender";

describe("a mermaid renderer that did not load", () => {
  it("is said in the app's words, not kept, and the next drawing of the same code draws it", async () => {
    expect.hasAssertions();
    const first = await renderMermaidDiagram("graph TD; A-->B");
    expect("error" in first ? first.error : "").not.toContain("dynamically imported");
    expect("error" in first).toBe(true);
    loads.refuse = false;
    const second = await renderMermaidDiagram("graph TD; A-->B");
    expect(second).toEqual({ svg: "<svg>drawn</svg>" });
  });
});
