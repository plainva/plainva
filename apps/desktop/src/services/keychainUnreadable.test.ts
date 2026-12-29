import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A keychain that does not answer is no empty slot (finding 2026-12-28).
 *
 * The keychain command tells "no entry" (`Ok(None)`) from "did not answer"
 * (an error, `secure_store.rs`). `CredentialManager` used to fold the error
 * into "no entry", and every caller wrote on that: the settings sideband
 * wrote another device's password over this one's, the device's own OAuth
 * client was replaced by the standard one, a failed mailbox save removed the
 * old password, and writes during the dropout went into the credentials file
 * in plain text. These tests run the real `CredentialManager` against a
 * keychain that does not answer (or answers again a moment later, the
 * dropout of finding 2026-12-18); only Tauri is stood in for.
 */

type Keychain = {
  slots: Map<string, string>;
  silentReads: number;
  silent: boolean;
  writes: string[];
  /** Sets the keychain takes before it stops answering; -1: no limit. */
  setsBeforeSilence: number;
  /** Awaited before each set: a test holds one window's move here. */
  beforeSet?: (key: string) => Promise<void>;
};
const state = vi.hoisted(() => ({
  keychain: null as unknown as Keychain,
  files: new Map<string, Map<string, unknown>>(),
  failSettingsSave: false,
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: vi.fn(async (command: string, args: { key?: string; value?: string; fresh?: string; marksOnDevice?: boolean }) => {
    const k = state.keychain;
    if (command === "secrets_mark_key") {
      // The app process's rule before a note (`mark_key` in secure_store.rs):
      // a keychain that answers is the home; one that does not is an error
      // where marks exist, and otherwise makes the file the home.
      const settings = state.files.get("plainva-settings.json") ?? new Map<string, unknown>();
      state.files.set("plainva-settings.json", settings);
      if (!settings.has("settingsSyncSecretsMarkKeyHome")) {
        if (!k.silent) settings.set("settingsSyncSecretsMarkKeyHome", "keychain");
        else if (args.marksOnDevice) throw new Error("keychain does not answer");
        else settings.set("settingsSyncSecretsMarkKeyHome", "file");
      }
      return args.fresh;
    }
    if (command === "keychain_get") {
      if (k.silent) throw new Error("Platform secure storage failure: org.freedesktop.DBus.Error.ServiceUnknown");
      if (k.silentReads > 0) {
        k.silentReads -= 1;
        throw new Error("Platform secure storage failure: locked");
      }
      return k.slots.get(args.key!) ?? null;
    }
    if (command === "keychain_set") {
      await k.beforeSet?.(args.key!);
      if (k.setsBeforeSilence === 0) k.silent = true;
      if (k.setsBeforeSilence > 0) k.setsBeforeSilence -= 1;
      if (k.silent) throw new Error("Platform secure storage failure: org.freedesktop.DBus.Error.ServiceUnknown");
      k.writes.push(args.key!);
      k.slots.set(args.key!, args.value!);
      return undefined;
    }
    if (command === "keychain_delete") {
      if (k.silent) throw new Error("Platform secure storage failure: org.freedesktop.DBus.Error.ServiceUnknown");
      k.slots.delete(args.key!);
      return undefined;
    }
    throw new Error(`unexpected command ${command}`);
  }),
}));

vi.mock("@tauri-apps/plugin-store", () => {
  const storeOf = (path: string) => {
    // Looked up at every call: the app keeps a loaded store, the tests replace the files.
    const fileOf = () => {
      const file = state.files.get(path) ?? new Map<string, unknown>();
      state.files.set(path, file);
      return file;
    };
    return {
      get: async <T,>(key: string) => (fileOf().has(key) ? (structuredClone(fileOf().get(key)) as T) : undefined),
      set: async (key: string, value: unknown) => void fileOf().set(key, structuredClone(value)),
      delete: async (key: string) => fileOf().delete(key),
      keys: async () => [...fileOf().keys()],
      save: async () => {
        if (path === "plainva-settings.json" && state.failSettingsSave) throw new Error("disk full");
      },
    };
  };
  return { load: vi.fn(async (path: string) => storeOf(path)), Store: { load: vi.fn(async (path: string) => storeOf(path)) } };
});

vi.mock("./cloudAccounts", () => ({ loadCloudAccounts: vi.fn(async () => []) }));

