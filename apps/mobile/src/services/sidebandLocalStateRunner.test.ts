// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setPlatformServices, type ISettingsStore } from "@plainva/ui";
import { mailAccountsKey } from "@plainva/ui/mail";
import { appendLocalComment, openBlob, sealBlob, type ISyncTarget, type IVaultAdapter } from "@plainva/core";

/**
 * Plan L7b, review rule 4 - the phone's twin of
 * `apps/desktop/src/services/sidebandLocalStateRunner.test.ts`: the PRODUCT
 * phone runner (`prepareMobileSettingsSync`, real profile, keyfile and
 * comment steps; only the platform edge is stood in). At rest its
 * fingerprint stays the same, an own change moves it (a setting, a removed
 * account, a typed comment), and a run brings it to rest again - plaintext
 * and sealed.
 */

vi.mock("@capacitor/filesystem", () => ({
  Directory: { Data: "DATA" },
  Encoding: { UTF8: "utf8" },
  Filesystem: {
    writeFile: vi.fn(async () => undefined),
    readFile: vi.fn(async () => { throw new Error("not found"); }),
    deleteFile: vi.fn(async () => undefined),
    readdir: vi.fn(async () => ({ files: [] })),
  },
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => "web", isNativePlatform: () => false },
  registerPlugin: () => ({}),
}));
vi.mock("./pim/pimService", () => ({ isPimRuntimeReady: () => true, listPimAccounts: async () => [] }));
vi.mock("./pim/pimCredentials", () => ({
  getPimCredentials: async () => null,
  clearPimCredentials: async () => undefined,
  pimSecretKey: (vaultId: string, accountId: string) => `pim_${vaultId}_${accountId}`,
}));
vi.mock("./mobileWorkspaceSecurity", () => ({ loadMobileWorkspaceRuntime: async () => null }));

const mk = { keyId: "00112233445566778899aabbccddeeff", masterKey: new Uint8Array(32).fill(7) };
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

function fakeStore(): ISettingsStore & { map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    map,
    async get<T>(key: string) { return structuredClone(map.get(key)) as T | undefined; },
    async set(key: string, value: unknown) { map.set(key, structuredClone(value)); },
    async delete(key: string) { return map.delete(key); },
    async keys() { return [...map.keys()]; },
    async save() {},
  };
}
let store = fakeStore();
let secrets = new Map<string, unknown>();

function memVault() {
  const files = new Map<string, Uint8Array>();
  const te = new TextEncoder();
  const td = new TextDecoder();
  const missing = (p: string) => Object.assign(new Error("not found " + p), { code: "ENOENT", name: "VaultFileNotFoundError" });
  const adapter = {
    async exists(p: string) { return files.has(p) || [...files.keys()].some((k) => k.startsWith(p + "/")); },
    async readTextFile(p: string) { const b = files.get(p); if (!b) throw missing(p); return td.decode(b); },
    async readBinaryFile(p: string) { const b = files.get(p); if (!b) throw missing(p); return b; },
    async writeTextFile(p: string, t: string) { files.set(p, te.encode(t)); },
    async writeBinaryFile(p: string, b: Uint8Array) { files.set(p, b); },
    async deleteItem(p: string) { files.delete(p); },
    async listDir(dir = "") {
      const out = new Map<string, { path: string; name: string; isDirectory: boolean }>();
      for (const k of files.keys()) {
        if (!k.startsWith(dir + "/")) continue;
        const rest = k.slice(dir.length + 1);
        const name = rest.split("/")[0]!;
        out.set(name, { path: `${dir}/${name}`, name, isDirectory: rest.includes("/") });
      }
      return [...out.values()];
    },
  };
  return { files, adapter: adapter as unknown as IVaultAdapter };
}

function memTarget(): ISyncTarget {
  const files = new Map<string, Uint8Array>();
  return {
    async download(p: string) { return files.get(p) ?? null; },
    async push(op: { file_path: string; operation: string; content?: Uint8Array }) {
      if (op.operation === "delete") files.delete(op.file_path); else files.set(op.file_path, op.content!);
      return {};
    },
  } as unknown as ISyncTarget;
}

const VAULT = "v1";

