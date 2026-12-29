import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILTIN_PROVIDERS } from "@plainva/core/ai";
import i18n from "@plainva/ui/i18n";
import { providerHintLine } from "@plainva/ui/ai";

/**
 * The phone's choice of a provider carries the same hints as the desktop's
 * tile (`AiAddProviderHints.test.tsx`): under OpenAI the storage hint and
 * the 24-hour cache of GPT-5.5 and GPT-5.5 Pro (Discussion #219).
 */

const SCREEN = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "AiSettingsScreen.tsx"), "utf8");
const openai = BUILTIN_PROVIDERS.find((p) => p.id === "openai")!;

describe("the OpenAI hints in the phone's choice of a provider", () => {
  it("builds every offered provider's line from its hints", () => {
    expect.hasAssertions();
    expect(SCREEN).toMatch(/label: p\.label, desc: providerHintLine\(t, p\)/);
  });

  for (const lang of ["en", "de"]) {
    it(`names storage and cache under OpenAI (${lang})`, async () => {
      expect.hasAssertions();
      await i18n.changeLanguage(lang);
      const t = (key: string) => i18n.t(key);
      expect(providerHintLine(t, openai)).toBe(`${i18n.t("ai.hint.openaiStore")} ${i18n.t("ai.hint.openaiCache")}`);
      expect(i18n.t("ai.hint.openaiCache")).not.toBe("ai.hint.openaiCache");
    });
  }

  it("keeps the cache hint to OpenAI", () => {
    expect.hasAssertions();
    expect(BUILTIN_PROVIDERS.filter((p) => p.hints.includes("ai.hint.openaiCache")).map((p) => p.id)).toEqual(["openai"]);
  });
});
