import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
  /** Awaited before each set: a test lets the app process move the note here. */
  beforeSet?: (key: string) => Promise<void>;
  /** Reads of these slots do not answer, the others do. */
  silentWhen?: (key: string) => boolean;
};
const state = vi.hoisted(() => ({
  keychain: null as unknown as Keychain,
  files: new Map<string, Map<string, unknown>>(),
  failSettingsSave: false,
  failSettingsLoad: false,
  failCredentialsLoad: false,
  /** The app process (`mark_key_moving`): whether a move of the note it tries succeeds, its tries and the asks it got. */
  appProcess: { moves: false, tries: 0, asks: 0, fails: false } as { moves: boolean; tries: number; asks: number; fails: boolean; onAsk?: () => void; refusal?: string },
  /** Awaited inside a keychain delete: a test lets the app process move the note here. */
  beforeDelete: undefined as undefined | ((key: string) => Promise<void>),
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
      const app = state.appProcess;
      app.asks += 1;
      app.onAsk?.();
      if (app.fails) throw new Error("the app process did not answer");
      // A command's Err arrives in the web view as the bare string.
      if (app.refusal) throw app.refusal;
      // With the note "file": the move as `MoveGate` allows it (three tries a run), done when the keychain answers.
      if (settings.get("settingsSyncSecretsMarkKeyHome") === "file" && app.tries < 3) {
        app.tries += 1;
        if (app.moves && !k.silent) settings.set("settingsSyncSecretsMarkKeyHome", "keychain");
      }
      if (!settings.has("settingsSyncSecretsMarkKeyHome")) {
        if (!k.silent) settings.set("settingsSyncSecretsMarkKeyHome", "keychain");
        else if (args.marksOnDevice) throw new Error("keychain does not answer");
        else settings.set("settingsSyncSecretsMarkKeyHome", "file");
      }
      return args.fresh;
    }
    if (command === "keychain_get") {
      if (k.silentWhen?.(args.key!)) throw new Error("Platform secure storage failure: locked");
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
      await state.beforeDelete?.(args.key!);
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
  const loadOf = async (path: string) => {
    if (path === "plainva-settings.json" && state.failSettingsLoad) throw new Error("failed to load /home/someone/.local/share/plainva-settings.json");
    if (path === "credentials.bin" && state.failCredentialsLoad) throw new Error("failed to load /home/someone/.local/share/credentials.bin");
    return storeOf(path);
  };
  return { load: vi.fn(loadOf), Store: { load: vi.fn(loadOf) } };
});

vi.mock("./cloudAccounts", () => ({ loadCloudAccounts: vi.fn(async () => []) }));

const { credentialManager, CredentialManager, SECRETS_NOTE_FILE } = await import("./CredentialManager");
const { STORE_KEY } = await import("./settingsStore");
const { errorText, parseStoredSecret, SecretStoreUnreadableError, setPlatformServices } = await import("@plainva/ui");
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
  state.failSettingsLoad = false;
  state.failCredentialsLoad = false;
  state.appProcess = { moves: false, tries: 0, asks: 0, fails: false };
  state.beforeDelete = undefined;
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

/**
 * The secret primitives of `d35eed76b` (the version before this fix),
 * transcribed with only the imports and `secretsLiveInFile` inlined: under
 * the note "file" the head reads, writes and removes exactly as they did
 * (review of 2026-12-29, H1 and H2). Run against the same stand-ins for
 * Tauri, so both see the same keychain and files.
 */
class BeforeThisFix {
  private async store() {
    const { load } = await import("@tauri-apps/plugin-store");
    return load("credentials.bin");
  }
  private async keychainGet(key: string): Promise<string | null | undefined> {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      return await invoke<string | null>("keychain_get", { key });
    } catch {
      return undefined;
    }
  }
  private async keychainSet(key: string, value: string): Promise<boolean> {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      await invoke("keychain_set", { key, value });
      return true;
    } catch {
      return false;
    }
  }
  private async keychainDelete(key: string): Promise<void> {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      await invoke("keychain_delete", { key });
    } catch {
      /* keychain unavailable: store-only cleanup below still runs */
    }
  }
  private async storeDelete(key: string): Promise<void> {
    const store = await this.store();
    await store.delete(key);
    await store.save();
  }
  async readSecret<T>(key: string): Promise<T | null> {
    const fromKeychain = await this.keychainGet(key);
    if (fromKeychain !== undefined) {
      if (fromKeychain) return parseStoredSecret<T>(fromKeychain);
      const legacy = await (await this.store()).get<T>(key);
      if (legacy) {
        const migrated = await this.keychainSet(key, JSON.stringify(legacy));
        if (migrated) await this.storeDelete(key);
        return legacy;
      }
      return null;
    }
    const value = await (await this.store()).get<T>(key);
    return value || null;
  }
  async readSecretStrict<T>(key: string): Promise<T | null> {
    const { invoke } = await import("@tauri-apps/api/core");
    let fromKeychain: string | null;
    try {
      fromKeychain = await invoke<string | null>("keychain_get", { key });
    } catch (error) {
      const inFile = await (await this.store()).get<T>(key);
      if (inFile) return inFile;
      if ((await (await import("@tauri-apps/plugin-store")).load("plainva-settings.json").then((s) => s.get<string>("settingsSyncSecretsMarkKeyHome"))) === "file") return null;
      throw error;
    }
    if (fromKeychain) return parseStoredSecret<T>(fromKeychain);
    return ((await (await this.store()).get<T>(key)) ?? null) as T | null;
  }
  async writeSecret<T>(key: string, value: T): Promise<void> {
    const ok = await this.keychainSet(key, JSON.stringify(value));
    if (ok) {
      await this.storeDelete(key);
      return;
    }
    const store = await this.store();
    await store.set(key, value);
    await store.save();
  }
  async removeSecret(key: string): Promise<void> {
    await this.keychainDelete(key);
    await this.storeDelete(key);
  }
}

