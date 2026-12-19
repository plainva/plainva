import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { readFrontmatterPath } from "../../frontmatter-surgical.js";
import type { EgressRecipient } from "../egressGate.js";
import { DEFAULT_AI_POLICY, effectivePolicy, notePolicyFrom, parsePolicyFile } from "../policy.js";
import { SITUATION_SOURCE } from "./sensitiveHints.js";
import {
  buildContextPackage,
  CONTEXT_PART_CHECKS,
  CONTEXT_SCREENING_CHECKS,
  contextMayGoAgain,
  PROPERTIES_HEAD,
  propertiesMayGoAgain,
  redactionMayGoAgain,
  SITUATION_LINE_CHECKS,
  type ContextBuildHost,
  type ContextBuildInput,
  type PackageGists,
  type SituationInput,
} from "./package.js";

/**
 * "Send again" never carries more of a context than a first send would now (review ki-erneut-senden-regel-tor, M1/M2):
 * for each kind of part the package builds, a context built while a rule allowed it, the rule set, and then — the
 * oracle — the package a first send would build now set against what `contextMayGoAgain` says of the context as it
 * went. Where the first send now leaves something out that the context carried, it refuses; where nothing changed, it
 * lets it go. For a cloud, and for a model on this device with the internet's tools.
 */

const cloud: EgressRecipient = { kind: "cloud", provider: "p", model: "m" };
const local: EgressRecipient = { kind: "local", provider: "ollama", model: "m" };
const situation: SituationInput = { now: "2026-10-01 09:00", weekday: "Thursday", calendarDay: "2026-10-01", journalDay: "2026-10-01", active: null, tabs: [], tasks: [], events: [], dailyNote: null };

const FILES: Record<string, string> = {
  "Projects/Offer.md": "# Offer\n\nRates as in [[Salaries]]; hourly rate 95.\n",
  "Projects/Plan.md": "# Plan\n\nShoot in spring, see [[Salaries]].\n",
  "Projects/Quiet.md": "# Quiet\n\nNothing here.\n",
  "Journal/Monday.md": "# Monday\n\nSee [[Salaries]].\n",
  "Private/Salaries.md": "# Salaries\n\nsecret salaries\n",
};

/** The vault's rules before the click ("") and after it: `Private/` kept from the cloud and from the internet. */
const KEPT = "folders:\n  Private/:\n    cloud: deny\n    web: deny\n";

