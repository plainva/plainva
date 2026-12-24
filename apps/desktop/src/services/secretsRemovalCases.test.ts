import { describe, expect, it } from "vitest";
import {
  assertSecretsBundleStructure,
  canonicalSecretId,
  canonicalizeEndpoint,
  mergeSecretsBundles,
  stableStringify,
  type SecretBinding,
  type SecretsBundle,
} from "@plainva/core";
import {
  SECRETS_MARK_KEY_SLOT,
  calDavSecretBinding,
  createSecretsPort,
  imapSecretBinding,
  mergeLegacySecretsMeta,
  migrateSecretsMetaToCanonicalIds,
  noteSecretLeftWithProfile,
  retireSecret,
  type LocalSecretCandidate,
  type SecretsPortMeta,
} from "@plainva/ui";
import * as v087 from "../../../../packages/core/test/fixtures/secretsV087";
import * as v090 from "../../../../packages/core/test/fixtures/secretsV090";

/**
 * Fixed cases of the fourth round of the review of the secrets removal rules
 * (2026-11-26; `docs/engineering/Secrets_Removal_Rules.md`): the review's
 * probes R3a–R3f and Q5 with the outcome the rules give, the named exceptions
 * they found, and one case for each rule a mutation of the port survived in
 * the third round. Updated devices run today's port, devices on 0.9.0 and
 * 0.8.7 their frozen code (`secretsV090.ts`, `secretsV087.ts`); a settings
 * cycle runs the profile step first and the secrets step only after it. All
 * data invented.
 */

const URLS = { a: "https://cloud.example.com/remote.php/dav", b: "https://dav.example.org/remote.php/dav", c: "https://cal.example.net/remote.php/dav" } as const;
const HOSTS = { a: "imap.example.com", b: "mail.example.org", c: "post.example.net" } as const;
type At = keyof typeof URLS;
type Row = { id: string; user: string; kind?: "mail"; at?: At };
type Kind = "new" | "v090" | "v087";
type Slot = string | { signedOut: true };

let clock = 0;
const BASE = Date.parse("2026-11-25T00:00:00.000Z");
const tickRaw = () => BASE + 1000 * clock++;

const oldBinding = (row: Row): SecretBinding =>
  row.kind === "mail"
    ? { family: "imap", service: "mail", secretType: "imap-password", user: row.user.trim().toLowerCase(), endpoint: canonicalizeEndpoint(`imaps://${HOSTS[row.at ?? "a"]}:993`) }
    : { family: "webdav", service: "calendar", secretType: "caldav-password", user: row.user.trim().toLowerCase(), endpoint: canonicalizeEndpoint(URLS[row.at ?? "a"]) };
const newBinding = (row: Row): SecretBinding =>
  row.kind === "mail" ? imapSecretBinding("imap", HOSTS[row.at ?? "a"], 993, row.user) : calDavSecretBinding("webdav", URLS[row.at ?? "a"], row.user);

interface Device {
  /** Every list comes back empty for a round, though the host calls it whole (a store read that failed quietly). */
  listsEmpty?: boolean;
  /** The calendar list is whole, but the host cannot say so yet (`accountsReady` false). */
  calendarUnsure?: boolean;
  /** The calendar list comes back empty while the host calls it whole (an index rebuilt, its accounts not back yet). */
  calendarGoneReady?: boolean;
  /** The calendar runtime comes up while the list is read: read empty, called whole right after. */
  calendarUpDuringRead?: boolean;
  /** The calendar runtime stops while the list is read: called whole before, read empty, not whole right after (until cleared). */
  calendarDownDuringRead?: boolean;
  calendarStopped?: boolean;
  name: string;
  kind: Kind;
  rows: Row[];
  slots: Map<string, Slot>;
  keyring: Map<string, unknown>;
  meta: SecretsPortMeta | null;
  retired: SecretsPortMeta["retired"] | null;
  pushes: number;
  reports: number;
  emptiedByPort: string[];
  skew: number;
  profile: "on" | "lag" | "off";
  pending: Array<() => void>;
  awayUntil: number;
  /** Cycles a device with a failing profile step ran: every other one fails, profile and secrets both. */
  lagCycles: number;
  /** Slots a password was typed into on this device (not written by its port). */
  typed: Set<string>;
  calendarHidden?: boolean;
  emptiedAny: string[];
}

function device(name: string, kind: Kind, rows: Row[], skew: number, profile: Device["profile"]): Device {
  return { name, kind, rows: rows.map((row) => ({ ...row })), slots: new Map(), keyring: new Map(), meta: null, retired: null, pushes: 0, reports: 0, emptiedByPort: [], skew, profile, pending: [], awayUntil: -1, lagCycles: 0, typed: new Set(), emptiedAny: [] };
}
const nowOf = (d: Device) => () => new Date(tickRaw() + d.skew).toISOString();

function metaHost(d: Device) {
  return {
    readMeta: async (): Promise<SecretsPortMeta | null> => {
      const meta = d.meta ? (structuredClone(d.meta) as SecretsPortMeta) : d.retired ? { entries: {}, imported: {}, quarantine: {} } : null;
      if (meta && d.retired) meta.retired = { ...(meta.retired ?? {}), ...structuredClone(d.retired) };
      return d.kind === "v087" ? meta : migrateSecretsMetaToCanonicalIds(mergeLegacySecretsMeta(meta, null));
    },
    writeMeta: async (meta: SecretsPortMeta) => {
      const { retired, ...marks } = structuredClone(meta);
      d.meta = marks as SecretsPortMeta;
      d.retired = retired && Object.keys(retired).length > 0 ? retired : null;
    },
  };
}
const retiredHost = (d: Device) => ({
  readMeta: async (): Promise<SecretsPortMeta | null> => ({ entries: {}, imported: {}, quarantine: {}, retired: structuredClone(d.retired ?? {}) }),
  writeMeta: async (meta: SecretsPortMeta) => {
    d.retired = structuredClone(meta.retired ?? {});
  },
});

function candidates(d: Device): LocalSecretCandidate[] {
  if (d.listsEmpty) return [];
  if (d.calendarDownDuringRead) {
    d.calendarDownDuringRead = false;
    d.calendarStopped = true;
  }
  const calendarsOut = d.calendarHidden || d.calendarGoneReady || d.calendarUpDuringRead || d.calendarStopped;
  d.calendarUpDuringRead = false;
  return d.rows.filter((row) => !(calendarsOut && row.kind !== "mail")).map((row) => {
    const binding = d.kind === "v087" ? oldBinding(row) : newBinding(row);
    const slot = d.slots.get(row.id);
    const pass = typeof slot === "string" ? slot : undefined;
    return {
      logicalId: d.kind === "v087" ? v087.canonicalSecretId(binding as never) : canonicalSecretId(binding),
      slot: row.id,
      binding,
      secret: pass ? { pass } : null,
      ...(typeof slot === "object" ? { signedOutHere: true } : {}),
      apply: (secret: Record<string, string>) => secret.pass,
    } as LocalSecretCandidate;
  });
}

function portOf(d: Device) {
  const host = {
    deviceId: async () => d.name,
    ...metaHost(d),
    candidates: async () => candidates(d),
    readSlot: async (slot: string) => (slot === SECRETS_MARK_KEY_SLOT ? d.keyring.get(slot) : d.slots.get(slot)) ?? null,
    writeSlot: async (slot: string, value: unknown) => {
      if (slot === SECRETS_MARK_KEY_SLOT) return void d.keyring.set(slot, value);
      d.slots.set(slot, value as string);
      d.typed.delete(slot);
    },
    accountsReady: async (service: string) => service === "mail" || !(d.calendarHidden || d.calendarUnsure || d.calendarUpDuringRead || d.calendarStopped),
    removeSlot: async (slot: string) => {
      if (d.rows.some((row) => row.id === slot) && typeof d.slots.get(slot) === "string") d.emptiedAny.push(`${d.name}:${slot}`);
      if (d.kind === "new" && d.rows.some((row) => row.id === slot) && typeof d.slots.get(slot) === "string") d.emptiedByPort.push(slot);
      d.slots.delete(slot);
    },
    now: nowOf(d),
  };
  if (d.kind === "v087") return v087.createSecretsPort(host as never);
  if (d.kind === "v090") return v090.createSecretsPort(host as never);
  return createSecretsPort(host);
}

let remote: SecretsBundle | null = null;
/** The shared document's entries, read where a round may have changed it. */
const docEntries = (): SecretsBundle["entries"] => remote?.entries ?? {};
/** One settings cycle of a device: the profile step first; the secrets step only after it succeeded. */
async function round(d: Device): Promise<void> {
  if (d.profile === "lag" && d.lagCycles++ % 2 === 1) return;
  if (d.profile !== "off") while (d.pending.length) d.pending.shift()!();
  await secretsRound(d);
}
async function secretsRound(d: Device): Promise<void> {
  const port = portOf(d);
  const t = nowOf(d)();
  if (d.kind === "v087") {
    const next = await v087.runV087Round(port as never, remote as never, t);
    if (next.pushed) d.pushes++;
    remote = next.remote as SecretsBundle;
    return;
  }
  if (d.kind === "v090") {
    const next = await v090.runV090Round(port as never, remote as never, t);
    if (next.pushed) d.pushes++;
    if (next.reported) d.reports++;
    remote = next.remote as SecretsBundle;
    return;
  }
  if (remote) assertSecretsBundleStructure(structuredClone(remote));
  const current = port as ReturnType<typeof createSecretsPort>;
  const local = await current.exportBundle();
  const merged = mergeSecretsBundles(local, remote, t);
  if (stableStringify(merged.entries) !== stableStringify(local.entries) || current.awaitsDocument?.()) {
    if (!(await current.importBundle(merged)).settled) d.reports++;
  }
  if (!remote || stableStringify(merged.entries) !== stableStringify(remote.entries)) {
    d.pushes++;
    remote = merged;
  }
}

async function removeOnPurpose(d: Device, rowId: string): Promise<void> {
  const row = d.rows.find((item) => item.id === rowId)!;
  const take = async () => {
    d.rows = d.rows.filter((item) => item.id !== rowId);
    d.slots.delete(rowId);
  };
  if (d.kind === "new") {
    await retireSecret(retiredHost(d), newBinding(row), take, nowOf(d)());
    if (d.rows.some((item) => item.id === rowId)) await take();
    return;
  }
  if (d.kind === "v090" && row.kind !== "mail") await v090.retireSecret(retiredHost(d) as never, newBinding(row) as never);
  await take();
}
const typeInto = (d: Device, rowId: string, pass: string) => {
  d.slots.set(rowId, pass);
  d.typed.add(rowId);
};
function removedByProfile(d: Device, rowId: string): void {
  const row = d.rows.find((item) => item.id === rowId);
  d.rows = d.rows.filter((item) => item.id !== rowId);
  if (row?.kind !== "mail" || d.kind === "new") d.slots.delete(rowId);
  d.typed.delete(rowId);
}

/** The profile takes the account away on an updated device: the shells tell the secrets sync first (`noteSecretLeftWithProfile`). */
async function leftByProfile(d: Device, rowId: string): Promise<void> {
  const row = d.rows.find((item) => item.id === rowId);
  if (row && d.kind === "new") await noteSecretLeftWithProfile(retiredHost(d), newBinding(row));
  removedByProfile(d, rowId);
}
async function rr(fleet: Device[], times: number) {
  for (let i = 0; i < times; i++) for (const d of fleet) await round(d);
}
const idOf = (row: Row) => canonicalSecretId(newBinding(row));
const show = (e: SecretsBundle["entries"][string] | undefined) => (e ? `${e.tombstone ? "TOMB" : `val(${(e.secret as { pass?: string } | undefined)?.pass})`} r${e.entryRev} ${e.deviceId}` : "none");
const at = (row: Row, where: At): Row => ({ ...row, at: where });
const docAt = (row: Row, where: At) => show(remote?.entries[idOf(at(row, where))]);
const slotOf = (d: Device, id: string) => { const s = d.slots.get(id); return typeof s === "string" ? s : s ? "SIGNED-OUT" : "empty"; };
function repairAll(fleet: Device[], rowId: string, to: At) {
  for (const d of fleet) { const r = d.rows.find((x) => x.id === rowId); if (r) r.at = to; }
}
const K = (kind?: "mail"): Row => ({ id: "k", user: "keep", kind });


/** Where `main` ends with `wanted` on a device and the branch does not (each case run on both ports). */
const noWorseThanMain = (here: string[], onMain: string[], wanted: string) =>
  here.map((slot, i) => (onMain[i] === wanted && slot !== wanted ? `device ${i}: ${slot} where main has ${wanted}` : null)).filter(Boolean);

describe("the probes of the third review round, with the outcome the rules give", () => {
  for (const kind of [undefined, "mail" as const]) {
    it(`R3a1 ${kind ?? "calendar"}: repaired onto the address of an account removed before; a received password still follows`, async () => {
      remote = null; clock = 0;
      const B0: Row = { id: "b0", user: "cora@example.com", kind, at: "b" };
      const A0: Row = { id: "a0", user: "cora@example.com", kind, at: "a" };
      const n1 = device("N1", "new", [B0, K(kind)], 0, "on");
      const n2 = device("N2", "new", [B0, K(kind)], 0, "on");
      typeInto(n2, "b0", "Pb"); typeInto(n2, "k", "K");
      await rr([n2, n1], 3);
      await removeOnPurpose(n2, "b0");
      await leftByProfile(n1, "b0");
      await rr([n2, n1], 3);
      n2.rows.push({ ...A0 }); typeInto(n2, "a0", "P1");
      n1.rows.push({ ...A0 });
      await rr([n2, n1], 3);
      repairAll([n1, n2], "a0", "b");
      await rr([n2, n1], 3);
      typeInto(n2, "a0", "P2");
      await rr([n2, n1], 4);
      expect(slotOf(n1, "a0"), "statement 5: N1 received its password and follows the change").toBe("P2");
    });

    it(`R3a2 ${kind ?? "calendar"}: a device on 0.9.0 repairs a->b, the address goes back b->a; a received password still follows`, async () => {
      remote = null; clock = 0;
      const X: Row = { id: "x", user: "cora@example.com", kind, at: "a" };
      const n1 = device("N1", "new", [X, K(kind)], 0, "on");
      const n2 = device("N2", "new", [X, K(kind)], 0, "on");
      const v = device("V", "v090", [X, K(kind)], 0, "on");
      typeInto(n2, "x", "P1"); typeInto(n2, "k", "K");
      await rr([n2, n1, v], 3);
      repairAll([v, n1, n2], "x", "b");
      await rr([v, n2, n1], 3);
      repairAll([n2, n1, v], "x", "a");
      await rr([n2, n1, v], 3);
      typeInto(n2, "x", "P2");
      await rr([n2, n1, v], 4);
      expect(slotOf(n1, "x"), "statement 5: N1 received its password and follows the change").toBe("P2");
      expect(docAt(X, "a")).toContain("val(P2)");
    });

    it(`R3c ${kind ?? "calendar"}: two accounts of one user swap their addresses; nothing lands in the wrong slot`, async () => {
      remote = null; clock = 0;
      const P: Row = { id: "p", user: "cora@example.com", kind, at: "a" };
      const Q: Row = { id: "q", user: "cora@example.com", kind, at: "b" };
      const n1 = device("N1", "new", [P, Q], 0, "on");
      const n2 = device("N2", "new", [P, Q], 0, "on");
      const v = device("V", "v090", [P, Q], 0, "on");
      typeInto(n2, "p", "Pp"); typeInto(n2, "q", "Pq");
      await rr([n2, n1, v], 3);
      for (const d of [n1, n2, v]) { d.rows.find((x) => x.id === "p")!.at = "b"; d.rows.find((x) => x.id === "q")!.at = "a"; }
      await rr([n2, n1, v], 4);
      typeInto(n2, "p", "Pp2");
      await rr([n2, n1, v], 4);
      expect([slotOf(n1, "p"), slotOf(n1, "q")]).toEqual(["Pp2", "Pq"]);
    });
  }

  it("R3d: signed out on N1, then a repair and a change elsewhere: N1 stays signed out; a sign-in there goes out", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora", at: "a" };
    const n1 = device("N1", "new", [X, K()], 0, "on");
    const n2 = device("N2", "new", [X, K()], 0, "on");
    const n3 = device("N3", "new", [X, K()], 0, "on");
    typeInto(n2, "x", "P1"); typeInto(n2, "k", "K");
    await rr([n2, n1, n3], 3);
    n1.slots.set("x", { signedOut: true });
    await rr([n1, n2, n3], 2);
    repairAll([n1, n2, n3], "x", "b");
    typeInto(n2, "x", "P2");
    await rr([n2, n3, n1], 4);
    expect(slotOf(n1, "x")).toBe("SIGNED-OUT");
    typeInto(n1, "x", "P3");
    await rr([n1, n2, n3], 4);
    expect(docAt(X, "b")).toContain("val(P3)");
    // N3 received its password and follows; N2 typed P2 there and keeps it (statement 5's one exception).
    expect([slotOf(n2, "x"), slotOf(n3, "x")]).toEqual(["P2", "P3"]);
  });

  it("R3e: a device long offline types a new password while the account is removed; the profile takes it first", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora", at: "a" };
    const r = device("R", "new", [X, K()], 0, "on");
    const o = device("O", "new", [X, K()], 0, "on");
    const v = device("V", "v090", [X, K()], 0, "on");
    typeInto(r, "x", "P1"); typeInto(r, "k", "K");
    await rr([r, o, v], 3);
    typeInto(o, "x", "P2");
    await removeOnPurpose(r, "x");
    await rr([r], 2);
    await leftByProfile(v, "x");
    await rr([v, r], 3);
    await leftByProfile(o, "x");
    await rr([o, r, v], 4);
    expect(docAt(X, "a").startsWith("val"), "the removed account's password leaves the document").toBe(false);
  });

  it("R3f (H1): a slot emptied outside the port — Stored access of a vault no longer listed, opened again — is filled from the document", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora", at: "a" };
    const n1 = device("N1", "new", [X, K()], 0, "on");
    const n2 = device("N2", "new", [X, K()], 0, "on");
    typeInto(n2, "x", "P1"); typeInto(n2, "k", "K");
    await rr([n2, n1], 3);
    n1.slots.delete("x");
    await rr([n1, n2], 4);
    expect(slotOf(n1, "x"), "statement 5").toBe("P1");
    // A slot signed out here stays empty of it.
    n1.slots.set("x", { signedOut: true });
    await rr([n1, n2], 3);
    expect(slotOf(n1, "x")).toBe("SIGNED-OUT");
  });

  for (const kind of [undefined, "mail" as const]) {
    for (const withV of [true, false]) {
      it(`R3q5 ${kind ?? "calendar"}${withV ? " with a device on 0.9.0" : ""}: two devices remove and add again in turn`, async () => {
        remote = null; clock = 0;
        const X: Row = { id: "x", user: "xena@example.com", kind, at: "a" };
        const a = device("A", "new", [X, K(kind)], 0, "on");
        const b = device("B", "new", [X, K(kind)], 0, "on");
        const v = device("V", withV ? "v090" : "new", [X, K(kind)], 0, "on");
        const all = [a, b, v];
        typeInto(a, "x", "P0"); typeInto(a, "k", "K");
        await rr(all, 3);
        for (let i = 1; i <= 4; i++) {
          const [rem, add] = i % 2 ? [a, b] : [b, a];
          await removeOnPurpose(rem, "x");
          for (const o of all) if (o !== rem && o.rows.some((r) => r.id === "x")) await leftByProfile(o, "x");
          await rr([rem, v, add], 1);
          for (const o of all) if (!o.rows.some((r) => r.id === "x")) o.rows.push({ ...X });
          typeInto(add, "x", `P${i}`);
          await rr([add, v, rem], 2);
        }
        await rr(all, 5);
        const outcome = [slotOf(a, "x"), slotOf(b, "x"), slotOf(v, "x")];
        if (withV && kind === "mail") {
          // Named exception (M3): a device on 0.9.0 keeps the slot of a mailbox the
          // profile took away, gets the row back with the account added again,
          // and publishes its old password above the tombstone at the revision
          // the new password went out with; the later time wins that tie.
          expect(outcome).toEqual(["P4", "P0", "P0"]);
          expect(docAt(X, "a")).toContain("val(P0)");
        } else {
          expect(outcome).toEqual(["P4", "P4", "P4"]);
        }
      });
    }
  }
});

describe("the one comparison of two times: an entry of 0.8.7 against the current one (named exception, M1)", () => {
  for (const skewMin of [0, -60]) {
    it(`a change made on 0.8.7 whose clock runs ${skewMin === 0 ? "with the others" : "an hour behind"}`, async () => {
      remote = null; clock = 0;
      const X: Row = { id: "x", user: "cora", at: "a" };
      const o = device("O", "v087", [X, K()], skewMin * 60_000, "on");
      const n = device("N", "new", [X, K()], 0, "on");
      const m = device("M", "new", [X, K()], 0, "on");
      typeInto(o, "x", "P1"); typeInto(o, "k", "K");
      await rr([o, n, m], 3);
      clock += 120;
      typeInto(n, "x", "PN");
      await rr([n, m, o], 3);
      clock += 120;
      typeInto(o, "x", "P2");
      await rr([o, n, m], 4);
      // The old name and the current one count their revisions apart, so only
      // the times can order them: a clock of 0.8.7 that runs behind loses its
      // later change on updated devices that received their password.
      expect(slotOf(m, "x")).toBe(skewMin === 0 ? "P2" : "PN");
    });
  }
});

