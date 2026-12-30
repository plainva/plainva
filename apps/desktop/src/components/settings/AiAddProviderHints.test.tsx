// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";
import type { AiSession, AiState } from "@plainva/ui/ai";
import { AiAddProviderDialog } from "./AiDialogs";

/**
 * The OpenAI tile of "Add provider" names what OpenAI keeps (Discussion
 * #219): next to the storage hint, the 24-hour cache of GPT-5.5 and
 * GPT-5.5 Pro. The phone shows the same hints in its choice of a provider
 * (`apps/mobile/src/screens/aiProviderHints.test.ts`).
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

/** Nothing configured yet: every built-in provider is offered. */
const state = { settings: { providers: [], profiles: {}, custom: [] }, keys: {} } as unknown as AiState;
const session = {} as AiSession;

async function openTile(lang: string): Promise<HTMLElement> {
  await i18n.changeLanguage(lang);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(<AiAddProviderDialog session={session} state={state} onClose={() => {}} onAdded={() => {}} />));
  const tile = document.querySelector('[data-testid="ai-add-openai"]')?.closest<HTMLElement>(".pv-ai-tile");
  if (!tile) throw new Error("no OpenAI tile");
  return tile;
}

describe("the OpenAI tile of Add provider", () => {
  for (const lang of ["en", "de"]) {
    it(`shows the storage and the cache hint (${lang})`, async () => {
      expect.hasAssertions();
      const lines = Array.from((await openTile(lang)).querySelectorAll(".pv-ai-tilehint")).map((p) => p.textContent);
      expect(lines).toEqual([i18n.t("ai.hint.openaiStore"), i18n.t("ai.hint.openaiCache")]);
      expect(lines[1]).toContain("GPT-5.5 Pro");
      expect(lines[1]).toContain("24");
    });
  }

  it("keeps the cache hint to the OpenAI tile", async () => {
    expect.hasAssertions();
    await openTile("en");
    const tiles = Array.from(document.querySelectorAll(".pv-ai-tile")).filter((tile) => tile.textContent?.includes(i18n.t("ai.hint.openaiCache")));
    expect(tiles).toHaveLength(1);
  });
});
