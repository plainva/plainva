import { beforeEach, describe, expect, it } from "vitest";
import { device, world } from "../helpers/davDevice.js";
import type { ByteExactDav } from "../helpers/byteExactDav.js";
import { SettingsSyncStep } from "../../src/settingsSync/SettingsSyncStep.js";
import { KeyfileSyncStep } from "../../src/settingsSync/KeyfileSyncStep.js";
import { PROFILE_SYNC_PATH } from "../../src/settingsSync/profileFile.js";
import { KEYFILE_SYNC_PATH } from "../../src/settingsSync/paths.js";
import { sidebandLocalState } from "../../src/sync/sidebandLocalState.js";
import type { SettingsSyncRunner } from "../../src/sync/SyncWorker.js";
import type { ISyncTarget } from "../../src/sync/ISyncTarget.js";
import type { IVaultAdapter } from "../../src/vault/IVaultAdapter.js";

/**
 * Plan L7b, the settings writes (finding F of the ninth B5 review): a WebDAV
 * cycle that asks the vault folder's tag alone runs no settings sideband.
 * What this device has for it - a changed setting, a changed account list
 * (an account removed here, whose password tombstone rides along), a comment,
 * a keyfile - is known without the network (`SettingsSyncRunner.localState`)
 * and goes out with a full listing in the next cycle, never only after the
 * minute. An idle device still asks the tag alone.
 */

beforeEach(() => {
  expect.hasAssertions();
});

const SECRETS_PATH = ".plainva/sync/secrets.enc";
const COMMENTS_PATH = ".plainva/sync/comments.dev-b.json";

/**
 * A runner built like the shells' (`DesktopSidebandRunner`,
 * `MobileSidebandRunner`): the real keyfile and profile steps, a stand-in for
 * the secrets step (the keychain: a removal leaves a record the next export
 * turns into a tombstone, a typed password changes a slot) and for the
 * comment step (this device's own file under `.plainva/sync/`).
 */
function shellRunner(deviceId: string) {
  const settings: Record<string, unknown> = { theme: "light", accounts: ["cal-1", "cal-2"] };
  const keychain = { slots: { "cal-1": "pw-1", "cal-2": "pw-2" } as Record<string, string>, retired: [] as string[] };
  const secretsSeen: string[] = [];
  const profile = new SettingsSyncStep({
    deviceId,
    port: {
      exportValues: async () => ({ ...settings }),
      applyValues: async (values) => {
        for (const key of Object.keys(settings)) delete settings[key];
        Object.assign(settings, values);
      },
    },
  });
  const keyfile = new KeyfileSyncStep();
  const push = (target: ISyncTarget, file_path: string, text: string) =>
    target.push({ id: 0, file_path, operation: "write", content: new TextEncoder().encode(text), retry_count: 0, next_retry_at: 0, queued_at: 0 });
  const runner: SettingsSyncRunner = {
    async run(target: ISyncTarget, vault: IVaultAdapter) {
      await keyfile.run(target, vault);
      await profile.run(target, vault);
      // The secrets step: the export turns a removal into a tombstone and a
      // slot into an entry; the document goes up when it changed.
      const doc = JSON.stringify({
        entries: Object.fromEntries(Object.entries(keychain.slots).map(([id, pw]) => [id, pw])),
        tombstones: [...keychain.retired],
      });
      const remote = await target.download(SECRETS_PATH);
      if (!remote || new TextDecoder().decode(remote) !== doc) await push(target, SECRETS_PATH, doc);
      secretsSeen.push(doc);
      // The comment step: this device's own file goes up when it differs.
      if (await vault.exists(COMMENTS_PATH)) {
        const own = await vault.readTextFile(COMMENTS_PATH);
        const up = await target.download(COMMENTS_PATH);
        if (!up || new TextDecoder().decode(up) !== own) await push(target, COMMENTS_PATH, own);
      }
    },
    // As the shells build it: the profile export and the files, never the keychain.
    localState: (vault) => sidebandLocalState(vault, { profile: { ...settings }, requests: { legacyCleanup: false } }),
  };
  return { runner, settings, keychain, secretsSeen };
}

type Device = Awaited<ReturnType<typeof device>>;