describe("one case for each rule a mutation of the port survived (third review round)", () => {
  it("the account leaving with the profile takes back what a repair carried here (`moved`), though another device wrote its version", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora", at: "a" };
    const d1 = device("D1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    const d3 = device("D3", "new", [X, K()], 0, "on");
    typeInto(d2, "x", "P1"); typeInto(d2, "k", "K");
    await rr([d2, d1, d3], 3);
    // D2 leaves the fleet. D1 repairs the address; D3 has not seen the repair yet when it removes the account at a.
    repairAll([d1], "x", "b");
    await rr([d1], 2);
    expect(docAt(X, "b"), "the repaired account's password goes out under b with D2's version").toContain("val(P1) r1 D2");
    await removeOnPurpose(d3, "x");
    await rr([d3], 2);
    await leftByProfile(d1, "x");
    await rr([d1, d3], 3);
    expect(docAt(X, "b").startsWith("val"), "statement 2: the password D1 carried to b leaves the document").toBe(false);
  });

  it("what a device only received stays its publisher's: the profile taking the account away takes back nothing of it", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora", at: "a" };
    const v = device("V", "v090", [X, K()], 0, "on");
    const d1 = device("D1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(v, "x", "P1"); typeInto(v, "k", "K");
    await rr([v, d1, d2], 3);
    // V's profile never brings what follows: it keeps the account at a (named exception "profile off").
    v.profile = "off";
    repairAll([d1, d2], "x", "b");
    await rr([d2, d1, v], 3);
    await removeOnPurpose(d2, "x");
    await leftByProfile(d1, "x");
    await rr([d2, d1, v], 4);
    expect(docAt(X, "b").startsWith("val"), "the removal took the password under b").toBe(false);
    expect(docAt(X, "a"), "V's own entry under a is V's to take back").toContain("val(P1)");
    expect(slotOf(v, "x"), "the device on 0.9.0 keeps its password").toBe("P1");
  });

  it("a password taken from another device under the repaired name is no longer this device's to take back (Z1)", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora", at: "a" };
    const v = device("V", "v090", [X, K()], 0, "on");
    const d1 = device("D1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(d2, "x", "P1"); typeInto(d2, "k", "K");
    await rr([d2, d1, v], 3);
    repairAll([d1, d2, v], "x", "b");
    await rr([d1, d2, v], 3);
    // V types a newer password under b; D1 takes it.
    typeInto(v, "x", "P3");
    await rr([v, d1, d2], 3);
    expect(slotOf(d1, "x")).toBe("P3");
    // V's profile stops; the account is removed on D2 and leaves D1 with the profile.
    v.profile = "off";
    await removeOnPurpose(d2, "x");
    await rr([d2], 1);
    // V puts its password above D2's tombstone again (0.9.0 publishes what it holds), as its own.
    await rr([v], 1);
    await leftByProfile(d1, "x");
    await round(d1);
    expect(docAt(X, "b"), "D1 writes no tombstone over V's password: it took it, it did not carry it").not.toMatch(/^TOMB .*D1/);
    await rr([d1, v], 3);
    expect(slotOf(v, "x"), "D1 takes back nothing of V's: the device on 0.9.0 keeps its password").toBe("P3");
  });

  it("a removal only noted (the device knew nothing of the name) answers the first value it finds under it", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora", at: "a" };
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(d2, "x", "P1"); typeInto(d2, "k", "K");
    await rr([d2], 2);
    // D2 leaves the fleet. D1 got the account through the profile and removes it before its first secrets round.
    const d1 = device("D1", "new", [X, K()], 0, "on");
    await removeOnPurpose(d1, "x");
    await rr([d1], 3);
    expect(docAt(X, "a").startsWith("val"), "statement 2").toBe(false);
  });

  it("a removal goes out above a password this device saw and did not take, in the round of the act", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora", at: "a" };
    const d1 = device("D1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(d2, "x", "P1"); typeInto(d2, "k", "K");
    await rr([d2, d1], 3);
    d1.slots.set("x", { signedOut: true });
    await rr([d1], 1);
    typeInto(d2, "x", "P2");
    await rr([d2, d1], 1);
    typeInto(d2, "x", "P3");
    await rr([d2, d1], 1);
    // D1 saw P3 (revision 3) and did not take it; D2 leaves the fleet.
    await removeOnPurpose(d1, "x");
    await round(d1);
    expect(docAt(X, "a"), "the tombstone of the act stands above revision 3").toMatch(/^TOMB r4 D1/);
  });

  it("an entry of the same user under an address this device only has a record of is quiet: no full import after rest", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora", at: "a" };
    const d1 = device("D1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(d2, "x", "P1"); typeInto(d2, "k", "K");
    await rr([d2, d1], 3);
    // The account leaves D1 with the profile; D2, whose profile never brings that, repairs it to b.
    d2.profile = "off";
    await leftByProfile(d1, "x");
    repairAll([d2], "x", "b");
    await rr([d1, d2], 4);
    expect(docAt(X, "b")).toContain("val(P1)");
    d1.reports = 0;
    await rr([d1, d2], 3);
    expect(d1.reports, "D1 knew that user at another address: nothing to report").toBe(0);
  });

  it("the account leaving with the profile takes back what this device published under an earlier address of the same user", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora", at: "a" };
    const d1 = device("D1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(d1, "x", "P1"); typeInto(d1, "k", "K");
    await rr([d1, d2], 3);
    // Both repair the address; nothing is written under a any more, D1's entry there stays.
    repairAll([d1, d2], "x", "b");
    await rr([d1, d2], 3);
    expect(docAt(X, "a"), "D1's password is still under the earlier address").toContain("val(P1) r1 D1");
    await removeOnPurpose(d2, "x");
    await leftByProfile(d1, "x");
    await rr([d2, d1], 4);
    expect(docAt(X, "b").startsWith("val"), "the removal took the password under b").toBe(false);
    expect(docAt(X, "a").startsWith("val"), "statement 2: D1's own entry under the earlier address a leaves too").toBe(false);
  });

  it("an entry of the same user under an address of an account removed here, only noted, is quiet: no full import after rest", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora", at: "a" };
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(d2, "x", "P1"); typeInto(d2, "k", "K");
    await rr([d2], 2);
    // D2 leaves the fleet. D1 got the account at b through the profile (no password there) and removes it at once: only noted, no record.
    const d1 = device("D1", "new", [{ ...X, at: "b" }, K()], 0, "on");
    await removeOnPurpose(d1, "x");
    await rr([d1], 3);
    expect(docAt(X, "a"), "the password under a is no account D1 has to receive").toContain("val(P1)");
    d1.reports = 0;
    await rr([d1], 3);
    expect(d1.reports, "D1 removed that user at another address: nothing to report").toBe(0);
  });
});

describe("found by the random run of the fourth round", () => {
  it("two passwords one device wrote in one round become one name by a repair onto the name of a removed account: the name begins anew under the repaired account, the fleet settles (eighth review round, S2)", async () => {
    remote = null; clock = 0;
    const A: Row = { id: "a", user: "anna", at: "a" };
    const E: Row = { id: "e", user: "anna", at: "b" };
    const d0 = device("D0", "new", [A, E, K()], 0, "on");
    const d1 = device("D1", "new", [A, E, K()], 0, "on");
    // Typed on D0 before one round: both entries carry the same revision, time and device.
    typeInto(d0, "a", "a1"); typeInto(d0, "e", "e2"); typeInto(d0, "k", "K");
    await rr([d0, d1], 3);
    expect([docEntries()[idOf(A)]?.updatedAt, docEntries()[idOf(A)]?.entryRev]).toEqual([docEntries()[idOf(E)]?.updatedAt, docEntries()[idOf(E)]?.entryRev]);
    // D1's profile stops (it keeps e at b); on D0 e is removed and a repaired onto b.
    d1.profile = "off";
    await removeOnPurpose(d0, "e");
    repairAll([d0], "a", "b");
    await rr([d0, d1], 4);
    for (const d of [d0, d1]) d.pushes = 0;
    await rr([d0, d1], 4);
    expect([d0.pushes, d1.pushes], "no device keeps sending its own").toEqual([0, 0]);
    // D1 never got the removal (its profile is off) and still lists e at b: b is a's name now, and a's
    // password goes out above all D0 knew there, as on main, which carries nothing.
    expect(slotOf(d1, "e")).toBe("a1");
    expect(slotOf(d0, "a"), "typed on D0: it keeps its own").toBe("a1");
  });
});

describe("the probes of the fourth review round, with the outcome the rules give", () => {
  for (const kind of [undefined, "mail" as const]) {
    for (const after of ["v090", "new"] as const) {
      it(`R4upd ${kind ?? "calendar"} -> ${after}: removed on 0.9.0, the app updated before its next secrets round; the password leaves the document`, async () => {
        remote = null; clock = 0;
        const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
        const v = device("V", "v090", [X, K(kind)], 0, "on");
        const n = device("N", "new", [X, K(kind)], 0, "on");
        typeInto(v, "x", "P1"); typeInto(v, "k", "K");
        await rr([v, n], 3);
        expect(slotOf(n, "x")).toBe("P1");
        await removeOnPurpose(v, "x");
        await leftByProfile(n, "x");
        v.kind = after;
        await rr([v, n], 6);
        expect(docAt(X, "a").startsWith("val"), "statement 2: the removed account's password leaves the document").toBe(false);
      });
    }

    it(`R4upd counterpart ${kind ?? "calendar"}: an address repaired on 0.9.0, the app updated before its next round; the old address gets the tombstone 0.9.0 wrote, the password stays (rule U3, sixth review round)`, async () => {
      const outcome = async (update: boolean) => {
        remote = null; clock = 0;
        const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
        const v = device("V", "v090", [X, K(kind)], 0, "on");
        const n = device("N", "new", [X, K(kind)], 0, "on");
        typeInto(v, "x", "P1"); typeInto(v, "k", "K");
        await rr([v, n], 3);
        repairAll([v, n], "x", "b");
        if (update) v.kind = "new";
        await rr([v, n], 6);
        return [docAt(X, "a"), docAt(X, "b"), slotOf(v, "x"), slotOf(n, "x")];
      };
      const stayed = await outcome(false);
      expect(stayed[0]).toMatch(/^TOMB r2 V/);
      expect(await outcome(true), "lists cannot tell a repair from a removal: as 0.9.0 in its next round").toEqual(stayed);
    });

    it(`R4upd counterpart ${kind ?? "calendar"}: a device updated with no record of a removal infers nothing more after its first round`, async () => {
      remote = null; clock = 0;
      const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
      const v = device("V", "v090", [X, K(kind)], 0, "on");
      const n = device("N", "new", [X, K(kind)], 0, "on");
      typeInto(v, "x", "P1"); typeInto(v, "k", "K");
      await rr([v, n], 3);
      v.kind = "new";
      await rr([v, n], 2);
      // Gone from V's list afterwards, not removed (the profile is off on V): no tombstone.
      v.profile = "off";
      v.rows = v.rows.filter((row) => row.id !== "x");
      await rr([v, n], 4);
      expect(docAt(X, "a"), "after its first round, a list says nothing about a removal").toContain("val(P1)");
    });

    it(`R4upd received ${kind ?? "calendar"}: removed on 0.9.0 by a device that only received the password, typed on one that is off since; the password leaves the document`, async () => {
      remote = null; clock = 0;
      const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
      const t = device("T", "new", [X, K(kind)], 0, "on");
      const v = device("V", "v090", [X, K(kind)], 0, "on");
      const n = device("N", "new", [X, K(kind)], 0, "on");
      typeInto(t, "x", "P1"); typeInto(t, "k", "K");
      await rr([t, v, n], 3);
      expect([slotOf(v, "x"), slotOf(n, "x")]).toEqual(["P1", "P1"]);
      await removeOnPurpose(v, "x");
      await leftByProfile(n, "x");
      v.kind = "new";
      await rr([v, n], 6);
      expect(docAt(X, "a").startsWith("val"), "as 0.9.0 would have written in its next round: a tombstone, whoever typed it").toBe(false);
    });
  }

  it("R4upd counterpart while the calendar list is not whole: an address repaired on 0.9.0 gets the tombstone 0.9.0 wrote once the list is whole, the password stays", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora@example.test", at: "a" };
    const v = device("V", "v090", [X, K("mail")], 0, "on");
    const n = device("N", "new", [X, K("mail")], 0, "on");
    typeInto(v, "x", "P1"); typeInto(v, "k", "K");
    await rr([v, n], 3);
    repairAll([v, n], "x", "b");
    v.kind = "new";
    v.calendarHidden = true;
    await rr([v], 1);
    expect(docAt(X, "a"), "nothing concluded while the list is not whole").toBe("val(P1) r1 V");
    v.calendarHidden = false;
    await rr([v, n], 6);
    expect(docAt(X, "a")).toMatch(/^TOMB r2 V/);
    expect([slotOf(v, "x"), slotOf(n, "x")]).toEqual(["P1", "P1"]);
  });

  for (const variant of ["hidden", "signedOut+hidden", "emptied+hidden"] as const) {
    it(`R4hide ${variant}: a calendar list not whole for a round after a repair onto a tombstoned name keeps the floor; a sign-in there wins`, async () => {
      remote = null; clock = 0;
      const X: Row = { id: "x", user: "cora@example.test", at: "a" };
      const Z: Row = { id: "z", user: "cora@example.test", at: "b" };
      const n1 = device("N1", "new", [X, Z, K()], 0, "on");
      const n2 = device("N2", "new", [X, Z, K()], 0, "on");
      typeInto(n2, "z", "Z1"); typeInto(n2, "k", "K");
      await rr([n2, n1], 2);
      await removeOnPurpose(n2, "z");
      await leftByProfile(n1, "z");
      await rr([n2, n1], 2);
      for (let i = 1; i <= 5; i++) {
        typeInto(n2, "x", `P${i}`);
        await rr([n2, n1], 1);
      }
      await rr([n2, n1], 2);
      if (variant.startsWith("signedOut")) n1.slots.set("x", { signedOut: true });
      else n1.slots.delete("x");
      // Emptied outside the port, the repair follows before N1's next round (the review's R4hide).
      if (variant !== "emptied+hidden") await rr([n1], 1);
      repairAll([n2, n1], "x", "b");
      await rr([n1], 1);
      n1.calendarHidden = true;
      await rr([n1], 1);
      n1.calendarHidden = false;
      await rr([n2], 1);
      typeInto(n1, "x", "NEW");
      await rr([n1, n2], 6);
      expect(slotOf(n1, "x"), "the password typed last, here, stays").toBe("NEW");
      expect(docAt(X, "b"), "and goes out above all N1 knew under both names").toContain("val(NEW)");
    });
  }

  it("R4hide import: a tombstone read while the calendar list is not whole takes nothing; the received password still follows a change", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora@example.test", at: "a" };
    const v = device("V", "v090", [X, K()], 0, "on");
    const n1 = device("N1", "new", [X, K()], 0, "on");
    const n2 = device("N2", "new", [X, K()], 0, "on");
    typeInto(n2, "x", "P1"); typeInto(n2, "k", "K");
    await rr([n2, n1, v], 3);
    // V repairs its own row a->b (its profile does not bring that further): 0.9.0 writes a tombstone for a.
    v.profile = "off";
    repairAll([v], "x", "b");
    await rr([v], 2);
    expect(docAt(X, "a")).toMatch(/^TOMB/);
    n1.calendarHidden = true;
    await rr([n1], 2);
    n1.calendarHidden = false;
    await rr([n1, n2], 3);
    typeInto(n2, "x", "P2");
    await rr([n2, n1], 4);
    expect(slotOf(n1, "x"), "statement 5: received, it follows the change made elsewhere").toBe("P2");
  });

  it("R4upd while the calendar list is not whole: the first round after the update waits for it, then infers nothing for an account still here", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora@example.test", at: "a" };
    const v = device("V", "v090", [X, K("mail")], 0, "on");
    const n = device("N", "new", [X, K("mail")], 0, "on");
    typeInto(v, "x", "P1"); typeInto(v, "k", "K");
    await rr([v, n], 3);
    v.kind = "new";
    v.calendarHidden = true;
    await rr([v, n], 2);
    v.calendarHidden = false;
    await rr([v, n], 3);
    expect(docAt(X, "a"), "the calendar account was only left out of a list: no removal").toContain("val(P1)");
    expect(slotOf(n, "x")).toBe("P1");
  });

  it("a repair seen on a list the host cannot vouch for yet is carried at the next whole one: the received password still follows", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora@example.test", at: "a" };
    const n1 = device("N1", "new", [X, K()], 0, "on");
    const n2 = device("N2", "new", [X, K()], 0, "on");
    typeInto(n2, "x", "P1"); typeInto(n2, "k", "K");
    await rr([n2, n1], 3);
    repairAll([n2, n1], "x", "b");
    n1.calendarUnsure = true;
    await rr([n2, n1], 2);
    n1.calendarUnsure = false;
    await rr([n2, n1], 2);
    typeInto(n2, "x", "P2");
    await rr([n2, n1], 4);
    expect(slotOf(n1, "x"), "statement 5: received under a, it follows a change under b").toBe("P2");
  });

  for (const kind of [undefined, "mail" as const]) {
    it(`R4twin ${kind ?? "calendar"}: account A a->c while account B of the same user b->a, then both change; each follows its own`, async () => {
      remote = null; clock = 0;
      const A: Row = { id: "pa", user: "cora@example.test", kind, at: "a" };
      const B: Row = { id: "pb", user: "cora@example.test", kind, at: "b" };
      const n1 = device("N1", "new", [A, B], 0, "on");
      const n2 = device("N2", "new", [A, B], 0, "on");
      typeInto(n2, "pa", "A1"); typeInto(n2, "pb", "B1");
      await rr([n2, n1], 3);
      repairAll([n2, n1], "pa", "c");
      repairAll([n2, n1], "pb", "a");
      await rr([n2, n1], 3);
      typeInto(n2, "pa", "A2"); typeInto(n2, "pb", "B2");
      await rr([n2, n1], 4);
      expect([slotOf(n1, "pa"), slotOf(n1, "pb")], "statement 5 for both").toEqual(["A2", "B2"]);
      for (const d of [n1, n2]) d.pushes = 0;
      await rr([n2, n1], 3);
      expect([n1.pushes, n2.pushes], "the fleet settles").toEqual([0, 0]);
    });
  }

  for (const kind of [undefined, "mail" as const]) {
    for (const repaired of [true, false]) {
      it(`R4edit${repaired ? "" : "Ctl"} ${kind ?? "calendar"}: a device that lagged types NEW${repaired ? " in the save that repairs the address; it keeps NEW there, as on 0.9.0 (rule R)" : "; the higher revision P3 wins everywhere, as on 0.9.0 and in every version since 0.8.7"}`, async () => {
        const outcome = async (fleetKind: "new" | "v090") => {
          remote = null; clock = 0;
          const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
          const n1 = device("N1", fleetKind, [X, K(kind)], 0, "on");
          const d2 = device("D2", fleetKind, [X, K(kind)], 0, "on");
          const n3 = device("N3", fleetKind, [X, K(kind)], 0, "on");
          typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
          await rr([n1, d2, n3], 3);
          typeInto(n1, "x", "P2");
          await rr([n1, n3], 2);
          typeInto(n1, "x", "P3");
          await rr([n1, n3], 2);
          if (repaired) repairAll([d2], "x", "b");
          typeInto(d2, "x", "NEW");
          await rr([d2], 1);
          if (repaired) repairAll([n1, n3], "x", "b");
          await rr([n1, n3, d2], 6);
          return [slotOf(n1, "x"), slotOf(d2, "x"), slotOf(n3, "x")];
        };
        const here = await outcome("new");
        expect(here, repaired ? "typed in the save that repaired it: typed here" : "a value goes out one revision above all this device knew: NEW at r2 yields to P3 at r3").toEqual(repaired ? ["P3", "NEW", "P3"] : ["P3", "P3", "P3"]);
        expect(here, "the outcome of 0.9.0").toEqual(await outcome("v090"));
      });
    }
  }
});

describe("the probes of the fifth review round, with the outcome the rules give", () => {
  // The first round after an update writes what 0.9.0 would have written in its next round, and nothing else (rule U2).
  for (const kind of [undefined, "mail" as const]) {
    for (const publisher of ["V", "T"] as const) {
      for (const after of ["v090", "new"] as const) {
        it(`U1 ${kind ?? "calendar"} typed on ${publisher}, V -> ${after}: two accounts of one user at two servers, one removed on 0.9.0; its password leaves the document`, async () => {
          remote = null; clock = 0;
          const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
          const Y: Row = { id: "y", user: "cora@example.test", kind, at: "b" };
          const v = device("V", "v090", [X, Y, K(kind)], 0, "on");
          const n = device("N", "new", [X, Y, K(kind)], 0, "on");
          const t = device("T", "new", [X, Y, K(kind)], 0, "on");
          typeInto(publisher === "V" ? v : t, "x", "P1"); typeInto(publisher === "V" ? v : t, "y", "Q1"); typeInto(v, "k", "K");
          await rr([v, n, t], 3);
          await removeOnPurpose(v, "x");
          await leftByProfile(n, "x");
          await leftByProfile(t, "x");
          v.kind = after;
          await rr([v, n, t], 6);
          expect(docAt(X, "a"), "statement 2").toMatch(/^TOMB/);
          expect([slotOf(v, "y"), slotOf(n, "y"), slotOf(t, "y")], "the other account of that user keeps its password").toEqual(["Q1", "Q1", "Q1"]);
        });
      }
    }

    it(`U2 ${kind ?? "calendar"}: the user of an account changed on 0.9.0, the app updated before its next round; the old name gets the tombstone 0.9.0 wrote, the password stays`, async () => {
      remote = null; clock = 0;
      const X: Row = { id: "x", user: "cora", kind, at: "a" };
      const v = device("V", "v090", [X, K(kind)], 0, "on");
      const n = device("N", "new", [X, K(kind)], 0, "on");
      typeInto(v, "x", "P1"); typeInto(v, "k", "K");
      await rr([v, n], 3);
      for (const d of [v, n]) d.rows.find((row) => row.id === "x")!.user = "cora@example.test";
      v.kind = "new";
      await rr([v, n], 6);
      expect(show(docEntries()[idOf({ ...X, user: "cora" })])).toMatch(/^TOMB/);
      expect(show(docEntries()[idOf({ ...X, user: "cora@example.test" })])).toContain("val(P1)");
      expect([slotOf(v, "x"), slotOf(n, "x")]).toEqual(["P1", "P1"]);
      expect(v.meta?.removedIds, "a conclusion from lists is no removal of this device's").toBeUndefined();
    });
  }

  for (const start of ["v090", "new"] as const) {
    it(`U3 from ${start}: the calendar list not whole for rounds after the update; the mailboxes are compared once, a user changed meanwhile is a repair`, async () => {
      remote = null; clock = 0;
      const C: Row = { id: "c", user: "cora", at: "a" };
      const X: Row = { id: "x", user: "carl", kind: "mail", at: "a" };
      const v = device("V", start, [C, X, K("mail")], 0, "on");
      const n = device("N", "new", [C, X, K("mail")], 0, "on");
      typeInto(v, "c", "C1"); typeInto(v, "x", "P1"); typeInto(v, "k", "K");
      await rr([v, n], 3);
      v.kind = "new";
      v.calendarHidden = true;
      await rr([v, n], 2);
      for (const d of [v, n]) d.rows.find((row) => row.id === "x")!.user = "carl@example.test";
      await rr([v, n], 3);
      v.calendarHidden = false;
      await rr([v, n], 4);
      expect(show(docEntries()[idOf({ ...X, user: "carl" })]), "no comparison of lists after the first one of its kind").toContain("val(P1)");
      expect(show(docEntries()[idOf({ ...X, user: "carl@example.test" })])).toContain("val(P1)");
      expect(v.meta?.notesRemovals).toBe(true);
    });
  }

  it("U3c: a calendar list that is never whole after the update: the device settles, the calendar is never compared, nothing grows", async () => {
    remote = null; clock = 0;
    const C: Row = { id: "c", user: "cora", at: "a" };
    const X: Row = { id: "x", user: "carl", kind: "mail", at: "a" };
    const v = device("V", "v090", [C, X, K("mail")], 0, "on");
    const n = device("N", "new", [C, X, K("mail")], 0, "on");
    typeInto(v, "c", "C1"); typeInto(v, "x", "P1"); typeInto(v, "k", "K");
    await rr([v, n], 3);
    v.kind = "new";
    v.calendarHidden = true;
    await rr([v, n], 10);
    const pushes = [v.pushes, n.pushes];
    await rr([v, n], 10);
    expect([v.pushes, n.pushes], "settled").toEqual(pushes);
    expect([docAt(C, "a"), v.meta?.notesRemovals, v.meta?.comparedKinds]).toEqual(["val(C1) r1 V", undefined, ["mail"]]);
  });

  for (const start of ["v090", "new", "v090stay"] as const) {
    it(`U4b from ${start}: a calendar list read empty while the host calls it whole, in the first round after the update; the device still follows a password changed elsewhere`, async () => {
      remote = null; clock = 0;
      const C: Row = { id: "c", user: "cora", at: "a" };
      const v = device("V", start === "v090stay" ? "v090" : start, [C, K("mail")], 0, "on");
      const n = device("N", "new", [C, K("mail")], 0, "on");
      typeInto(n, "c", "C1"); typeInto(v, "k", "K");
      await rr([n, v], 3);
      if (start === "v090") v.kind = "new";
      v.calendarGoneReady = true;
      await rr([v], 1);
      v.calendarGoneReady = false;
      await rr([n, v], 4);
      expect(slotOf(v, "c")).toBe("C1");
      typeInto(n, "c", "C2");
      await rr([n, v], 4);
      expect([slotOf(n, "c"), slotOf(v, "c")], "received: it follows, as on 0.9.0").toEqual(["C2", "C2"]);
    });
  }

  it("U4b order: the calendar runtime comes up while the first round after the update reads the list; nothing is concluded from the empty read", async () => {
    remote = null; clock = 0;
    const C: Row = { id: "c", user: "cora", at: "a" };
    const v = device("V", "v090", [C, K("mail")], 0, "on");
    const n = device("N", "new", [C, K("mail")], 0, "on");
    typeInto(n, "c", "C1"); typeInto(v, "k", "K");
    await rr([n, v], 3);
    v.kind = "new";
    v.calendarUpDuringRead = true;
    await rr([v], 1);
    expect(docAt(C, "a"), "the list was read before the host could call it whole").toBe("val(C1) r1 N");
    await rr([n, v], 3);
    typeInto(n, "c", "C2");
    await rr([n, v], 4);
    expect([docAt(C, "a"), slotOf(v, "c")]).toEqual(["val(C2) r2 N", "C2"]);
  });

  it("U4b order, the other way: the calendar runtime stops while the first round after the update reads the list; nothing is concluded from the empty read", async () => {
    remote = null; clock = 0;
    const C: Row = { id: "c", user: "cora", at: "a" };
    const v = device("V", "v090", [C, K("mail")], 0, "on");
    const n = device("N", "new", [C, K("mail")], 0, "on");
    typeInto(n, "c", "C1"); typeInto(v, "k", "K");
    await rr([n, v], 3);
    v.kind = "new";
    v.calendarDownDuringRead = true;
    await rr([v], 1);
    expect(docAt(C, "a"), "the host called the list whole before the read only").toBe("val(C1) r1 N");
    v.calendarStopped = false;
    await rr([n, v], 3);
    typeInto(n, "c", "C2");
    await rr([n, v], 4);
    expect([docAt(C, "a"), slotOf(v, "c")]).toEqual(["val(C2) r2 N", "C2"]);
  });

  for (const between of [false, true]) {
    it(`U5 back to 0.9.0 and forward again${between ? ", a round on 0.9.0 between" : " with no round between (named limit)"}: a mailbox removed on 0.9.0`, async () => {
      remote = null; clock = 0;
      const X: Row = { id: "x", user: "cora@example.test", kind: "mail", at: "a" };
      const v = device("V", "new", [X, K("mail")], 0, "on");
      const n = device("N", "new", [X, K("mail")], 0, "on");
      typeInto(v, "x", "P1"); typeInto(v, "k", "K");
      await rr([v, n], 3);
      v.kind = "v090";
      await removeOnPurpose(v, "x");
      await leftByProfile(n, "x");
      if (between) await rr([v], 1);
      v.kind = "new";
      await rr([v, n], 6);
      // With no round on 0.9.0 the record keeps the mark of this version: nothing tells the removal there from a list (limit, Secrets_Removal_Rules.md).
      expect(docAt(X, "a").startsWith("TOMB")).toBe(between);
    });
  }

  for (const hidden of [false, true]) {
    it(`L1: the key of the marks lost${hidden ? " while the calendar list is not whole" : ""}; a password changed elsewhere afterwards reaches every device`, async () => {
      remote = null; clock = 0;
      const X: Row = { id: "x", user: "cora", at: "a" };
      const n1 = device("N1", "new", [X, K("mail")], 0, "on");
      const n2 = device("N2", "new", [X, K("mail")], 0, "on");
      typeInto(n2, "x", "P1"); typeInto(n2, "k", "K");
      await rr([n2, n1], 3);
      n1.keyring.delete(SECRETS_MARK_KEY_SLOT);
      n1.calendarHidden = hidden;
      await rr([n1], 1);
      n1.calendarHidden = false;
      typeInto(n2, "x", "P2");
      await rr([n2], 1);
      await rr([n1], 1);
      await rr([n2, n1], 4);
      expect([docAt(X, "a"), slotOf(n1, "x"), slotOf(n2, "x")]).toEqual(["val(P2) r2 N2", "P2", "P2"]);
    });
  }
});

