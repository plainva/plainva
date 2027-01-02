import type { EditorState } from "@codemirror/state";
import { expect } from "vitest";
import { tableInRange, type TableModel } from "@plainva/ui";
import { parseMarkdownTable } from "../../../packages/ui/src/components/tableModel";
import { lineBelow, linesAbove, tableContainersAt } from "../../../packages/ui/src/components/tableContainers";
import { tableProofAt } from "../../../packages/ui/src/components/tableProof";

/**
 * The two gates a table passes before it is drawn or written
 * (`tableSourceLines`): main's decision, read from the lines above the head
 * (`linesAbove`), and the proof, read from the note (`tableProofAt`). Each is
 * asked alone here, and the table the editor reads (`tableInRange`) is held
 * to both: drawn exactly where main's decision and the proof let it through
 * (review of tabellenende-wie-markdown-nachzug, round 3, the cut).
 *
 * `proven` is what the proof alone reads: where main draws no table, it is
 * what the follow-up `tabellenende-neue-tabellen` would draw.
 */
export function tableGates(state: EditorState, from: number, to: number): { main: TableModel | null; proven: TableModel | null; drawn: TableModel | null } {
  const src = state.sliceDoc(from, to);
  const outer = tableContainersAt(state, from);
  const after = lineBelow(state, to);
  const main = parseMarkdownTable(src, outer, after, linesAbove(state, from));
  const proven = parseMarkdownTable(src, outer, after, undefined, tableProofAt(state, from));
  const read = tableInRange(state, from, to);
  const drawn = read.model;
  expect(drawn !== null, `drawn exactly where main draws and the proof holds: ${JSON.stringify(state.doc.toString())}`).toBe(main !== null && proven !== null);
  if (drawn) expect(drawn).toEqual(proven);
  // Nothing is written at a table that is not drawn.
  if (!drawn && (main ?? proven)) expect(read.write((main ?? proven)!)).toBeNull();
  return { main, proven, drawn };
}