/** A small deterministic generator, so a failing sequence can be run again by its seed. */
function rng(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 2 ** 32;
  };
}

type World = { keychain: Keychain; files: Map<string, Map<string, unknown>> };
const newWorld = (): World => ({
  keychain: { slots: new Map(), silentReads: 0, silent: false, writes: [], setsBeforeSilence: -1 },
  files: new Map([["plainva-settings.json", new Map<string, unknown>([["settingsSyncSecretsMarkKeyHome", "file"]])]]),
});
const shown = (w: World) =>
  JSON.stringify({
    keychain: [...w.keychain.slots.entries()].sort(),
    file: [...(w.files.get("credentials.bin") ?? new Map()).entries()].sort(),
  });

describe("under the note \"file\", reads, writes and removals are those of d35eed76b", () => {
  it("oracle: random reads, writes, removals and dropouts leave keychain and file as d35eed76b left them, after every step", async () => {
    const SEQUENCES = 400;
    const STEPS = 40;
    for (let seed = 1; seed <= SEQUENCES; seed += 1) {
      const next = rng(seed);
      const head = { world: newWorld(), manager: new CredentialManager() };
      const before = { world: newWorld(), manager: new BeforeThisFix() };
      // Copies an older version left: in the file from a dropout, in the keychain from a write.
      for (const side of [head, before]) {
        side.world.files.set("credentials.bin", new Map<string, unknown>([["a", { v: "file-copy" }]]));
        side.world.keychain.slots.set("b", JSON.stringify({ v: "keychain-copy" }));
      }
      const trail: string[] = [];
      for (let step = 0; step < STEPS; step += 1) {
        const r = next();
        const key = next() < 0.5 ? "a" : "b";
        const value = { v: `s${seed}-${step}` };
        type Op = { name: string; run: (m: InstanceType<typeof CredentialManager> | BeforeThisFix) => Promise<unknown>; world?: (w: World) => void };
        const op: Op =
          r < 0.25 ? { name: `read ${key}`, run: (m) => m.readSecret(key) }
          : r < 0.35 ? { name: `strict ${key}`, run: (m) => m.readSecretStrict(key) }
          : r < 0.6 ? { name: `write ${key}`, run: (m) => m.writeSecret(key, value) }
          : r < 0.72 ? { name: `remove ${key}`, run: (m) => m.removeSecret(key) }
          : r < 0.82 ? { name: "silent", run: async () => undefined, world: (w) => void (w.keychain.silent = true) }
          : r < 0.94 ? { name: "answers", run: async () => undefined, world: (w) => void (w.keychain.silent = false) }
          : { name: "one silent read", run: async () => undefined, world: (w) => void (w.keychain.silentReads = 1) };
        trail.push(op.name);
        const outcomes: string[] = [];
        for (const side of [head, before]) {
          state.keychain = side.world.keychain;
          state.files = side.world.files;
          op.world?.(side.world);
          outcomes.push(await op.run(side.manager).then((v) => JSON.stringify(v ?? null), (e: unknown) => `threw ${(e as Error).name}`));
        }
        const where = `seed ${seed}: ${trail.join(", ")}`;
        expect(outcomes[0], where).toBe(outcomes[1]);
        expect(shown(head.world), where).toBe(shown(before.world));
      }
    }
  });

  it("R1: a write while the keychain answers goes into the keychain, never into the file", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    state.keychain.slots.set("k", JSON.stringify({ pass: "TESTVALUE-old" }));
    await expect(credentialManager.readSecret("k")).resolves.toEqual({ pass: "TESTVALUE-old" });
    await credentialManager.writeSecret("k", { pass: "TESTVALUE-new" });
    expect(credentialsFile().has("k")).toBe(false);
    expect(inKeychain("k")).toEqual({ pass: "TESTVALUE-new" });
  });

  it("R2/R3: the note moves while a write under \"file\" is under way; the slot keeps the written value", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    await credentialManager.writeSecret("k", { pass: "TESTVALUE-old" });
    const windowA = new CredentialManager();
    const windowB = new CredentialManager();
    // At the write's set into the keychain the app process moves the note, and another window reads.
    state.keychain.beforeSet = async (key) => {
      if (key === "k" && state.keychain.beforeSet) {
        state.keychain.beforeSet = undefined;
        settings().set("settingsSyncSecretsMarkKeyHome", "keychain");
        await windowB.readSecret("other");
      }
    };
    await windowA.writeSecret("k", { pass: "TESTVALUE-new" });
    expect(inKeychain("k")).toEqual({ pass: "TESTVALUE-new" });
    expect(credentialsFile().has("k")).toBe(false);
    await expect(windowA.readSecret("k")).resolves.toEqual({ pass: "TESTVALUE-new" });
    await expect(windowB.readSecret("k")).resolves.toEqual({ pass: "TESTVALUE-new" });
  });

  it("R4: the note moves while a removal under \"file\" is under way; the removed slot does not come back", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    await credentialManager.writeSecret("k", { pass: "TESTVALUE-old" });
    const windowA = new CredentialManager();
    const windowB = new CredentialManager();
    state.beforeDelete = async (key) => {
      if (key === "k" && state.beforeDelete) {
        state.beforeDelete = undefined;
        settings().set("settingsSyncSecretsMarkKeyHome", "keychain");
        await windowB.readSecret("k");
      }
    };
    await windowA.removeSecret("k");
    expect(inKeychain("k")).toBeUndefined();
    expect(credentialsFile().has("k")).toBe(false);
    await expect(windowA.readSecret("k")).resolves.toBeNull();
    await expect(windowB.readSecret("k")).resolves.toBeNull();
  });

  it("no entry moves with the note: a copy the file holds goes only into an empty keychain slot, as before", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    state.keychain.slots.set("k", JSON.stringify({ pass: "in-the-keychain" }));
    credentialsFile().set("k", { pass: "left-in-the-file" });
    credentialsFile().set("e", { pass: "only-in-the-file" });
    state.appProcess.moves = true;
    const window = new CredentialManager();
    await expect(window.readSecret("k")).resolves.toEqual({ pass: "in-the-keychain" });
    expect(settings().get("settingsSyncSecretsMarkKeyHome")).toBe("keychain");
    expect(credentialsFile().get("k")).toEqual({ pass: "left-in-the-file" });
    await expect(window.readSecret("e")).resolves.toEqual({ pass: "only-in-the-file" });
    expect(inKeychain("e")).toEqual({ pass: "only-in-the-file" });
    expect(credentialsFile().has("e")).toBe(false);
  });
});