describe("one case for each rule of the first round after an update a mutation survived (fifth review round)", () => {
  it("a calendar account the profile took away on 0.9.0 while the list is not whole at the update: compared once it is whole", async () => {
    remote = null; clock = 0;
    const C: Row = { id: "c", user: "cora", at: "a" };
    const t = device("T", "new", [C, K("mail")], 0, "on");
    const v = device("V", "v090", [C, K("mail")], 0, "on");
    const n = device("N", "new", [C, K("mail")], 0, "on");
    typeInto(t, "c", "C1"); typeInto(t, "k", "K");
    await rr([t, v, n], 3);
    // T removes it and is not seen again; the profile takes it from V (on 0.9.0) and N.
    await removeOnPurpose(t, "c");
    await leftByProfile(v, "c");
    await leftByProfile(n, "c");
    v.kind = "new";
    v.calendarHidden = true;
    await rr([v, n], 2);
    expect(docAt(C, "a"), "the calendar list may not be whole: nothing yet").toContain("val(C1)");
    v.calendarHidden = false;
    await rr([v, n], 3);
    expect(docAt(C, "a"), "what 0.9.0 would have written").toMatch(/^TOMB .* V$/);
  });

  it("an account listed with no password (signed out on 0.9.0) is no removal", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora@example.test", kind: "mail", at: "a" };
    const v = device("V", "v090", [X, K("mail")], 0, "on");
    const n = device("N", "new", [X, K("mail")], 0, "on");
    typeInto(n, "x", "P1"); typeInto(n, "k", "K");
    await rr([n, v], 3);
    v.slots.set("x", { signedOut: true });
    await rr([v], 1);
    v.kind = "new";
    await rr([v, n], 4);
    expect([docAt(X, "a"), slotOf(n, "x"), slotOf(v, "x")]).toEqual(["val(P1) r1 N", "P1", "SIGNED-OUT"]);
  });

  it("an account the profile takes away in the first round after the update is the profile's, not a conclusion from lists: no tombstone by this device", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora@example.test", kind: "mail", at: "a" };
    const t = device("T", "new", [X, K("mail")], 0, "on");
    const v = device("V", "v090", [X, K("mail")], 0, "on");
    typeInto(t, "x", "P1"); typeInto(t, "k", "K");
    await rr([t, v], 3);
    v.kind = "new";
    await leftByProfile(v, "x");
    await rr([v], 3);
    expect(docAt(X, "a"), "the remover writes it; the profile here writes none").toBe("val(P1) r1 T");
  });

  it("a tombstone known on 0.9.0 goes out again as it is: the first round after the update writes none above it", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora@example.test", kind: "mail", at: "a" };
    const t = device("T", "new", [X, K("mail")], 0, "on");
    const v = device("V", "v090", [X, K("mail")], 0, "on");
    typeInto(t, "x", "P1"); typeInto(t, "k", "K");
    await rr([t, v], 3);
    await removeOnPurpose(t, "x");
    await rr([t], 1);
    expect(docAt(X, "a")).toBe("TOMB r2 T");
    await leftByProfile(v, "x");
    await rr([v], 2);
    v.kind = "new";
    await rr([v, t], 3);
    expect(docAt(X, "a")).toMatch(/^TOMB r2 /);
  });
});

describe("one case for each rule a mutation of the port survived (fourth review round)", () => {
  it("the first round after an update waits while every list comes back empty though accounts were known; nothing is inferred for an account still here", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora@example.test", kind: "mail", at: "a" };
    const v = device("V", "v090", [X, K("mail")], 0, "on");
    const n = device("N", "new", [X, K("mail")], 0, "on");
    typeInto(v, "x", "P1"); typeInto(v, "k", "K");
    await rr([v, n], 3);
    v.kind = "new";
    v.listsEmpty = true;
    await rr([v, n], 2);
    v.listsEmpty = false;
    await rr([v, n], 3);
    expect([docAt(X, "a"), slotOf(n, "x")], "no tombstone for accounts only missing from an empty list").toEqual(["val(P1) r1 V", "P1"]);
  });

  it("a removal the profile notes after \"Remove account\" noted it stays an act: the tombstone goes over a password this device only received", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora@example.test", at: "a" };
    const d1 = device("D1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(d2, "x", "P1"); typeInto(d2, "k", "K");
    await rr([d2, d1], 3);
    d2.profile = "off";
    // A profile import that read the row before D1 took it notes the same account as left with the profile, after the act.
    await retireSecret(retiredHost(d1), newBinding(X), async () => removedByProfile(d1, "x"), nowOf(d1)());
    await noteSecretLeftWithProfile(retiredHost(d1), newBinding(X));
    await secretsRound(d1);
    expect(docAt(X, "a"), "\"Remove account\" writes its tombstone, whatever the profile noted after it").toMatch(/^TOMB .* D1$/);
  });

  it("a removal of the only device that had the account is confirmed by its own next import; an account added again elsewhere later keeps its password", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora@example.test", at: "a" };
    const d1 = device("D1", "new", [X, K()], 0, "on");
    typeInto(d1, "x", "P1"); typeInto(d1, "k", "K");
    await rr([d1], 3);
    await removeOnPurpose(d1, "x");
    await rr([d1], 3);
    // Added again on a new device with a new password, above the tombstone.
    const n = device("N", "new", [X, K()], 0, "on");
    typeInto(n, "x", "P2");
    remote = { ...remote!, entries: Object.fromEntries(Object.entries(remote!.entries).filter(([id]) => id !== idOf(K()))) };
    await rr([n, d1], 4);
    expect([docAt(X, "a").startsWith("val(P2)"), slotOf(n, "x")], "a confirmed removal yields to what came after it").toEqual([true, "P2"]);
  });

  it("the tombstone of \"Remove account\" stands above the floor a repair left under the name", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora@example.test", at: "a" };
    const Z: Row = { id: "z", user: "cora@example.test", at: "b" };
    const n1 = device("N1", "new", [X, Z, K()], 0, "on");
    const n2 = device("N2", "new", [X, Z, K()], 0, "on");
    typeInto(n2, "z", "Z1"); typeInto(n2, "k", "K");
    await rr([n2, n1], 2);
    await removeOnPurpose(n2, "z");
    await leftByProfile(n1, "z");
    await rr([n2, n1], 2);
    for (let i = 1; i <= 5; i++) {
      typeInto(n2, "x", `P${i}`);
      await rr([n2, n1], 1);
    }
    n2.profile = "off";
    // On N1: the account moves onto b (a tombstone of revision 2 there), its slot emptied, then removed at once.
    n1.slots.delete("x");
    repairAll([n1], "x", "b");
    await secretsRound(n1);
    await removeOnPurpose(n1, "x");
    await secretsRound(n1);
    expect(docAt(X, "b"), "above revision 5, known under a").toMatch(/^TOMB r6 N1/);
  });
});

describe("the probes of the sixth review round, with the outcome the rules give", () => {
  const addRow = (d: Device, row: Row) => {
    if (!d.rows.some((item) => item.id === row.id)) d.rows.push({ ...row });
  };

  for (const kind of [undefined, "mail" as const]) {
    for (const publisher of ["V", "T"] as const) {
      for (const yPass of ["typedOnV", "none", "typedOnT"] as const) {
        it(`S1b ${kind ?? "calendar"} typed on ${publisher}, the new account ${yPass}: removed on 0.9.0 and connected anew at another server, the app updated before its next round; as 0.9.0 in its next round (rule U3)`, async () => {
          const outcome = async (update: boolean) => {
            remote = null; clock = 0;
            const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
            const Y: Row = { id: "y", user: "cora@example.test", kind, at: "b" };
            const v = device("V", "v090", [X, K(kind)], 0, "on");
            const n = device("N", "new", [X, K(kind)], 0, "on");
            const t = device("T", "new", [X, K(kind)], 0, "on");
            typeInto(publisher === "V" ? v : t, "x", "P1"); typeInto(v, "k", "K");
            await rr([v, n, t], 3);
            await removeOnPurpose(v, "x");
            addRow(v, Y);
            if (yPass === "typedOnV") typeInto(v, "y", "Q1");
            await leftByProfile(n, "x"); await leftByProfile(t, "x");
            addRow(n, Y); addRow(t, Y);
            if (yPass === "typedOnT") typeInto(t, "y", "Q1");
            if (update) v.kind = "new";
            await rr([v, n, t], 8);
            return [docAt(X, "a"), docAt(Y, "b"), ...[v, n, t].map((d) => slotOf(d, "y"))];
          };
          const stayed = await outcome(false);
          expect(stayed[0]).toMatch(/^TOMB r2/);
          expect(await outcome(true)).toEqual(stayed);
        });
      }
    }

    for (const window of ["tombstone read", "a round more"] as const) {
      it(`Rtomb ${kind ?? "calendar"}, ${window}: a device on 0.9.0 repaired the address first, the tombstone of the old name read here; the repair and NEW in one save here keep NEW, as on main (rule R)`, async () => {
        remote = null; clock = 0;
        const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
        const n1 = device("N1", "v090", [X, K(kind)], 0, "off");
        const d2 = device("D2", "new", [X, K(kind)], 0, "off");
        typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
        await rr([n1, d2], 3);
        repairAll([n1], "x", "b");
        await rr([n1], 1);
        for (const pass of ["P2", "P3", "P4"]) {
          typeInto(n1, "x", pass);
          await rr([n1], 1);
        }
        await rr([d2], window === "a round more" ? 2 : 1);
        const recA = d2.meta?.entries[idOf(X)];
        if (window === "tombstone read") expect(recA?.tombstone).toBe(true);
        repairAll([d2], "x", "b");
        typeInto(d2, "x", "NEW");
        await rr([n1, d2], 6);
        expect(slotOf(d2, "x"), "typed here, as main keeps it").toBe("NEW");
      });
    }

    for (const typed of [true, false]) {
      it(`Rloss ${kind ?? "calendar"}, ${typed ? "NEW typed" : "nothing typed"} in the save that repairs: the key of the marks lost, the device offline; ${typed ? "it keeps NEW, as on main" : "the document moved on under the old name, nothing proves it received: kept, as on main"} (rule R, eighth review round)`, async () => {
        remote = null; clock = 0;
        const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
        const n1 = device("N1", "new", [X, K(kind)], 0, "off");
        const d2 = device("D2", "new", [X, K(kind)], 0, "off");
        const n3 = device("N3", "new", [X, K(kind)], 0, "off");
        typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
        await rr([n1, d2, n3], 3);
        d2.keyring.delete(SECRETS_MARK_KEY_SLOT);
        await portOf(d2).exportBundle();
        typeInto(n1, "x", "P2");
        await rr([n1, n3], 2);
        typeInto(n1, "x", "P3");
        await rr([n1, n3], 2);
        repairAll([d2], "x", "b");
        if (typed) typeInto(d2, "x", "NEW");
        await portOf(d2).exportBundle();
        repairAll([n1, n3], "x", "b");
        await rr([n1, n3, d2], 6);
        // The slot as it was when the loss was found is no proof; the document carries P3 under both names.
        expect(slotOf(d2, "x")).toBe(typed ? "NEW" : "P1");
      });
    }
  }

  for (const notWholeRounds of [0, 1, 3]) {
    for (const typedAtRepair of [false, true]) {
      it(`FlakyRepair ${notWholeRounds} round(s) listed but not whole, ${typedAtRepair ? "A2 typed" : "nothing typed"} in the repair the profile brings: the device follows the last password (rule L3)`, async () => {
        remote = null; clock = 0;
        const A: Row = { id: "a", user: "anna", at: "a" };
        const n = device("N", "new", [A, K("mail")], 0, "off");
        const d = device("D", "new", [A, K("mail")], 0, "off");
        typeInto(n, "a", "A1"); typeInto(n, "k", "K");
        await rr([n, d], 3);
        repairAll([n, d], "a", "b");
        if (typedAtRepair) typeInto(n, "a", "A2");
        await rr([n], 1);
        d.calendarUnsure = notWholeRounds > 0;
        for (let i = 0; i < notWholeRounds; i++) await rr([d, n], 1);
        d.calendarUnsure = false;
        await rr([n, d], 4);
        expect(slotOf(d, "a"), "received: it follows").toBe(typedAtRepair ? "A2" : "A1");
        typeInto(n, "a", "A3");
        await rr([n, d], 4);
        expect(slotOf(d, "a")).toBe("A3");
      });
    }
  }

  it("U2flaky: an address repaired on the updated device while its calendar list is listed but not whole in the first round after the update; as on 0.9.0", async () => {
    const outcome = async (mode: "notWhole" | "whole" | "v090") => {
      remote = null; clock = 0;
      const C: Row = { id: "c", user: "cora", at: "a" };
      const v = device("V", "v090", [C, K("mail")], 0, "off");
      const n = device("N", "new", [C, K("mail")], 0, "off");
      typeInto(n, "c", "C1"); typeInto(v, "k", "K");
      await rr([n, v], 3);
      if (mode !== "v090") v.kind = "new";
      repairAll([v], "c", "b");
      v.calendarUnsure = mode === "notWhole";
      await rr([v], 1);
      v.calendarUnsure = false;
      await rr([n, v], 8);
      return [docAt(C, "a"), docAt(C, "b"), slotOf(n, "c"), slotOf(v, "c")];
    };
    const stayed = await outcome("v090");
    expect(await outcome("notWhole")).toEqual(stayed);
    expect(await outcome("whole")).toEqual(stayed);
  });
});

describe("the first round after an update against the next round of 0.9.0, over random pending states (sixth review round, rule U3)", () => {
  it("the document after the first round of this version is the one 0.9.0 writes in its next round: removed, repaired, connected anew, one to three accounts of one user, typed anywhere", async () => {
    const servers: At[] = ["a", "b", "c"];
    const differ: string[] = [];
    let states = 0;
    for (let seed = 1; seed <= 160; seed++) {
      let r = (seed * 2654435761) % 2 ** 31;
      const pick = (n: number) => {
        r = (r * 1103515245 + 12345) % 2 ** 31;
        return Math.floor((r / 2 ** 31) * n);
      };
      remote = null; clock = 0;
      const kind = pick(2) ? ("mail" as const) : undefined;
      const count = 1 + pick(3);
      const rows: Row[] = servers.slice(0, count).map((at, i) => ({ id: `x${i}`, user: "cora@example.test", kind, at }));
      const v = device("V", "v090", [...rows, K(kind)], 0, "off");
      const n = device("N", "new", [...rows, K(kind)], 0, "off");
      typeInto(v, "k", "K");
      for (const row of rows) {
        const who = pick(3);
        if (who === 0) typeInto(v, row.id, `P${row.id}`);
        else if (who === 1) typeInto(n, row.id, `P${row.id}`);
      }
      await rr([v, n], 3);
      // Pending on V, no round between: each account kept, removed, repaired, or removed and connected anew at a free server.
      const free = servers.slice(count);
      const acts: string[] = [];
      for (const row of rows) {
        const act = pick(free.length > 0 ? 4 : 2);
        if (act === 1) await removeOnPurpose(v, row.id);
        if (act === 2) v.rows.find((item) => item.id === row.id)!.at = free.shift();
        if (act === 3) {
          await removeOnPurpose(v, row.id);
          const fresh: Row = { id: `y${row.id}`, user: row.user, kind, at: free.shift() };
          v.rows.push(fresh);
          if (pick(2)) typeInto(v, fresh.id, `Q${row.id}`);
        }
        acts.push(["keep", "remove", "repair", "anew"][act]!);
      }
      const at = { remote: structuredClone(remote), clock, v: structuredClone(v) };
      const documentAfter = async (update: boolean) => {
        remote = structuredClone(at.remote); clock = at.clock;
        const d: Device = structuredClone(at.v);
        if (update) d.kind = "new";
        await round(d);
        return Object.fromEntries(Object.entries(docEntries()).map(([id, entry]) => [id, show(entry)]));
      };
      const stayed = await documentAfter(false);
      const updated = await documentAfter(true);
      states++;
      const rowsApart = [...new Set([...Object.keys(stayed), ...Object.keys(updated)])].filter((id) => stayed[id] !== updated[id]);
      if (rowsApart.length > 0) differ.push(`seed ${seed} ${kind ?? "calendar"} ${acts.join(",")}: ${rowsApart.map((id) => `${id.split("@")[1]}: ${stayed[id] ?? "none"} / ${updated[id] ?? "none"}`).join("; ")}`);
    }
    expect(states).toBe(160);
    expect(differ, "no slot note of this version can prove a repair on a record of 0.9.0: no row departs").toEqual([]);
  });
});

describe("the probes of the seventh review round, with the outcome the rules give", () => {
  for (const kind of [undefined, "mail" as const]) {
    for (const peer of ["new", "v090"] as const) {
      for (const typed of [true, false]) {
        for (const later of ["P2P3", "P2", "none"] as const) {
          it(`RlossGap ${kind ?? "calendar"}, the repairer ${peer}, ${typed ? "NEW typed" : "nothing typed"}, later ${later}: the key of the marks lost and the address repaired before the next round (rule R: received needs proof)`, async () => {
            remote = null; clock = 0;
            const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
            const n1 = device("N1", peer, [X, K(kind)], 0, "off");
            const d2 = device("D2", "new", [X, K(kind)], 0, "off");
            const n3 = device("N3", "new", [X, K(kind)], 0, "off");
            typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
            await rr([n1, d2, n3], 3);
            repairAll([n1, n3], "x", "b");
            await rr([n1, n3], 1);
            if (later !== "none") { typeInto(n1, "x", "P2"); await rr([n1, n3], 2); }
            if (later === "P2P3") { typeInto(n1, "x", "P3"); await rr([n1, n3], 2); }
            d2.keyring.delete(SECRETS_MARK_KEY_SLOT);
            repairAll([d2], "x", "b");
            if (typed) typeInto(d2, "x", "NEW");
            await rr([n1, n3, d2], 8);
            const last = later === "P2P3" ? "P3" : later === "P2" ? "P2" : "P1";
            // A repairer on 0.9.0 left the tombstone of an absence under the old name: the document no longer
            // carries the value there, so nothing proves it received — kept as typed, as main keeps it (named limit).
            const proven = peer === "new";
            expect(slotOf(d2, "x"), typed ? "typed here: kept, as on main" : proven ? "received, proven by the document: it follows" : "no proof left: as on main").toBe(typed ? "NEW" : proven ? last : "P1");
            expect(d2.meta?.entries[idOf(X)]?.held, "the record under the old name is not held for good").toBeUndefined();
          });
        }
      }
    }

    for (const peer of ["new", "v090"] as const) {
      for (const window of ["the tombstone read first", "the repair first"] as const) {
        for (const extra of [0, 1]) {
          it(`StaleAbove ${kind ?? "calendar"}, the repairer ${peer}, ${window}, ${extra} more typed: a password only received never goes out above a newer one (M1)`, async () => {
            remote = null; clock = 0;
            const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
            const n1 = device("N1", peer, [X, K(kind)], 0, "off");
            const d2 = device("D2", "new", [X, K(kind)], 0, "off");
            const n3 = device("N3", "new", [X, K(kind)], 0, "off");
            typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
            await rr([n1, d2, n3], 3);
            repairAll([n1], "x", "b");
            typeInto(n1, "x", "P2");
            await rr([n1], 1);
            let last = "P2";
            for (let i = 0; i < extra; i++) { last = `P2x${i}`; typeInto(n1, "x", last); await rr([n1], 1); }
            if (window === "the tombstone read first") await rr([d2, n3], 1);
            repairAll([d2, n3], "x", "b");
            await rr([n1, d2, n3], 8);
            expect([slotOf(n1, "x"), slotOf(d2, "x"), slotOf(n3, "x"), docAt(X, "b").split(" ")[0]]).toEqual([last, last, last, `val(${last})`]);
          });
        }
      }
    }
  }

  for (const notWholeRounds of [1, 3]) {
    it(`LateCarry, ${notWholeRounds} round(s) listed but not whole: a carry that waits takes nothing the import found under the new name meanwhile (S2)`, async () => {
      remote = null; clock = 0;
      const C: Row = { id: "c", user: "cora@example.test", at: "a" };
      const n = device("N", "new", [C, K("mail")], 0, "off");
      const d = device("D", "new", [C, K("mail")], 0, "off");
      typeInto(n, "k", "K");
      await rr([n, d], 3);
      d.calendarUnsure = true;
      repairAll([n, d], "c", "b");
      typeInto(n, "c", "B1");
      await rr([n], 1);
      for (let i = 0; i < notWholeRounds; i++) await rr([d, n], 1);
      expect(slotOf(d, "c")).toBe("B1");
      d.calendarUnsure = false;
      await rr([n, d], 4);
      typeInto(n, "c", "LAST");
      await rr([n, d], 4);
      expect(slotOf(d, "c"), "received under the new name: it follows").toBe("LAST");
    });
  }

  it("H2: removed and added again with the same address before a round, the slot empty: it stays empty, as on 0.9.0; a newer password from elsewhere reaches it", async () => {
    remote = null; clock = 0;
    const X: Row = { id: "x", user: "cora@example.test", kind: "mail", at: "a" };
    const d = device("D", "new", [X, K("mail")], 0, "off");
    const n = device("N", "new", [X, K("mail")], 0, "off");
    typeInto(n, "x", "P1"); typeInto(n, "k", "K");
    await rr([n, d], 3);
    expect(slotOf(d, "x")).toBe("P1");
    await removeOnPurpose(d, "x");
    d.rows.push({ ...X });
    // The profile brings both to N: the removal, and the account added again.
    await leftByProfile(n, "x");
    n.rows.push({ ...X });
    await rr([d, n], 4);
    expect([slotOf(d, "x"), slotOf(n, "x")], "no removed account gets its password back").toEqual(["empty", "empty"]);
    typeInto(n, "x", "P2");
    await rr([n, d], 4);
    expect(slotOf(d, "x")).toBe("P2");
  });
});