/** Two devices on a server whose folder tags follow every change; b holds the evidence and a settings runner. */
async function earned(dav: ByteExactDav) {
  const a = await device(dav);
  const b = await device(dav);
  const script: Array<() => Promise<void>> = [
    () => a.put("N/D/x.md", "x\n"),
    () => a.put("N/D/x.md", "x2\n"),
    () => a.put("N/D/y.md", "y\n"),
    () => a.remove("N/D/y.md"),
    () => a.put("N/D/E/z.md", "z\n"),
    () => a.put("N/D/E/z.md", "z2\n"),
  ];
  for (const step of script) { await step(); await a.cycle(); await b.cycle(); }
  const shell = shellRunner("dev-b");
  b.worker.setSettingsSync(shell.runner);
  return { a, b, shell };
}

/** What one cycle of `d` asked: the PROPFIND depths. */
async function asked(dav: ByteExactDav, d: Device): Promise<string[]> {
  const from = dav.propfinds.length;
  await d.cycle();
  return dav.propfinds.slice(from);
}

/** Cycles until one asks the tag alone; how many full ones came before it. */
async function untilTagAlone(dav: ByteExactDav, d: Device, most = 8): Promise<number> {
  for (let i = 0; i < most; i++) {
    const depths = await asked(dav, d);
    if (depths.join() === "0") return i;
  }
  throw new Error(`no cycle on the tag alone within ${most}`);
}

const remoteText = (dav: ByteExactDav, p: string) => {
  const f = dav.files.get(p);
  return f ? new TextDecoder().decode(f.bytes) : null;
};

