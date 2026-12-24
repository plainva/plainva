import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setPlatformServices, type CloudAccountRecord } from "@plainva/ui";

/**
 * The phone's half of `geheimnis-im-parse-fehler` (finding 2026-12-19). On a
 * native phone the account slots are read raw (`protectedSecrets`, so damaged
 * JSON cannot read as absent) and parsed by the shared readers: a damaged
 * entry must throw a fixed error there, and the account lookup's explanation
 * names a failure without what it quoted. A sync record kept by an older version
 * is written back cut. Both engine forms of the parse message, JavaScriptCore
 * (iOS) played, V8 (the Android WebView) as Node speaks it. Invented data only.
 */

const SECRET = "Geheim-Passwort-4711";
const DAMAGED = `{"version":2,"grants":[{"clientId":"c","refreshToken":${SECRET}}]}`;
const carriesSecret = (text: string) => text.includes(SECRET.slice(0, 6));

const state = vi.hoisted(() => ({ raw: null as string | null, records: [] as unknown[] }));
vi.mock("./accountCredentialStore", () => ({
  accountCredentialStore: { read: async () => state.raw, compareAndSet: async () => false },
}));
vi.mock("./cloudAccountsStore", () => ({ loadCloudAccounts: async () => state.records }));
const capPrefs = vi.hoisted(() => new Map<string, string>());
vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: capPrefs.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => void capPrefs.set(key, value),
    remove: async ({ key }: { key: string }) => void capPrefs.delete(key),
  },
}));

const prefs = new Map<string, unknown>();
const consoleLines: string[] = [];
beforeEach(() => {
  prefs.clear();
  consoleLines.length = 0;
  state.raw = DAMAGED;
  state.records = [{ id: "g1", family: "google", label: "person@example.invalid", services: { calendar: { pimAccountId: "pim-1" } } } satisfies CloudAccountRecord];
  setPlatformServices({
    loadSettings: async () => ({
      get: async (key: string) => prefs.get(key) as never,
      set: async (key: string, value: unknown) => { prefs.set(key, value); },
      delete: async (key: string) => prefs.delete(key),
      keys: async () => [...prefs.keys()],
      save: async () => {},
    }),
    credentials: { readSecret: async () => null as never, writeSecret: async () => {}, removeSecret: async () => {} },
    openExternal: async () => {},
  });
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { consoleLines.push(args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a))).join(" ")); });
  }
});
afterEach(() => vi.restoreAllMocks());

