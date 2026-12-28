/**
 * The copies an editor remembers (issue #209): this window's, in memory, and the last one in the storage, filed under
 * its vault. Apart from the editor's clipboard (`components/editorClipboard.ts`), which is CodeMirror's and loads with
 * the editor: "Forget this vault" is part of the start of both shells and clears a copy without loading the editor
 * (review of the bundle gate, 2026-12-25: through this import the desktop's start carried the whole clipboard).
 * Nothing here imports CodeMirror, the reader's text or the HTML of a copy (`mustNotStart` in
 * `scripts/perf/bundle-baseline.json`).
 */
import { copyIdInHtml } from "./editorCopyMark";

/** A copy out of a Plainva editor, as it is remembered. */
export interface PlainvaCopy {
  id: string;
  /** The Markdown as it stands in the note. */
  markdown: string;
  /** The plain text the clipboard was given with it. */
  plain: string;
  /** Copied without a selection: whole lines, pasted above the caret's line (CodeMirror's rule). */
  linewise: boolean;
  /** The vault it was copied in (its path on the desktop, its id on the phone): "Forget this vault" clears it. */
  vault: string;
  /** When it was copied (ms): a copy is known for a day, then a paste gets its text. */
  at: number;
  /**
   * How many characters at its start are a heading's marks the person did not see and the copy
   * took (`copyStart`): written only where they make a heading (`headingPlace`), else left out.
   */
  lead?: number;
}

/**
 * How the copy lies outside the vault, by the draft journal's rules (`draftJournal.ts`): the key
 * starts with its vault's prefix, which ends after the vault's encoded path, so "Forget this vault"
 * clears exactly that vault's copy (`forgetEditorCopies`) and no other vault's key starts with it.
 * Like the draft journal, an encrypted workspace's text lies there as written.
 */
const STORE_PREFIX = "plainva-editor-copy:";
export const editorCopyVaultPrefix = (vault: string) => `${STORE_PREFIX}${encodeURIComponent(vault)}:`;
/** A copy is known for a day (or until the next copy replaces it). */
export const COPY_KEPT_MS = 24 * 60 * 60 * 1000;
/** A larger copy is known only in the window that made it: the storage holds no megabytes of a note. */
export const COPY_STORED_MAX_CHARS = 256 * 1024;

/**
 * Two places: the copy on the clipboard, and the passage being dragged. A drag does not displace
 * the clipboard's copy (review 1, F1): a paste after a drag still gets the copy's Markdown.
 */
export type Slot = "copy" | "drag";
const remembered: Record<Slot, PlainvaCopy | null> = { copy: null, drag: null };
let clock: () => number = () => Date.now();

/** The time a copy is made at (`setCopyClockForTests`). */
export const copyNow = () => clock();

/** The key of a stored copy: the vault's prefix, then the id (a drag's: `drag:` and the id). */
const storeKey = (copy: Pick<PlainvaCopy, "vault" | "id">, slot: Slot) => `${editorCopyVaultPrefix(copy.vault)}${slot === "drag" ? "drag:" : ""}${copy.id}`;
/** A key's place: after the vault's prefix (which holds no ":"), a drag's key goes on with `drag:`. */
const slotOfKey = (key: string): Slot => (key.slice(STORE_PREFIX.length).split(":")[1] === "drag" ? "drag" : "copy");

/** The keys of stored copies, of every vault (of one place, if given). */
function storedKeys(slot?: Slot): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(STORE_PREFIX) && (!slot || slotOfKey(key) === slot)) keys.push(key);
    }
  } catch {
    /* no storage: nothing stored */
  }
  return keys;
}

function removeKeys(keys: string[]): void {
  for (const key of keys) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* no storage */
    }
  }
}

export function remember(copy: PlainvaCopy, slot: Slot = "copy"): void {
  remembered[slot] = copy;
  // One copy at a time in each place, whatever its vault: the one before goes first, so it never stays behind this one.
  removeKeys(storedKeys(slot));
  if (copy.markdown.length + copy.plain.length > COPY_STORED_MAX_CHARS) return;
  try {
    localStorage.setItem(storeKey(copy, slot), JSON.stringify(copy));
  } catch {
    /* the storage is full or missing: this window still knows it */
  }
}

const fresh = (copy: PlainvaCopy) => clock() - copy.at >= 0 && clock() - copy.at < COPY_KEPT_MS;

export function recall(id: string): PlainvaCopy | null {
  for (const slot of ["copy", "drag"] as const) {
    const copy = remembered[slot];
    if (copy && !fresh(copy)) remembered[slot] = null;
    else if (copy?.id === id) return copy;
  }
  let found: PlainvaCopy | null = null;
  const stale: string[] = [];
  for (const key of storedKeys()) {
    try {
      const copy = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<PlainvaCopy> | null;
      const whole = copy && typeof copy.id === "string" && typeof copy.markdown === "string" && typeof copy.plain === "string" && typeof copy.vault === "string" && typeof copy.at === "number";
      if (!whole || !fresh(copy as PlainvaCopy)) {
        stale.push(key);
        continue;
      }
      if (key === storeKey(copy as PlainvaCopy, slotOfKey(key)) && copy.id === id) found = { ...(copy as PlainvaCopy), linewise: copy.linewise === true, lead: leadOf(copy) };
    } catch {
      stale.push(key);
    }
  }
  removeKeys(stale);
  return found;
}

/** The marks a stored copy took, where they are a count within its Markdown; else none. */
function leadOf(copy: Partial<PlainvaCopy>): number {
  const lead = copy.lead;
  return typeof lead === "number" && Number.isInteger(lead) && lead > 0 && lead < (copy.markdown?.length ?? 0) ? lead : 0;
}

/**
 * "Forget this vault": the copy made in it is forgotten, in the storage and in this window. The
 * desktop's sweep also finds the key by its prefix (`collectPerVaultLocalStorageKeys`).
 */
export function forgetEditorCopies(vault: string): void {
  for (const slot of ["copy", "drag"] as const) if (remembered[slot]?.vault === vault) remembered[slot] = null;
  removeKeys(storedKeys().filter((key) => key.startsWith(editorCopyVaultPrefix(vault))));
}

/** The end of a drag: its passage is forgotten, in this window and in the storage. */
export function forgetDrag(): void {
  remembered.drag = null;
  removeKeys(storedKeys("drag"));
}

/** Tests: this window forgets the copy it holds in memory, as a second window or a restarted app does not know it. */
export function forgetCopyInThisWindowForTests(): void {
  remembered.copy = null;
  remembered.drag = null;
}

/** Tests: the clock the age of a copy is read with (`null`: the real one). */
export function setCopyClockForTests(now: (() => number) | null): void {
  clock = now ?? (() => Date.now());
}

/** The clipboard's formats, as a paste, a drop or the clipboard API hands them over. */
export interface ClipboardText {
  plain: string;
  html: string;
}

/**
 * The copy the clipboard carries, or null. Only a copy this device remembers, whose id the HTML
 * names and whose plain text is the clipboard's plain text: then the clipboard was not changed
 * since, and the Markdown is what the person copied. Here and not in the editor's clipboard: the
 * desktop's menu, part of its start, asks it before any editor loads.
 */
export function copyOnClipboard(data: ClipboardText): PlainvaCopy | null {
  const id = data.html ? copyIdInHtml(data.html) : null;
  const copy = id ? recall(id) : null;
  if (!copy) return null;
  return data.plain.replace(/\r\n?/g, "\n") === copy.plain.replace(/\r\n?/g, "\n") ? copy : null;
}