describe("under the note \"file\", each window asks the app process for the move of the note", () => {
  it("the first access asks; a keychain that answers takes the note, and from then on a dropout is an error", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    state.appProcess.moves = true;
    const window = new CredentialManager();
    await expect(window.readSecret("k")).resolves.toBeNull();
    expect(state.appProcess.asks).toBe(1);
    expect(settings().get("settingsSyncSecretsMarkKeyHome")).toBe("keychain");
    state.keychain.silent = true;
    await expect(window.readSecret("k")).rejects.toBeInstanceOf(SecretStoreUnreadableError);
    await expect(window.writeSecret("k", { pass: "p" })).rejects.toBeInstanceOf(SecretStoreUnreadableError);
    expect([...credentialsFile().keys()]).toEqual([]);
    expect(state.appProcess.asks).toBe(1);
  });

  it("asks again only after the keychain answered since, and at most three times in a window", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    state.keychain.silent = true;
    const window = new CredentialManager();
    await window.readSecret("k");
    await window.readSecret("k");
    // Silent all along: one ask, no answer since.
    expect(state.appProcess.asks).toBe(1);
    state.keychain.silent = false;
    for (let i = 0; i < 6; i += 1) await window.readSecret("k");
    expect(state.appProcess.asks).toBe(3);
    // Nothing moved (the app process could not), so the reads were those of before.
    expect(settings().get("settingsSyncSecretsMarkKeyHome")).toBe("file");
  });

  it("an ask the app process does not answer changes nothing: the access goes on as before", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    state.appProcess.fails = true;
    state.keychain.silent = true;
    await credentialManager.writeSecret("k", { pass: "p" });
    expect(credentialsFile().get("k")).toEqual({ pass: "p" });
    await expect(credentialManager.readSecret("k")).resolves.toEqual({ pass: "p" });
  });

  it("a credentials file that cannot be loaded is an unreadable store of secrets, never the plugin's text, and is loaded again next time", async () => {
    state.failCredentialsLoad = true;
    const window = new CredentialManager();
    const error = await window.readSecret("k").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SecretStoreUnreadableError);
    expect(errorText(error)).toBe(i18n.t("settings.storedAccessFailed"));
    state.failCredentialsLoad = false;
    credentialsFile().set("k", { pass: "p" });
    await expect(window.readSecret("k")).resolves.toEqual({ pass: "p" });
  });

  it("a settings store that cannot be read again after the ask is \"file\": the access goes on as before, without the plugin's text", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    state.keychain.silent = true;
    credentialsFile().set("k", { pass: "p" });
    state.appProcess.onAsk = () => void (state.failSettingsLoad = true);
    const window = new CredentialManager();
    await expect(window.readSecret("k")).resolves.toEqual({ pass: "p" });
    expect(state.appProcess.asks).toBe(1);
  });

  it("a settings store that cannot be loaded is no \"file\": the keychain counts, and its silence is the app's sentence, never the plugin's text", async () => {
    settings().set("settingsSyncSecretsMarkKeyHome", "file");
    state.keychain.slots.set("k", JSON.stringify({ pass: "p" }));
    state.failSettingsLoad = true;
    const window = new CredentialManager();
    await expect(window.readSecret("k")).resolves.toEqual({ pass: "p" });
    state.keychain.silent = true;
    const error = await window.readSecret("k").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SecretStoreUnreadableError);
    expect(errorText(error)).toBe(i18n.t("settings.storedAccessFailed"));
    await expect(window.writeSecret("k", { pass: "q" })).rejects.toBeInstanceOf(SecretStoreUnreadableError);
    expect([...credentialsFile().keys()]).toEqual([]);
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

  it("takes over no Dropbox app key while the vault's Dropbox sign-in cannot be read", async () => {
    // The device has no choice yet; the vault's sign-in is what would tell an own app key.
    state.keychain.silentWhen = (key) => /Files|_credentials_/.test(key);
    await expect(readDeviceAccess("dropbox", VAULT)).rejects.toBeDefined();
    expect(state.keychain.writes).toEqual([]);
    expect([...credentialsFile().keys()]).toEqual([]);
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

describe("N1: the app process refuses to save over a file the store plugin did not read", () => {
  // The texts as the app process has them, read from its source: a change on one side fails here.
  const rust = readFileSync(resolve(__dirname, "../../src-tauri/src/secure_store.rs"), "utf8");
  const refusal = (name: string): string => {
    const found = new RegExp(`const ${name}: &str = "([^"]+)";`).exec(rust);
    if (!found) throw new Error(`${name} not in secure_store.rs`);
    return found[1];
  };

  it.each(["CREDENTIALS_UNREAD", "SETTINGS_UNREAD"])("%s is a store of secrets that did not answer, said with the app's sentence", async (name) => {
    state.appProcess.refusal = refusal(name);
    const window = new CredentialManager();
    const error = await window.secretsMarkKey("a".repeat(64), false).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SecretStoreUnreadableError);
    expect(errorText(error)).toBe(i18n.t("settings.storedAccessFailed"));
  });

  it("any other answer of the app process is passed on as it came", async () => {
    state.appProcess.refusal = "secrets mark key could not be stored";
    const window = new CredentialManager();
    await expect(window.secretsMarkKey("a".repeat(64), false)).rejects.toBe("secrets mark key could not be stored");
  });

  it("a refusal before any note leaves a silent keychain an error and writes nothing", async () => {
    state.appProcess.refusal = refusal("CREDENTIALS_UNREAD");
    state.keychain.silent = true;
    const window = new CredentialManager();
    await expect(window.readSecret("TESTVALUE-slot")).rejects.toBeInstanceOf(SecretStoreUnreadableError);
    await expect(window.writeSecret("TESTVALUE-slot", { pass: "TESTVALUE-pass" })).rejects.toBeInstanceOf(SecretStoreUnreadableError);
    expect(credentialsFile().has("TESTVALUE-slot")).toBe(false);
  });
});