describe("what this device has for the settings sideband goes out with the next cycle (plan L7b)", () => {
  it("an idle device with a settings runner still asks the tag alone, and comes to rest after attaching it", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b } = await earned(dav);
    // The runner has run nothing yet: its first full cycle carries it, then rest.
    expect(await untilTagAlone(dav, b)).toBeLessThanOrEqual(2);
    // From here, idle: only the cadence lists in full (every fourth cycle), as without a runner.
    const from = dav.propfinds.length;
    for (let i = 0; i < 8; i++) await b.cycle();
    expect(dav.propfinds.slice(from).filter((d) => d === "infinity").length).toBe(2);
  });

  it("a setting changed here goes up in the very next cycle, with a full listing", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    shell.settings.theme = "dark";
    const depths = await asked(dav, b);
    expect(depths).toContain("infinity");
    expect(remoteText(dav, PROFILE_SYNC_PATH)).toContain("dark");
  });

  it("an account removed here leaves the profile's account list and its password tombstone in the next cycle", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    // "Remove account": the list loses it, the keychain keeps a record for the next export.
    shell.settings.accounts = ["cal-1"];
    delete shell.keychain.slots["cal-2"];
    shell.keychain.retired.push("cal-2");
    await b.cycle();
    expect(remoteText(dav, PROFILE_SYNC_PATH)).not.toContain("cal-2");
    expect(JSON.parse(remoteText(dav, SECRETS_PATH)!).tombstones).toEqual(["cal-2"]);
  });

  it("a keyfile made here and a comment typed here go up in the next cycle", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b } = await earned(dav);
    await untilTagAlone(dav, b);
    const keyfile = JSON.stringify({ format: "plainva-keyfile", updatedAt: "2026-11-30T10:00:00.000Z" });
    await b.raw.writeTextFile(KEYFILE_SYNC_PATH, keyfile);
    await b.cycle();
    expect(remoteText(dav, KEYFILE_SYNC_PATH)).toBe(keyfile);
    await untilTagAlone(dav, b);
    await b.raw.writeTextFile(COMMENTS_PATH, '{"comments":["a reply"]}');
    await b.cycle();
    expect(remoteText(dav, COMMENTS_PATH)).toBe('{"comments":["a reply"]}');
  });

  it("comes to rest: after an own change and after a foreign one, at most one more full cycle, then the tag alone", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { a, b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    // Own change: the cycle that carries it, at most one more, then rest.
    shell.settings.theme = "dark";
    expect(await asked(dav, b)).toContain("infinity");
    expect(await untilTagAlone(dav, b)).toBeLessThanOrEqual(1);
    // Foreign change: a's runner publishes another setting; b's cycle that
    // brings it in applies it (the run moves b's fingerprint itself), at most
    // one more full cycle follows, then rest.
    const other = shellRunner("dev-a");
    a.worker.setSettingsSync(other.runner);
    // A device new to the profile adopts the document first.
    for (let i = 0; i < 2; i++) await a.cycle();
    expect(other.settings.theme).toBe("dark");
    other.settings.font = "serif";
    for (let i = 0; i < 3 && !remoteText(dav, PROFILE_SYNC_PATH)?.includes("serif"); i++) await a.cycle();
    expect(remoteText(dav, PROFILE_SYNC_PATH)).toContain("serif");
    expect(await asked(dav, b)).toContain("infinity");
    expect(shell.settings.font).toBe("serif");
    expect(await untilTagAlone(dav, b)).toBeLessThanOrEqual(1);
  });

  it("a change made while the sideband runs goes out with the next full cycle, not after the minute", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    // The fingerprint is taken before the run; the change lands during a run
    // that itself uploads nothing (a full cycle by the cadence), so no write
    // mark sends the next cycle to a full listing - only the fingerprint does.
    const run = shell.runner.run.bind(shell.runner);
    let fired = false;
    shell.runner.run = async (target, vault) => {
      await run(target, vault);
      if (!fired) { fired = true; shell.settings.theme = "during"; }
    };
    for (let i = 0; i < 6 && !fired; i++) await b.cycle();
    expect(fired).toBe(true);
    expect(remoteText(dav, PROFILE_SYNC_PATH)).not.toContain("during");
    const depths = await asked(dav, b);
    expect(depths).toContain("infinity");
    expect(remoteText(dav, PROFILE_SYNC_PATH)).toContain("during");
  });

  it("a sideband run that failed leaves the change waiting: the next cycle lists in full and carries it", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    const run = shell.runner.run.bind(shell.runner);
    let fail = true;
    shell.runner.run = async (target, vault) => {
      if (fail) { fail = false; throw new Error("server busy"); }
      await run(target, vault);
    };
    shell.settings.theme = "dark";
    await b.cycle();
    expect(remoteText(dav, PROFILE_SYNC_PATH) ?? "").not.toContain("dark");
    expect(await asked(dav, b)).toContain("infinity");
    expect(remoteText(dav, PROFILE_SYNC_PATH)).toContain("dark");
  });

  it("a runner without a fingerprint counts as having something to write: every cycle lists in full", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    b.worker.setSettingsSync({ run: (t, v) => shell.runner.run(t, v) });
    // Every cycle lists in full (the probe is asked before it all the same).
    for (let i = 0; i < 6; i++) expect(await asked(dav, b)).toContain("infinity");
  });

  it("a fingerprint that cannot be read counts as something to write, never as nothing", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    shell.runner.localState = async () => { throw new Error("store busy"); };
    shell.settings.theme = "dark";
    expect(await asked(dav, b)).toContain("infinity");
    expect(remoteText(dav, PROFILE_SYNC_PATH)).toContain("dark");
  });

  it("named limit: a password typed for an account that exists goes out with the next full listing by the cadence, within the minute", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    // Only the keychain moves: the fingerprint never reads it.
    shell.keychain.slots["cal-1"] = "typed";
    let cycles = 0;
    while (!remoteText(dav, SECRETS_PATH)?.includes("typed")) {
      await b.cycle();
      cycles++;
      if (cycles > 4) break;
    }
    // The cadence: at most `cursorPullsBetween` (3) cycles on the tag alone, then a full one.
    expect(cycles).toBeLessThanOrEqual(4);
    expect(remoteText(dav, SECRETS_PATH)).toContain("typed");
  });
});