describe("a name with a removal open begins anew; the slot is the identity (eighth review round, S2 and S3)", () => {
  type After = "added again, empty" | "added again, typed" | "another repaired onto it, typed" | "another repaired onto it, received";
  type When = "the same gap" | "the next round not whole" | "over the update from 0.9.0";
  const AFTERS: After[] = ["added again, empty", "added again, typed", "another repaired onto it, typed", "another repaired onto it, received"];
  const WHENS: When[] = ["the same gap", "the next round not whole", "over the update from 0.9.0"];
  for (const kind of [undefined, "mail" as const]) {
    for (const after of AFTERS) {
      for (const when of WHENS) {
        if (when === "the next round not whole" && kind === "mail") continue;
        it(`${kind ?? "calendar"}: X removed on D, then ${after}, ${when}: the removed account's password reaches no slot; every device ends as the rule says, never worse than main`, async () => {
          const outcome = async (onMain: boolean) => {
            remote = null; clock = 0;
            const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
            const Y: Row = { id: "y", user: "cora@example.test", kind, at: "c" };
            const branch = (start: Kind) => (onMain ? "v090" : start);
            const d = device("D", when === "over the update from 0.9.0" ? "v090" : branch("new"), [X, Y, K(kind)], 0, "off");
            const o = device("O", branch("new"), [X, Y, K(kind)], 0, "off");
            const t = device("T", branch("new"), [X, Y, K(kind)], 0, "off");
            typeInto(o, "x", "P1"); typeInto(o, "k", "K");
            if (after === "another repaired onto it, received") typeInto(o, "y", "Q");
            await rr([o, d, t], 3);
            // On D, before its next round: X removed, and then the act.
            await removeOnPurpose(d, "x");
            const slot = after.startsWith("added again") ? "x2" : "y";
            if (after.startsWith("added again")) d.rows.push({ id: "x2", user: X.user, kind, at: "a" });
            else d.rows.find((row) => row.id === "y")!.at = "a";
            if (after === "added again, typed" || after === "another repaired onto it, typed") typeInto(d, slot, "Q");
            // The profile brings both to O and T.
            for (const other of [o, t]) {
              await leftByProfile(other, "x");
              if (after.startsWith("added again")) other.rows.push({ id: "x2", user: X.user, kind, at: "a" });
              else other.rows.find((row) => row.id === "y")!.at = "a";
            }
            if (when === "over the update from 0.9.0" && !onMain) d.kind = "new";
            if (when === "the next round not whole") d.calendarUnsure = true;
            await rr([d], 1);
            d.calendarUnsure = false;
            await rr([d, o, t], 8);
            return [d, o, t].map((dev) => slotOf(dev, slot));
          };
          const expected = after === "added again, empty" ? ["empty", "empty", "empty"] : ["Q", "Q", "Q"];
          const here = await outcome(false);
          const onMainEnds = await outcome(true);
          expect(here, `main ends with ${onMainEnds.join("/")}`).toEqual(expected);
          expect(here.includes("P1"), "no removed account's password comes back").toBe(false);
          // Measured against main, device by device: where main holds the account's own password, so does the branch.
          if (after !== "added again, empty") expect(noWorseThanMain(here, onMainEnds, "Q"), `main ends with ${onMainEnds.join("/")}`).toEqual([]);
        });
      }
    }
  }
});

describe("the probes of the eighth review round, with the outcome the rules give", () => {
  for (const kind of [undefined, "mail" as const]) {
    for (const repairer of ["N1", "D2"] as const) {
      for (const laterTyped of [false, true]) {
        it(`HeldThenRepair ${kind ?? "calendar"}, repaired on ${repairer}${laterTyped ? ", P2 typed later on N1" : ""}: a password typed after a lost key and held as a conflict stays when the address is repaired later (S1)`, async () => {
          remote = null; clock = 0;
          const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
          const n1 = device("N1", "new", [X, K(kind)], 0, "off");
          const d2 = device("D2", "new", [X, K(kind)], 0, "off");
          typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
          await rr([n1, d2], 3);
          d2.keyring.delete(SECRETS_MARK_KEY_SLOT);
          typeInto(d2, "x", "NEW");
          await rr([d2], 1);
          expect(d2.meta?.entries[idOf(X)]?.held, "held as a conflict").toBeDefined();
          repairAll([n1, d2], "x", "b");
          await rr([repairer === "N1" ? n1 : d2, repairer === "N1" ? d2 : n1], 4);
          if (laterTyped) {
            typeInto(n1, "x", "P2");
            await rr([n1, d2], 4);
          }
          expect(slotOf(d2, "x"), "typed here: never replaced from elsewhere").toBe("NEW");
        });
      }
    }

    for (const typed of [false, true]) {
      it(`M1loss ${kind ?? "calendar"}, ${typed ? "NEW typed" : "nothing typed"}: the key lost in the gap, the repair from a device on 0.9.0 with P2 typed there; the waiting export sends nothing, the slot goes out once the import decided`, async () => {
        remote = null; clock = 0;
        const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
        const n1 = device("N1", "v090", [X, K(kind)], 0, "off");
        const d2 = device("D2", "new", [X, K(kind)], 0, "off");
        const n3 = device("N3", "new", [X, K(kind)], 0, "off");
        typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
        await rr([n1, d2, n3], 3);
        repairAll([n1], "x", "b");
        typeInto(n1, "x", "P2");
        await rr([n1], 1);
        repairAll([n3], "x", "b");
        await rr([n3], 2);
        d2.keyring.delete(SECRETS_MARK_KEY_SLOT);
        repairAll([d2], "x", "b");
        if (typed) typeInto(d2, "x", "NEW");
        const waiting = await portOf(d2).exportBundle();
        expect(waiting.entries[idOf({ ...X, at: "b" })], "the waiting export sends nothing for the slot").toBeUndefined();
        await rr([d2, n1, n3], 8);
        if (typed) {
          // Typed: above all D2 knew, so it reaches every device that only received; N1 typed P2 itself and keeps it.
          expect([slotOf(n1, "x"), slotOf(d2, "x"), slotOf(n3, "x")]).toEqual(["P2", "NEW", "NEW"]);
        } else {
          // No proof (the document under the old name holds the tombstone of 0.9.0, under the new one P2):
          // kept as typed, and it goes out as D2's own — as on main (named limit 5).
          expect(slotOf(d2, "x")).toBe("P1");
        }
      });
    }
  }
});

describe("the search of the ninth review round: a new account on an earlier address of a removed one", () => {
  for (const kind of [undefined, "mail" as const]) {
    it(`HeldThenNew ${kind ?? "calendar"}: a conflict held under a name, the account repaired away and removed, a new empty account under that name; nothing seen there and not taken reaches it, a newer password does`, async () => {
      remote = null; clock = 0;
      const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
      const Y: Row = { id: "y", user: "cora@example.test", kind, at: "a" };
      const n1 = device("N1", "new", [X, K(kind)], 0, "on");
      const d2 = device("D2", "new", [X, K(kind)], 0, "on");
      typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
      typeInto(d2, "x", "P2");
      await rr([n1, d2], 3);
      expect(n1.meta?.entries[idOf(X)]?.heldRev, "N1 saw P2 and did not take it").toBe(1);
      // On N1, before its next round: repaired away, removed there, and a new account under the old name, its slot empty.
      repairAll([n1], "x", "b");
      await removeOnPurpose(n1, "x");
      n1.rows.push({ ...Y });
      await leftByProfile(d2, "x");
      d2.rows.push({ ...Y });
      await rr([n1, d2], 4);
      expect([slotOf(n1, "y"), slotOf(d2, "y")], "the removed account's password reaches no new account").toEqual(["empty", "empty"]);
      typeInto(d2, "y", "Y2");
      await rr([d2, n1], 4);
      expect(slotOf(n1, "y"), "a password typed later for the new account reaches it").toBe("Y2");
    });
  }
});

describe("a finding of the ninth review round, with today's outcome: the name taken again while a device lags on the profile", () => {
  for (const kind of [undefined, "mail" as const]) {
    it(`LagRepublishNewName ${kind ?? "calendar"}: a device that still lists the removed account publishes its password above the tombstone; the new account under that name takes it elsewhere`, async () => {
      remote = null; clock = 0;
      const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
      const Y: Row = { id: "y", user: "cora@example.test", kind, at: "a" };
      const n1 = device("N1", "new", [X, K(kind)], 0, "on");
      const d2 = device("D2", "new", [X, K(kind)], 0, "on");
      const d3 = device("D3", "new", [X, K(kind)], 0, "on");
      typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
      await rr([n1, d2, d3], 3);
      // N1 removes X and adds an account of that user at that server, empty, in one gap.
      await removeOnPurpose(n1, "x");
      n1.rows.push({ ...Y });
      await leftByProfile(d2, "x"); d2.rows.push({ ...Y });
      // D3 runs two secrets rounds before its profile brings the change.
      await rr([n1, d2, d3], 2);
      expect(docAt(Y, "a"), "D3 still lists X: the tombstone does not empty its slot, it publishes P1 above it").toBe("val(P1) r3 D3");
      await leftByProfile(d3, "x"); d3.rows.push({ ...Y });
      await rr([n1, d2, d3], 4);
      expect([slotOf(n1, "y"), slotOf(d2, "y"), slotOf(d3, "y")], "today: the removed account's password reaches the new account where its profile came first").toEqual(["P1", "P1", "empty"]);
    });
    for (const typer of ["a new device before its first round", "a device that took part", "a device that took part, its profile lagging too"] as const) {
      it(`LagRepublishNewName ${kind ?? "calendar"}, a password typed later on ${typer}: today's outcome against main's (decided 2026-12-01, a named limit)`, async () => {
        const outcome = async (onMain: boolean) => {
          remote = null; clock = 0;
          const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
          const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
          const Y: Row = { id: "y", user: "cora@example.test", kind, at: "a" };
          const n1 = device("N1", k("new"), [X, K(kind)], 0, "on");
          const d2 = device("D2", k("new"), [X, K(kind)], 0, "on");
          const d3 = device("D3", k("new"), [X, K(kind)], 0, "on");
          typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
          await rr([n1, d2, d3], 3);
          await removeOnPurpose(n1, "x");
          n1.rows.push({ ...Y });
          const fleet = [n1, d2, d3];
          if (typer === "a device that took part, its profile lagging too") {
            // D3 publishes P1 again above the tombstone; D2, its profile not there yet either, types
            // for the account it still lists, then its profile brings the change.
            await rr([n1, d3], 2);
            typeInto(d2, "x", "LATER");
            await rr([d2], 1);
            await leftByProfile(d2, "x"); d2.rows.push({ ...Y });
            await leftByProfile(d3, "x"); d3.rows.push({ ...Y });
            await rr(fleet, 6);
            return { slots: fleet.map((d) => slotOf(d, "y")), doc: docAt(Y, "a").split(" ")[0] };
          }
          await leftByProfile(d2, "x"); d2.rows.push({ ...Y });
          await rr([n1, d2, d3], 2);
          await leftByProfile(d3, "x"); d3.rows.push({ ...Y });
          await rr([n1, d2, d3], 4);
          if (typer === "a device that took part") {
            typeInto(d2, "y", "LATER");
          } else {
            const n4 = device("N4", k("new"), [Y, K(kind)], 0, "on");
            typeInto(n4, "y", "LATER");
            fleet.push(n4);
          }
          await rr(fleet, 6);
          return { slots: fleet.map((d) => slotOf(d, "y")), doc: docAt(Y, "a").split(" ")[0] };
        };
        const here = await outcome(false);
        const onMain = await outcome(true);
        if (typer === "a device that took part, its profile lagging too") {
          // Search seeds 703067 and 703300 (review of the eleventh round, B): typed before the removal
          // reached that device, the password goes out below the one published again and does not arrive.
          expect(here, "today: the new account gets P1 where its profile came first; LATER reaches no one").toEqual({ slots: ["P1", "empty", "empty"], doc: "val(P1)" });
          expect(onMain, "on main, which has no republish there, LATER reaches the others").toEqual({ slots: ["LATER", "empty", "LATER"], doc: "val(LATER)" });
          return;
        }
        if (typer === "a device that took part") {
          expect(here.slots, "typed on a device that took part, it arrives everywhere").toEqual(["LATER", "LATER", "LATER"]);
          expect(onMain.slots).toEqual(["LATER", "LATER", "LATER"]);
        } else {
          expect(here, "today: it stays on the new device alone; the document keeps P1").toEqual({ slots: ["P1", "P1", "empty", "LATER"], doc: "val(P1)" });
          expect(onMain, "on main it reaches every device").toEqual({ slots: ["LATER", "LATER", "LATER", "LATER"], doc: "val(LATER)" });
        }
      });
    }
  }
});

describe("a finding of the ninth review round: an account connected at an earlier address of a removed one", () => {
  for (const kind of [undefined, "mail" as const]) {
    it(`EarlierAddress ${kind ?? "calendar"}: the entry a repair left under the earlier address stays out of the new account there, as on main (twelfth round)`, async () => {
      remote = null; clock = 0;
      const N: Row = { id: "n", user: "dora@example.test", kind, at: "a" };
      const M: Row = { id: "m", user: "dora@example.test", kind, at: "a" };
      const d0 = device("D0", "new", [N, K(kind)], 0, "on");
      const d1 = device("D1", "new", [N, K(kind)], 0, "on");
      typeInto(d0, "k", "K");
      await rr([d0, d1], 3);
      // D0 types P1 for N at A and repairs N to B; D1 was offline meanwhile and gets both with the profile.
      typeInto(d0, "n", "P1");
      await rr([d0], 1);
      repairAll([d0, d1], "n", "b");
      await rr([d0, d1], 3);
      expect(docAt(N, "a"), "the repair leaves the entry under the earlier address").toBe("val(P1) r1 D0");
      await removeOnPurpose(d0, "n");
      d0.rows.push({ ...M });
      await leftByProfile(d1, "n"); d1.rows.push({ ...M });
      await rr([d0, d1], 4);
      expect([slotOf(d0, "m"), slotOf(d1, "m")], "the device that did not remove reads nothing at the earlier address (`absentBelow`)").toEqual(["empty", "empty"]);
    });
    it(`EarlierAddress ${kind ?? "calendar"} on main: the repair leaves an absence tombstone under the earlier address, and the new account there stays empty (decided 2026-12-01, a named limit)`, async () => {
      remote = null; clock = 0;
      const N: Row = { id: "n", user: "dora@example.test", kind, at: "a" };
      const M: Row = { id: "m", user: "dora@example.test", kind, at: "a" };
      const d0 = device("D0", "v090", [N, K(kind)], 0, "on");
      const d1 = device("D1", "v090", [N, K(kind)], 0, "on");
      typeInto(d0, "k", "K");
      await rr([d0, d1], 3);
      typeInto(d0, "n", "P1");
      await rr([d0], 1);
      repairAll([d0, d1], "n", "b");
      await rr([d0, d1], 3);
      await removeOnPurpose(d0, "n");
      d0.rows.push({ ...M });
      await leftByProfile(d1, "n"); d1.rows.push({ ...M });
      await rr([d0, d1], 4);
      expect([slotOf(d0, "m"), slotOf(d1, "m")]).toEqual(["empty", "empty"]);
    });
  }
});

/**
 * Connected anew at an address a repair left elsewhere (twelfth round, class
 * K1): the password that left the address with the repair stays in the
 * document there (rule 2), where `main` has the tombstone of an absence above
 * it. It comes into no slot, and a password typed there later reaches every
 * device it reaches on `main` — except where D1 typed first and D0 later in
 * one gap each: that case is open under rule 4 of the twelfth round and holds
 * today's outcome (see "Connected anew at an address a repair left, two
 * devices type" in `docs/engineering/Secrets_Removal_Rules.md`).
 */
describe("connected anew at an address a repair left (twelfth round, K1): the password that left stays out, a password typed later stays", () => {
  type Typer = "D0" | "D1";
  for (const kind of [undefined, "mail" as const]) {
    for (const order of [["D1", "D0"], ["D0", "D1"]] as Typer[][]) {
      for (const away of [false, true]) {
        it(`${kind ?? "calendar"}: P1 left address A with a repair, M connected anew at A on both devices; ${order[0]} types, then ${order[1]}${away ? " (the second typed before a round)" : ""}`, async () => {
          const run = async (onMain: boolean) => {
            remote = null; clock = 0;
            const N: Row = { id: "n", user: "dora@example.test", kind, at: "a" };
            const M: Row = { id: "m", user: "dora@example.test", kind, at: "a" };
            const port: Kind = onMain ? "v090" : "new";
            const d0 = device("D0", port, [N, K(kind)], 0, "on");
            const d1 = device("D1", port, [N, K(kind)], 0, "on");
            const by = { D0: d0, D1: d1 };
            typeInto(d0, "k", "K");
            await rr([d0, d1], 3);
            typeInto(d0, "n", "P1");
            await rr([d0, d1], 2);
            repairAll([d0, d1], "n", "b");
            await rr([d0, d1], 3);
            await removeOnPurpose(d0, "n");
            d0.rows.push({ ...M });
            await leftByProfile(d1, "n"); d1.rows.push({ ...M });
            await rr([d0, d1], 3);
            typeInto(by[order[0]], "m", "FIRST");
            if (!away) await rr([d0, d1], 2);
            typeInto(by[order[1]], "m", "LATER");
            await rr(away ? [by[order[1]], by[order[0]]] : [d0, d1], 4);
            return [slotOf(d0, "m"), slotOf(d1, "m")];
          };
          const onMain = await run(true);
          const here = await run(false);
          expect(here, "the password that left with the repair is in no slot").not.toContain("P1");
          if (order[0] === "D1" && !away) {
            // Rule 4 of the twelfth round, the decision is open: on `main` D1 follows
            // LATER only where the repair of D0 reached the document first (D1 then
            // read the tombstone of another device under A); this version writes
            // nothing at a repair and cannot tell the two orders apart. Today D1
            // keeps the password it typed first.
            expect(onMain).toEqual(["LATER", "LATER"]);
            expect(here).toEqual(["LATER", "FIRST"]);
            return;
          }
          expect(noWorseThanMain(here, onMain, "LATER")).toEqual([]);
        });
      }
    }
  }
});

/**
 * Both ways of a rule (review 2026-11-30, ninth round, rule 4): the removed
 * account's password comes back nowhere, AND a password typed later elsewhere
 * reaches every device that only received — on an updated device, a new one
 * before its first round, one on 0.9.0, and one whose list was not whole in
 * the round after the profile. Each case runs again on the port of `main` (the
 * port of 0.9.0, unchanged since: `main` is 0.9.0 here) and the branch ends no
 * worse on any device: where `main` ends with the password typed last, so does
 * the branch.
 */

/**
 * A repair onto the name of an account removed in the same gap (twelfth
 * round, class K2): a device that gets both with the profile sends the slot's
 * password under the new name one above what it knew there, as `main` does —
 * not above what it knew under the old name. Above both, a password typed
 * there earlier on that device climbed over the one the remover typed in the
 * save that repaired, which `main` keeps on every device.
 */
describe("a repair onto the name of an account removed in the same gap, an older password on the other device (twelfth round, K2)", () => {
  for (const kind of [undefined, "mail" as const]) {
    for (const otherFirst of [false, true]) {
      for (const skew of [0, -3 * 3600_000]) {
        it(`${kind ?? "calendar"}: D1 typed Y at A twice while D0 was away; D0 removes X at B and repairs Y onto B typing NEWER in that save; ${otherFirst ? "D1" : "D0"} runs first${skew ? ", D1's clock three hours behind" : ""}`, async () => {
          const run = async (onMain: boolean) => {
            remote = null; clock = 0;
            const X: Row = { id: "x", user: "anna", kind, at: "b" };
            const Y: Row = { id: "y", user: "anna", kind, at: "a" };
            const port: Kind = onMain ? "v090" : "new";
            const d0 = device("D0", port, [X, Y, K(kind)], 0, "on");
            const d1 = device("D1", port, [X, Y, K(kind)], skew, "on");
            typeInto(d0, "x", "PX"); typeInto(d0, "y", "Y0"); typeInto(d0, "k", "K");
            await rr([d0, d1], 3);
            typeInto(d1, "y", "OLD1");
            await rr([d1], 2);
            typeInto(d1, "y", "OLDER");
            await rr([d1], 2);
            await removeOnPurpose(d0, "x");
            d0.rows.find((row) => row.id === "y")!.at = "b";
            typeInto(d0, "y", "NEWER");
            await leftByProfile(d1, "x");
            d1.rows.find((row) => row.id === "y")!.at = "b";
            await rr(otherFirst ? [d1, d0] : [d0, d1], 6);
            return [slotOf(d0, "y"), slotOf(d1, "y")];
          };
          const onMain = await run(true);
          const here = await run(false);
          expect(noWorseThanMain(here, onMain, "NEWER")).toEqual([]);
        });
      }
    }
  }
});

/**
 * A device on 0.8.7 after a repair (twelfth round, class K4): it writes the
 * password its slot still holds under the old spelling of the new name. A
 * slot whose mark of having received only a repair carried counts that entry
 * as received only where `main` would: on `main` the slot was written anew
 * under the new name, typed there, and an older password under the old
 * spelling does not replace it.
 */
describe("a device on 0.8.7 sends an older password under the old spelling of a repaired name (twelfth round, K4)", () => {
  for (const kind of [undefined, "mail" as const]) {
    for (const repairer of ["D0", "D1"] as const) {
      for (const oldKnewA of [true, false]) {
      it(`${kind ?? "calendar"}: NEWER typed on D0 while the device on 0.8.7 was away; ${repairer} repairs N to B; the device on 0.8.7 comes back with its older password${oldKnewA ? "" : " (it had the account at B only)"}`, async () => {
        const run = async (onMain: boolean) => {
          remote = null; clock = 0;
          const N: Row = { id: "n", user: "dora", kind, at: "a" };
          const port: Kind = onMain ? "v090" : "new";
          const d0 = device("D0", port, [N, K(kind)], 0, "on");
          const d1 = device("D1", port, [N, K(kind)], 0, "on");
          const old = device("O", "v087", [oldKnewA ? N : { ...N, at: "b" }, K(kind)], 0, "on");
          typeInto(d0, "n", "P0"); typeInto(d0, "k", "K");
          if (!oldKnewA) typeInto(old, "n", "P0");
          await rr(oldKnewA ? [d0, d1, old] : [d0, d1], 3);
          typeInto(d0, "n", "NEWER");
          await rr([d0, d1], 3);
          repairAll([d0, d1, old], "n", "b");
          const first = repairer === "D0" ? [d0, d1] : [d1, d0];
          await rr(first, 3);
          await rr([old], 1);
          await rr([...first, old], 6);
          return [slotOf(d0, "n"), slotOf(d1, "n")];
        };
        const onMain = await run(true);
        const here = await run(false);
        expect(noWorseThanMain(here, onMain, "NEWER")).toEqual([]);
      });
      }
    }
  }
});

/**
 * A device on 0.8.7 empties a slot under a tombstone of the old spelling, and
 * the password comes back with the update (twelfth round, search seed 302641:
 * a finding of the search tool, not of this version). A password typed on a
 * device on 0.8.7 reaches another one there and an updated device, which keeps
 * it under the new spelling as well. A third device on 0.8.7 repairs the
 * account away from A and writes the tombstone of an absence under the old
 * spelling of A; the device on 0.8.7 that still has the account at A empties
 * its slot under it (0.8.7 removes what it received). Updated, it reads the
 * password under the new spelling of A, where the updated device kept it: this
 * version writes no tombstone there at a repair. On `main` the updated device
 * wrote one there too, and the slot stays empty.
 */
describe("a slot a device on 0.8.7 emptied under a tombstone of the old spelling (twelfth round, seed 302641)", () => {
  for (const kind of [undefined, "mail" as const]) {
    it(`${kind ?? "calendar"}: TYPED on a device on 0.8.7 at A reaches another one; a third one on 0.8.7 repairs the account to B; the second empties its slot, and updated, holds TYPED again`, async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const B: Row = { id: "b", user: "Bert", kind, at: "a" };
        const d0 = device("D0", onMain ? "v090" : "new", [B, K(kind)], 0, "on");
        const typist = device("W", "v087", [B, K(kind)], 0, "on");
        const old = device("O", "v087", [B, K(kind)], 0, "off");
        const repairer = device("V", "v087", [B, K(kind)], 0, "on");
        typeInto(d0, "k", "K");
        typeInto(typist, "b", "TYPED");
        await rr([typist, d0, old, repairer], 4);
        const before = slotOf(old, "b");
        repairAll([d0, typist, repairer], "b", "b");
        await rr([repairer, d0, typist], 3);
        await rr([old], 2);
        const mid = slotOf(old, "b");
        old.kind = onMain ? "v090" : "new";
        await rr([old, d0, typist, repairer], 4);
        return { before, mid, end: slotOf(old, "b") };
      };
      const onMain = await run(true);
      const here = await run(false);
      expect(here.before, "the password reached the device on 0.8.7").toBe("TYPED");
      expect(here.mid, "the device on 0.8.7 empties its slot under the tombstone").toBe("empty");
      expect(here.end, "updated, it reads the password under the new spelling").toBe("TYPED");
      expect(onMain.end, "on main the updated device wrote a tombstone there too").toBe("empty");
    });
  }
});

