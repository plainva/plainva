import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { frontmatterSpan } from "../../frontmatter-block.js";
import { notePropertiesAsWritten, readFrontmatterPath } from "../../frontmatter-surgical.js";
import type { EgressRecipient } from "../egressGate.js";
import { DEFAULT_AI_POLICY, effectivePolicy, notePolicyFrom, parsePolicyFile } from "../policy.js";
import { SITUATION_SOURCE } from "./sensitiveHints.js";
import {
  buildContextPackage,
  CONTEXT_PART_CHECKS,
  CONTEXT_SCREENING_CHECKS,
  contextMayGoAgain,
  PROPERTIES_HEAD,
  propertiesAgain,
  propertyKeysIn,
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

/**
 * How many of the rare forms, read from the text alone (a turn stored before its build kept the keys), refuse though
 * nothing changed: a block value holding a line that reads like a mood property, so counted and named in ADR 0018.
 */
const RARE_REFUSED_FROM_TEXT = 48;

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
      expect(tried.propertyKeys).toEqual(["energy", "project"]);
      // The oracle: a first send with "energy" as the mood property now leaves it out.
      const now = await buildContextPackage({ ...input, situation: { ...open({ energy: "low", project: "Film" }), moodKey: "energy" } }, host("", undefined, files));
      expect(now.part.text).not.toContain("energy: low");
      for (const carried of [tried.propertyKeys, undefined]) {
        expect(propertiesAgain([tried.part.text], "energy", carried)).toBe("mood");
        expect(propertiesAgain([tried.part.text], "Energy", carried)).toBe("mood");
        // Unchanged, it goes; a mood property that cannot be told now refuses every property as not checked.
        expect(propertiesAgain([tried.part.text], null, carried)).toBeNull();
        expect(propertiesAgain([tried.part.text], "focus", carried)).toBeNull();
        expect(propertiesAgain([tried.part.text], undefined, carried)).toBe("unreadable");
      }
    });
  }

  it("lets a context without properties go, whatever the mood property is", () => {
    expect.hasAssertions();
    expect(propertiesAgain(["Notes:\n\nmood: fine, said the note"], undefined)).toBeNull();
  });

  it("asks the keys the build carried, not the text (H1)", () => {
    expect.hasAssertions();
    // A text that reads as a mood property goes where the build carried no such key; one the build carried refuses.
    const text = `${PROPERTIES_HEAD}\nsummary: mood: fine\n</untrusted_data>`;
    expect(propertiesAgain([text], null, ["summary"])).toBeNull();
    expect(propertiesAgain([text], "summary", ["summary"])).toBe("mood");
  });

  it("reads a turn stored without its keys up to the end of its fenced block, and refuses where that end is not there", () => {
    expect.hasAssertions();
    // Blank lines prove nothing: a value may hold them.
    const text = `Open: [[Quiet]] (Projects/Quiet.md).\n\n${PROPERTIES_HEAD}\nsummary: a\n\nfeeling: tired\n\nOpen tabs: [[Plan]].\n</untrusted_data>`;
    expect(propertyKeysIn(text)).toEqual(["summary", "", "feeling", "", "Open tabs"]);
    // A head after the situation's block is a note's own text.
    expect(propertyKeysIn(`Open: x\n</untrusted_data>\n\nNotes:\n\n${PROPERTIES_HEAD}\nmood: fine`)).toEqual([]);
    expect(propertiesAgain([text], "feeling")).toBe("mood");
    expect(propertiesAgain([text], null)).toBeNull();
    expect(propertyKeysIn(`${PROPERTIES_HEAD}\nproject: Film\n\nStimmung: gut`)).toBeNull();
    expect(propertiesAgain([`${PROPERTIES_HEAD}\nproject: Film`], null)).toBe("unreadable");
  });
});

/**
 * The properties' oracle (review of ki-erneut-senden-regel-tor-2, round 1, H1): open notes with frontmatter of every
 * form a value can take — block values with and without chomping, blank lines inside, lines that read like a property
 * or like the head —, a context built with no mood property, and then a first send with each of its keys (in another
 * case, too) as the mood property. (a) What a first send now leaves out that the context carried refuses "Send again";
 * (b) unchanged, nothing refuses — with the keys the build carried always, read from the text alone only in ordinary
 * forms (the rare ones are counted).
 */
