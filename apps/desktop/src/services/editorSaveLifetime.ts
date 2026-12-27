import type { IVaultAdapter } from "@plainva/core";
import type { KeptText, TextFileShape } from "@plainva/ui";
import { leftNoteSaveEpoch, releaseLeftNoteSave } from "./leftNoteSaves";

/** The editor lifetimes that are active now, by vault and note: who holds a note's text. */
const active = new Set<EditorSaveLifetime>();

/** Mutable persistence state belongs to one editor lifetime, outside React. */
export class EditorSaveLifetime {
  readonly id = crypto.randomUUID();
  dirty = false;
  persisted: string | null = null;
  revision = 0;
  /**
   * The shape this editor's save puts back around its text (C15, S13), taken
   * where the file is loaded (`openEditorText`): the file's own line ends and
   * mark — a note from a vault that came from Windows, a `.ini`, a `.csv`
   * carrying the BOM Excel wants are not ours to reformat. Null until a file
   * is loaded.
   */
  shape: TextFileShape | null = null;
  recoveredDraft: { revision: number; sessionId?: string } | null = null;
  /**
   * What this editor kept beside its file because the file had turned into
   * no text (`keepTextBeside`, finding 2026-10-11): typing that goes on is
   * kept into the same copy. Gone with the next load, and once the file takes
   * the editor's text again. Here, not in the component: a save that ends
   * after the pane moved to another file belongs to this lifetime.
   */
  kept: KeptText | null = null;
  baseInput: string | null = null;
  /** The newest revision whose text the draft journal took (`recordDraft` went through). */
  journaledRevision = -1;
  savedRevision = -1;
  discardedRevision = -1;
  activeWrites = 0;
  transferFrozen = false;
  /**
   * The editor saw its file gone while it held unsaved text — deleted in
   * Plainva, or found missing (issue #209, second review H2). From then on
   * this editor saves, keeps beside or restores nothing at the path by
   * itself: a file there may be another note made or put under the name, and
   * a new note is often empty or fresh from a template, so no text proves it
   * is this one. Only "Save here again" writes, where nothing lies, and lifts
   * it.
   */
  goneUnder = false;
  private active = false;
  /**
   * The vault's epoch when this editor began (`leftNoteSaves.ts`): a save it
   * hands over after its vault closed belongs to a runtime that is gone.
   */
  readonly epoch: number;

  constructor(readonly vaultPath: string | null, readonly path: string | null, readonly adapter: IVaultAdapter | null) {
    this.epoch = vaultPath ? leftNoteSaveEpoch(vaultPath) : 0;
  }
  /**
   * The pane holds this note now. A save of it that an editor left and that
   * is still tried again (`leftNoteSaves.ts`) stops: this editor owns the
   * note's text, and offers what the draft journal kept of the other one.
   */
  activate(): void {
    this.active = true;
    active.add(this);
    if (this.vaultPath && this.path) releaseLeftNoteSave(this.vaultPath, this.path);
  }
  deactivate(): void {
    this.active = false;
    active.delete(this);
  }
  /** Whether an editor holds this note now. */
  static holds(vaultPath: string, path: string): boolean {
    for (const lifetime of active) if (lifetime.vaultPath === vaultPath && lifetime.path === path) return true;
    return false;
  }
  isActive(): boolean { return this.active; }
  setTransferFrozen(frozen: boolean): void { this.transferFrozen = frozen; }
  recover(draft: { revision: number; sessionId?: string }): void { this.recoveredDraft = draft; }
  update(patch: Partial<Pick<EditorSaveLifetime, "dirty" | "persisted" | "revision" | "shape" | "kept" | "baseInput" | "savedRevision" | "discardedRevision" | "activeWrites" | "recoveredDraft" | "journaledRevision" | "goneUnder">>): void {
    Object.assign(this, patch);
  }
  nextRevision(): number { return ++this.revision; }
}