describe("received belongs to the slot (ninth review round, S1 and rule 1): a repair onto a name with a removal open keeps the slot following", () => {
  type Later = "the remover" | "a device that received" | "a new device before its first round" | "a device on 0.9.0";
  const LATERS: Later[] = ["the remover", "a device that received", "a new device before its first round", "a device on 0.9.0"];
  for (const kind of [undefined, "mail" as const]) {
    for (const between of [false, true]) {
      for (const notWhole of kind === "mail" ? [false] : [false, true]) {
        for (const later of LATERS) {
          it(`${kind ?? "calendar"}: X removed and Y of that user repaired onto its server${between ? ", a round between" : " in one gap"}${notWhole ? ", D2's list not whole after the profile" : ""}; NEWER typed later on ${later}: P1 comes back nowhere, NEWER reaches every device that only received`, async () => {
            const outcome = async (onMain: boolean) => {
              remote = null; clock = 0;
              const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
              const Y: Row = { id: "y", user: "cora@example.test", kind, at: "c" };
              const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
              const n1 = device("N1", k("new"), [X, Y, K(kind)], 0, "on");
              const d2 = device("D2", k("new"), [X, Y, K(kind)], 0, "on");
              const d3 = device("D3", k("new"), [X, Y, K(kind)], 0, "on");
              const v = device("V", "v090", [X, Y, K(kind)], 0, "on");
              const fleet = later === "a device on 0.9.0" ? [n1, d2, d3, v] : [n1, d2, d3];
              typeInto(n1, "x", "P1"); typeInto(n1, "y", "Q"); typeInto(n1, "k", "K");
              await rr(fleet, 3);
              await removeOnPurpose(n1, "x");
              if (between) await rr([n1], 1);
              n1.rows.find((row) => row.id === "y")!.at = "a";
              await rr([n1], 1);
              for (const other of fleet.slice(1)) {
                await leftByProfile(other, "x");
                other.rows.find((row) => row.id === "y")!.at = "a";
              }
              if (notWhole) d2.calendarUnsure = true;
              await rr([d2], 1);
              d2.calendarUnsure = false;
              await rr(fleet, 6);
              const mid = fleet.map((dev) => slotOf(dev, "y"));
              let all = fleet;
              if (later === "the remover") typeInto(n1, "y", "NEWER");
              if (later === "a device that received") typeInto(d3, "y", "NEWER");
              if (later === "a device on 0.9.0") typeInto(v, "y", "NEWER");
              if (later === "a new device before its first round") {
                const f = device("F", k("new"), [{ ...Y, at: "a" }, K(kind)], 0, "on");
                typeInto(f, "y", "NEWER");
                all = [...fleet, f];
              }
              await rr(all, 8);
              return { mid, end: all.map((dev) => slotOf(dev, "y")) };
            };
            const here = await outcome(false);
            const onMain = await outcome(true);
            expect(here.mid.every((slot) => slot === "Q"), `before NEWER every device holds Y's own password (main: ${onMain.mid.join("/")})`).toBe(true);
            expect([...here.mid, ...here.end].includes("P1"), "the removed account's password comes back nowhere").toBe(false);
            expect(noWorseThanMain(here.end, onMain.end, "NEWER"), `main ends ${onMain.end.join("/")}`).toEqual([]);
            if (later !== "a new device before its first round") {
              // N1 typed Q itself: a password typed here is never replaced from elsewhere (as since 0.8.7).
              const received = here.end.slice(1);
              expect(received.every((slot) => slot === "NEWER"), `every device that only received follows NEWER (main: ${onMain.end.join("/")})`).toBe(true);
              if (later === "the remover") expect(here.end[0]).toBe("NEWER");
            }
          });
        }
      }
    }
  }

  for (const held of [false, true]) {
    it(`calendar: X removed and added again${held ? " with a conflict held on D2" : ""} with NEW typed; D2's list not whole in the round after the profile; NEWER typed later on N1 reaches D2 (S1, cases B and C)`, async () => {
      const outcome = async (onMain: boolean) => {
        remote = null; clock = 0;
        const X: Row = { id: "x", user: "cora@example.test", at: "a" };
        const X2: Row = { id: "x2", user: "cora@example.test", at: "a" };
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const n1 = device("N1", k("new"), [X, K()], 0, "on");
        const d2 = device("D2", k("new"), [X, K()], 0, "on");
        const d3 = device("D3", k("new"), [X, K()], 0, "on");
        const fleet = [n1, d2, d3];
        typeInto(n1, "k", "K");
        if (held) { typeInto(d2, "x", "P2"); await rr([d2], 1); }
        typeInto(n1, "x", "P1");
        await rr(fleet, 3);
        await removeOnPurpose(n1, "x");
        n1.rows.push({ ...X2 });
        typeInto(n1, "x2", "NEW");
        await rr([n1], 1);
        for (const other of [d2, d3]) { await leftByProfile(other, "x"); other.rows.push({ ...X2 }); }
        d2.calendarUnsure = true;
        await rr([d2], 1);
        d2.calendarUnsure = false;
        await rr(fleet, 6);
        typeInto(n1, "x2", "NEWER");
        await rr(fleet, 8);
        return fleet.map((dev) => slotOf(dev, "x2"));
      };
      const here = await outcome(false);
      const onMain = await outcome(true);
      expect(here, `main ends ${onMain.join("/")}`).toEqual(["NEWER", "NEWER", "NEWER"]);
    });
  }
});

describe("seen is an entry, not a revision (ninth review round, S2 and rule 2)", () => {
  type Then = "nothing" | "a new device before its first round" | "a new device on 0.9.0 before its first round" | "a device that knew the name";
  const THENS: Then[] = ["nothing", "a new device before its first round", "a new device on 0.9.0 before its first round", "a device that knew the name"];
  for (const kind of [undefined, "mail" as const]) {
    for (const tie of ["D2 wins the tie", "N1 wins the tie"] as const) {
      for (const then of THENS) {
        it(`HeldThenNew ${kind ?? "calendar"}, ${tie}; then ${then} types Y3: the held entry reaches no new account, Y3 reaches every device`, async () => {
          const outcome = async (onMain: boolean) => {
            remote = null; clock = 0;
            const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
            const Y: Row = { id: "y", user: "cora@example.test", kind, at: "a" };
            const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
            const n1 = device("N1", k("new"), [X, K(kind)], 0, "on");
            const d2 = device("D2", k("new"), [X, K(kind)], 0, "on");
            typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
            typeInto(d2, "x", "P2");
            await rr(tie === "D2 wins the tie" ? [n1, d2] : [d2, n1], 1);
            await rr([n1, d2], 2);
            // On N1, before its next round: repaired away, removed there, and a new empty account under the old name.
            repairAll([n1], "x", "b");
            await removeOnPurpose(n1, "x");
            n1.rows.push({ ...Y });
            await leftByProfile(d2, "x");
            d2.rows.push({ ...Y });
            await rr([n1, d2], 4);
            const mid = [slotOf(n1, "y"), slotOf(d2, "y")];
            let all = [n1, d2];
            if (then === "a device that knew the name") typeInto(d2, "y", "Y3");
            if (then.startsWith("a new device")) {
              const f = device("F", then.includes("0.9.0") ? "v090" : k("new"), [Y, K(kind)], 0, "on");
              typeInto(f, "y", "Y3");
              all = [n1, d2, f];
            }
            await rr(all, 6);
            return { mid, end: all.map((dev) => slotOf(dev, "y")) };
          };
          const here = await outcome(false);
          const onMain = await outcome(true);
          expect(here.mid, `the held entry reaches no new account (main: ${onMain.mid.join("/")})`).toEqual(["empty", "empty"]);
          if (then === "nothing") return;
          expect(here.end.every((slot) => slot === "Y3"), `Y3 reaches every device (main: ${onMain.end.join("/")})`).toBe(true);
          expect(noWorseThanMain(here.end, onMain.end, "Y3")).toEqual([]);
        });
      }
    }
  }
});

describe("a removal whose account did not go writes no tombstone (ninth review round, M1 and rule 3)", () => {
  for (const kind of [undefined, "mail" as const]) {
    for (const slot of ["P1", "empty"] as const) {
      it(`${kind ?? "calendar"}, slot ${slot}: a crash after the note and before the account went — still listed, the note goes without a tombstone; the password stays in the document`, async () => {
        remote = null; clock = 0;
        const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
        const n1 = device("N1", "new", [X, K(kind)], 0, "on");
        const d2 = device("D2", "new", [X, K(kind)], 0, "on");
        typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
        await rr([n1, d2], 3);
        if (slot === "empty") n1.slots.delete("x");
        // The note as `retireSecret` writes it before it runs `remove`, and a crash before `remove` ran.
        n1.retired = { ...(n1.retired ?? {}), [idOf(X)]: { ...newBinding(X), removedAt: new Date(BASE).toISOString(), pending: true } };
        await rr([n1, d2], 4);
        expect(docAt(X, "a"), "no tombstone for an account still here").toBe("val(P1) r1 N1");
        expect(n1.retired?.[idOf(X)], "the note is gone").toBeUndefined();
        expect(slotOf(d2, "x")).toBe("P1");
        if (slot === "empty") expect(slotOf(n1, "x"), "the document's password comes back into the emptied slot, as on main").toBe("P1");
      });
    }
    it(`${kind ?? "calendar"}: a crash after the account went and before the note was cleared — the removal took place, and its tombstone goes out`, async () => {
      remote = null; clock = 0;
      const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
      const n1 = device("N1", "new", [X, K(kind)], 0, "on");
      const d2 = device("D2", "new", [X, K(kind)], 0, "on");
      typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
      await rr([n1, d2], 3);
      n1.retired = { ...(n1.retired ?? {}), [idOf(X)]: { ...newBinding(X), removedAt: new Date(BASE).toISOString(), pending: true } };
      removedByProfile(n1, "x");
      await rr([n1], 1);
      expect(docAt(X, "a")).toBe("TOMB r2 N1");
      expect(n1.retired?.[idOf(X)], "the note is done").toBeUndefined();
    });
    it(`${kind ?? "calendar"}: a removal whose \`remove\` fails takes its note back and leaves the record as it was`, async () => {
      remote = null; clock = 0;
      const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
      const n1 = device("N1", "new", [X, K(kind)], 0, "on");
      typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
      await rr([n1], 2);
      await expect(retireSecret(retiredHost(n1), newBinding(X), () => Promise.reject(new Error("store refused")), nowOf(n1)())).rejects.toThrow("store refused");
      expect(Object.keys(n1.retired ?? {}), "no note is left").toEqual([]);
      await rr([n1], 2);
      expect(docAt(X, "a")).toBe("val(P1) r1 N1");
    });
  }
});