describe("the sideband fingerprint (sidebandLocalState)", () => {
  async function vault() {
    const { dav } = world({ folderTags: "subtree" });
    return (await device(dav)).raw;
  }

  it("moves with the profile export, a request and every file the runner carries, member partitions included", async () => {
    const raw = await vault();
    const base = await sidebandLocalState(raw, { profile: { theme: "light" } });
    expect(await sidebandLocalState(raw, { profile: { theme: "light" } })).toBe(base);
    expect(await sidebandLocalState(raw, { profile: { theme: "dark" } })).not.toBe(base);
    expect(await sidebandLocalState(raw, { profile: null })).not.toBe(base);
    expect(await sidebandLocalState(raw, { profile: { theme: "light" }, requests: { legacyCleanup: true } })).not.toBe(base);
    await raw.writeTextFile(".plainva/sync/members/m1/settings.json", "{}");
    const withMember = await sidebandLocalState(raw, { profile: { theme: "light" } });
    expect(withMember).not.toBe(base);
    await raw.writeTextFile(".plainva/sync/members/m1/settings.json", "{ }");
    expect(await sidebandLocalState(raw, { profile: { theme: "light" } })).not.toBe(withMember);
  });

  it("leaves out what the runner does not write: the deletion journal and the manifest", async () => {
    const raw = await vault();
    await raw.writeTextFile(KEYFILE_SYNC_PATH, "{}");
    const base = await sidebandLocalState(raw, { profile: null });
    await raw.writeTextFile(".plainva/sync/deletions.json", "[]");
    await raw.writeTextFile(".plainva/sync/encryption.json", "{}");
    expect(await sidebandLocalState(raw, { profile: null })).toBe(base);
  });
});

describe("the fingerprint is read only where it decides, at most once a cycle (L7b review, rule 1)", () => {
  function counting(shell: ReturnType<typeof shellRunner>) {
    const own = shell.runner.localState!;
    const count = { reads: 0 };
    shell.runner.localState = async (vault) => { count.reads++; return own(vault); };
    return count;
  }

  it("idle on the tag: one read a cycle, full cycles by the cadence included", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    const count = counting(shell);
    const from = dav.propfinds.length;
    for (let i = 0; i < 8; i++) await b.cycle();
    expect(dav.propfinds.slice(from).filter((d) => d === "infinity").length).toBe(2);
    expect(count.reads).toBe(8);
  });

  it("a full cycle that carries a change reads once", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    const count = counting(shell);
    shell.settings.theme = "dark";
    expect(await asked(dav, b)).toContain("infinity");
    expect(remoteText(dav, PROFILE_SYNC_PATH)).toContain("dark");
    expect(count.reads).toBe(1);
  });

  it("a target that can never answer on the tag alone never reads it", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    // As Drive, Dropbox, S3, OneDrive or a content-encrypting wrapper: none of the shortcut's parts.
    const b = await device(dav, { shortcut: false });
    (b.target as { shouldListFully?: unknown }).shouldListFully = undefined;
    const shell = shellRunner("dev-b");
    b.worker.setSettingsSync(shell.runner);
    const count = counting(shell);
    for (let i = 0; i < 8; i++) await b.cycle();
    shell.settings.theme = "dark";
    await b.cycle();
    expect(remoteText(dav, PROFILE_SYNC_PATH)).toContain("dark");
    expect(count.reads).toBe(0);
  });
});

describe("named limit: a step whose failure the runner swallows (L7b review, rule 2)", () => {
  it("a comment whose upload failed inside a run that went through goes out by the cadence, within four cycles", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    // As both shells do: the comment step's failure is caught inside `run`.
    const run = shell.runner.run.bind(shell.runner);
    let failOnce = true;
    shell.runner.run = async (target, vault) => {
      if (!failOnce) return run(target, vault);
      failOnce = false;
      const refusing = Object.create(target) as ISyncTarget;
      refusing.push = async (op) => {
        if (op.file_path === COMMENTS_PATH) throw new Error("upload refused");
        return target.push(op);
      };
      try { await run(refusing, vault); } catch { /* swallowed, as the shells' comment step */ }
    };
    await b.raw.writeTextFile(COMMENTS_PATH, '{"comments":["late"]}');
    // The cycle that carries it lists in full; its comment upload fails in silence.
    expect(await asked(dav, b)).toContain("infinity");
    expect(failOnce).toBe(false);
    expect(remoteText(dav, COMMENTS_PATH)).toBeNull();
    // The run went through, so its fingerprint counts as sent: the comment waits for the cadence.
    let cycles = 0;
    while (!remoteText(dav, COMMENTS_PATH)?.includes("late") && cycles < 6) { await b.cycle(); cycles++; }
    expect(remoteText(dav, COMMENTS_PATH)).toContain("late");
    expect(cycles).toBeLessThanOrEqual(4);
  });
});

