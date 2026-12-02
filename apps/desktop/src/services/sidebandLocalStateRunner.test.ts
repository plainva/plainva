// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setPlatformServices, type ISettingsStore } from "@plainva/ui";
import { mailAccountsKey } from "@plainva/ui/mail";
import { appendLocalComment, openBlob, sealBlob, type ISyncTarget, type IVaultAdapter } from "@plainva/core";
import { dailyNotesFolderKey, taskDatabaseKey } from "../contexts/VaultContext";
import { cloudAccountsRegistryKey } from "./cloudAccounts";

/**
 * Plan L7b, review rule 4: the worker trusts the runner's fingerprint
 * (`SettingsSyncRunner.localState`) to move with everything this device has
 * for the sideband. This drives the PRODUCT desktop runner
 * (`buildSettingsSyncStep`, real profile, keyfile and comment steps; only the
 * platform edge is stood in): at rest it stays the same, an own change moves
 * it (a setting, a removed account, a typed comment), and a run brings it to
 * rest again - plaintext and sealed. The phone's twin is
 * `apps/mobile/src/services/sidebandLocalStateRunner.test.ts`.
 */

const mk = { keyId: "00112233445566778899aabbccddeeff", masterKey: new Uint8Array(32).fill(7) };
const enc = { sealed: false };

vi.mock("./settingsStore", () => ({ STORE_KEY: "t.json", getSettingsStore: async () => platformStore }));
vi.mock("./encryptionSession", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  loadCachedMasterKey: async () => (enc.sealed ? mk : null),
  loadCachedMasterKeys: async () => (enc.sealed ? new Map([[mk.keyId, mk]]) : undefined),
  hasLocalKeyfile: async () => enc.sealed,
}));
vi.mock("./workspaceSecurity/workspaceKeychain", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getWorkspaceSecurityStatus: async () => null,
}));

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
let platformStore = fakeStore();

/** An in-memory raw adapter with `listDir` of direct children: enough for the sideband. */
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

const V = "/home/x/Vault";

beforeEach(() => {
  expect.hasAssertions();
  platformStore = fakeStore();
  setPlatformServices({
    loadSettings: async () => platformStore,
    credentials: { readSecret: async () => null, writeSecret: async () => {}, removeSecret: async () => {} },
    openExternal: async () => {},
  } as never);
});

async function runnerAtRest(sealed: boolean) {
  enc.sealed = sealed;
  await platformStore.set(dailyNotesFolderKey(V), "Journal");
  await platformStore.set(taskDatabaseKey(V), "Tasks.base");
  await platformStore.set(mailAccountsKey(V), [
    { id: "m1", label: "Work", host: "imap.example.org", port: 993, user: "u@example.org" },
    { id: "m2", label: "Home", host: "imap.example.net", port: 993, user: "h@example.net" },
  ]);
  await platformStore.set(cloudAccountsRegistryKey(V), [{ id: "c1", family: "webdav", flavor: "nextcloud", label: "u", services: { mail: { mailAccountId: "m1" } } }]);
  const vault = memVault();
  if (sealed) {
    vault.files.set(".plainva/sync/keyfile.json", new TextEncoder().encode(JSON.stringify({ format: "plainva-keyfile", updatedAt: "2026-11-01T00:00:00.000Z" })));
  }
  const { buildSettingsSyncStep } = await import("./settingsProfile");
  const runner = (await buildSettingsSyncStep(V, { rawVault: vault.adapter }))!;
  const target = memTarget();
  const fingerprint = () => runner.localState!(vault.adapter);
  // The first run publishes; from the second on the device is at rest.
  await runner.run(target, vault.adapter);
  // The profile really travels, sealed where the key is unlocked.
  expect(vault.files.has(sealed ? ".plainva/sync/settings.enc" : ".plainva/sync/settings.json")).toBe(true);
  expect(vault.files.has(".plainva/sync/settings.json")).toBe(!sealed);
  await runner.run(target, vault.adapter);
  const rest = await fingerprint();
  expect(await fingerprint()).toBe(rest);
  await runner.run(target, vault.adapter);
  expect(await fingerprint()).toBe(rest);
  /** An own change moves it; a run brings it to rest again, on a new value. */
  const moves = async (change: () => Promise<void>) => {
    const before = await fingerprint();
    await change();
    const changed = await fingerprint();
    expect(changed).not.toBe(before);
    await runner.run(target, vault.adapter);
    const settled = await fingerprint();
    await runner.run(target, vault.adapter);
    expect(await fingerprint()).toBe(settled);
  };
  return { vault, moves };
}

describe("the product desktop runner's fingerprint (plan L7b, review rule 4)", () => {
  for (const sealed of [false, true]) {
    it(`stays at rest, and moves with a setting, a removed account and a typed comment (${sealed ? "sealed" : "plaintext"})`, async () => {
      const { vault, moves } = await runnerAtRest(sealed);
      await moves(() => platformStore.set(dailyNotesFolderKey(V), "Daily"));
      await moves(() => platformStore.set(mailAccountsKey(V), [{ id: "m1", label: "Work", host: "imap.example.org", port: 993, user: "u@example.org" }]));
      await moves(async () => {
        const deviceId = [...platformStore.map.entries()].find(([k]) => /device/i.test(k))?.[1] as string | undefined;
        await appendLocalComment(vault.adapter, {
          commentId: "0123456789abcdef0123456789abcdef", path: "A.md", parentCommentId: null, resolvedCommentId: null, suggestionOutcome: null,
          authorDeviceId: deviceId ?? "dev", body: "hello", anchor: null, suggestion: null, createdAt: "2026-11-30T10:00:00.000Z",
        }, { deviceId: deviceId ?? "dev", crypto: sealed ? { seal: (p) => sealBlob(mk, p, "settings"), open: (b) => openBlob(mk, b, "settings") } : undefined });
      });
    });
  }
});