describe("a damaged sign-in on the phone carries no text of its secret", () => {
  it("the account slot throws the fixed error, the lookup names no piece of it, the console stays clean", async () => {
    const { getAccountToken, describeBrokerLookup } = await import("./accountBroker");
    let thrown = "";
    try {
      await getAccountToken("v1", "g1");
    } catch (error) {
      thrown = `${(error as Error).name}: ${(error as Error).message} ${String((error as { cause?: unknown }).cause ?? "")}`;
    }
    expect(thrown).toMatch(/StoredSecretDamagedError/);
    expect(carriesSecret(thrown), thrown).toBe(false);
    const said = await describeBrokerLookup("v1", "calendar", "pim-1");
    expect(carriesSecret(said), said).toBe(false);
    for (const line of consoleLines) expect(carriesSecret(line), line).toBe(false);
  });

  it("a sync record an older version kept quoting is read cut and written back cut, once", async () => {
    const { loadSyncDiagnostics } = await import("./mobileSettingsSync");
    const key = "syncDiagnosticsMobile_v1";
    prefs.set(key, {
      lastSecretsError: { at: "2026-12-18T08:00:00Z", message: `secrets: JSON Parse error: Unexpected identifier "${SECRET.slice(0, 6)}"` },
      lastError: { at: "2026-12-18T08:00:00Z", message: `settings: Unexpected token 'G', ..."pass":${SECRET.slice(0, 10)}"... is not valid JSON` },
      lastCommentsError: { at: "2026-12-18T08:00:00Z", message: `comments: Unexpected token 'G', "Geheim\nPasswort" is not valid JSON` },
    });
    const read = await loadSyncDiagnostics("v1");
    expect(carriesSecret(JSON.stringify(read))).toBe(false);
    await vi.waitFor(() => expect(carriesSecret(JSON.stringify(prefs.get(key)))).toBe(false));
    expect((prefs.get(key) as { lastSecretsError?: { message: string } }).lastSecretsError?.message).toBe("secrets: JSON Parse error: Unexpected identifier [REDACTED]");
    expect((prefs.get(key) as { lastCommentsError?: { message: string } }).lastCommentsError?.message).toBe("comments: Unexpected token [REDACTED] is not valid JSON");
  });

  it("a toast says a failure without what a parse failure quoted", async () => {
    const { errorText } = await import("@plainva/ui");
    for (const message of [`Unexpected token 'G', "Geheim\nPasswort" is not valid JSON`, `JSON Parse error: Unexpected identifier "${SECRET.slice(0, 6)}"`]) {
      const said = errorText(new SyntaxError(message));
      expect(carriesSecret(said), said).toBe(false);
      expect(said).toMatch(/\[REDACTED\]/);
    }
  });
  it("the workspace status: kept by an older version, read cut and written back cut (N2)", async () => {
    const said = (() => { try { JSON.parse(`Geheim\nPasswort`); } catch (e) { return (e as Error).message; } return ""; })();
    const leaks = (text: string) => carriesSecret(text) || text.includes("Passwort") || text.includes("'G'");
    const { getMobileWorkspaceStatus } = await import("./mobileWorkspaceSecurity");
    capPrefs.clear();
    const statusKey = "workspace_status_mobile_v1";
    capPrefs.set(statusKey, JSON.stringify({ version: 1, phase: "setup-incomplete", lastError: `setup: ${said}` }));
    const read = await getMobileWorkspaceStatus("v1");
    expect(read?.phase).toBe("setup-incomplete");
    expect(leaks(JSON.stringify(read))).toBe(false);
  });

  // Review K1: a read that wrote back put the read state over one saved
  // meanwhile, and a text the cut changed on every pass grew on every read.
  it("reading the workspace status never writes, and never over a newer one (K1)", async () => {
    const { getMobileWorkspaceStatus } = await import("./mobileWorkspaceSecurity");
    const { Preferences } = await import("@capacitor/preferences");
    capPrefs.clear();
    const statusKey = "workspace_status_mobile_v-race";
    const quoting = JSON.stringify({ version: 1, phase: "error", lastError: "start: JSON Parse error: Invalid escape character G" });
    capPrefs.set(statusKey, quoting);
    const newer = JSON.stringify({ version: 1, phase: "active", lastError: null });
    const get = Preferences.get;
    let sets = 0;
    const set = vi.spyOn(Preferences, "set").mockImplementation(async ({ key, value }) => { sets++; capPrefs.set(key, value); });
    // The workspace comes up while the status is being read: its save lands
    // between the read and whatever the read does after it.
    const once = vi.spyOn(Preferences, "get").mockImplementationOnce(async (options) => {
      const value = await get(options);
      capPrefs.set(statusKey, newer);
      return value;
    });
    const read = await getMobileWorkspaceStatus("v-race");
    expect(JSON.stringify(read)).not.toContain("character G");
    expect(capPrefs.get(statusKey)).toBe(newer);
    once.mockRestore();
    // Reads of a quoting status write nothing, however often.
    capPrefs.set(statusKey, quoting);
    sets = 0;
    const shown = new Set<string>();
    for (let i = 0; i < 5; i++) shown.add(JSON.stringify(await getMobileWorkspaceStatus("v-race")));
    expect(sets).toBe(0);
    expect(shown.size).toBe(1);
    expect(capPrefs.get(statusKey)).toBe(quoting);
    set.mockRestore();
  });

  // Review B1: the read leaves the stored value whole; the open cuts it where it lies, once, in turn with saves.
  it("the stored status is cut where it lies, once per session, never over a newer one (B1)", async () => {
    const said = (() => { try { JSON.parse(`Geheim\nPasswort`); } catch (e) { return (e as Error).message; } return ""; })();
    const leaks = (text: string) => carriesSecret(text) || text.includes("Passwort") || text.includes("'G'");
    const { scrubMobileWorkspaceStatus, lockMobileWorkspace } = await import("./mobileWorkspaceSecurity");
    const { Preferences } = await import("@capacitor/preferences");
    capPrefs.clear();
    const key = "workspace_status_mobile_v-b1";
    capPrefs.set(key, JSON.stringify({ version: 1, phase: "error", lastError: `start: ${said}` }));
    expect(leaks(capPrefs.get(key)!)).toBe(true);
    expect(await scrubMobileWorkspaceStatus("v-b1")).toBe(true);
    expect(leaks(capPrefs.get(key)!)).toBe(false);
    expect(JSON.parse(capPrefs.get(key)!).phase).toBe("error");
    // Once per session: a second open writes nothing.
    const again = JSON.stringify({ version: 1, phase: "error", lastError: `start: ${said}` });
    capPrefs.set(key, again);
    expect(await scrubMobileWorkspaceStatus("v-b1")).toBe(false);
    expect(capPrefs.get(key)).toBe(again);
    // A clean status is not written.
    const cleanKey = "workspace_status_mobile_v-b1-clean";
    const clean = JSON.stringify({ version: 1, phase: "active", lastError: null });
    capPrefs.set(cleanKey, clean);
    expect(await scrubMobileWorkspaceStatus("v-b1-clean")).toBe(false);
    expect(capPrefs.get(cleanKey)).toBe(clean);
    // A save while the cut is reading lands after the cut, never under it.
    const raceKey = "workspace_status_mobile_v-b1-race";
    capPrefs.set(raceKey, JSON.stringify({ version: 1, phase: "error", lastError: `start: ${said}` }));
    const get = Preferences.get;
    const slow = vi.spyOn(Preferences, "get").mockImplementationOnce(async (options) => {
      const value = await get(options);
      await new Promise((resolve) => setTimeout(resolve, 20));
      return value;
    });
    const cutting = scrubMobileWorkspaceStatus("v-b1-race");
    await new Promise((resolve) => setTimeout(resolve, 1));
    await lockMobileWorkspace("v-b1-race");
    await cutting;
    slow.mockRestore();
    expect(JSON.parse(capPrefs.get(raceKey)!).phase).toBe("locked");
    expect(leaks(capPrefs.get(raceKey)!)).toBe(false);
  });

  it("the status line says a failure without what a parse failure quoted, like the desktop's (F-B1)", async () => {
    const { syncLineText } = await import("@plainva/ui");
    const said = (() => { try { JSON.parse(`Geheim\nPasswort`); } catch (e) { return (e as Error).message; } return ""; })();
    for (const message of [said, `pull: ${said}`, `JSON Parse error: Unexpected identifier "${SECRET.slice(0, 6)}"`]) {
      const line = syncLineText(message);
      expect(carriesSecret(line) || line.includes("Passwort"), line).toBe(false);
    }
    // The phone's status line takes every message through it, as the desktop's does.
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(new URL("./syncService.ts", import.meta.url), "utf8");
    expect(source).toContain("if (next.message) next = { ...next, message: syncLineText(next.message) };");
    expect(source.match(/next = \{ \.\.\.next, message:/g)).toHaveLength(1);
  });
});