describe("one case for each rule a mutation of the port survived (ninth review round, rule 4)", () => {
  const X: Row = { id: "x", user: "cora@example.test", at: "a" };
  const Y: Row = { id: "y", user: "cora@example.test", at: "a" };
  /** N1 typed P1, D2 typed P2 and won the tie: N1 holds the conflict (it saw P2 and did not take it). */
  const heldOnN1 = async () => {
    remote = null; clock = 0;
    const n1 = device("N1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
    typeInto(d2, "x", "P2");
    await rr([n1, d2], 3);
    expect(n1.meta?.entries[idOf(X)]?.heldSeen, "N1 saw P2 and did not take it").toMatchObject({ entryRev: 1, deviceId: "D2" });
    return { n1, d2 };
  };

  it("a slot that held a conflict and was emptied outside the port (its keychain entry deleted) takes the document's password, as on main: only a slot new to its name keeps out what it saw", async () => {
    const { n1, d2 } = await heldOnN1();
    n1.slots.delete("x");
    await rr([n1, d2], 3);
    expect(slotOf(n1, "x")).toBe("P2");
  });

  it("a device moved without its keychain (the key of its marks lost, every slot empty) takes the document's password, also where it held a conflict, as on main", async () => {
    const { n1, d2 } = await heldOnN1();
    n1.keyring.delete(SECRETS_MARK_KEY_SLOT);
    n1.slots.clear();
    await rr([n1, d2], 3);
    expect([slotOf(n1, "x"), slotOf(n1, "k")]).toEqual(["P2", "K"]);
  });

  it("what a device saw and did not take is the newest such entry, of the same revision too: a third password at that revision, seen later, reaches no new account either", async () => {
    remote = null; clock = 0;
    const n1 = device("N1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    const d3 = device("D3", "new", [X, K()], 0, "on");
    typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
    typeInto(d2, "x", "P2");
    typeInto(d3, "x", "P3");
    await rr([n1, d2, n1, d3, n1], 1);
    expect(n1.meta?.entries[idOf(X)]?.heldSeen, "N1 saw P2, then P3 of the same revision").toMatchObject({ entryRev: 1, deviceId: "D3" });
    repairAll([n1], "x", "b");
    await removeOnPurpose(n1, "x");
    n1.rows.push({ ...Y });
    await rr([n1], 3);
    expect(slotOf(n1, "y"), "neither held password reaches the new account").toBe("empty");
  });

  it("a slot signed out here saw what it did not take: after the account is repaired away and removed, a new empty account under the name takes none of it", async () => {
    remote = null; clock = 0;
    const n1 = device("N1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
    await rr([n1, d2], 2);
    n1.slots.set("x", { signedOut: true });
    await rr([n1], 1);
    typeInto(d2, "x", "P2");
    await rr([d2, n1], 2);
    expect(n1.meta?.entries[idOf(X)]?.heldSeen, "N1 saw P2 while signed out").toMatchObject({ entryRev: 2, deviceId: "D2" });
    repairAll([n1], "x", "b");
    await removeOnPurpose(n1, "x");
    n1.rows.push({ ...Y });
    await rr([n1], 3);
    expect(slotOf(n1, "y")).toBe("empty");
  });
});

describe("one case for each rule a mutation of the port survived (ninth review round, rule 4, continued)", () => {
  const X: Row = { id: "x", user: "cora@example.test", at: "a" };
  const X2: Row = { id: "x2", user: "cora@example.test", at: "a" };
  const Y: Row = { id: "y", user: "cora@example.test", at: "a" };

  it("a password typed for an account added again under the name of one this device only received follows one typed later elsewhere, as on main: the account listed with a password keeps the mark (`beginRemovedNames`, tenth review round, H2)", async () => {
    remote = null; clock = 0;
    const d = device("D", "new", [X, K()], 0, "on");
    const o = device("O", "new", [X, K()], 0, "on");
    typeInto(o, "x", "P1"); typeInto(o, "k", "K");
    await rr([o, d], 3);
    expect(d.meta?.imported[idOf(X)], "D received P1").toBe(true);
    await removeOnPurpose(d, "x");
    d.rows.push({ ...X2 });
    typeInto(d, "x2", "Q");
    await leftByProfile(o, "x"); o.rows.push({ ...X2 });
    await rr([d, o], 3);
    typeInto(o, "x2", "Q2");
    await rr([o, d], 4);
    expect([slotOf(d, "x2"), slotOf(o, "x2")], "Q2, typed later on O, reaches D (main: Q2 on both)").toEqual(["Q2", "Q2"]);
  });

  it("a note a crash left pending takes nothing from the account still here: it keeps following a change made elsewhere", async () => {
    remote = null; clock = 0;
    const n1 = device("N1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
    await rr([n1, d2], 3);
    d2.retired = { ...(d2.retired ?? {}), [idOf(X)]: { ...newBinding(X), removedAt: new Date(BASE).toISOString(), pending: true } };
    d2.calendarUnsure = true;
    await rr([d2], 1);
    d2.calendarUnsure = false;
    typeInto(n1, "x", "P2");
    await rr([n1, d2], 4);
    expect(slotOf(d2, "x")).toBe("P2");
  });

  it("a note a crash left pending changes nothing either for a password typed over a received one: a repair carries it as typed", async () => {
    remote = null; clock = 0;
    const n1 = device("N1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
    await rr([n1, d2], 3);
    d2.retired = { ...(d2.retired ?? {}), [idOf(X)]: { ...newBinding(X), removedAt: new Date(BASE).toISOString(), pending: true } };
    typeInto(d2, "x", "Q");
    await rr([d2, n1], 2);
    repairAll([n1, d2], "x", "b");
    await rr([n1, d2], 3);
    typeInto(n1, "x", "P5");
    await rr([n1, d2], 4);
    expect(slotOf(d2, "x"), "typed over a received password: a repair carries it as typed").toBe("Q");
  });

  it("\"Remove account\" marks its note pending while the account goes, and done once it is gone", async () => {
    remote = null; clock = 0;
    const n1 = device("N1", "new", [X, K()], 0, "on");
    typeInto(n1, "x", "P1");
    await rr([n1], 1);
    let during: unknown = null;
    await retireSecret(retiredHost(n1), newBinding(X), async () => {
      during = structuredClone(n1.retired?.[idOf(X)]);
      n1.rows = n1.rows.filter((row) => row.id !== "x");
      n1.slots.delete("x");
    }, nowOf(n1)());
    expect(during, "pending while the account goes").toMatchObject({ pending: true });
    expect(n1.retired?.[idOf(X)]?.pending, "done once it is gone").toBeUndefined();
  });

  it("a received password repaired onto a name with a removal open goes out as received: after the next repair it still follows a change made elsewhere", async () => {
    remote = null; clock = 0;
    const X0: Row = { id: "x", user: "cora@example.test", at: "a" };
    const Y0: Row = { id: "y", user: "cora@example.test", at: "c" };
    const n1 = device("N1", "new", [X0, Y0, K()], 0, "on");
    const d2 = device("D2", "new", [X0, Y0, K()], 0, "on");
    typeInto(n1, "x", "P1"); typeInto(n1, "y", "Q"); typeInto(n1, "k", "K");
    await rr([n1, d2], 3);
    await removeOnPurpose(n1, "x");
    n1.rows.find((row) => row.id === "y")!.at = "a";
    await rr([n1], 1);
    await leftByProfile(d2, "x");
    d2.rows.find((row) => row.id === "y")!.at = "a";
    await rr([d2, n1], 4);
    repairAll([n1, d2], "y", "b");
    await rr([n1, d2], 3);
    typeInto(n1, "y", "NEWER");
    await rr([n1, d2], 4);
    expect(slotOf(d2, "y")).toBe("NEWER");
  });

  it("HeldThenNew with the key of the holder lost before the removal: what it saw stays out of the new account (a new slot drops the marks of the loss)", async () => {
    remote = null; clock = 0;
    const n1 = device("N1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
    typeInto(d2, "x", "P2");
    await rr([n1, d2], 3);
    n1.keyring.delete(SECRETS_MARK_KEY_SLOT);
    repairAll([n1], "x", "b");
    await removeOnPurpose(n1, "x");
    n1.rows.push({ ...Y });
    await leftByProfile(d2, "x"); d2.rows.push({ ...Y });
    await rr([n1, d2], 4);
    expect([slotOf(n1, "y"), slotOf(d2, "y")]).toEqual(["empty", "empty"]);
  });

  it("a device updated from 0.9.0 that lost its keychain on the way gets the password of the version it knew: a record of a version without notes keeps the marks of the loss", async () => {
    remote = null; clock = 0;
    const o = device("O", "new", [X, K()], 0, "on");
    const v = device("V", "v090", [X, K()], 0, "on");
    typeInto(o, "x", "P1"); typeInto(o, "k", "K");
    await rr([o, v], 3);
    expect(slotOf(v, "x")).toBe("P1");
    v.keyring.delete(SECRETS_MARK_KEY_SLOT);
    v.slots.clear();
    v.kind = "new";
    await rr([v, o], 3);
    expect([slotOf(v, "x"), slotOf(v, "k")]).toEqual(["P1", "K"]);
  });

  it("HeldThenNew with the holder's list not whole in the round after the profile: a slot is noted new only on a whole list, so the holder does as main there; a password typed later reaches it", async () => {
    const outcome = async (onMain: boolean, later: boolean) => {
      remote = null; clock = 0;
      const k = (start: Kind): Kind => (onMain ? "v090" : start);
      const n1 = device("N1", k("new"), [X, K()], 0, "on");
      const d2 = device("D2", k("new"), [X, K()], 0, "on");
      typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
      typeInto(d2, "x", "P2");
      await rr([n1, d2], 3);
      repairAll([n1], "x", "b");
      await removeOnPurpose(n1, "x");
      n1.rows.push({ ...Y });
      await leftByProfile(d2, "x"); d2.rows.push({ ...Y });
      n1.calendarUnsure = true;
      await rr([n1], 1);
      n1.calendarUnsure = false;
      await rr([n1, d2], 4);
      if (later) { typeInto(d2, "y", "Y2"); await rr([d2, n1], 4); }
      return [slotOf(n1, "y"), slotOf(d2, "y")];
    };
    const here = await outcome(false, false);
    expect(here, "named limit: as main").toEqual(await outcome(true, false));
    expect(await outcome(false, true)).toEqual(["Y2", "Y2"]);
  });

  for (const how of ["the same row", "a new row"] as const) {
    it(`removed and added again as ${how}, the list not whole in the next round: a slot is filled again from the document only on a whole list — the removed password reaches it in no round`, async () => {
      remote = null; clock = 0;
      const d = device("D", "new", [X, K()], 0, "on");
      const o = device("O", "new", [X, K()], 0, "on");
      typeInto(o, "x", "P1"); typeInto(o, "k", "K");
      await rr([d, o], 3);
      await removeOnPurpose(d, "x");
      const again: Row = how === "the same row" ? { ...X } : { ...X2 };
      d.rows.push({ ...again });
      await leftByProfile(o, "x"); o.rows.push({ ...again });
      d.calendarUnsure = true;
      await rr([d], 1);
      const during = slotOf(d, again.id);
      d.calendarUnsure = false;
      await rr([d, o], 4);
      expect([during, slotOf(d, again.id), slotOf(o, again.id)]).toEqual(["empty", "empty", "empty"]);
    });
  }
});

describe("the twin is a dimension (tenth review round, S1 and rule 3): a second account under the removed one's name keeps following", () => {
  type Twin = "none" | "on D2 first" | "on all";
  type Arrives = "before the action" | "after the action";
  type Action = "removed" | "repaired away and removed" | "removed, Y repaired onto the name" | "removed and added again" | "removed while another device lost its key";
  type Later = "the remover" | "a device that only received" | "a new device before its first round";
  const ACTIONS: Action[] = ["removed", "repaired away and removed", "removed, Y repaired onto the name", "removed and added again", "removed while another device lost its key"];
  const LATERS: Later[] = ["the remover", "a device that only received", "a new device before its first round"];
  const TWINS: Array<[Twin, Arrives | null]> = [["none", null], ["on D2 first", "before the action"], ["on D2 first", "after the action"], ["on all", "before the action"], ["on all", "after the action"]];
  for (const kind of [undefined, "mail" as const]) {
    for (const [twin, arrives] of TWINS) {
      for (const action of ACTIONS) {
        // With no twin, only an account added or repaired onto the name is there to type for.
        if (twin === "none" && !action.includes("onto") && !action.includes("again")) continue;
        for (const remover of ["N1", "D2"] as const) {
        for (const later of LATERS) {
          it(`${kind ?? "calendar"}: twin ${twin}${arrives ? `, arriving ${arrives}` : ""}; X ${action} on ${remover}${remover === "N1" ? " (typed P1)" : " (only received)"}; LATER typed on ${later}: no device ends worse than main`, async () => {
            const outcome = async (onMain: boolean) => {
              remote = null; clock = 0;
              const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
              const T: Row = { id: "t", user: "cora@example.test", kind, at: "a" };
              const X2: Row = { id: "x2", user: "cora@example.test", kind, at: "a" };
              const Y: Row = { id: "y", user: "cora@example.test", kind, at: "c" };
              const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
              const withY = action.includes("onto");
              const start = withY ? [X, Y, K(kind)] : [X, K(kind)];
              const n1 = device("N1", k("new"), start, 0, "on");
              const d2 = device("D2", k("new"), start, 0, "on");
              const d3 = device("D3", k("new"), start, 0, "on");
              const fleet = [n1, d2, d3];
              typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
              if (withY) typeInto(n1, "y", "Q");
              await rr(fleet, 3);
              const addTwin = (devices: Device[]) => { for (const d of devices) if (!d.rows.some((row) => row.id === "t")) d.rows.push({ ...T }); };
              if (twin === "on D2 first") addTwin([d2]);
              if (twin === "on all" && arrives === "before the action") addTwin(fleet);
              if (twin === "on D2 first" && arrives === "before the action") addTwin([n1, d3]);
              await rr(fleet, 3);
              // The act on the remover, in one gap; the profile brings it to the others.
              const rem = remover === "N1" ? n1 : d2;
              const lost = remover === "N1" ? d2 : n1;
              if (action.includes("lost its key")) lost.keyring.delete(SECRETS_MARK_KEY_SLOT);
              if (action === "repaired away and removed") repairAll([rem], "x", "b");
              await removeOnPurpose(rem, "x");
              if (withY) rem.rows.find((row) => row.id === "y")!.at = "a";
              if (action === "removed and added again") { rem.rows.push({ ...X2 }); typeInto(rem, "x2", "NEW"); }
              await rr([rem], 1);
              for (const other of fleet.filter((d) => d !== rem)) {
                await leftByProfile(other, "x");
                if (withY) other.rows.find((row) => row.id === "y")!.at = "a";
                if (action === "removed and added again") other.rows.push({ ...X2 });
              }
              if (arrives === "after the action") addTwin(twin === "on all" ? fleet : [n1, d3]);
              await rr(fleet, 6);
              const under = ["t", "y", "x2"].filter((id) => rem.rows.some((row) => row.id === id));
              let all = fleet;
              if (later === "the remover") for (const id of under) typeInto(rem, id, "LATER");
              if (later === "a device that only received") for (const id of under) typeInto(d3, id, "LATER");
              if (later === "a new device before its first round") {
                const f = device("F", k("new"), [...rem.rows.filter((row) => under.includes(row.id)).map((row) => ({ ...row })), K(kind)], 0, "on");
                for (const id of under) typeInto(f, id, "LATER");
                all = [...fleet, f];
              }
              await rr(all, 8);
              return all.flatMap((dev) => under.map((id) => `${dev.name}:${id}=${slotOf(dev, id)}`));
            };
            const here = await outcome(false);
            const onMain = await outcome(true);
            const value = (cell: string) => cell.split("=")[1];
            expect(noWorseThanMain(here.map(value), onMain.map(value), "LATER"), `here ${here.join(" ")}; main ${onMain.join(" ")}`).toEqual([]);
          });
        }
        }
      }
    }
  }

  it("the mark of an account removed with no account of its name left holding a password reaches no account repaired onto a new name: a password typed there after a lost key stays (search seed 100655)", async () => {
    remote = null; clock = 0;
    const M: Row = { id: "m", user: "carl@example.test", kind: "mail", at: "a" };
    const M2: Row = { id: "m2", user: "carl@example.test", kind: "mail", at: "a" };
    const d0 = device("D0", "new", [M, K("mail")], 0, "on");
    const d1 = device("D1", "new", [M, K("mail")], 0, "on");
    typeInto(d1, "m", "P1"); typeInto(d1, "k", "K");
    await rr([d1, d0], 3);
    expect(d0.meta?.imported[idOf(M)], "D0 received P1").toBe(true);
    // On D1: removed and added again in one gap; D0's profile brings both, D0 runs first.
    await removeOnPurpose(d1, "m");
    d1.rows.push({ ...M2 });
    typeInto(d1, "m2", "Q1");
    await leftByProfile(d0, "m"); d0.rows.push({ ...M2 });
    await rr([d0], 1);
    // D1 loses its key and repairs the new account to another server, typing Q2; D0's profile brings the repair.
    d1.keyring.delete(SECRETS_MARK_KEY_SLOT);
    repairAll([d1, d0], "m2", "b");
    typeInto(d1, "m2", "Q2");
    await rr([d0], 1);
    // D0 loses its key and types Q3 before D1's next round.
    d0.keyring.delete(SECRETS_MARK_KEY_SLOT);
    typeInto(d0, "m2", "Q3");
    await rr([d1, d0], 6);
    expect(slotOf(d0, "m2"), `typed on D0 after the older Q2 (doc ${docAt(M2, "b")})`).toBe("Q3");
  });
});


describe("one case for each guard a mutation of the tenth review round survived (rule 2)", () => {
  it("a removal decides the mark of its name only on a whole list: a second calendar account under that name, left out of a list that is not whole in the first round after the removal, keeps following", async () => {
    const outcome = async (onMain: boolean) => {
      remote = null; clock = 0;
      const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
      const X: Row = { id: "x", user: "cora@example.test", at: "a" };
      const T: Row = { id: "t", user: "cora@example.test", at: "a" };
      const n1 = device("N1", k("new"), [X, T, K()], 0, "on");
      const d2 = device("D2", k("new"), [X, T, K()], 0, "on");
      const d3 = device("D3", k("new"), [X, T, K()], 0, "on");
      const fleet = [n1, d2, d3];
      typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
      await rr(fleet, 3);
      await removeOnPurpose(n1, "x");
      await rr([n1], 1);
      // D3's first round after the profile brought the removal: the calendar list is not whole yet.
      await leftByProfile(d2, "x");
      await leftByProfile(d3, "x");
      d3.calendarHidden = true;
      await rr([d2, d3], 1);
      d3.calendarHidden = false;
      await rr(fleet, 4);
      typeInto(n1, "t", "LATER");
      await rr(fleet, 6);
      return fleet.map((d) => slotOf(d, "t"));
    };
    const onMain = await outcome(true);
    expect(onMain, "on main").toEqual(["LATER", "LATER", "LATER"]);
    expect(await outcome(false)).toEqual(onMain);
  });
  const X: Row = { id: "x", user: "cora@example.test", at: "a" };
  const Y: Row = { id: "y", user: "cora@example.test", at: "a" };
  const HOUR = 3_600_000;

  it("the import marks an empty slot new to a name too: a calendar list whole only between the export and the import gives the removed account's held password to no new account (`markNewEmptySlots` in the import)", async () => {
    remote = null; clock = 0;
    const n1 = device("N1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
    typeInto(d2, "x", "P2");
    await rr([n1, d2], 3);
    // On N1: repaired away and removed, a new empty account under the old name; D2's profile brings both.
    repairAll([n1], "x", "b");
    await removeOnPurpose(n1, "x");
    n1.rows.push({ ...Y });
    await leftByProfile(d2, "x"); d2.rows.push({ ...Y });
    // N1's calendar list is whole only after its export read it.
    const port = portOf(n1) as ReturnType<typeof createSecretsPort>;
    n1.calendarUnsure = true;
    const local = await port.exportBundle();
    n1.calendarUnsure = false;
    const merged = mergeSecretsBundles(local, remote, nowOf(n1)());
    await port.importBundle(merged);
    remote = merged;
    await rr([n1, d2], 6);
    expect([slotOf(n1, "y"), slotOf(d2, "y")], "neither held password reaches the new account").toEqual(["empty", "empty"]);
  });

  it("an entry of the same version is no newer by its time alone: Y3, typed on a device whose clock is two hours behind, reaches every device (`heldSeen` compares the version)", async () => {
    remote = null; clock = 0;
    const n1 = device("N1", "new", [X, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    const d3 = device("D3", "new", [X, K()], -2 * HOUR, "on");
    const fleet = [n1, d2, d3];
    typeInto(n1, "x", "P1"); typeInto(n1, "k", "K"); typeInto(d2, "x", "P2");
    await rr([n1, d2], 1);
    await rr([d3], 1);
    await rr(fleet, 2);
    repairAll([n1], "x", "b");
    await removeOnPurpose(n1, "x");
    n1.rows.push({ ...Y });
    for (const other of [d2, d3]) { await leftByProfile(other, "x"); other.rows.push({ ...Y }); }
    await rr(fleet, 6);
    typeInto(d3, "y", "Y3");
    await rr(fleet, 8);
    expect(fleet.map((dev) => slotOf(dev, "y"))).toEqual(["Y3", "Y3", "Y3"]);
  });

  it("a removal that fails gives back the note of an earlier removal under the same name: the removed account's password is still tombstoned (`retireSecret`)", async () => {
    remote = null; clock = 0;
    const T: Row = { id: "t", user: "cora@example.test", at: "a" };
    const n1 = device("N1", "new", [X, T, K()], 0, "on");
    const d2 = device("D2", "new", [X, K()], 0, "on");
    typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
    await rr([n1, d2], 3);
    await removeOnPurpose(n1, "x");
    // A second account of that user at that server, its slot empty, fails to go before the next round.
    await expect(retireSecret(retiredHost(n1), newBinding(T), async () => { throw new Error("the store refused"); }, nowOf(n1)())).rejects.toThrow("the store refused");
    expect(n1.retired?.[idOf(X)], "the earlier removal is noted again").toMatchObject({ removedAt: expect.any(String) });
    await rr([n1], 1);
    expect(docAt(X, "a"), "the removed account's password is tombstoned").toMatch(/^TOMB/);
  });

  for (const xHere of ["received", "typed"] as const) {
    for (const yHere of ["received", "typed"] as const) {
      for (const later of ["the remover", "a new device before its first round"] as const) {
        it(`a password typed in the save that repairs an account onto the name of one removed in the same gap (that one ${xHere} here, the repaired one ${yHere} before): one typed later on ${later} reaches it wherever it reaches it on main (\`carryRepairedKnowledge\`)`, async () => {
          const outcome = async (onMain: boolean) => {
            remote = null; clock = 0;
            const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
            const Yc: Row = { id: "y", user: "cora@example.test", at: "c" };
            const n1 = device("N1", k("new"), [X, Yc, K()], 0, "on");
            const d2 = device("D2", k("new"), [X, Yc, K()], 0, "on");
            typeInto(xHere === "received" ? n1 : d2, "x", "P1");
            typeInto(yHere === "received" ? n1 : d2, "y", "Q");
            typeInto(n1, "k", "K");
            await rr([n1, d2], 3);
            await removeOnPurpose(n1, "x");
            n1.rows.find((row) => row.id === "y")!.at = "a";
            await rr([n1], 1);
            await leftByProfile(d2, "x");
            d2.rows.find((row) => row.id === "y")!.at = "a";
            typeInto(d2, "y", "Q2");
            await rr([d2, n1], 4);
            const fleet = [n1, d2];
            if (later === "the remover") typeInto(n1, "y", "LATER");
            else {
              const n3 = device("N3", k("new"), [{ ...Yc, at: "a" }, K()], 0, "on");
              typeInto(n3, "y", "LATER");
              fleet.push(n3);
            }
            await rr(fleet, 6);
            return fleet.map((d) => slotOf(d, "y"));
          };
          const onMain = await outcome(true);
          const here = await outcome(false);
          expect(noWorseThanMain(here, onMain, "LATER"), `main ends ${onMain.join("/")}`).toEqual([]);
          // Where the name was never received here (the removed account typed on D2), the password typed at the
          // repair is typed here and stays, as on main (rule R): nothing the slot received under its old name makes it follow.
          if (xHere === "typed") expect(here[1], `main ends ${onMain.join("/")}`).toBe(onMain[1]);
        });
      }
    }
  }
});

describe("the device that repaired types afterwards (eleventh round, way (a)): a repair counts its revisions as main does, without a tombstone", () => {
  for (const kind of [undefined, "mail" as const]) {
    it(`${kind ?? "calendar"}, search seed 603901: a device on 0.9.0 whose profile lags writes its tombstone of an absence and the password anew after the repairs; NEW typed on the device that repaired, before it saw that, stays as on main`, async () => {
      const run = async (onMain: boolean, lag: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "nina@example.test", kind, at: "a" };
        const n0 = device("N0", k("new"), [X, K(kind)], 0, "on");
        const d1 = device("D1", k("new"), [X, K(kind)], 0, "on");
        const v = device("V", "v090", [X, K(kind)], 0, "on");
        const fleet = [n0, d1, v];
        typeInto(d1, "x", "P1"); typeInto(d1, "k", "K");
        await rr(fleet, 3);
        // N0 repairs X away and back, a round after each; D1 follows each step, V only when its profile arrives.
        for (const to of ["b", "a"] as const) {
          repairAll([n0, d1], "x", to);
          await rr([n0, d1], 1);
          if (!lag) { repairAll([v], "x", to); await rr([v], 1); }
        }
        if (lag) for (const to of ["b", "a"] as const) { repairAll([v], "x", to); await rr([v], 1); }
        typeInto(n0, "x", "NEW");
        await rr([n0], 1);
        await rr(fleet, 6);
        return [...fleet.map((d) => slotOf(d, "x")), docAt(X, "a")];
      };
      for (const lag of [true, false]) {
        const onMain = await run(true, lag);
        const here = await run(false, lag);
        expect(onMain[0], `${lag ? "V lags" : "V in step"}: on main N0 keeps NEW`).toBe("NEW");
        expect(noWorseThanMain(here, onMain, "NEW"), `${lag ? "V lags" : "V in step"}: here ${here.join("/")}, main ${onMain.join("/")}`).toEqual([]);
        expect(here[here.length - 1], `${lag ? "V lags" : "V in step"}: the document`).toContain("val(NEW)");
      }
    });
    it(`${kind ?? "calendar"}, search seed 600816: a slot listed again under a name the device left with a repair, without a carry (another account of that user holds the name it came from), goes on above the revision of that name's tombstone of an absence, as on main`, async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const M: Row = { id: "m", user: "carl@example.test", kind, at: "a" };
        const M2: Row = { id: "m2", user: "carl@example.test", kind, at: "b" };
        const n0 = device("N0", k("new"), [M, K(kind)], 0, "on");
        const d1 = device("D1", k("new"), [M, K(kind)], -3 * 3600_000, "on");
        const fleet = [n0, d1];
        typeInto(d1, "m", "M1"); typeInto(d1, "k", "K");
        await rr(fleet, 3);
        repairAll(fleet, "m", "b");
        await rr(fleet, 3);
        typeInto(d1, "m", "M2PW");
        await rr(fleet, 3);
        // N0 connects a second account of that user at b, and is away while D1 repairs M back to a.
        n0.rows.push({ ...M2 });
        await rr([n0], 1);
        // D1 has lost its key when it repairs M back (as in the seed): its password goes out above the floor there.
        d1.keyring.delete(SECRETS_MARK_KEY_SLOT);
        repairAll(fleet, "m", "a");
        await rr([d1], 2);
        typeInto(n0, "m", "NEW");
        await rr([n0], 1);
        await rr(fleet, 6);
        return [...fleet.map((d) => slotOf(d, "m")), docAt(M, "a")];
      };
      const onMain = await run(true);
      const here = await run(false);
      expect(onMain[0], "on main N0 keeps NEW").toBe("NEW");
      expect(noWorseThanMain(here, onMain, "NEW"), `here ${here.join("/")}, main ${onMain.join("/")}`).toEqual([]);
    });
    it(`${kind ?? "calendar"}, search seed 600816 as drawn: N0, away while the account is repaired away and back twice, types at the second name; a second account of that user takes that name on N0 before the repair back reaches it — what N0 typed goes on above the revision of the name it left, as on main (\`relistRepairedNames\`)`, async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const M: Row = { id: "m", user: "carl@example.test", kind, at: "a" };
        const M2: Row = { id: "m2", user: "carl@example.test", kind, at: "b" };
        const n0 = device("N0", k("new"), [M, K(kind)], 0, "on");
        const d1 = device("D1", k("new"), [M, K(kind)], -3 * 3600_000, "on");
        const fleet = [n0, d1];
        typeInto(d1, "m", "M1"); typeInto(d1, "k", "K");
        await rr(fleet, 3);
        repairAll(fleet, "m", "b");
        typeInto(d1, "m", "M11");
        await rr(fleet, 3);
        // N0 is away: D1 repairs M away and back twice, a round after each; N0 types at b meanwhile.
        for (const to of ["a", "b", "a", "b"] as const) { repairAll([d1], "m", to); await rr([d1], 1); }
        typeInto(n0, "m", "NEW");
        // D1, its key lost, repairs M back to a; N0 connects a second account of the user at b, then follows.
        d1.keyring.delete(SECRETS_MARK_KEY_SLOT);
        repairAll([d1], "m", "a");
        await rr([d1], 2);
        n0.rows.push({ ...M2 });
        repairAll([n0], "m", "a");
        await rr(fleet, 6);
        return [...fleet.map((d) => slotOf(d, "m")), docAt(M, "a")];
      };
      const onMain = await run(true);
      const here = await run(false);
      // On main N0 loses NEW to D1's older M11 (r7, from its repairs); here it keeps it, and D1 ends as on main.
      expect(onMain.slice(0, 2), "main").toEqual(["M11", "M11"]);
      expect(here.slice(0, 2), `here ${here.join("/")}, main ${onMain.join("/")}`).toEqual(["NEW", "M11"]);
    });
  }
});

describe("the revision a repair counts and the devices that never saw it (twelfth round, rank class)", () => {
  for (const kind of [undefined, "mail" as const]) {
    it(`${kind ?? "calendar"}, search seed 302278: back on the name it left with a repair, the device that repaired types above what it knew there, not above the tombstone it only counts; NEW typed later on a device that never saw that tombstone stays, as on main`, async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "anna@example.test", kind, at: "a" };
        const d0 = device("D0", k("new"), [X, K(kind)], 0, "on");
        const d1 = device("D1", k("new"), [X, K(kind)], 0, "on");
        const d2 = device("D2", k("new"), [X, K(kind)], 0, "on");
        const fleet = [d0, d1, d2];
        typeInto(d0, "x", "P1"); typeInto(d0, "k", "K");
        await rr(fleet, 3);
        // D0 repairs X away to b; D2 follows the document, loses its key and types at a; D1 receives that.
        repairAll([d0], "x", "b");
        await rr([d0, d2], 1);
        d2.keyring.delete(SECRETS_MARK_KEY_SLOT);
        typeInto(d2, "x", "D2PW");
        await rr([d2, d1], 1);
        // D0 repairs X back to a, typing in that save, before it has read the document again; D1 types after it.
        repairAll([d0], "x", "a");
        typeInto(d0, "x", "N0");
        await rr([d0], 1);
        typeInto(d1, "x", "NEW");
        await rr([d1], 1);
        await rr(fleet, 6);
        return [...fleet.map((d) => slotOf(d, "x")), docAt(X, "a")];
      };
      const onMain = await run(true);
      const here = await run(false);
      expect(onMain[1], "on main D1 keeps NEW").toBe("NEW");
      expect(noWorseThanMain(here, onMain, "NEW"), `here ${here.join("/")}, main ${onMain.join("/")}`).toEqual([]);
    });
    it(`${kind ?? "calendar"}, search seed 401783: repaired away from a name where the tombstone of another device's repair lies, a password only received there carries no revision of that tombstone; NEW typed at the new name stays, as on main`, async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "bert@example.test", kind, at: "a" };
        const d0 = device("D0", k("new"), [X, K(kind)], 0, "on");
        const d1 = device("D1", "v090", [X, K(kind)], 0, "on");
        const d2 = device("D2", k("new"), [X, K(kind)], 0, "on");
        const fleet = [d0, d1, d2];
        typeInto(d2, "x", "P1"); typeInto(d2, "k", "K");
        await rr(fleet, 3);
        // D1, on 0.9.0, repairs X to b: the tombstone of an absence at a, the password at b.
        // D2 reads the tombstone before the repair reaches it.
        repairAll([d1], "x", "b");
        await rr([d1, d2], 1);
        // D0 follows the repair and types at b; D2 follows it only then, before D0's next round.
        repairAll([d0], "x", "b");
        await rr([d0], 1);
        typeInto(d0, "x", "NEW");
        repairAll([d2], "x", "b");
        await rr([d2, d0], 1);
        await rr(fleet, 6);
        return [...fleet.map((d) => slotOf(d, "x")), docAt(X, "b")];
      };
      const onMain = await run(true);
      const here = await run(false);
      expect(onMain[0], `on main D0 keeps NEW (main ${onMain.join("/")})`).toBe("NEW");
      expect(onMain[3], "on main the document has NEW").toContain("val(NEW)");
      // Without the rule D2 sent P1 again at b above the tombstone's revision (r3), over NEW (r2).
      expect(noWorseThanMain(here, onMain, "NEW"), `here ${here.join("/")}, main ${onMain.join("/")}`).toEqual([]);
      expect(here[3], `the document: here ${here.join("/")}, main ${onMain.join("/")}`).toContain("val(NEW)");
    });
    it(`${kind ?? "calendar"}, search seed 109485: an account connected anew at a name the device left with a repair takes no floor from the tombstone only counted there; NEW typed later on a device that received the old password stays, as on main`, async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "dora@example.test", kind, at: "a" };
        const XN: Row = { id: "xn", user: "dora@example.test", kind, at: "a" };
        const d0 = device("D0", k("new"), [K(kind)], 0, "on");
        const d1 = device("D1", k("new"), [X, K(kind)], 0, "on");
        const d3 = device("D3", k("new"), [X, K(kind)], 0, "on");
        const fleet = [d0, d1, d3];
        typeInto(d3, "x", "P1"); typeInto(d3, "k", "K");
        await rr(fleet, 3);
        // D1 and D3 repair X to b; D0 connects the user at a, where the password that left still lies here.
        repairAll([d1, d3], "x", "b");
        await rr([d1, d3], 2);
        d0.rows.push({ ...XN });
        await rr([d0], 1);
        // D3 removes X and connects the user anew at a, typing; D0 types there after it, before its next round.
        await removeOnPurpose(d3, "x");
        d3.rows.push({ ...XN });
        typeInto(d3, "xn", "NEW3");
        await rr([d3], 1);
        typeInto(d0, "xn", "NEW");
        await rr([d0], 1);
        await rr(fleet, 6);
        return [slotOf(d0, "xn"), slotOf(d3, "xn"), docAt(XN, "a")];
      };
      const onMain = await run(true);
      const here = await run(false);
      expect(onMain[0], `on main D0 keeps NEW (main ${onMain.join("/")})`).toBe("NEW");
      // Without the rule D3's password went out above the counted tombstone (r3), over NEW (r2).
      expect(noWorseThanMain(here, onMain, "NEW"), `here ${here.join("/")}, main ${onMain.join("/")}`).toEqual([]);
    });
    it(`${kind ?? "calendar"}, search seed 300001: a device that repaired on 0.8.7 left the tombstone of an absence under the old name of the address; updated, what it types into a second account there goes out above that tombstone, as on main`, async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "anna", kind, at: "a" };
        const XT: Row = { id: "xt", user: "anna", kind, at: "a" };
        const d0 = device("D0", k("new"), [X, K(kind)], 0, "on");
        const d1 = device("D1", "v087", [X, K(kind)], 0, "on");
        const d3 = device("D3", "v087", [X, K(kind)], 0, "on");
        const fleet = [d0, d1, d3];
        typeInto(d1, "x", "P1"); typeInto(d1, "k", "K");
        await rr(fleet, 3);
        typeInto(d3, "x", "A5");
        await rr([d3, d0], 1);
        // X is repaired to b everywhere; D3, still on 0.8.7, writes the tombstone of an absence under the old name at a.
        repairAll(fleet, "x", "b");
        await rr(fleet, 2);
        // D3 connects a second account of that user at a and is updated; D0 gets it and types first.
        d3.rows.push({ ...XT });
        d0.rows.push({ ...XT });
        d3.kind = k("new");
        await rr([d3, d0], 1);
        typeInto(d0, "xt", "N0");
        await rr([d0], 1);
        typeInto(d3, "xt", "NEW");
        await rr([d3], 1);
        await rr(fleet, 6);
        return [slotOf(d0, "xt"), slotOf(d3, "xt"), docAt(XT, "a")];
      };
      const onMain = await run(true);
      const here = await run(false);
      if (process.env.SHOWCASE) expect(`here ${here.join("/")} || main ${onMain.join("/")}`).toBe("show");
      expect(onMain[1], `on main D3 keeps NEW (main ${onMain.join("/")})`).toBe("NEW");
      // D3 typed last: what it typed stays with it and in the document, as on main. D0 keeps
      // the password typed on it, never received through the sync (`local-secret-conflict`).
      expect([here[1], here[2]], `here ${here.join("/")}, main ${onMain.join("/")}`).toEqual([onMain[1], onMain[2]]);
      expect(["N0", "NEW"]).toContain(here[0]);
    });
    it(`${kind ?? "calendar"}, search seed 501322: a password a device typed on 0.9.0 carries that version's mark of having received under its name; updated, a repair onto the address of a second account it removes in the same gap carries it as its own, as on main`, async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "bert", kind, at: "a" };
        const XT: Row = { id: "xt", user: "bert", kind, at: "b" };
        const d0 = device("D0", k("new"), [X, XT, K(kind)], 0, "on");
        const d3 = device("D3", "v090", [X, XT, K(kind)], 0, "on");
        const fleet = [d0, d3];
        typeInto(d3, "xt", "T1"); typeInto(d3, "k", "K");
        typeInto(d0, "x", "B2");
        await rr([d0, d3], 2);
        // D3, still on 0.9.0, types over the password it received; D0 holds its own against it.
        typeInto(d3, "x", "B10");
        await rr([d3, d0], 2);
        d3.kind = k("new");
        await rr([d3, d0], 2);
        // D3 removes its second account and repairs X onto its address in one gap; D0 repairs
        // X there as well (its profile brings both), and its own older password goes out there one
        // above what it knew of the second account: at the same revision, later.
        await removeOnPurpose(d3, "xt");
        repairAll([d3], "x", "b");
        await rr([d3], 1);
        await leftByProfile(d0, "xt");
        repairAll([d0], "x", "b");
        await rr([d0], 1);
        await rr(fleet, 6);
        return [slotOf(d3, "x"), slotOf(d0, "x"), docAt(X, "b")];
      };
      const onMain = await run(true);
      const here = await run(false);
      if (process.env.SHOWCASE) expect(`here ${here.join("/")} || main ${onMain.join("/")}`).toBe("show");
      expect(onMain[0], `on main D3 keeps B10 (main ${onMain.join("/")})`).toBe("B10");
      // Without the rule D3 followed B2, D0's older password, as if it had received B10 there.
      expect(noWorseThanMain(here, onMain, "B10"), `here ${here.join("/")}, main ${onMain.join("/")}`).toEqual([]);
    });
    it(`${kind ?? "calendar"}, review of the eleventh round, A: a device that sent a received password again above another device's tombstone, then repairs onto the name of an account removed in the same gap, still follows a later change, as on main`, async () => {
      const run = async (onMain: boolean, lag: number, later: "N1" | "V") => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "finn", kind, at: "a" };
        const Y: Row = { id: "y", user: "finn", kind, at: "b" };
        const n1 = device("N1", k("new"), [X, Y, K(kind)], 0, "on");
        const d2 = device("D2", k("new"), [X, Y, K(kind)], 0, "on");
        const v = device("V", "v090", [X, Y, K(kind)], 0, "on");
        const fleet = [n1, d2, v];
        typeInto(n1, "x", "P1"); typeInto(n1, "y", "Q1"); typeInto(n1, "k", "K");
        await rr(fleet, 6);
        // N1 removes Y and repairs X onto its address in one gap; V's profile brings both at once,
        // D2's only after it has sent P1 again above V's tombstone of the absence under the old name.
        await removeOnPurpose(n1, "y");
        repairAll([n1], "x", "b");
        await leftByProfile(v, "y");
        repairAll([v], "x", "b");
        await rr([n1, v], 2);
        await rr([d2], lag);
        await rr([n1, v], 1);
        await rr([d2], lag);
        await leftByProfile(d2, "y");
        repairAll([d2], "x", "b");
        await rr(fleet, 6);
        typeInto(later === "N1" ? n1 : v, "x", "LATER");
        await rr(fleet, 6);
        return [slotOf(d2, "x"), slotOf(n1, "x"), slotOf(v, "x"), docAt(X, "b")];
      };
      for (const lag of [1, 2]) {
        for (const later of ["N1", "V"] as const) {
          const onMain = await run(true, lag, later);
          const here = await run(false, lag, later);
          if (process.env.SHOWCASE) expect(`lag ${lag} ${later}: here ${here.join("/")} || main ${onMain.join("/")}`).toBe("show");
          expect(onMain[0], `on main D2 takes LATER (lag ${lag}, ${later}; main ${onMain.join("/")})`).toBe("LATER");
          // With "own" read from the device id, D2 kept P1 for good: its record under the old name
          // was the received password it had sent again, and the repair dropped its mark of having received.
          expect(noWorseThanMain(here, onMain, "LATER"), `lag ${lag}, ${later}: here ${here.join("/")}, main ${onMain.join("/")}`).toEqual([]);
        }
      }
    });
    it(`${kind ?? "calendar"}, review of the eleventh round, B (search seed 704341): a device that left a name with a repair connects a second account there, removes it and repairs back onto that name typing a password in the same gap: typed here, as on main`, async () => {
      const run = async (onMain: boolean, seen: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "anna", kind, at: "a" };
        const Z: Row = { id: "z", user: "anna", kind, at: "a" };
        const d0 = device("D0", k("new"), [X, K(kind)], 0, "on");
        const d1 = device("D1", k("new"), [X, K(kind)], 0, "on");
        const fleet = [d0, d1];
        typeInto(d1, "x", "P1"); typeInto(d1, "k", "K");
        await rr(fleet, 4);
        for (const pass of ["P2", "P3"]) { typeInto(d1, "x", pass); await rr(fleet, 2); }
        // D1 types once more and both leave the name with a repair before D0 has received that;
        // D1 types under the new name, D0 too, before (or after) it sees that.
        typeInto(d1, "x", "P4");
        await rr([d1], 1);
        repairAll(fleet, "x", "b");
        await rr([d0], 1);
        typeInto(d1, "x", "A5");
        await rr([d1], 1);
        if (seen) await rr([d0], 1);
        typeInto(d0, "x", "A6");
        await rr([d0], 1);
        // In one gap D0 connects a second account of the same user at the old name, removes it
        // and repairs X back onto that name, typing a password there.
        d0.rows.push({ ...Z }); typeInto(d0, "z", "Z8");
        await removeOnPurpose(d0, "z");
        repairAll([d0], "x", "a");
        typeInto(d0, "x", "A9");
        await rr([d0], 1);
        repairAll([d1], "x", "a");
        await rr(fleet, 6);
        return [slotOf(d0, "x"), slotOf(d1, "x"), docAt(X, "a")];
      };
      for (const seen of [false, true]) {
        const onMain = await run(true, seen);
        const here = await run(false, seen);
        if (process.env.SHOWCASE) expect(`seen ${seen}: here ${here.join("/")} || main ${onMain.join("/")}`).toBe("show");
        expect(onMain[0], `on main D0 keeps A9 (seen ${seen}; main ${onMain.join("/")})`).toBe("A9");
        // With the mark of having received the name before its own repair held by rule 2, D0 followed an older password.
        expect(noWorseThanMain(here, onMain, "A9"), `seen ${seen}: here ${here.join("/")}, main ${onMain.join("/")}`).toEqual([]);
      }
    });
    it(`${kind ?? "calendar"}, review of the eleventh round, B (search seed 703862): a device on 0.8.7 still has the account at a name an updated device left with a repair; a second account connected there anew takes in nothing from its record, and a password typed back onto the name stays, as on main`, async () => {
      const run = async (onMain: boolean, oldTypes: boolean) => {
        remote = null; clock = 0;
        const X: Row = { id: "x", user: "dora@example.test", kind, at: "a" };
        const Y: Row = { id: "y", user: "dora@example.test", kind, at: "b" };
        const d0 = device("D0", onMain ? "v090" : "new", [X, K(kind)], 0, "on");
        const old = device("O", "v087", [X, K(kind)], 0, "on");
        typeInto(old, "x", "P1"); typeInto(d0, "x", "Q1"); typeInto(d0, "k", "K");
        await rr([old, d0], 1);
        // D0 repairs X to B; the device on 0.8.7 follows a round later and writes P1 there.
        repairAll([d0], "x", "b");
        await rr([d0], 1);
        repairAll([old], "x", "b");
        await rr([old], 1);
        // Both repair X back to A, the device on 0.8.7 without a round yet: D0 leaves B with a
        // repair, and a second account of the same user is connected there on both devices.
        repairAll([old, d0], "x", "a");
        await rr([d0], 1);
        old.rows.push({ ...Y }); d0.rows.push({ ...Y });
        await rr([d0], 1);
        const yAfter = slotOf(d0, "y");
        await rr([old, d0], 2);
        // In one gap D0 removes the second account and repairs X onto B, typing a password there.
        await removeOnPurpose(d0, "y");
        repairAll([d0], "x", "b");
        typeInto(d0, "x", "D3");
        // The device on 0.8.7 follows the profile and types under B before D0's next round (its own after it).
        removedByProfile(old, "y"); repairAll([old], "x", "b");
        if (oldTypes) typeInto(old, "x", "O2");
        await rr([d0], 1);
        await rr([old, d0], 6);
        return [slotOf(d0, "x"), slotOf(old, "x"), docAt(X, "b"), yAfter];
      };
      const shown: string[] = [];
      for (const oldTypes of [false, true]) {
        const onMain = await run(true, oldTypes);
        const here = await run(false, oldTypes);
        shown.push(`old types ${oldTypes}: here ${here.join("/")} || main ${onMain.join("/")}`);
        if (process.env.SHOWCASE) continue;
        expect(onMain[0], `on main D0 keeps D3 (old types ${oldTypes}; main ${onMain.join("/")})`).toBe("D3");
        // Filled from the record of the device on 0.8.7 under the earlier spelling, the second account
        // left D3 one revision too low there, and the password that device typed later replaced it.
        expect(here[3], `the second account takes in nothing from that record, as on main (main ${onMain.join("/")})`).toBe(onMain[3]);
        expect(noWorseThanMain(here, onMain, "D3"), `old types ${oldTypes}: here ${here.join("/")}, main ${onMain.join("/")}`).toEqual([]);
      }
      if (process.env.SHOWCASE) expect(shown.join(" ## ")).toBe("show");
    });
    it(`${kind ?? "calendar"}, search seed 703806: an account removed and added again empty under its name, then repaired; a password typed there before a newer one elsewhere goes out below that one, as on main`, async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "anna", kind, at: "a" };
        const Y: Row = { id: "y", user: "anna", kind, at: "a" };
        const d0 = device("D0", k("new"), [X, K(kind)], 0, "on");
        const d1 = device("D1", "v090", [X, K(kind)], 0, "on");
        const d2 = device("D2", k("new"), [X, K(kind)], 0, "on");
        const fleet = [d0, d1, d2];
        typeInto(d1, "x", "P1"); typeInto(d1, "k", "K");
        await rr(fleet, 3);
        // D0 removes X and connects an account of that user at that server anew, empty, in one gap.
        await removeOnPurpose(d0, "x");
        d0.rows.push({ ...Y });
        for (const d of [d1, d2]) { await leftByProfile(d, "x"); d.rows.push({ ...Y }); }
        await rr(fleet, 3);
        // The new account is repaired onto another address; D0 takes the repair while its slot is empty.
        repairAll(fleet, "y", "b");
        await rr([d0], 1);
        // A password arrives under the new name first (as in the search seed, from a device on 0.9.0).
        typeInto(d1, "y", "R1"); await rr([d1, d2], 1);
        // D0 types EARLY and has no round; D2 types LATER and sends it first.
        typeInto(d0, "y", "EARLY");
        typeInto(d2, "y", "LATER");
        await rr([d2], 1);
        await rr([d0], 1);
        await rr(fleet, 6);
        return [slotOf(d1, "y"), slotOf(d2, "y"), docAt(Y, "b").split(" ")[0]];
      };
      const onMain = await run(true);
      const here = await run(false);
      if (process.env.SHOWCASE) expect(`here ${here.join("/")} || main ${onMain.join("/")}`).toBe("show");
      expect(onMain, "on main the password typed later stays in the document and on D2 (the device on 0.9.0 keeps the one it typed)").toEqual(["R1", "LATER", "val(LATER)"]);
      // The revision of D0's own removal under the old name was a floor under the new one: EARLY went out above LATER.
      expect(here, `here ${here.join("/")}, main ${onMain.join("/")}`).toEqual(onMain);
    });
    it(`${kind ?? "calendar"}, search seed 711330: a device on 0.8.7 moves an account away and back and writes its older password under the old spelling, newer only by time; the password a repair carried on the device that typed it stays there, as on main, and goes out anew`, async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "anna", kind, at: "a" };
        const d0 = device("D0", k("new"), [X, K(kind)], 0, "on");
        const d1 = device("D1", "v087", [X, K(kind)], 0, "off");
        const d2 = device("D2", k("new"), [X, K(kind)], 0, "on");
        const fleet = [d0, d1, d2];
        typeInto(d1, "x", "P1"); typeInto(d1, "k", "K");
        await rr(fleet, 3);
        // The updated devices repair the account onto b; D2 types a new password in the same gap.
        // The device on 0.8.7 keeps the account at a and never reads the current spelling.
        repairAll([d0, d2], "x", "b");
        typeInto(d2, "x", "B12");
        await rr([d2, d0], 2);
        // The device on 0.8.7 moves the account away and back; the updated devices follow it to a.
        repairAll([d1], "x", "b");
        await rr([d1], 1);
        repairAll([d1, d0, d2], "x", "a");
        await rr([d1], 1);
        await rr([d2, d0, d1], 6);
        return [slotOf(d0, "x"), slotOf(d2, "x"), docAt(X, "a").split(" ")[0]];
      };
      const onMain = await run(true);
      const here = await run(false);
      if (process.env.SHOWCASE) expect(`here ${here.join("/")} || main ${onMain.join("/")}`).toBe("show");
      expect(onMain[1], `on main D2 keeps the password it typed (main ${onMain.join("/")})`).toBe("B12");
      // The carried entry kept the time of its version, and the older password, written later under the
      // old spelling, took its place on every device, D2 too. Sent anew with the time of the repair, B12
      // stays, here also on D0 and in the document (on main the other device follows the older one).
      expect(here, `here ${here.join("/")}, main ${onMain.join("/")}`).toEqual(["B12", "B12", "val(B12)"]);
    });
    it(`${kind ?? "calendar"}, search seed 601933:a device on 0.9.0 left a name with a repair and wrote its own tombstone there; updated, it repairs back typing a password in the same save: typed here, not received, as on main`, async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "carl", kind, at: "a" };
        const d0 = device("D0", k("new"), [X, K(kind)], 0, "on");
        const d1 = device("D1", "v090", [X, K(kind)], 0, "on");
        const d3 = device("D3", "v090", [X, K(kind)], 0, "on");
        const fleet = [d0, d1, d3];
        typeInto(d1, "x", "P1"); typeInto(d1, "k", "K");
        await rr(fleet, 2);
        // D0, then D3 (still on 0.9.0) repair X to b; D1 keeps it at a and types there three times.
        repairAll([d0], "x", "b");
        await rr([d0], 1);
        repairAll([d3], "x", "b");
        await rr([d3], 1);
        typeInto(d3, "x", "P8");
        await rr([d3, d0], 1);
        for (const pass of ["P3", "P4", "P5"]) {
          typeInto(d1, "x", pass);
          await rr([d1], 1);
        }
        // D3 is updated and repairs back to a, typing NEW in that save.
        d3.kind = k("new");
        repairAll([d3], "x", "a");
        typeInto(d3, "x", "NEW");
        await rr([d3], 1);
        await rr(fleet, 6);
        return [slotOf(d0, "x"), slotOf(d1, "x"), slotOf(d3, "x"), docAt(X, "a")];
      };
      const onMain = await run(true);
      const here = await run(false);
      if (process.env.SHOWCASE) expect(`here ${here.join("/")} || main ${onMain.join("/")}`).toBe("show");
      // In the drawn seed D3's record under a on main is the tombstone another device wrote (this
      // device was away), so on main it keeps NEW as typed here (`local-secret-conflict`). Here
      // the record is its own; what it typed in the save that repairs back is typed here all the
      // same. On main in this shortened run D3 wrote its own tombstone too and followed P5.
      expect(here[2], `here ${here.join("/")}, main ${onMain.join("/")}`).toBe("NEW");
      expect(noWorseThanMain(here, onMain, "NEW")).toEqual([]);
    });
    if (!kind) it("calendar, named limit (search seed 105554, rule 4 decided as variant A): typed while the calendar list is not whole, a password goes out above the newer one this device saw meanwhile, though it may have been typed before it", async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "anna", at: "a" };
        const d0 = device("D0", k("new"), [X, K()], 0, "on");
        const d1 = device("D1", k("new"), [X, K()], 0, "on");
        const fleet = [d0, d1];
        typeInto(d1, "x", "P1"); typeInto(d1, "k", "K");
        await rr(fleet, 2);
        // D1's calendar list is not whole (an index rebuilt) while D0 types A7 over the password it
        // received; D1 types A8 there, then D0 types A9, and D1 sees both meanwhile.
        d1.calendarHidden = true;
        typeInto(d0, "x", "A7");
        await rr([d0, d1], 2);
        typeInto(d1, "x", "A8");
        await rr([d1], 1);
        typeInto(d0, "x", "A9");
        await rr([d0, d1], 2);
        d1.calendarHidden = false;
        await rr(fleet, 6);
        return [slotOf(d0, "x"), slotOf(d1, "x"), docAt(X, "a")];
      };
      const onMain = await run(true);
      const here = await run(false);
      if (process.env.SHOWCASE) expect(`here ${here.join("/")} || main ${onMain.join("/")}`).toBe("show");
      // On main the password typed later on D0 stays in the document and on D0; here the one D1
      // typed while its list was not whole goes out above it, and D0 takes it. Typing A9 again ends it.
      expect([onMain[0], onMain[2]], `main ${onMain.join("/")}`).toEqual(["A9", "val(A9) r3 D0"]);
      expect([here[0], here[1]], `here ${here.join("/")}`).toEqual(["A8", "A8"]);
    });
    it(`${kind ?? "calendar"}, named limit (search seed 601499): two passwords typed one after the other, the first on a device away, meet at the same revision; the later export wins, on main as here`, async () => {
      const run = async (onMain: boolean, awayKind: Kind) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const A: Row = { id: "a", user: "erik", kind, at: "a" };
        const d0 = device("D0", k("new"), [A, K(kind)], 0, "on");
        const d1 = device("D1", k("new"), [A, K(kind)], 0, "on");
        const d2 = device("D2", awayKind === "new" ? k("new") : awayKind, [A, K(kind)], 0, "on");
        const fleet = [d0, d1, d2];
        typeInto(d1, "a", "A1"); typeInto(d1, "k", "K");
        await rr(fleet, 4);
        // D2 types A15 while away (no rounds); D0 types A16 later and sends it.
        typeInto(d2, "a", "A15");
        await rr([d0, d1], 2);
        typeInto(d0, "a", "A16");
        await rr([d0, d1], 3);
        await rr(fleet, 6);
        return [slotOf(d0, "a"), slotOf(d1, "a"), slotOf(d2, "a"), docAt(A, "a")];
      };
      for (const awayKind of ["new", "v090"] as const) {
        const onMain = await run(true, awayKind);
        const here = await run(false, awayKind);
        if (process.env.SHOWCASE) expect(`${awayKind}: here ${here.join("/")} || main ${onMain.join("/")}`).toBe("show");
        // Both went out one above A1; D2 sent A15 last, and at the same revision the later export
        // wins: D0, which typed A16 over the password it received, takes A15. Typing A16 again ends it.
        expect(here, `${awayKind}: here ${here.join("/")}, main ${onMain.join("/")}`).toEqual(onMain);
        expect([here[0], here[2]], `${awayKind}: here ${here.join("/")}`).toEqual(["A15", "A15"]);
      }
    });
    if (!kind) it("calendar, search seed 401387: a device whose calendar list is not whole sees a newer password than it knows; what it types meanwhile goes out above it once the list is whole, as on main", async () => {
      const run = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "anna", at: "a" };
        const d0 = device("D0", k("new"), [X, K()], 0, "on");
        const d1 = device("D1", k("new"), [X, K()], 0, "on");
        const d2 = device("D2", "v090", [X, K()], 0, "on");
        const d4 = device("D4", k("new"), [X, K()], 0, "on");
        const fleet = [d0, d1, d2, d4];
        typeInto(d0, "x", "P1"); typeInto(d0, "k", "K");
        await rr(fleet, 2);
        // D4's calendar list is not whole while X is repaired to b and back, D1 typing P2 on the way back.
        d4.calendarHidden = true;
        repairAll([d0, d1, d2], "x", "b");
        await rr([d0, d1, d2, d4], 2);
        repairAll([d1], "x", "a");
        typeInto(d1, "x", "P2");
        await rr([d1, d4], 1);
        repairAll([d0, d2], "x", "a");
        await rr([d2, d0, d4], 1);
        typeInto(d4, "x", "NEW");
        await rr([d4], 1);
        d4.calendarHidden = false;
        await rr([d4], 1);
        await rr(fleet, 6);
        return [slotOf(d0, "x"), slotOf(d1, "x"), slotOf(d2, "x"), slotOf(d4, "x"), docAt(X, "a")];
      };
      const onMain = await run(true);
      const here = await run(false);
      if (process.env.SHOWCASE) expect(`here ${here.join("/")} || main ${onMain.join("/")}`).toBe("show");
      expect(onMain[3], `on main D4 keeps NEW (main ${onMain.join("/")})`).toBe("NEW");
      expect(noWorseThanMain(here, onMain, "NEW"), `here ${here.join("/")}, main ${onMain.join("/")}`).toEqual([]);
    });
  }
});