const { credentialManager, CredentialManager, SECRETS_NOTE_FILE } = await import("./CredentialManager");
const { STORE_KEY } = await import("./settingsStore");
const { errorText, SecretStoreUnreadableError, setPlatformServices } = await import("@plainva/ui");
const { default: i18n } = await import("i18next");
const { SignInLookupError } = await import("@plainva/core");
const { mailSecretKey, mailAccountsKey, saveMailAccount } = await import("@plainva/ui/mail");
const { createDesktopSecretsPort } = await import("./settingsSecrets");
const { readDeviceAccess, saveDeviceAccess } = await import("./accountSignIn");

const VAULT = "/vaults/wiki";
const MAILBOX = { id: "imap-1", label: "anna@example.com", host: "imap.example.com", port: 993, user: "anna@example.com", smtpHost: "smtp.example.com", smtpPort: 465 };
const fileAt = (path: string) => {
  if (!state.files.has(path)) state.files.set(path, new Map<string, unknown>());
  return state.files.get(path)!;
};
const settings = () => fileAt("plainva-settings.json");
const credentialsFile = () => fileAt("credentials.bin");
const inKeychain = (key: string) => {
  const raw = state.keychain.slots.get(key);
  return raw === undefined ? undefined : JSON.parse(raw);
};

function device(): void {
  state.keychain = { slots: new Map(), silentReads: 0, silent: false, writes: [], setsBeforeSilence: -1 };
  state.files = new Map();
  state.failSettingsSave = false;
  settings().set("settingsSyncSecretsMarkKeyHome", "keychain");
  setPlatformServices({
    loadSettings: async () => {
      const { getSettingsStore } = await import("./settingsStore");
      return getSettingsStore();
    },
    credentials: credentialManager,
    openExternal: async () => undefined,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  device();
});

describe("the credential manager tells a keychain that does not answer from an empty slot", () => {
  it("reads the note from the settings file the app process keeps it in", async () => {
    const rust = await import("node:fs").then((fs) => fs.readFileSync(new URL("../../src-tauri/src/secure_store.rs", import.meta.url), "utf8"));
    expect(SECRETS_NOTE_FILE).toBe(STORE_KEY);
    expect(rust).toContain(`const SETTINGS_STORE: &str = "${SECRETS_NOTE_FILE}";`);
  });

  it("throws SecretStoreUnreadableError for a slot it cannot read, never null", async () => {
    state.keychain.silent = true;
    await expect(credentialManager.readSecret("plainva · files · drive")).rejects.toBeInstanceOf(SecretStoreUnreadableError);
  });

  it("the error carries no word of the keychain's own text and no cause", async () => {
    state.keychain.silent = true;
    const error = await credentialManager.readSecret("k").catch((e: unknown) => e);
    expect(String((error as Error).message)).not.toMatch(/DBus|Platform|secure storage/i);
    expect((error as Error).cause).toBeUndefined();
  });

  it("an entry the keychain has no record of is still null", async () => {
    await expect(credentialManager.readSecret("nothing-here")).resolves.toBeNull();
  });

  it("on a device with a keychain, a copy the file holds is no answer while the keychain is silent", async () => {
    // Written there by an older version during a dropout, or left from before
    // the keychain binding: whether it is still the slot's value is not known.
    credentialsFile().set("k", { pass: "from-the-file" });
    state.keychain.silent = true;
    await expect(credentialManager.readSecret("k")).rejects.toBeInstanceOf(SecretStoreUnreadableError);
    // Once the keychain answers and the slot is empty there, the copy moves in, as before.
    state.keychain.silent = false;
    await expect(credentialManager.readSecret("k")).resolves.toEqual({ pass: "from-the-file" });
    expect(inKeychain("k")).toEqual({ pass: "from-the-file" });
    expect(credentialsFile().has("k")).toBe(false);
  });

  it("a device whose secrets live in the file (no keychain) reads an empty slot as empty, as before", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    state.keychain.silent = true;
    await expect(credentialManager.readSecret("nothing-here")).resolves.toBeNull();
  });

  it("a fresh install whose keychain never answers: the first sign-in, before any vault, lands in the file", async () => {
    settings().delete("settingsSyncSecretsMarkKeyHome");
    state.keychain.silent = true;
    await credentialManager.saveDriveCredentials(VAULT, { accessToken: "a", refreshToken: "r", expiresAt: 1 } as never);
    expect(settings().get("settingsSyncSecretsMarkKeyHome")).toBe("file");
    expect([...credentialsFile().keys()]).toHaveLength(1);
    await expect(credentialManager.getDriveCredentials(VAULT)).resolves.toMatchObject({ refreshToken: "r" });
    await expect(credentialManager.readSecret("nothing-here")).resolves.toBeNull();
  });

  it("a fresh install whose keychain answers keeps the first sign-in there", async () => {
    settings().delete("settingsSyncSecretsMarkKeyHome");
    await credentialManager.writeSecret("k", { pass: "p" });
    expect(settings().get("settingsSyncSecretsMarkKeyHome")).toBe("keychain");
    expect(inKeychain("k")).toEqual({ pass: "p" });
    expect([...credentialsFile().keys()]).toEqual([]);
  });

  it("no note and marks on the device while the keychain is silent: nothing decided, the read is an error", async () => {
    settings().delete("settingsSyncSecretsMarkKeyHome");
    settings().set("settingsSyncSecretMarks_x", { version: 1, entries: { a: { hash: "m1:abcdefgh.x" } } });
    state.keychain.silent = true;
    await expect(credentialManager.readSecret("nothing-here")).rejects.toBeInstanceOf(SecretStoreUnreadableError);
    await expect(credentialManager.writeSecret("k", { pass: "p" })).rejects.toBeInstanceOf(SecretStoreUnreadableError);
    expect(settings().has("settingsSyncSecretsMarkKeyHome")).toBe(false);
    expect([...credentialsFile().keys()]).toEqual([]);
  });

  it("a write during a dropout fails visibly and puts nothing into the credentials file", async () => {
    state.keychain.silent = true;
    const error = await credentialManager.writeSecret("k", { pass: "secret-typed-here" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SecretStoreUnreadableError);
    expect([...credentialsFile().keys()]).toEqual([]);
    // Shown as the app's sentence for an unreadable keychain, not as this error's own words.
    expect(errorText(error)).toBe(i18n.t("settings.storedAccessFailed"));
    expect(errorText(error)).not.toContain("store of secrets");
  });

  it("a device without a keychain still writes into the file, as before", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    state.keychain.silent = true;
    await credentialManager.writeSecret("k", { pass: "p" });
    expect(credentialsFile().get("k")).toEqual({ pass: "p" });
  });

  it("a removal the keychain did not take is said, not taken for done", async () => {
    state.keychain.slots.set("k", JSON.stringify({ pass: "p" }));
    state.keychain.silent = true;
    await expect(credentialManager.removeSecret("k")).rejects.toBeInstanceOf(SecretStoreUnreadableError);
    state.keychain.silent = false;
    expect(inKeychain("k")).toEqual({ pass: "p" });
  });

  it("a stored sign-in behind readSlot comes back as SignInLookupError, so the guards of 2026-12-18 hold", async () => {
    state.keychain.silent = true;
    await expect(credentialManager.getDriveCredentials(VAULT)).rejects.toBeInstanceOf(SignInLookupError);
    await expect(credentialManager.getWebDavCredentials(VAULT)).rejects.toBeInstanceOf(SignInLookupError);
  });
});