function host(rulesFile: string, gists?: PackageGists, files: Record<string, string> = FILES): ContextBuildHost {
  const rules = rulesFile ? parsePolicyFile(rulesFile).rules : [];
  return {
    async policyOf(path, content) {
      const source = content ?? files[path] ?? "";
      const plainva = readFrontmatterPath(source, ["plainva"]);
      return effectivePolicy(path, notePolicyFrom(plainva === undefined ? {} : { plainva }), rules, DEFAULT_AI_POLICY);
    },
    async resolveLink(target) {
      return Object.keys(files).find((p) => p.endsWith(`/${target}.md`)) ?? null;
    },
    async readNote(path) {
      return files[path] === undefined ? null : { title: path.replace(/^.*\//, "").replace(/\.md$/, ""), text: files[path]! };
    },
    ...(gists ? { gists } : {}),
  };
}

const READERS = [
  { name: "a cloud", recipient: cloud, webTools: false },
  { name: "a model on this device with the internet's tools", recipient: local, webTools: true },
] as const;

/** The context a try carried, the one a first send builds now, and what "Send again" says of the first. */
async function oracle(input: Omit<ContextBuildInput, "recipient" | "webTools">, reader: (typeof READERS)[number], before: ContextBuildHost, after: ContextBuildHost) {
  const full = { ...input, recipient: reader.recipient, ...(reader.webTools ? { webTools: true } : {}) };
  const tried = await buildContextPackage(full, before);
  const now = await buildContextPackage(full, after);
  const again = await contextMayGoAgain(
    { recipient: reader.recipient, webTools: reader.webTools, question: input.question, sources: tried.refs, from: tried.refs.map((ref) => ref.path), texts: [tried.part.text] },
    after,
  );
  return { tried: tried.part.text, now: now.part.text, again };
}

describe("\"Send again\" asks a context as a first send would build it now (review ki-erneut-senden-regel-tor, M1/M2)", () => {
  for (const reader of READERS) {
    it(`a link in the evidence, for ${reader.name}: kept back since, refused; nothing changed, it goes`, async () => {
      expect.hasAssertions();
      const input = { question: "What are the rates?", situation, candidates: [], pins: ["Projects/Offer.md"] };
      const set = await oracle(input, reader, host(""), host(KEPT));
      expect(set.tried).toContain("[[Salaries]]");
      expect(set.now).not.toContain("[[Salaries]]");
      expect(set.again).toBe(false);
      expect((await oracle(input, reader, host(KEPT), host(KEPT))).again).toBe(true);
      expect((await oracle(input, reader, host(""), host(""))).again).toBe(true);
    });

    it(`a note found by a word only its link holds, for ${reader.name}: the link withheld since, refused`, async () => {
      expect.hasAssertions();
      // Named in the map only: no word of the note goes, so no link of it stands in the context to be read.
      const input = { question: "What about the salaries?", situation, candidates: [[{ path: "Journal/Monday.md", title: "Monday", signals: { lexical: 1 } }]], pins: [], budget: { evidence: 0, cards: 0 } };
      const set = await oracle(input, reader, host(""), host(KEPT));
      expect(set.tried).toContain("Journal/Monday.md");
      expect(set.tried).not.toContain("[[Salaries]]");
      expect(set.now).not.toContain("Journal/Monday.md");
      expect(set.again).toBe(false);
      expect((await oracle(input, reader, host(""), host(""))).again).toBe(true);
    });

    for (const tier of ["card", "map"] as const) {
      it(`a note's gist in the ${tier}, for ${reader.name}: its note holds a link back since, refused`, async () => {
        expect.hasAssertions();
        // A card's gist keeps every sentence with a link verbatim; the map's is a line of its own.
        const gist = tier === "card" ? "Shoot in spring, see [[Salaries]]." : "A plan to shoot in spring.";
        const gists: PackageGists = { section: async () => (tier === "card" ? gist : null), note: async (path) => (path === "Projects/Plan.md" ? gist : null), area: async () => null, vault: async () => null };
        const input = { question: "When do we shoot?", situation, candidates: [[{ path: "Projects/Plan.md", title: "Plan", signals: { edited: 0.1 } }]], pins: [], budget: { evidence: 0, cards: tier === "card" ? 1 : 0 } };
        const set = await oracle(input, reader, host("", gists), host(KEPT, gists));
        expect(set.tried).toContain(gist);
        expect(set.now).not.toContain(gist);
        expect(set.again).toBe(false);
        expect((await oracle(input, reader, host("", gists), host("", gists))).again).toBe(true);
      });
    }
  }

  it("an area's gist, for a cloud: a note of the area kept back since, refused; nothing changed, it goes", async () => {
    expect.hasAssertions();
    const files = { ...FILES, "Projects/Secret.md": "# Secret\n\nThe Lisbon office.\n" };
    const gistsOf = (vault: Record<string, string>): PackageGists => ({
      section: async () => null,
      note: async () => null,
      area: async (area) => (area === "Projects" ? "Film projects and the Lisbon office." : null),
      vault: async () => "Notes of a small film studio.",
      notes: async (area) => Object.keys(vault).filter((path) => area === null || path.startsWith(`${area}/`)).map((path) => ({ path, text: vault[path]! })),
    });
    const gists = gistsOf(files);
    const reader = READERS[0];
    const input = { question: "What is quiet?", situation, candidates: [], pins: ["Projects/Quiet.md"] };
    const after: Record<string, string> = { ...files, "Projects/Secret.md": "---\nplainva:\n  ai:\n    cloud: deny\n---\n# Secret\n\nThe Lisbon office.\n" };
    const set = await oracle(input, reader, host("", gists, files), host("", gistsOf(after), after));
    expect(set.tried).toContain("Film projects and the Lisbon office.");
    expect(set.now).not.toContain("Film projects and the Lisbon office.");
    expect(set.again).toBe(false);
    expect((await oracle(input, reader, host("", gists, files), host("", gists, files))).again).toBe(true);
    // A run with the internet's tools is given no area's gist at all: carried by the turn, it refuses.
    const tried = await buildContextPackage({ ...input, recipient: cloud }, host("", gists, files));
    expect(await contextMayGoAgain({ recipient: cloud, webTools: true, question: input.question, sources: tried.refs, from: ["Projects/Quiet.md"], texts: [tried.part.text] }, host("", gists, files))).toBe(false);
  });

  it("reads a link from every note the texts belong to: the same name in two folders, one kept back (F8, M13)", async () => {
    expect.hasAssertions();
    const files: Record<string, string> = { "A/Here.md": "# Here\n\nSee [[Notes]].\n", "A/Notes.md": "# Notes\n\nfine\n", "B/There.md": "# There\n", "B/Notes.md": "# Notes\n\nsecret\n" };
    const byFolder: ContextBuildHost = {
      ...host("folders:\n  B/:\n    cloud: deny\n", undefined, files),
      // A link is placed from the note it stands in: its own folder first.
      async resolveLink(target, from) {
        const folder = from.slice(0, from.lastIndexOf("/") + 1);
        return files[`${folder}${target}.md`] === undefined ? null : `${folder}${target}.md`;
      },
    };
    const ask = (from: string[]) => contextMayGoAgain({ recipient: cloud, webTools: false, question: "q", sources: [], from, texts: ["See [[Notes]]."] }, byFolder);
    expect(await ask(["A/Here.md"])).toBe(true);
    expect(await ask(["A/Here.md", "B/There.md"])).toBe(false);
  });

  it("a model on this device without the internet's tools is given every context as it went", async () => {
    expect.hasAssertions();
    const input = { question: "What are the rates?", situation, candidates: [], pins: ["Projects/Offer.md"] };
    const tried = await buildContextPackage({ ...input, recipient: cloud }, host(""));
    expect(await contextMayGoAgain({ recipient: local, webTools: false, question: input.question, sources: tried.refs, from: ["Projects/Offer.md"], texts: [tried.part.text] }, host(KEPT))).toBe(true);
  });
});

describe("every list the package fills says what \"Send again\" asks of it (review ki-erneut-senden-regel-tor)", () => {
  it("names each one, as often as it is filled", () => {
    expect.hasAssertions();
    const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "package.ts"), "utf8");
    const start = source.indexOf("export async function buildContextPackage(");
    const body = source.slice(start, source.indexOf("\n}\n", start));
    const pushes: Record<string, number> = {};
    for (const match of body.matchAll(/\b([A-Za-z_]+)\.(?:push|unshift)\(/g)) pushes[match[1]!] = (pushes[match[1]!] ?? 0) + 1;
    const named = Object.fromEntries(Object.entries(CONTEXT_PART_CHECKS).map(([list, entry]) => [list, entry.pushes]));
    // A new list, or a new place a list is filled at: say in CONTEXT_PART_CHECKS what "Send again" asks of it.
    expect(pushes).toEqual(named);
    expect(Object.values(CONTEXT_PART_CHECKS).every((entry) => entry.checks.length > 0)).toBe(true);
  });
});

/** The body of `buildContextPackage`, as the guards below read it. */
function packageBody(): string {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "package.ts"), "utf8");
  const start = source.indexOf("export async function buildContextPackage(");
  return source.slice(start, source.indexOf("\n}\n", start));
}

