import i18n from "i18next";
import { reportVisible } from "../services/backgroundErrors";
import { errorText } from "../lib/errorText";
import { baseStemOf } from "./newItemNaming";
import {
  addReverseColumnToConfig,
  findReverseColumn,
  removeReverseColumnFromConfig,
  writeReverseColumnChange,
  type BaseFileAdapter,
} from "./baseRelations";

/**
 * Writing a relation, in ONE place (S21).
 *
 * A relation is the only schema edit that touches TWO files: the owning `.base`
 * gets `relationBase`/`relationLimit`, and — if the reverse column is wanted —
 * the TARGET base gets a computed column pointing back. Which file is written,
 * in which order, and what happens when the target IS the owning base was 40
 * lines of orchestration inside the desktop viewer.
 *
 * That is precisely the kind of decision that must not differ between shells:
 * a reverse column written differently on the phone produces a `.base` the
 * desktop reads differently, and Obsidian reads a third way. So the phone does
 * not get its own version of it — both shells call this.
 *
 * What stays shell-specific is the file access itself (`BaseFileAdapter`) and
 * how the owning base is saved, because a rename has to run through the shell's
 * own rename path first.
 */

export interface ReverseIntent {
  action: "create" | "remove";
  /** Column name in the target base. */
  name: string;
}

/** What the editor decided about a relation, ready to be written. */
export interface RelationSchemaWrite {
  /** The owning base. */
  basePath: string;
  /** Property key in the owning base (the NEW name when it was renamed). */
  property: string;
  /** Target `.base` — absent for "any note" relations. */
  relationBase?: string;
  reverseIntent?: ReverseIntent;
}

/**
 * Applies the reverse-column half of a relation edit.
 *
 * `saveOwn` writes the owning base and must already contain the column schema;
 * it is passed in because a rename saves through a different path than a plain
 * schema change. When the target is the owning base itself, the reverse column
 * has to be folded into THAT save — writing it twice would either lose the
 * schema change or race with it.
 *
 * The owning base is saved first, either way, so a failure leaves a relation
 * without its reverse column rather than a half-written pair. What happened to
 * the reverse column comes back for the shell to say (home-bookmark-chips-
 * nachzug): `written`, `unchanged` (the target already is as wanted: nothing
 * to write), or `failed` with the error — a write that failed, or a target that
 * is no database (`BaseConfigChangeRefusedError`). It used to come back as
 * `false` for both of the last two: the desktop said nothing and the phone said
 * the reverse column already existed.
 */
export type RelationWriteResult = { status: "written" } | { status: "unchanged" } | { status: "failed"; error: unknown; base: string };

export async function applyRelationWrite(
  adapter: BaseFileAdapter,
  write: RelationSchemaWrite,
  saveOwn: (foldIntoOwn: ((cfg: any) => any) | null) => Promise<void>,
): Promise<RelationWriteResult> {
  const { basePath, property, relationBase, reverseIntent } = write;
  if (!reverseIntent || !relationBase) {
    await saveOwn(null);
    return { status: "written" };
  }
  const mutate = (cfg: any) =>
    reverseIntent.action === "create"
      ? addReverseColumnToConfig(cfg, { name: reverseIntent.name, sourceBasePath: basePath, sourceProperty: property })
      : removeReverseColumnFromConfig(cfg, reverseIntent.name);

  if (relationBase === basePath) {
    // Self-relation: one file, one write.
    await saveOwn(mutate);
    return { status: "written" };
  }
  await saveOwn(null);
  try {
    return (await writeReverseColumnChange(adapter, relationBase, mutate)) ? { status: "written" } : { status: "unchanged" };
  } catch (error) {
    // The shell says it, as it says any database that could not be saved, and that reports it to the diagnostics.
    return { status: "failed", error, base: relationBase };
  }
}

/**
 * What the editor should offer for a relation, given the target's config.
 *
 * The reverse column either exists already (then the checkbox is on and the
 * name is fixed — renaming it belongs to ITS own column editor, in the other
 * base) or it does not (then a free name is needed). Deriving both from the
 * target config in one place keeps the two shells from disagreeing about when
 * a name counts as taken.
 */
export function reverseColumnState(
  targetConfig: any,
  owningBasePath: string,
  owningProperty: string,
): { existing: string | null } {
  return { existing: findReverseColumn(targetConfig, owningBasePath, owningProperty) };
}

/** The intent implied by toggling "show on target" — null when nothing changes. */
export function reverseIntentFor(
  wanted: boolean,
  existing: string | null,
  name: string,
): ReverseIntent | undefined {
  if (wanted && existing == null) return { action: "create", name: name.trim() };
  if (!wanted && existing != null) return { action: "remove", name: existing };
  return undefined;
}

/**
 * What both shells say after a relation edit (home-bookmark-chips-nachzug): a reverse column that could not be
 * written by its own sentence (`writeFailed.relationReverse`): the column is saved, the other database is named and
 * the reason given, with a line in the diagnostics. Written or unchanged says nothing: neither the add nor the removal of a reverse column
 * comes back empty (review nachzug-1, N4), and the column editors of both shells say "already exists" themselves,
 * before a write, where the target has one. The forward column is saved in the owning database in every case — the
 * notice is about the other database.
 */
export function sayRelationWrite(result: RelationWriteResult): void {
  // The own database is saved; the sentence names the other one and why (maintainer, 2026-12-08, "Wie empfohlen").
  if (result.status === "failed") reportVisible("base:reverse-column", result.error, i18n.t("writeFailed.relationReverse", { base: baseStemOf(result.base), reason: errorText(result.error) }));
}