describe("the note moves from file to keychain: the file's entries win, once", () => {
  it("an older entry left in the keychain never wins over the file's, the device's truth while it was the home", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    // An older version put P1 into the keychain; a removal there did not arrive.
    state.keychain.slots.set("k", JSON.stringify({ pass: "P1-older" }));
    state.keychain.silent = true;
    await credentialManager.writeSecret("k", { pass: "P2-typed-later" });
    expect(credentialsFile().get("k")).toEqual({ pass: "P2-typed-later" });
    credentialsFile().set("settingsSyncSecretsMarkKey", "c".repeat(64));
    // The app process moved the key and the note (`move_to_keychain`).
    state.keychain.silent = false;
    settings().set("settingsSyncSecretsMarkKeyHome", "keychain");
    await expect(credentialManager.readSecret("k")).resolves.toEqual({ pass: "P2-typed-later" });
    expect(inKeychain("k")).toEqual({ pass: "P2-typed-later" });
    expect(credentialsFile().has("k")).toBe(false);
    // The key of the marks is the app process's to move.
    expect(credentialsFile().get("settingsSyncSecretsMarkKey")).toBe("c".repeat(64));
    expect(settings().has("settingsSyncSecretsFileWasHome")).toBe(false);
  });

  it("a keychain that does not answer during the move stops it: nothing removed from the file, the read is an error, the next one moves", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    await credentialManager.writeSecret("k", { pass: "P2" });
    settings().set("settingsSyncSecretsMarkKeyHome", "keychain");
    state.keychain.silent = true;
    await expect(credentialManager.readSecret("k")).rejects.toBeInstanceOf(SecretStoreUnreadableError);
    expect(credentialsFile().get("k")).toEqual({ pass: "P2" });
    expect(settings().get("settingsSyncSecretsFileWasHome")).toBe(true);
    state.keychain.silent = false;
    await expect(credentialManager.readSecret("k")).resolves.toEqual({ pass: "P2" });
    expect(credentialsFile().has("k")).toBe(false);
  });

  it("a move that stopped midway removes nothing from the file, and a later write of a slot is never overwritten by its old copy", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    await credentialManager.writeSecret("a", { pass: "A-file" });
    await credentialManager.writeSecret("b", { pass: "B-file" });
    settings().set("settingsSyncSecretsMarkKeyHome", "keychain");
    // The keychain takes the first entry and stops answering at the second.
    state.keychain.setsBeforeSilence = 1;
    await expect(credentialManager.writeSecret("a", { pass: "A-new" })).rejects.toBeInstanceOf(SecretStoreUnreadableError);
    // Half a move: nothing left the file, the mark stands, and the write never reached the keychain.
    expect(credentialsFile().get("a")).toEqual({ pass: "A-file" });
    expect(credentialsFile().get("b")).toEqual({ pass: "B-file" });
    expect(settings().get("settingsSyncSecretsFileWasHome")).toBe(true);
    expect(inKeychain("a")).toEqual({ pass: "A-file" });
    // The keychain answers again: the move finishes first, then the write lands over it.
    state.keychain.silent = false;
    state.keychain.setsBeforeSilence = -1;
    await credentialManager.writeSecret("a", { pass: "A-new" });
    expect(inKeychain("a")).toEqual({ pass: "A-new" });
    expect(inKeychain("b")).toEqual({ pass: "B-file" });
    expect([...credentialsFile().keys()]).toEqual([]);
    // And a later access does not bring the old copy back.
    await expect(credentialManager.readSecret("a")).resolves.toEqual({ pass: "A-new" });
  });

  it("two windows: one takes the file in while the other writes the same slot; the write lands last", async () => {
    // One lock for every window of the app, as Web Locks are.
    let held: Promise<void> = Promise.resolve();
    vi.stubGlobal("navigator", {
      locks: {
        request: async (_name: string, run: () => Promise<unknown>) => {
          const before = held;
          let release!: () => void;
          held = new Promise<void>((r) => (release = r));
          await before;
          try {
            return await run();
          } finally {
            release();
          }
        },
      },
    });
    try {
      settings().set("settingsSyncSecretsMarkKeyHome", "file");
      await credentialManager.writeSecret("k", { pass: "from-the-file" });
      settings().set("settingsSyncSecretsMarkKeyHome", "keychain");
      const windowA = new CredentialManager();
      const windowB = new CredentialManager();
      // Window A's move is held at its first set into the keychain.
      let letGo!: () => void;
      const gate = new Promise<void>((r) => (letGo = r));
      let reached!: () => void;
      const atGate = new Promise<void>((r) => (reached = r));
      state.keychain.beforeSet = async (key) => {
        if (key === "k" && state.keychain.beforeSet) {
          state.keychain.beforeSet = undefined;
          reached();
          await gate;
        }
      };
      const moving = windowA.readSecret("k");
      await atGate;
      const writing = windowB.writeSecret("k", { pass: "typed-in-window-b" });
      await new Promise((r) => setTimeout(r, 20));
      letGo();
      await Promise.all([moving, writing]);
      expect(inKeychain("k")).toEqual({ pass: "typed-in-window-b" });
      expect([...credentialsFile().keys()]).toEqual([]);
      await expect(windowA.readSecret("k")).resolves.toEqual({ pass: "typed-in-window-b" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("a write that began while the file was the home and ended after another window's move is taken in at the next access", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    await credentialManager.writeSecret("k", { pass: "old" });
    // Another window took the file in (the note moved, the mark lifted) ...
    settings().set("settingsSyncSecretsMarkKeyHome", "keychain");
    await credentialManager.readSecret("k");
    expect(settings().has("settingsSyncSecretsFileWasHome")).toBe(false);
    // ... while this window's write, begun under "file", lands in the file, and its removal in the keychain does not arrive.
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    state.keychain.silent = true;
    await credentialManager.writeSecret("k", { pass: "newer" });
    state.keychain.silent = false;
    settings().set("settingsSyncSecretsMarkKeyHome", "keychain");
    await expect(credentialManager.readSecret("k")).resolves.toEqual({ pass: "newer" });
    expect(inKeychain("k")).toEqual({ pass: "newer" });
  });

  it("a device whose keychain was always the home takes nothing over: a file copy moves only into an empty slot, as before", async () => {
    state.keychain.slots.set("k", JSON.stringify({ pass: "in-the-keychain" }));
    credentialsFile().set("k", { pass: "left-in-the-file" });
    await expect(credentialManager.readSecret("k")).resolves.toEqual({ pass: "in-the-keychain" });
    expect(inKeychain("k")).toEqual({ pass: "in-the-keychain" });
  });
});

describe("S1: the settings sideband writes nothing on a slot it could not read", () => {
  it("does not write another device's password over the one typed here", async () => {
    // Device B: the same mailbox, with its password P2, exports the document.
    settings().set(mailAccountsKey(VAULT), [MAILBOX]);
    state.keychain.slots.set(mailSecretKey(VAULT, MAILBOX.id), JSON.stringify({ pass: "P2-from-the-other-device" }));
    const bundle = await createDesktopSecretsPort(VAULT, null).exportBundle();
    expect(Object.keys(bundle.entries)).toHaveLength(1);

    // Device A: its own password P1; its keychain does not answer one moment.
    device();
    settings().set(mailAccountsKey(VAULT), [MAILBOX]);
    state.keychain.slots.set(mailSecretKey(VAULT, MAILBOX.id), JSON.stringify({ pass: "P1-typed-here" }));
    state.keychain.silentReads = 4;
    await expect(createDesktopSecretsPort(VAULT, null).importBundle(bundle)).rejects.toBeDefined();
    expect(inKeychain(mailSecretKey(VAULT, MAILBOX.id))).toEqual({ pass: "P1-typed-here" });
    expect(state.keychain.writes).toEqual([]);
    expect([...credentialsFile().keys()]).toEqual([]);
  });

  it("exports nothing while a slot cannot be read", async () => {
    settings().set(mailAccountsKey(VAULT), [MAILBOX]);
    state.keychain.slots.set(mailSecretKey(VAULT, MAILBOX.id), JSON.stringify({ pass: "P1" }));
    state.keychain.silent = true;
    await expect(createDesktopSecretsPort(VAULT, null).exportBundle()).rejects.toBeDefined();
  });
});

describe("S2: the device's OAuth choice is never replaced on a read that did not answer", () => {
  it("keeps an own Google client when the keychain is silent a moment", async () => {
    const own = { source: "own" as const, clientId: "1234-own.apps.googleusercontent.com", clientSecret: "own-secret" };
    await saveDeviceAccess("google", own);
    state.keychain.silentReads = 1;
    await expect(readDeviceAccess("google", VAULT)).rejects.toBeDefined();
    const stored = [...state.keychain.slots.entries()].find(([key]) => key.includes("google"));
    expect(stored && JSON.parse(stored[1])).toEqual(own);
  });
});

describe("S4: a failed mailbox save never removes the password it could not read", () => {
  it("keeps the old password when the keychain answers again in between", async () => {
    settings().set(mailAccountsKey(VAULT), [MAILBOX]);
    state.keychain.slots.set(mailSecretKey(VAULT, MAILBOX.id), JSON.stringify({ pass: "P1-old" }));
    state.keychain.silentReads = 2;
    state.failSettingsSave = true;
    await expect(saveMailAccount(VAULT, MAILBOX, "P2-new", "edit")).rejects.toBeDefined();
    expect(inKeychain(mailSecretKey(VAULT, MAILBOX.id))).toEqual({ pass: "P1-old" });
  });
});