describe("every situation line and every screening says what \"Send again\" asks of it (review ki-erneut-senden-in-den-faden, round 2)", () => {
  it("names each kind of situation line by how it begins, and no line it does not write", () => {
    expect.hasAssertions();
    const heads = new Set<string>();
    for (const line of packageBody().split("\n")) {
      if (!/\blines\.(?:push|unshift)\(/.test(line)) continue;
      for (const literal of line.replaceAll("${PROPERTIES_HEAD}", PROPERTIES_HEAD).matchAll(/`([^`]*)`/g)) {
        const head = literal[1]!.split(/\$\{|\[\[|\\|"/)[0]!.trim();
        if (head) heads.add(head);
      }
    }
    // A new kind of line: say in SITUATION_LINE_CHECKS what "Send again" asks of it.
    expect([...heads].sort()).toEqual(Object.keys(SITUATION_LINE_CHECKS).sort());
    expect(Object.values(SITUATION_LINE_CHECKS).every((checks) => checks.length > 0)).toBe(true);
  });

  it("names each place a text is screened or a property left out, as often as it is", () => {
    expect.hasAssertions();
    const body = packageBody();
    const calls = Object.fromEntries(Object.keys(CONTEXT_SCREENING_CHECKS).map((name) => [name, [...body.matchAll(new RegExp(`(?<![\\w.])${name}\\(`, "g"))].length]));
    const named = Object.fromEntries(Object.entries(CONTEXT_SCREENING_CHECKS).map(([name, entry]) => [name, entry.calls]));
    expect(calls).toEqual(named);
  });
});

/** A valid IBAN: a redactable number the patterns see. */
const IBAN = "DE89 3704 0044 0532 0130 00";

describe("\"Send again\" leaves out the properties a first send leaves out now (review ki-erneut-senden-in-den-faden, round 2)", () => {
  const open = (properties: Record<string, unknown>): SituationInput => ({
    ...situation,
    active: { path: "Projects/Quiet.md", title: "Quiet", kind: "note", properties },
  });
  const files = { ...FILES, "Projects/Quiet.md": "---\nenergy: low\nproject: Film\n---\n# Quiet\n\nNothing here.\n" };

  for (const reader of [...READERS, { name: "a model on this device", recipient: local, webTools: false }] as const) {
    it(`refuses a property that is the mood property now, for ${reader.name}`, async () => {
      expect.hasAssertions();
      const input = { question: "How is it going?", situation: open({ energy: "low", project: "Film" }), candidates: [], pins: [], recipient: reader.recipient, ...(reader.webTools ? { webTools: true } : {}) };
      const tried = await buildContextPackage(input, host("", undefined, files));
      expect(tried.part.text).toContain(`${PROPERTIES_HEAD}\nenergy: low`);
      // The oracle: a first send with "energy" as the mood property now leaves it out.
      const now = await buildContextPackage({ ...input, situation: { ...open({ energy: "low", project: "Film" }), moodKey: "energy" } }, host("", undefined, files));
      expect(now.part.text).not.toContain("energy: low");
      expect(propertiesMayGoAgain([tried.part.text], "energy")).toBe(false);
      expect(propertiesMayGoAgain([tried.part.text], "Energy")).toBe(false);
      // Unchanged, it goes; a mood property that cannot be told now refuses every property line.
      expect(propertiesMayGoAgain([tried.part.text], null)).toBe(true);
      expect(propertiesMayGoAgain([tried.part.text], "focus")).toBe(true);
      expect(propertiesMayGoAgain([tried.part.text], undefined)).toBe(false);
    });
  }

  it("lets a context without properties go, whatever the mood property is", () => {
    expect.hasAssertions();
    expect(propertiesMayGoAgain(["Notes:\n\nmood: fine, said the note"], undefined)).toBe(true);
  });

  it("reads every line under the head as a property, up to the next situation line", () => {
    expect.hasAssertions();
    const text = `Open: [[Quiet]] (Projects/Quiet.md).\n\n${PROPERTIES_HEAD}\nproject: Film\nStimmung: gut\n\nOpen tabs: [[Plan]].`;
    // A fixed mood name refuses even where no first send carried it: the context is read, not trusted.
    expect(propertiesMayGoAgain([text], null)).toBe(false);
    expect(propertiesMayGoAgain([`${PROPERTIES_HEAD}\nproject: Film\n\nStimmung: gut`], null)).toBe(true);
  });
});

describe("\"Send again\" never sends whole what the conversation redacts now (review ki-erneut-senden-in-den-faden, round 2)", () => {
  const files = { ...FILES, "Projects/Offer.md": `# Offer\n\nPay to ${IBAN}, hourly rate 95.\n` };
  const input = { question: "Where do I pay the offer?", situation, candidates: [], pins: ["Projects/Offer.md"], recipient: cloud };

  it("refuses a source redacted since, whose numbers went whole", async () => {
    expect.hasAssertions();
    const tried = await buildContextPackage(input, host("", undefined, files));
    expect(tried.part.text).toContain(IBAN);
    // The oracle: a first send now, with the note redacted, does not carry the number.
    const now = await buildContextPackage({ ...input, redact: new Set(["Projects/Offer.md"]) }, host("", undefined, files));
    expect(now.part.text).not.toContain(IBAN);
    const manifest = { local: false, sources: tried.refs, ...(tried.situationHint ? { situationHint: tried.situationHint } : {}) };
    expect(redactionMayGoAgain(manifest, [], ["Projects/Offer.md"], true)).toBe(false);
    // Redacted then as now, or nothing more redacted: it goes.
    expect(redactionMayGoAgain(manifest, [], [], true)).toBe(true);
    expect(redactionMayGoAgain(manifest, ["Projects/Offer.md"], ["Projects/Offer.md"], true)).toBe(true);
    // Another note redacted since, with nothing of it in the turn: it goes.
    expect(redactionMayGoAgain(manifest, [], ["Projects/Plan.md"], true)).toBe(true);
    // No longer redacted: what went redacted goes as it went.
    expect(redactionMayGoAgain(manifest, ["Projects/Offer.md"], [], true)).toBe(true);
    // A first send redacts for a cloud alone.
    expect(redactionMayGoAgain(manifest, [], ["Projects/Offer.md"], false)).toBe(true);
    // A try that went to this device carries no hints: anything redacted now refuses it.
    expect(redactionMayGoAgain({ ...manifest, local: true }, [], ["Projects/Plan.md"], true)).toBe(false);
  });

  it("refuses the open note's selection where the situation or its note is redacted since", async () => {
    expect.hasAssertions();
    const plain = { ...FILES, "Projects/Quiet.md": "# Quiet\n\nNothing here.\n" };
    const selected: SituationInput = { ...situation, active: { path: "Projects/Quiet.md", title: "Quiet", kind: "note", selection: `Pay to ${IBAN}` } };
    const tried = await buildContextPackage({ ...input, pins: [], situation: selected }, host("", undefined, plain));
    expect(tried.part.text).toContain(IBAN);
    const manifest = { local: false, sources: tried.refs, ...(tried.situationHint ? { situationHint: tried.situationHint } : {}) };
    for (const redacted of [SITUATION_SOURCE, "Projects/Quiet.md"]) {
      const now = await buildContextPackage({ ...input, pins: [], situation: selected, redact: new Set([redacted]) }, host("", undefined, plain));
      expect(now.part.text).not.toContain(IBAN);
      expect(redactionMayGoAgain(manifest, [], [redacted], true)).toBe(false);
    }
  });

  it("refuses the situation's own text — an appointment, a task of no note — where the situation is redacted since", async () => {
    expect.hasAssertions();
    const own: SituationInput = { ...situation, tasks: [{ title: `Transfer to ${IBAN}`, path: null, due: "2026-10-01" }] };
    const tried = await buildContextPackage({ ...input, pins: [], situation: own }, host("", undefined, files));
    expect(tried.part.text).toContain(IBAN);
    const now = await buildContextPackage({ ...input, pins: [], situation: own, redact: new Set([SITUATION_SOURCE]) }, host("", undefined, files));
    expect(now.part.text).not.toContain(IBAN);
    const manifest = { local: false, sources: tried.refs, ...(tried.situationHint ? { situationHint: tried.situationHint } : {}) };
    expect(redactionMayGoAgain(manifest, [], [SITUATION_SOURCE], true)).toBe(false);
    expect(redactionMayGoAgain(manifest, [SITUATION_SOURCE], [SITUATION_SOURCE], true)).toBe(true);
  });

  it("refuses a task of a note that is no source where anything is redacted since", async () => {
    expect.hasAssertions();
    const tasks: SituationInput = { ...situation, tasks: [{ title: `Transfer to ${IBAN}`, path: "Journal/Monday.md", due: "2026-10-01" }] };
    const tried = await buildContextPackage({ ...input, pins: [], situation: tasks }, host("", undefined, files));
    expect(tried.part.text).toContain(IBAN);
    const now = await buildContextPackage({ ...input, pins: [], situation: tasks, redact: new Set(["Journal/Monday.md"]) }, host("", undefined, files));
    expect(now.part.text).not.toContain(IBAN);
    const manifest = { local: false, sources: tried.refs, ...(tried.situationHint ? { situationHint: tried.situationHint } : {}) };
    expect(redactionMayGoAgain(manifest, [], ["Journal/Monday.md"], true)).toBe(false);
  });
});
