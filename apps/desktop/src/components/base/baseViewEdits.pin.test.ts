import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { TextUpdateFiles } from "@plainva/core";
import { lineageBetween, loadBaseConfigText, serializeBaseConfig, writeBaseConfigChange } from "@plainva/ui";
import { activeOf, PIN_OPS, pinFixtures } from "./baseViewEdits.pin.cases";

/**
 * What a view change wrote on `main` before the view edits became one module
 * (R16): every handler of both shells (`baseViewEdits.pin.cases.ts`), on every
 * fixture, through the real write path, byte for byte — once on a file nobody
 * else changed, once on a file another device added a view to meanwhile.
 *
 * The expected bytes are `baseViewEdits.pin.golden.json`, written once at
 * `6d1e1c6f6` (`PIN_WRITE=1`). A later change that makes this red changed what
 * a view change writes: that is never a refactor.
 */

export const GOLDEN = fileURLToPath(new URL("./baseViewEdits.pin.golden.json", import.meta.url));

export interface PinRecord {
  /** The bytes of the file after the change; `null`: the handler refused, nothing written. */
  written: string | null;
  change?: unknown;
  active?: number;
}

/** A storage of one file: what the write path reads and writes. */
export function memoryFile(path: string, text: string): TextUpdateFiles & { text: () => string } {
  let current = text;
  return {
    readTextFile: async (p: string) => {
      if (p !== path) throw new Error(`no file ${p}`);
      return current;
    },
    writeTextFile: async (p: string, t: string) => {
      if (p !== path) throw new Error(`no file ${p}`);
      current = t;
    },
    text: () => current,
  } as TextUpdateFiles & { text: () => string };
}

/** The file as another device left it: one view added at the end. */
export function elsewhere(text: string): string {
  const cfg = loadBaseConfigText(text);
  const views = Array.isArray(cfg.views) ? cfg.views : [];
  return serializeBaseConfig({ ...cfg, views: [...views, { type: "table", name: "Elsewhere", order: ["file.name"] }] });
}

export const ELSEWHERE_FIXTURES = ["zettel", "odd", "board"];

async function record(fixture: string, text: string, op: string, onFile: string): Promise<PinRecord> {
  const shown = loadBaseConfigText(text);
  const ctx = { active: activeOf(shown), viewType: "table" };
  const result = PIN_OPS[op](shown, ctx);
  if (!result) return { written: null };
  const files = memoryFile(`${fixture}.base`, onFile);
  const lineage = lineageBetween(shown, result.next, result.change);
  await writeBaseConfigChange(files, `${fixture}.base`, shown, result.next, { lineage });
  return { written: files.text(), ...(result.change ? { change: result.change } : {}), ...(result.active !== undefined ? { active: result.active } : {}) };
}

async function recordAll(): Promise<Record<string, PinRecord>> {
  const out: Record<string, PinRecord> = {};
  const jobs: Array<Promise<void>> = [];
  for (const [fixture, text] of Object.entries(pinFixtures())) {
    for (const op of Object.keys(PIN_OPS)) {
      jobs.push(record(fixture, text, op, text).then((r) => { out[`${fixture} | ${op}`] = r; }));
      if (ELSEWHERE_FIXTURES.includes(fixture)) {
        jobs.push(
          record(fixture, text, op, elsewhere(text)).then(
            (r) => { out[`${fixture} (elsewhere) | ${op}`] = r; },
            (e) => { out[`${fixture} (elsewhere) | ${op}`] = { written: `refused: ${(e as Error).name}` }; },
          ),
        );
      }
    }
  }
  await Promise.all(jobs);
  return Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]));
}

describe("view changes of both shells, as main wrote them (R16 pin)", () => {
  it("writes every case byte for byte as the golden file holds it", async () => {
    expect.hasAssertions();
    const got = await recordAll();
    if (process.env.PIN_WRITE === "1" || !existsSync(GOLDEN)) {
      if (process.env.PIN_WRITE !== "1") throw new Error("golden file missing: write it at main with PIN_WRITE=1");
      writeFileSync(GOLDEN, `${JSON.stringify(got, null, 1)}\n`);
    }
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8")) as Record<string, PinRecord>;
    expect(Object.keys(got)).toEqual(Object.keys(golden));
    for (const key of Object.keys(golden)) expect({ key, ...got[key] }).toEqual({ key, ...golden[key] });
    // The cases cover what they say: refusals, writes, both shapes of a file.
    const all = Object.values(golden);
    expect(all.filter((r) => r.written === null).length).toBeGreaterThan(0);
    expect(all.some((r) => r.written?.includes("\r\n"))).toBe(true);
    expect(all.some((r) => r.written?.startsWith("\uFEFF"))).toBe(true);
  });
});
