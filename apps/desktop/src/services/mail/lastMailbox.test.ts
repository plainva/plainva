import { beforeEach, describe, expect, it, vi } from "vitest";

const stored = new Map<string, unknown>();
vi.mock("../settingsStore", () => ({
  getSettingsStore: async () => ({
    get: async (key: string) => stored.get(key),
    set: async (key: string, value: unknown) => void stored.set(key, value),
    save: async () => undefined,
  }),
}));

import { rememberedMailbox, rememberMailbox } from "./lastMailbox";
import { noteAccountRemovedLocally } from "../settingsProfile";

const VAULT = "/vaults/notes";

describe("the remembered folder when a mailbox is removed", () => {
  beforeEach(() => {
    stored.clear();
    localStorage.clear();
  });

  it("goes with the mailbox; the other mailbox's folder and another vault's stay", async () => {
    rememberMailbox(VAULT, "mail-1", "Archive");
    rememberMailbox(VAULT, "mail-2", "INBOX/Lists");
    rememberMailbox("/vaults/other", "mail-1", "Sent");

    await noteAccountRemovedLocally(VAULT, "mail", "mail-1");

    expect(rememberedMailbox(VAULT, "mail-1")).toBeNull();
    expect(rememberedMailbox(VAULT, "mail-2")).toBe("INBOX/Lists");
    expect(rememberedMailbox("/vaults/other", "mail-1")).toBe("Sent");
    expect(localStorage.length).toBe(2);
  });

  it("is untouched by removing a calendar account with the same id", async () => {
    rememberMailbox(VAULT, "acct-1", "Archive");
    await noteAccountRemovedLocally(VAULT, "pim", "acct-1");
    expect(rememberedMailbox(VAULT, "acct-1")).toBe("Archive");
  });
});