describe("\"M3\" of the review rounds (search seed 106922): a device away while an account is repaired away and back, with a device on 0.9.0 in the fleet", () => {
  for (const kind of [undefined, "mail" as const]) {
    const outcome = async (onMain: boolean, d2Loses = true, d3Loses = true, d1Old = true) => {
      remote = null; clock = 0;
      const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
      const B: Row = { id: "b", user: "bert@example.test", kind, at: "a" };
      const d0 = device("D0", k("new"), [B, K(kind)], 0, "on");
      const d1 = device("D1", d1Old ? "v090" : k("new"), [B, K(kind)], 0, "on");
      const d2 = device("D2", k("new"), [B, K(kind)], 0, "on");
      const d3 = device("D3", k("new"), [B, K(kind)], 0, "on");
      const fleet = [d0, d1, d2, d3];
      // D2 types B6, D0 types B2 a moment later: B2 wins, D2 keeps its own against it.
      typeInto(d2, "b", "B6"); typeInto(d1, "k", "K");
      await rr([d2], 1);
      typeInto(d0, "b", "B2");
      await rr(fleet, 3);
      // The account is repaired to another server on every device.
      repairAll(fleet, "b", "b");
      await rr(fleet, 3);
      // D3 types over the password it received; D2 keeps its own against it too.
      typeInto(d3, "b", "B13");
      await rr(fleet, 3);
      // D3, away: loses its key, repairs the account back, types B14, repairs it away again — no round between.
      if (d3Loses) d3.keyring.delete(SECRETS_MARK_KEY_SLOT);
      repairAll([d3], "b", "a");
      typeInto(d3, "b", "B14");
      const others = [d0, d1, d2];
      // Meanwhile D2 loses its key, and the profile brings D3's repairs to the others, a round after each.
      if (d2Loses) d2.keyring.delete(SECRETS_MARK_KEY_SLOT);
      repairAll(others, "b", "a");
      await rr(others, 2);
      repairAll(fleet, "b", "b");
      await rr(others, 2);
      await rr(fleet, 6);
      return fleet.map((d) => slotOf(d, "b"));
    };
    it(`M3 ${kind ?? "calendar"}: a password typed on a device away while the account is repaired away and back stays there, as on main — the others send theirs above the absence tombstones of a device on 0.9.0 one revision above the tombstone, not above the floor of the other address`, async () => {
      // With a device on 0.9.0 in the fleet or without, whether D2 lost its key or not: D3 keeps B14, as on
      // main, and no device ends without B14 where main has it.
      for (const d2l of [false, true]) {
        const loss = `D2 ${d2l ? "lost" : "kept"} its key`;
        const here = await outcome(false, d2l, false, true);
        const onMain = await outcome(true, d2l, false, true);
        expect(onMain[3], `${loss}: on main`).toBe("B14");
        expect(here[3], `${loss}: here (main ends ${onMain.join("/")})`).toBe("B14");
        expect(noWorseThanMain(here, onMain, "B14"), `${loss}: main ends ${onMain.join("/")}`).toEqual([]);
        expect((await outcome(false, d2l, false, false))[3], `${loss}, no device on 0.9.0`).toBe("B14");
      }
    });
    it(`M3 ${kind ?? "calendar"}, D3 loses its key as well: B14, typed before its next round, stays there, as on main — a password typed over one whose "received" a repair carried counts as typed, as on main`, async () => {
      for (const d2l of [false, true]) {
        const loss = `D2 ${d2l ? "lost" : "kept"} its key, D3 lost its`;
        const onMain = await outcome(true, d2l, true, true);
        const here = await outcome(false, d2l, true, true);
        expect(onMain[3], `${loss}: on main`).toBe("B14");
        expect(here[3], `${loss}: here (main ends ${onMain.join("/")})`).toBe("B14");
        expect(noWorseThanMain(here, onMain, "B14"), `${loss}: main ends ${onMain.join("/")}`).toEqual([]);
      }
    });
    it(`M3 ${kind ?? "calendar"}: a slot under a name a device on 0.9.0 left a tombstone of an absence under, repaired to the new name, keeps following a change made elsewhere after a password is typed over it — with and without a lost key, as on main, where that tombstone emptied the slot and it received anew (search seeds 101637, 103443)`, async () => {
      const run = async (onMain: boolean, loseKey: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const X: Row = { id: "x", user: "cora@example.test", kind, at: "a" };
        const n1 = device("N1", k("new"), [X, K(kind)], 0, "on");
        const v = device("V", "v090", [X, K(kind)], 0, "on");
        const d = device("D", k("new"), [X, K(kind)], 0, "on");
        const fleet = [n1, v, d];
        typeInto(n1, "x", "P1"); typeInto(n1, "k", "K");
        await rr(fleet, 3);
        // V repairs X to b first; its tombstone of an absence under a reaches D while D still lists a.
        repairAll([v], "x", "b");
        await rr([v], 1);
        await rr([d], 1);
        repairAll([n1, d], "x", "b");
        await rr(fleet, 3);
        if (loseKey) d.keyring.delete(SECRETS_MARK_KEY_SLOT);
        typeInto(d, "x", "R");
        await rr(fleet, 3);
        typeInto(n1, "x", "S");
        await rr(fleet, 6);
        return fleet.map((dev) => slotOf(dev, "x"));
      };
      for (const loseKey of [false, true]) {
        const onMain = await run(true, loseKey);
        const here = await run(false, loseKey);
        expect(onMain[2], `${loseKey ? "key lost" : "key kept"}: on main D follows S`).toBe("S");
        expect(noWorseThanMain(here, onMain, "S"), `${loseKey ? "key lost" : "key kept"}: here ${here.join("/")}, main ${onMain.join("/")}`).toEqual([]);
      }
    });
    it(`M3 ${kind ?? "calendar"}, the whole situation: a device on 0.9.0 at any place of the fleet, two of them, one on 0.8.7 beside, one or two repairs away and back, B14 typed before, between or after them, over a password typed there or one only received, no key lost, D3's or another device's — no device and not the document end without B14 where main has it`, async () => {
      type Old = "v090" | "v087" | "new";
      const run = async (onMain: boolean, kinds: Old[], trips: number, typeAt: number, typedOver: boolean, loss: "none" | "D3" | "other") => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const B: Row = { id: "b", user: "bert@example.test", kind, at: "a" };
        const others = kinds.map((old, i) => device(`D${i}`, k(old as Kind), [B, K(kind)], 0, "on"));
        const d3 = device("D3", k("new"), [B, K(kind)], 0, "on");
        const fleet = [...others, d3];
        const last = others[others.length - 1];
        typeInto(last, "b", "B6"); typeInto(others[0], "k", "K");
        await rr([last], 1);
        typeInto(others[0], "b", "B2");
        await rr(fleet, 3);
        repairAll(fleet, "b", "b");
        await rr(fleet, 3);
        if (typedOver) typeInto(d3, "b", "B13");
        await rr(fleet, 3);
        if (loss === "D3") d3.keyring.delete(SECRETS_MARK_KEY_SLOT);
        if (loss === "other") others.find((d) => d.kind === "new")?.keyring.delete(SECRETS_MARK_KEY_SLOT);
        let step = 0;
        const typeNow = () => { if (step++ === typeAt) typeInto(d3, "b", "B14"); };
        typeNow();
        for (let t = 0; t < trips; t++) {
          for (const to of ["a", "b"] as const) {
            repairAll(fleet, "b", to);
            await rr(others, 2);
            typeNow();
          }
        }
        await rr(fleet, 6);
        return [...fleet.map((d) => slotOf(d, "b")), docAt(B, "b").replace(/ r\d+ D\d$/, "")];
      };
      const fleets: Old[][] = [["v090", "new", "new"], ["new", "v090", "new"], ["new", "new", "v090"], ["v090", "v090", "new"], ["v090", "v087", "new"]];
      const worse: string[] = [];
      for (const kinds of fleets) for (const trips of [1, 2]) for (const typeAt of [0, 1, 2 * trips]) for (const typedOver of [true, false]) for (const loss of ["none", "D3", "other"] as const) {
        const here = await run(false, kinds, trips, typeAt, typedOver, loss);
        const onMain = await run(true, kinds, trips, typeAt, typedOver, loss);
        const lost = noWorseThanMain(here, onMain, "B14").concat(onMain[onMain.length - 1] === "val(B14)" && here[here.length - 1] !== "val(B14)" ? ["the document"] : []);
        if (lost.length) worse.push(`${kinds.join(",")} trips ${trips} typed at ${typeAt} over ${typedOver ? "typed" : "received"} loss ${loss}: ${lost.join(", ")} (here ${here.join("/")}, main ${onMain.join("/")})`);
      }
      expect(worse).toEqual([]);
    }, 300_000);
    it(`M3 ${kind ?? "calendar"}, the part main shares: a device away that typed comes back at a revision below the one the others wrote meanwhile — it loses its password here and on main alike`, async () => {
      const outcome = async (onMain: boolean) => {
        remote = null; clock = 0;
        const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
        const A: Row = { id: "a", user: "anna@example.test", kind, at: "a" };
        const e0 = device("E0", k("new"), [A, K(kind)], 0, "on");
        const e1 = device("E1", "v090", [A, K(kind)], 0, "on");
        const e2 = device("E2", k("new"), [A, K(kind)], 0, "on");
        const fleet = [e0, e1, e2];
        typeInto(e0, "a", "P1"); typeInto(e0, "k", "K");
        await rr(fleet, 3);
        typeInto(e2, "a", "P2");
        repairAll([e2], "a", "b");
        repairAll([e0, e1], "a", "b"); await rr([e0, e1], 2);
        repairAll(fleet, "a", "a"); await rr([e0, e1], 2);
        await rr(fleet, 6);
        return { slots: fleet.map((d) => slotOf(d, "a")), doc: docAt(A, "a") };
      };
      expect(await outcome(false)).toEqual(await outcome(true));
      expect((await outcome(false)).slots).toEqual(["P1", "P1", "P1"]);
    });
  }
});