beforeEach(() => {
  expect.hasAssertions();
  store = fakeStore();
  secrets = new Map();
  setPlatformServices({
    loadSettings: async () => store,
    credentials: {
      readSecret: async (key: string) => (secrets.get(key) ?? null) as never,
      writeSecret: async (key: string, value: unknown) => { secrets.set(key, value); },
      removeSecret: async (key: string) => { secrets.delete(key); },
    },
    openExternal: async () => {},
  } as never);
});

async function runnerAtRest(sealed: boolean) {
  const { applyVaultSettings } = await import("./mobileSettings");
  await applyVaultSettings(VAULT, { dailyFolder: "Journal" } as never);
  await store.set(mailAccountsKey(VAULT), [
    { id: "m1", label: "Work", host: "imap.example.org", port: 993, user: "u@example.org" },
    { id: "m2", label: "Home", host: "imap.example.net", port: 993, user: "h@example.net" },
  ]);
  const vault = memVault();
  if (sealed) {
    vault.files.set(".plainva/sync/keyfile.json", new TextEncoder().encode(JSON.stringify({ format: "plainva-keyfile", updatedAt: "2026-11-01T00:00:00.000Z" })));
    // The unlocked keyring as the phone caches it.
    const { mobileKeyringCacheKey } = await import("./vaultForget");
    secrets.set(mobileKeyringCacheKey(VAULT), { activeKeyId: mk.keyId, keys: [{ keyId: mk.keyId, mk: toBase64(mk.masterKey) }] });
  }
  const { prepareMobileSettingsSync, mobileSyncDeviceId } = await import("./mobileSettingsSync");
  const target = memTarget();
  const mobileVault = { vaultId: VAULT, belowChain: vault.adapter, db: undefined, workspaceState: null, allowsWrites: () => true };
  const provider = { provider: "webdav", creds: { url: "https://dav.example.org/V/", user: "u", pass: "p" } };
  const { runner } = await prepareMobileSettingsSync(mobileVault as never, provider as never, target);
  const fingerprint = () => runner.localState!(vault.adapter);
  await runner.run(target, vault.adapter);
  // The profile really travels, sealed where the keyring is unlocked.
  expect(vault.files.has(sealed ? ".plainva/sync/settings.enc" : ".plainva/sync/settings.json")).toBe(true);
  expect(vault.files.has(".plainva/sync/settings.json")).toBe(!sealed);
  await runner.run(target, vault.adapter);
  const rest = await fingerprint();
  expect(await fingerprint()).toBe(rest);
  await runner.run(target, vault.adapter);
  expect(await fingerprint()).toBe(rest);
  const moves = async (change: () => Promise<void>) => {
    const before = await fingerprint();
    await change();
    expect(await fingerprint()).not.toBe(before);
    await runner.run(target, vault.adapter);
    const settled = await fingerprint();
    await runner.run(target, vault.adapter);
    expect(await fingerprint()).toBe(settled);
  };
  return { vault, moves, deviceId: await mobileSyncDeviceId() };
}

describe("the product phone runner's fingerprint (plan L7b, review rule 4)", () => {
  for (const sealed of [false, true]) {
    it(`stays at rest, and moves with a setting, a removed account and a typed comment (${sealed ? "sealed" : "plaintext"})`, async () => {
      const { vault, moves, deviceId } = await runnerAtRest(sealed);
      const { applyVaultSettings } = await import("./mobileSettings");
      await moves(() => applyVaultSettings(VAULT, { dailyFolder: "Daily" } as never));
      await moves(() => store.set(mailAccountsKey(VAULT), [{ id: "m1", label: "Work", host: "imap.example.org", port: 993, user: "u@example.org" }]));
      await moves(() => appendLocalComment(vault.adapter, {
        commentId: "0123456789abcdef0123456789abcdef", path: "A.md", parentCommentId: null, resolvedCommentId: null, suggestionOutcome: null,
        authorDeviceId: deviceId, body: "hello", anchor: null, suggestion: null, createdAt: "2026-11-30T10:00:00.000Z",
      }, { deviceId, crypto: sealed ? { seal: (p) => sealBlob(mk, p, "settings"), open: (b) => openBlob(mk, b, "settings") } : undefined }).then(() => undefined));
    });
  }
});