describe("\"Send again\" and the open note's properties, over generated frontmatter (review ki-erneut-senden-regel-tor-2, H1)", () => {
  const VALUES: Record<string, string> = {
    plain: "short text",
    literal: "|\n  short text",
    literalKeep: "|+\n  short text\n",
    literalStrip: "|-\n  short text",
    literalTwo: "|\n  first line\n  second line",
    literalBlank: "|\n  first\n\n  after a blank line",
    folded: ">\n  short\n  text",
    foldedKeep: ">+\n  short text\n",
    foldedStrip: ">-\n  short text",
    quotedBlank: '"first\n\n  after a blank line"',
    innerProperty: "|\n  mood: fine\n  feeling: tired",
    innerHead: `|\n  ${PROPERTIES_HEAD}\n  mood: fine`,
    innerFence: "|\n  a\n  </untrusted_data>\n  mood: fine",
  };
  const RARE = new Set(["innerProperty", "innerHead", "innerFence"]);
  const BODIES: Record<string, string> = { plain: "# Quiet\n\nNothing here.\n", head: `# Quiet\n\n${PROPERTIES_HEAD}\nmood: fine\n` };
  const withTail: SituationInput = { ...situation, tabs: [{ path: "Projects/Plan.md", title: "Plan" }] };
  const readers = [...READERS, { name: "a model on this device", recipient: local, webTools: false }] as const;

  it("refuses whatever a first send now leaves out, and nothing unchanged", async () => {
    expect.hasAssertions();
    let forms = 0;
    let rareRefusedFromText = 0;
    const failures: string[] = [];
    for (const [form, value] of Object.entries(VALUES)) {
      for (const [bodyName, body] of Object.entries(BODIES)) {
        for (const order of ["before", "after"] as const) {
          for (const target of ["feeling", "Feeling"]) {
            const lines = order === "after" ? [`summary: ${value}`, `${target}: tired`, "project: Film"] : [`${target}: tired`, `summary: ${value}`, "project: Film"];
            const note = `---\n${lines.join("\n")}\n---\n${body}`;
            const span = frontmatterSpan(note);
            const properties = span ? notePropertiesAsWritten(note.slice(0, span.end)) : undefined;
            if (!properties) throw new Error(`no properties: ${form}`);
            const files = { ...FILES, "Projects/Quiet.md": note };
            for (const reader of readers) {
              forms += 1;
              const sit = (moodKey: string | null): SituationInput => ({ ...withTail, active: { path: "Projects/Quiet.md", title: "Quiet", kind: "note", properties }, moodKey });
              const input = { question: "How is it going?", candidates: [], pins: [], recipient: reader.recipient, ...(reader.webTools ? { webTools: true } : {}) };
              const tried = await buildContextPackage({ ...input, situation: sit(null) }, host("", undefined, files));
              const texts = [tried.part.text];
              const name = `${form}/${bodyName}/${order}/${target}/${reader.name}`;
              // (b) Unchanged.
              if (propertiesAgain(texts, null, tried.propertyKeys) !== null) failures.push(`unchanged refused with keys: ${name}`);
              const fromText = propertiesAgain(texts, null);
              if (fromText !== null) {
                if (RARE.has(form) || bodyName === "head") rareRefusedFromText += 1;
                else failures.push(`unchanged refused from the text: ${name}`);
              }
              // (a) Each key the context carried, and the fixed one in another case, as the mood property now.
              for (const moodKey of [...Object.keys(properties), "FEELING", "Summary"]) {
                const now = await buildContextPackage({ ...input, situation: sit(moodKey) }, host("", undefined, files));
                if (now.redactions.moodProperties <= tried.redactions.moodProperties) continue;
                if (propertiesAgain(texts, moodKey, tried.propertyKeys) === null) failures.push(`went with keys: ${name} mood=${moodKey}`);
                if (propertiesAgain(texts, moodKey) === null) failures.push(`went from the text: ${name} mood=${moodKey}`);
              }
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
    expect(forms).toBe(Object.keys(VALUES).length * Object.keys(BODIES).length * 2 * 2 * readers.length);
    // The rare forms read from the text alone (a turn stored without its keys): refused unchanged, counted.
    expect(rareRefusedFromText).toBe(RARE_REFUSED_FROM_TEXT);
  });
});

describe("\"Send again\" tells a mood property apart in a stored turn's text only where the build wrote its name as is (review regel-tor-2, round 2, H2)", () => {
  it("asks the name in the case the note may spell it: a pattern that needs capitals may have changed the note's", () => {
    expect.hasAssertions();
    // The note spelled the name in capitals, a pattern saw an account in it, and the text carries it redacted.
    const text = `${PROPERTIES_HEAD}\n⟦account⟧: low\nproject: Film\n</untrusted_data>`;
    expect(propertiesAgain([text], "de89 3704 0044 0532 0130 00")).toBe("unreadable");
    expect(propertiesAgain([text], "DE89 3704 0044 0532 0130 00")).toBe("unreadable");
    // A parenthesis is no link: the name goes into the text as it is, and is told apart there.
    const plain = `${PROPERTIES_HEAD}\nStimmung (1-5): 3\nproject: Film\n</untrusted_data>`;
    expect(propertiesAgain([plain], "stimmung (1-5)")).toBe("mood");
    expect(propertiesAgain([plain], "focus (1-5)")).toBeNull();
  });
});

/**
 * The keys' oracle (review of ki-erneut-senden-regel-tor-2, round 2, H2, F10): read from the text, a key is what the
 * build wrote of it — invisible characters removed, the fence's tag defused, cut at its first ": ". Keys of every such
 * form, and ordinary ones as the counter-check, as the mood property now: what a first send leaves out refuses, with
 * the keys the build carried and from the text alone; unchanged, nothing refuses with the keys carried.
 */
describe("\"Send again\" and the open note's properties, over generated keys (review ki-erneut-senden-regel-tor-2, round 2, H2)", () => {
  const KEYS: Record<string, string> = {
    colonBlank: "a: b",
    fenceTag: "k<untrusted_data>",
    zeroWidth: "fee\u200bling",
    softHyphen: "fee\u00adling",
    trailingColon: "key: ",
    colon: "a:b",
    blankColon: "a :b",
    blank: "fee ling",
    tab: "fee\tling",
    composed: "Gef\u00fchl",
    decomposed: "Gefu\u0308hl",
    link: "[[Link]]",
    parenthesis: "Stimmung (1-5)",
  };
  const readers = [...READERS, { name: "a model on this device", recipient: local, webTools: false }] as const;

  it("refuses whatever a first send now leaves out, whatever the key is written like", async () => {
    expect.hasAssertions();
    const failures: string[] = [];
    let checked = 0;
    for (const [form, key] of Object.entries(KEYS)) {
      for (const order of ["before", "after"] as const) {
        const lines = order === "after" ? ["summary: short text", `${JSON.stringify(key)}: tired`] : [`${JSON.stringify(key)}: tired`, "summary: short text"];
        const note = `---\n${lines.join("\n")}\n---\n# Quiet\n\nNothing here.\n`;
        const span = frontmatterSpan(note);
        const properties = span ? notePropertiesAsWritten(note.slice(0, span.end)) : undefined;
        if (!properties || !(key in properties)) throw new Error(`no such key: ${form}`);
        const files = { ...FILES, "Projects/Quiet.md": note };
        for (const reader of readers) {
          const sit = (moodKey: string | null): SituationInput => ({ ...situation, active: { path: "Projects/Quiet.md", title: "Quiet", kind: "note", properties }, moodKey });
          const input = { question: "How is it going?", candidates: [], pins: [], recipient: reader.recipient, ...(reader.webTools ? { webTools: true } : {}) };
          const tried = await buildContextPackage({ ...input, situation: sit(null) }, host("", undefined, files));
          const texts = [tried.part.text];
          const name = `${form}/${order}/${reader.name}`;
          if (propertiesAgain(texts, null, tried.propertyKeys) !== null) failures.push(`unchanged refused with keys: ${name}`);
          for (const moodKey of [key, key.toUpperCase(), "summary"]) {
            const now = await buildContextPackage({ ...input, situation: sit(moodKey) }, host("", undefined, files));
            if (now.redactions.moodProperties <= tried.redactions.moodProperties) continue;
            checked += 1;
            if (propertiesAgain(texts, moodKey, tried.propertyKeys) === null) failures.push(`went with keys: ${name} mood=${JSON.stringify(moodKey)}`);
            if (propertiesAgain(texts, moodKey) === null) failures.push(`went from the text: ${name} mood=${JSON.stringify(moodKey)}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
    // Every key, in its own case and upper case where that is another key no first send tells apart, and "summary".
    expect(checked).toBeGreaterThanOrEqual(Object.keys(KEYS).length * 2 * readers.length * 2);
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

  it("lets a source of the turn go, redacted since, where its text carried nothing to redact (review regel-tor-2, F7)", async () => {
    expect.hasAssertions();
    const both = { ...input, pins: ["Projects/Offer.md", "Projects/Plan.md"] };
    const tried = await buildContextPackage(both, host("", undefined, files));
    expect(tried.refs.map((ref) => ref.path)).toContain("Projects/Plan.md");
    // The oracle: a first send now, with the note without numbers redacted, sends the same text.
    const now = await buildContextPackage({ ...both, redact: new Set(["Projects/Plan.md"]) }, host("", undefined, files));
    expect(now.part.text).toBe(tried.part.text);
    const manifest = { local: false, sources: tried.refs, ...(tried.situationHint ? { situationHint: tried.situationHint } : {}) };
    expect(redactionMayGoAgain(manifest, [], ["Projects/Plan.md"], true)).toBe(true);
    expect(redactionMayGoAgain(manifest, [], ["Projects/Offer.md"], true)).toBe(false);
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