describe("what the fingerprint does not see is carried by its reset points (L7b review, rule 5)", () => {
  /** The same runner with a second secrets step that only a new runner carries (a switch the fingerprint does not see). */
  function withSecretsSwitchedOn(shell: ReturnType<typeof shellRunner>): SettingsSyncRunner {
    return {
      run: async (target, vault) => {
        await shell.runner.run(target, vault);
        const doc = JSON.stringify({ switchedOn: Object.keys(shell.keychain.slots) });
        const remote = await target.download(".plainva/sync/secrets-on.enc");
        if (!remote) await target.push({ id: 0, file_path: ".plainva/sync/secrets-on.enc", operation: "write", content: new TextEncoder().encode(doc), retry_count: 0, next_retry_at: 0, queued_at: 0 });
      },
      localState: (vault) => shell.runner.localState!(vault),
    };
  }

  it("a new runner (the switch for sign-ins, a keyfile that arrived) lists in full in the next cycle", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    b.worker.setSettingsSync(withSecretsSwitchedOn(shell));
    expect(await asked(dav, b)).toContain("infinity");
    expect(remoteText(dav, ".plainva/sync/secrets-on.enc")).not.toBeNull();
  });

  it("a runner replaced while the old one ran: the new one runs in the next cycle", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    const next = withSecretsSwitchedOn(shell);
    const run = shell.runner.run.bind(shell.runner);
    let swapped = false;
    shell.runner.run = async (target, vault) => {
      await run(target, vault);
      if (!swapped) { swapped = true; b.worker.setSettingsSync(next); }
    };
    // A full cycle by the cadence: the old runner runs, uploads nothing (no
    // write mark), and is replaced meanwhile.
    for (let i = 0; i < 6 && !swapped; i++) await b.cycle();
    expect(swapped).toBe(true);
    expect(remoteText(dav, ".plainva/sync/secrets-on.enc")).toBeNull();
    // What the old run took as "before" is not the new runner's: the very next cycle lists in full and runs it.
    expect(await asked(dav, b)).toContain("infinity");
    expect(remoteText(dav, ".plainva/sync/secrets-on.enc")).not.toBeNull();
  });

  it("the order listDir gives does not move the fingerprint", async () => {
    const { dav } = world({ folderTags: "subtree" });
    const raw = (await device(dav)).raw;
    await raw.writeTextFile(".plainva/sync/a.json", "1");
    await raw.writeTextFile(".plainva/sync/b.json", "2");
    await raw.writeTextFile(".plainva/sync/c.json", "3");
    const base = await sidebandLocalState(raw, { profile: null });
    const reversed = Object.create(raw) as IVaultAdapter;
    reversed.listDir = async (p?: string, r?: boolean) => (await raw.listDir(p, r)).reverse();
    expect(await sidebandLocalState(reversed, { profile: null })).toBe(base);
  });
});

describe("a settings run outside a cycle and the probe before a listing for writes", () => {
  it("a change made while pushSettingsNow runs goes out with the next cycle (the run reads its own \"before\")", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    const run = shell.runner.run.bind(shell.runner);
    let fired = false;
    shell.runner.run = async (target, vault) => {
      await run(target, vault);
      if (!fired) { fired = true; shell.settings.theme = "during"; }
    };
    // Nothing changed before it, so the push uploads nothing and leaves no write mark.
    expect(await b.worker.pushSettingsNow()).toBe("pushed");
    expect(fired).toBe(true);
    expect(remoteText(dav, PROFILE_SYNC_PATH)).not.toContain("during");
    expect(await asked(dav, b)).toContain("infinity");
    expect(remoteText(dav, PROFILE_SYNC_PATH)).toContain("during");
  });

  it("a full listing sent by something to write is checked against a probe right before it (note H1)", async () => {
    const { dav } = world({ folderTags: "subtree", clock: () => Date.UTC(2026, 10, 1) });
    const { b, shell } = await earned(dav);
    await untilTagAlone(dav, b);
    shell.settings.theme = "dark";
    const depths = await asked(dav, b);
    expect(depths[0]).toBe("0");
    expect(depths).toContain("infinity");
  });
});