describe("the price of the third part and the mark a repair carries (eleventh round, conditions 2 and 3)", () => {
  /** Three devices; the account is repaired a → b on every device first, then N0 types a new password. */
  const priced = async (onMain: boolean, kind: "mail" | undefined, loseKey: boolean, typeAfterLoss: boolean) => {
    remote = null; clock = 0;
    const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
    const X: Row = { id: "x", user: "ella@example.test", kind, at: "a" };
    const n0 = device("N0", k("new"), [X, K(kind)], 0, "on");
    const n1 = device("N1", k("new"), [X, K(kind)], 0, "on");
    const d = device("D", k("new"), [X, K(kind)], 0, "on");
    const fleet = [n0, n1, d];
    typeInto(n0, "x", "OLD"); typeInto(n0, "k", "K");
    await rr(fleet, 3);
    repairAll(fleet, "x", "b");
    await rr(fleet, 3);
    if (loseKey) d.keyring.delete(SECRETS_MARK_KEY_SLOT);
    typeInto(n0, "x", "NEW");
    if (typeAfterLoss) typeInto(d, "x", "MINE");
    await rr(fleet, 6);
    return [...fleet.map((dev) => slotOf(dev, "x")), docAt(X, "b").replace(/ r\d+ \w+$/, "")];
  };
  for (const kind of [undefined, "mail" as const]) {
    it(`${kind ?? "calendar"}: the price — a device that only received its password before a repair, loses its key and types nothing, no longer takes a password typed later elsewhere; it keeps the old one, as on main and 0.9.0`, async () => {
      // What the user sees on D: the account keeps the old password. Changed at the server too, the account on D
      // fails to sign in and asks for the password, as on 0.9.0; typing it once there mends it.
      expect(await priced(false, kind, true, false)).toEqual(["NEW", "NEW", "OLD", "val(NEW)"]);
      expect(await priced(true, kind, true, false)).toEqual(["NEW", "OLD", "OLD", "val(NEW)"]);
      // Without the lost key the branch still delivers it, where main does not (the slot follows, `carriedReceived`).
      expect(await priced(false, kind, false, false)).toEqual(["NEW", "NEW", "NEW", "val(NEW)"]);
      expect(await priced(true, kind, false, false)).toEqual(["NEW", "OLD", "OLD", "val(NEW)"]);
      // What the third part protects: typed on D after the lost key, it stays there, as on main.
      expect((await priced(false, kind, true, true))[2]).toBe("MINE");
      expect((await priced(true, kind, true, true))[2]).toBe("MINE");
    });
  }

  /**
   * The mark (`carriedReceived`) over a device's life: N0 types P1, D receives it, the account is repaired
   * a → b; then `between` runs, then N0 types NEW. D follows NEW where it typed nothing, and keeps what it
   * typed over the mark, as on main.
   */
  const life = async (onMain: boolean, kind: "mail" | undefined, between: (fleet: Device[], d: Device) => Promise<void>, typeOnD: boolean) => {
    remote = null; clock = 0;
    const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
    const X: Row = { id: "x", user: "finn@example.test", kind, at: "a" };
    const n0 = device("N0", k("new"), [X, K(kind)], 0, "on");
    const d = device("D", k("new"), [X, K(kind)], 0, "on");
    const v = device("V", "v090", [X, K(kind)], 0, "on");
    const o = device("O", "v087", [X, K(kind)], 0, "on");
    const fleet = [n0, d, v, o];
    typeInto(n0, "x", "P1"); typeInto(n0, "k", "K");
    await rr(fleet, 3);
    repairAll(fleet, "x", "b");
    await rr(fleet, 3);
    const marked = !onMain && d.meta?.carriedReceived?.[idOf(at(X, "b"))] !== undefined;
    await between(fleet, d);
    if (typeOnD) { typeInto(d, "x", "MINE"); await rr([d], 1); }
    typeInto(n0, "x", "NEW");
    await rr(fleet, 6);
    return { marked, slots: fleet.map((dev) => slotOf(dev, "x")), mark: onMain ? undefined : d.meta?.carriedReceived?.[idOf(at(X, d.rows.find((r) => r.id === "x")?.at ?? "b"))] };
  };
  const lives: Array<[string, (fleet: Device[], d: Device) => Promise<void>]> = [
    ["a restart (every store read back from what was written)", async (fleet, d) => {
      d.meta = JSON.parse(JSON.stringify(d.meta));
      await rr(fleet, 2);
    }],
    ["a second repair, b → c, on every device", async (fleet) => {
      repairAll(fleet, "x", "c");
      await rr(fleet, 3);
    }],
    ["a device on 0.9.0 typing the password anew in between", async (fleet) => {
      typeInto(fleet[2], "x", "V2");
      await rr(fleet, 3);
    }],
    ["a device on 0.8.7 typing the password anew in between", async (fleet) => {
      typeInto(fleet[3], "x", "O2");
      await rr(fleet, 3);
    }],
  ];
  for (const kind of [undefined, "mail" as const]) {
    for (const [name, between] of lives) {
      it(`${kind ?? "calendar"}: the mark lives through ${name}: D follows a password typed later elsewhere, and keeps one typed over it, as on main`, async () => {
        const follows = await life(false, kind, between, false);
        expect(follows.marked, "the repair set the mark").toBe(true);
        expect(follows.slots[1], "D follows NEW").toBe("NEW");
        const typed = await life(false, kind, between, true);
        const typedOnMain = await life(true, kind, between, true);
        expect(typedOnMain.slots[1], "on main D keeps MINE").toBe("MINE");
        expect(typed.slots[1], `here ${typed.slots.join("/")}, main ${typedOnMain.slots.join("/")}`).toBe("MINE");
        expect(noWorseThanMain(typed.slots, typedOnMain.slots, "MINE")).toEqual([]);
      });
    }
    it(`${kind ?? "calendar"}: the mark goes with a lost key: the slot counts as typed then, as on main`, async () => {
      const lost = await life(false, kind, async (fleet, d) => {
        d.keyring.delete(SECRETS_MARK_KEY_SLOT);
        await rr(fleet, 2);
      }, false);
      expect(lost.marked).toBe(true);
      expect(lost.mark, "no mark after the loss").toBeUndefined();
      expect(lost.slots[1], "D keeps P1, as on main").toBe("P1");
      const onMain = await life(true, kind, async (fleet, d) => {
        d.keyring.delete(SECRETS_MARK_KEY_SLOT);
        await rr(fleet, 2);
      }, false);
      expect(onMain.slots[1]).toBe("P1");
    });
    it(`${kind ?? "calendar"}: the mark does not outlive "Remove account": an account connected again under the name on D follows a password typed later elsewhere, also over one typed there before (where main keeps the earlier one there)`, async () => {
      const again = async (onMain: boolean, typeOnD: boolean) => life(onMain, kind, async (fleet, d) => {
        const [n0] = fleet;
        await removeOnPurpose(n0, "x");
        for (const other of fleet.slice(1)) await leftByProfile(other, "x");
        await rr(fleet, 3);
        expect(onMain || d.meta?.carriedReceived === undefined || Object.keys(d.meta.carriedReceived).length === 0, "the mark went with the account").toBe(true);
        for (const dev of fleet) dev.rows.push({ id: "x", user: "finn@example.test", kind, at: "b" });
        typeInto(n0, "x", "Q");
        await rr(fleet, 3);
      }, typeOnD);
      const follows = await again(false, false);
      expect(follows.mark, "no mark on the account connected again").toBeUndefined();
      expect(follows.slots[1]).toBe("NEW");
      // MINE, typed on D before NEW was typed on N0, gives way to the later one: under a name a removal took
      // place under, a password typed over a received one begins anew and follows (`removalNoted`, tenth round,
      // H2). Main does so for a calendar; for a mailbox it keeps the earlier MINE on D, and NEW never reaches it.
      // No device loses a password main keeps.
      const typed = await again(false, true);
      const typedOnMain = await again(true, true);
      expect(typed.mark, "no mark on the account connected again").toBeUndefined();
      expect(typedOnMain.slots[1]).toBe(kind === "mail" ? "MINE" : "NEW");
      expect(typed.slots.slice(0, 2), `main ${typedOnMain.slots.join("/")}`).toEqual(["NEW", "NEW"]);
      expect(typed.slots.slice(2), "the devices on 0.9.0 and 0.8.7 end as on main").toEqual(typedOnMain.slots.slice(2));
      expect(noWorseThanMain(typed.slots, typedOnMain.slots, "NEW")).toEqual([]);
    });
  }
});

describe("without an earlier repair the branch is main (eleventh round, condition 4): a device loses its key while another types", () => {
  // The four cases of the key-loss probe without a repair before it, for a calendar and a mailbox: eight in all.
  for (const kind of [undefined, "mail" as const]) {
    for (const typedOver of [true, false]) {
      for (const typesAfter of [true, false]) {
        it(`${kind ?? "calendar"}: D3 ${typedOver ? "typed over what it received" : "never typed"}, loses its key, ${typesAfter ? "types B14 before its next round" : "types nothing"}; N0 types X — every device and the document as on main`, async () => {
          const run = async (onMain: boolean) => {
            remote = null; clock = 0;
            const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
            const B: Row = { id: "b", user: "gina@example.test", kind, at: "a" };
            const d0 = device("D0", k("new"), [B, K(kind)], 0, "on");
            const d1 = device("D1", k("new"), [B, K(kind)], 0, "on");
            const d3 = device("D3", k("new"), [B, K(kind)], 0, "on");
            const fleet = [d0, d1, d3];
            typeInto(d0, "b", "B2"); typeInto(d0, "k", "K");
            await rr(fleet, 3);
            if (typedOver) { typeInto(d3, "b", "B13"); await rr(fleet, 3); }
            d3.keyring.delete(SECRETS_MARK_KEY_SLOT);
            typeInto(d0, "b", "X");
            if (typesAfter) typeInto(d3, "b", "B14");
            await rr(fleet, 6);
            return [...fleet.map((d) => slotOf(d, "b")), docAt(B, "a").replace(/ r\d+ \w+$/, "")];
          };
          expect(await run(false)).toEqual(await run(true));
        });
      }
    }
  }
});

describe("the search block \"repaired away and back while a device is away\" with a fixed seed (eleventh round, way (a), rule 7)", () => {
  /** A small deterministic generator (mulberry32): the same scenarios on every run. */
  const prng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  type Plan = {
    kind?: "mail"; others: Kind[]; lag: boolean[]; earlier: boolean; awayTypedOver: boolean; loss: "none" | "away" | "other";
    trips: number; typeWhen: number; awayTypes: boolean; repairerTypes: boolean; typist: number;
  };
  const planOf = (seed: number): Plan => {
    const r = prng(seed);
    const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
    const count = r() < 0.5 ? 1 : 2;
    const others = Array.from({ length: count }, () => pick<Kind>(["new", "v090", "v090", "v087"]));
    const trips = r() < 0.3 ? 2 : 1;
    return {
      kind: r() < 0.5 ? undefined : "mail", others, lag: others.map(() => r() < 0.5), earlier: r() < 0.4, awayTypedOver: r() < 0.5,
      loss: pick(["none", "none", "none", "away", "other"] as const), trips, typeWhen: Math.floor(r() * (2 * trips + 1)),
      awayTypes: r() < 0.6, repairerTypes: r() < 0.5, typist: Math.floor(r() * (count + 2)),
    };
  };
  /** R repairs the account away and back while A is away; devices with a lagging profile get the repairs after. */
  const play = async (plan: Plan, onMain: boolean) => {
    remote = null; clock = 0;
    const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
    const X: Row = { id: "x", user: "hugo@example.test", kind: plan.kind, at: "a" };
    const rep = device("R", k("new"), [X, K(plan.kind)], 0, "on");
    const others = plan.others.map((old, i) => device(`O${i}`, k(old), [X, K(plan.kind)], 0, "on"));
    const away = device("A", k("new"), [X, K(plan.kind)], 0, "on");
    const fleet = [rep, ...others, away];
    const last = new Map<Device, string>();
    let n = 0;
    const type = (d: Device) => { const p = `T${++n}`; typeInto(d, "x", p); last.set(d, p); };
    type(fleet[plan.typist]); typeInto(rep, "k", "K");
    await rr(fleet, 3);
    let home: At = "a";
    if (plan.earlier) { repairAll(fleet, "x", "b"); await rr(fleet, 3); home = "b"; }
    if (plan.awayTypedOver) { type(away); await rr([away], 1); }
    if (plan.loss === "away") away.keyring.delete(SECRETS_MARK_KEY_SLOT);
    if (plan.loss === "other") fleet.find((d) => d !== away && d.kind === "new")?.keyring.delete(SECRETS_MARK_KEY_SLOT);
    const steps: At[] = [];
    for (let t = 0; t < plan.trips; t++) steps.push(home === "a" ? "b" : "a", home);
    const inStep = [rep, ...others.filter((_, i) => !plan.lag[i])];
    const lagging = others.filter((_, i) => plan.lag[i]);
    let stepNo = 0;
    const maybeType = () => { if (plan.awayTypes && stepNo++ === plan.typeWhen) type(away); };
    maybeType();
    for (const to of steps) { repairAll(inStep, "x", to); await rr(inStep, 1); maybeType(); }
    if (plan.repairerTypes) { type(rep); await rr([rep], 1); }
    for (const to of steps) { repairAll(lagging, "x", to); await rr(lagging, 1); }
    repairAll([away], "x", home);
    await rr(fleet, 6);
    return fleet.map((d) => ({ slot: slotOf(d, "x"), typed: last.get(d) }));
  };
  // The scenarios 1–120 in two blocks, and some a wider run of the same block (121–2 120) found, each
  // with an earlier repair: a password typed over a carried one stayed "received" under the account's
  // old name, where a device on 0.8.7 had written (806), or above a tombstone of another device on the
  // device that repaired (1760); a device on 0.9.0 or 0.8.7 then sent the older one again.
  const found = [187, 359, 440, 668, 694, 806, 808, 858, 914, 1760, 1985];
  for (const [label, seeds] of [
    ["1–60", Array.from({ length: 60 }, (_, i) => i + 1)],
    ["61–120", Array.from({ length: 60 }, (_, i) => i + 61)],
    [found.join(", "), found],
  ] as const) {
    it(`scenarios ${label}: no device ends without the password it typed last where main keeps it`, async () => {
      const worse: string[] = [];
      for (const seed of seeds) {
        const plan = planOf(seed);
        const here = await play(plan, false);
        const onMain = await play(plan, true);
        here.forEach((h, i) => {
          if (h.typed && onMain[i].slot === h.typed && h.slot !== h.typed) worse.push(`seed ${seed} device ${i}: ${h.slot} where main keeps ${h.typed} (${JSON.stringify(plan)})`);
        });
      }
      expect(worse).toEqual([]);
    }, 120_000);
  }
});

describe("an account connected anew under a name another account left with a repair, with a fixed seed (twelfth round)", () => {
  const prng = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const planOf = (seed: number) => {
    const r = prng(seed);
    const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
    const count = r() < 0.5 ? 1 : 2;
    const others = Array.from({ length: count }, () => pick<Kind>(["new", "v090", "v090", "v087"]));
    const n = count + 2;
    return {
      kind: r() < 0.5 ? undefined : ("mail" as const), others, lag: others.map(() => r() < 0.4), typist: Math.floor(r() * n),
      removeX: r() < 0.6, remover: Math.floor(r() * n), connector: Math.floor(r() * n), connectorTypes: r() < 0.7,
      second: r() < 0.6 ? Math.floor(r() * n) : -1, secondEarly: r() < 0.5, xTypesAfter: r() < 0.3 ? Math.floor(r() * n) : -1,
      backOnto: r() < 0.6, backer: Math.floor(r() * n), backTypes: r() < 0.7, backAgain: r() < 0.6,
    };
  };
  const play = async (plan: ReturnType<typeof planOf>, onMain: boolean) => {
    remote = null; clock = 0;
    const k = (start: Kind): Kind => (onMain && start === "new" ? "v090" : start);
    const X: Row = { id: "x", user: "hugo@example.test", kind: plan.kind, at: "a" };
    const Y: Row = { id: "y", user: "hugo@example.test", kind: plan.kind, at: "a" };
    const rep = device("R", k("new"), [X, K(plan.kind)], 0, "on");
    const others = plan.others.map((old, i) => device(`O${i}`, k(old), [X, K(plan.kind)], 0, "on"));
    const dev = device("D", k("new"), [X, K(plan.kind)], 0, "on");
    const fleet = [rep, ...others, dev];
    const inStep = [rep, ...others.filter((_, i) => !plan.lag[i]), dev];
    const lagging = others.filter((_, i) => plan.lag[i]);
    const last = new Map<Device, string>();
    const lastX = new Map<Device, string>();
    let n = 0;
    const type = (d: Device, row: string) => { const p = `${row.toUpperCase()}${++n}`; typeInto(d, row, p); if (row === "y") last.set(d, p); };
    type(fleet[plan.typist], "x"); typeInto(rep, "k", "K");
    await rr(fleet, 3);
    repairAll(inStep, "x", "b"); await rr(inStep, 1);
    const remover = inStep[plan.remover % inStep.length];
    if (plan.removeX) {
      await removeOnPurpose(remover, "x");
      for (const d of inStep) if (d !== remover) await leftByProfile(d, "x");
      await rr(inStep, 1);
    }
    const connector = inStep[plan.connector % inStep.length];
    for (const d of inStep) d.rows.push({ ...Y });
    if (plan.connectorTypes) type(connector, "y");
    const second = plan.second >= 0 ? inStep[plan.second % inStep.length] : null;
    if (second && plan.secondEarly) type(second, "y");
    await round(connector);
    await rr(inStep, 1);
    if (second && !plan.secondEarly) { type(second, "y"); await rr(inStep, 1); }
    if (plan.xTypesAfter >= 0 && !plan.removeX) { type(inStep[plan.xTypesAfter % inStep.length], "x"); await rr(inStep, 1); }
    if (plan.backOnto && !plan.removeX) {
      // A device removes the account connected anew and repairs the first one back onto its name.
      const backer = inStep[plan.backer % inStep.length];
      await removeOnPurpose(backer, "y");
      for (const d of inStep) if (d !== backer) await leftByProfile(d, "y");
      repairAll(inStep, "x", "a");
      if (plan.backTypes) { const p = `X${++n}`; typeInto(backer, "x", p); lastX.set(backer, p); }
      await rr(inStep, 1);
      if (plan.backAgain) { const p = `X${++n}`; typeInto(backer, "x", p); lastX.set(backer, p); await rr(inStep, 1); }
    }
    for (const d of lagging) { repairAll([d], "x", "b"); if (plan.removeX) removedByProfile(d, "x"); d.rows.push({ ...Y }); }
    await rr(lagging, 1);
    if (plan.backOnto && !plan.removeX) { for (const d of lagging) { removedByProfile(d, "y"); repairAll([d], "x", "a"); } await rr(lagging, 1); }
    await rr(fleet, 6);
    return fleet.flatMap((d) => [{ slot: slotOf(d, "y"), typed: last.get(d) }, { slot: slotOf(d, "x"), typed: lastX.get(d) }]);
  };
  // A second account of the same user is connected under the name the first one left; on `main` the
  // name holds the tombstone of that absence, so a password typed into it is typed here. Some scenarios
  // remove it again and repair the first account back onto the name, typing there.
  it("scenarios 1–300: no device ends with an older password than it typed last where main keeps that one", async () => {
    const worse: string[] = [];
    const num = (x: string) => (/^[XY](\d+)$/.test(x) ? Number(x.slice(1)) : -1);
    for (let seed = 1; seed <= 300; seed++) {
      const plan = planOf(seed);
      const here = await play(plan, false);
      const onMain = await play(plan, true);
      here.forEach((h, i) => {
        // The account removed again is not compared: a device on 0.9.0 keeps a mailbox's slot the profile took away.
        if (i % 2 === 0 && plan.backOnto && !plan.removeX) return;
        if (h.typed && onMain[i].slot === h.typed && h.slot !== h.typed && num(h.slot) < num(h.typed)) worse.push(`seed ${seed} slot ${i}: ${h.slot} where main keeps ${h.typed} (${JSON.stringify(plan)})`);
      });
    }
    expect(worse).toEqual([]);
  }, 120_000);
});
