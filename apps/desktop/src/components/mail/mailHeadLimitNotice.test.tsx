// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { MailHeadLimitNotice } from "@plainva/ui/mail";
import en from "../../../../../packages/ui/src/locales/en.json";

/**
 * A message the desktop's parser did not read in full (`MailMessage.headLimit`) shows `mail.headLimit` in the reader of
 * both shells, and a message read in full shows nothing (review mail-kopf-grenzen-1, F1: M4, M5, M8). The notice is
 * drawn by the one building block both readers use; each reader is pinned in its source to draw it for its message.
 */
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key.split(".").reduce<any>((o, k) => o?.[k], en) ?? key, i18n: { language: "en" } }),
}));

const here = dirname(fileURLToPath(import.meta.url));
const source = (path: string) => readFileSync(join(here, path), "utf8");

function draw(message: { headLimit?: true }, rounded?: boolean): HTMLElement {
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(<MailHeadLimitNotice message={message} rounded={rounded} />));
  return host;
}

describe("the notice that a message was not read in full", () => {
  it("shows the text where the flag is set, and nothing where it is absent", () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const cut = draw({ headLimit: true });
    const notice = cut.querySelector('[data-testid="mail-head-limit"]');
    expect(notice?.textContent).toBe(en.mail.headLimit);
    expect(notice?.getAttribute("role")).toBe("status");
    expect(notice?.className).toContain("pv-banner--warning");
    expect(draw({ headLimit: true }, true).querySelector(".pv-banner--rounded")).not.toBeNull();
    expect(draw({}).innerHTML).toBe("");
  });

  it("both readers draw it for the message they show", () => {
    expect(source("MailView.tsx")).toContain("<MailHeadLimitNotice message={message} />");
    expect(source("../../../../mobile/src/screens/MailMessageScreen.tsx")).toContain("<MailHeadLimitNotice message={message} rounded />");
    for (const reader of [source("MailView.tsx"), source("../../../../mobile/src/screens/MailMessageScreen.tsx")]) expect(reader).not.toContain('t("mail.headLimit")');
  });
});
