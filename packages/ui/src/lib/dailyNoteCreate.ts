/**
 * Resolve-or-create for the daily note — ONE building block for both shells
 * (plan Journal, J2).
 *
 * The desktop had `resolveOrCreateDailyNote`, the phone its own `ensureDailyNote`,
 * and the two had drifted: the phone interpolated the template against "now"
 * (so `{{date}}` in a note opened for LAST Tuesday said today), ignored the
 * configured note type when there was no template, and only added frontmatter
 * to a template that had none at all. This is the desktop's rule for both.
 *
 * Two ways to run it:
 *   - with `resolveTemplate`: a person opens the note, so the questions a
 *     template contains (`{{prompt:…}}`) are asked;
 *   - without: a quick capture creates the note on the way (decision E4) — the
 *     questions resolve to nothing and `{{cursor}}` is removed. A capture that
 *     wants a dialog answered first is not a quick capture.
 *
 * Both ways hand the template the same pieces, on both shells (Sammelplan
 * § 3.97): `{{daily±N}}` counted from the day the note is FOR, by the rule its
 * own path is built by, and the week start as the device is set. The phone's
 * daily note had no `{{daily±N}}` at all, and a capture's counted
 * `{{weekday:…}}` from Monday on both shells.
 */
import { trimEndChars, checkedContentPath } from "@plainva/core";
import { applyTemplatePlaceholders } from "../base/templateFiles";
import type { TemplateContext } from "../base/templateEngine";
import { buildDailyNotePath, parseDailyNoteDate } from "./dailyNotePath";
import { DEFAULT_DAILY_NOTE_FORMAT } from "./dailyNotes";
import { templateAsNewNote, templateLeavesNothing } from "./newNoteContent";
import { dailyPathFrom, withVaultContext } from "./templateContext";

export interface DailyNoteCreateConfig {
  /** Vault-relative folder of the daily notes, "" for the root. */
  folder: string;
  /** Moment-style format of the file name; empty falls back to ISO. */
  format: string;
  /** Folder the templates live in. */
  templateFolder: string;
  /** File name of the daily template inside that folder; "" = none. */
  template: string;
  /** The `type` a daily note gets when its template names none. */
  noteType: string;
}

export interface DailyNoteFiles {
  exists(path: string): Promise<boolean>;
  readTextFile(path: string): Promise<string>;
  /** Writes a note that does not exist yet, creating the folders it needs. */
  createNote(path: string, content: string): Promise<void>;
  /** One folder of the vault, for the check of a template name of an unusual shape (`checkedContentPath`). */
  listDir?(path: string, recursive?: boolean): Promise<readonly { name: string }[]>;
}

export interface EnsureDailyNoteOptions {
  /** The moment of creation. `{{time}}` means now, even in a note for another day. */
  now?: Date;
  /** Asked before a missing note is created; `false` creates nothing. */
  confirmCreate?: (path: string) => Promise<boolean>;
  /**
   * Asks the template's questions; `null` = cancelled, nothing is created.
   * Omitted = headless. `ctx` carries the daily note's own pieces — its day,
   * `{{daily±N}}` from that day — and the shell's pipeline adds its own.
   */
  resolveTemplate?: (raw: string, ctx: TemplateContext) => Promise<{ text: string; cursor: number | null } | null>;
  /** More context for both runs (the vault's name). A piece set here wins. */
  templateContext?: Omit<Partial<TemplateContext>, "title" | "now">;
}

export interface EnsuredDailyNote {
  path: string;
  /** The date as the file name spells it — the title of a blank daily note. */
  title: string;
  created: boolean;
  /** What was written; `null` when the note already existed. */
  content: string | null;
  /** Offset of `{{cursor}}` in the written file, when the template had one and was asked interactively. */
  cursor: number | null;
}

/**
 * The reference instant a daily-note template interpolates against: the day the
 * note is FOR, carrying the CURRENT wall-clock time. Both halves matter —
 * `{{date}}` (and `{{date+N}}`) must follow the note's day even when a past or
 * future daily is created, while `{{time}}` means the moment of creation.
 * Passing the raw midnight `date` would turn every `{{time}}` into "00:00".
 */
export function noteStamp(date: Date, now: Date = new Date()): Date {
  const stamp = new Date(date);
  stamp.setHours(now.getHours(), now.getMinutes(), now.getSeconds(), now.getMilliseconds());
  return stamp;
}

/**
 * The time a template inserted INTO an existing note interpolates against
 * (Rückmeldung 2026-12-28 no. 10, issue #222): in the vault's daily note for
 * a day, that day — `{{date}}`, `{{date+N}}` and `{{daily±N}}` follow the
 * note, as they do when the daily note is created from its template
 * ({@link ensureDailyNote}); `{{time}}` keeps the current wall-clock time. In
 * every other note: now, as before. The rule which note is a daily note is
 * the one that highlights the open daily note (`parseDailyNoteDate`); both
 * shells call this, the desktop's template picker and the phone's editor.
 */
export function templateTimeInNote(
  hostPath: string | null | undefined,
  naming: Pick<DailyNoteCreateConfig, "folder" | "format"> | null | undefined,
  now: Date = new Date(),
): { now: Date; day?: Date } {
  const day = hostPath && naming ? parseDailyNoteDate(hostPath, naming.format.trim() || DEFAULT_DAILY_NOTE_FORMAT, naming.folder.trim()) : null;
  return day ? { now: noteStamp(day, now), day } : { now };
}

/** Path of the template file a config names, or "" when it names none. */
export function dailyTemplatePath(config: Pick<DailyNoteCreateConfig, "templateFolder" | "template">): string {
  const name = config.template.trim();
  if (!name) return "";
  const folder = trimEndChars(config.templateFolder.trim(), "/\\");
  return folder ? `${folder}/${name}` : name;
}

/**
 * Returns the daily note for `date`, creating it when it is missing. `null`
 * means the person declined — the create question or the template's questions.
 */
export async function ensureDailyNote(
  date: Date,
  config: DailyNoteCreateConfig,
  files: DailyNoteFiles,
  options: EnsureDailyNoteOptions = {},
): Promise<EnsuredDailyNote | null> {
  const folder = config.folder.trim();
  const { fullPath: path, dateStr: title } = buildDailyNotePath(date, config.format.trim() || DEFAULT_DAILY_NOTE_FORMAT, folder);
  if (await files.exists(path)) return { path, title, created: false, content: null, cursor: null };
  if (options.confirmCreate && !(await options.confirmCreate(path))) return null;

  let body = "";
  let caret: number | null = null;
  const templatePath = dailyTemplatePath(config);
  // A template that is named but missing falls back to the blank note below.
  if (templatePath && (await files.exists(templatePath))) {
    const raw = await files.readTextFile(await checkedContentPath(templatePath, files.listDir ? (f) => files.listDir!(f, false) : null));
    const stamp = noteStamp(date, options.now);
    const ctx: TemplateContext = {
      folder,
      dailyPath: dailyPathFrom(stamp, { dailyFolder: config.folder, dailyFormat: config.format }),
      ...options.templateContext,
      title,
      now: stamp,
      day: date,
    };
    if (options.resolveTemplate) {
      const answered = await options.resolveTemplate(raw, ctx);
      if (!answered) return null;
      body = answered.text;
      caret = answered.cursor;
    } else {
      // Nobody is asked, so no shell adds anything: the week start comes here.
      body = applyTemplatePlaceholders(raw, title, stamp, await withVaultContext(ctx, null));
    }
  }
  // A blank daily note gets an H1 with the date, as every new note does; a
  // template, when there is one, defines the whole body instead. A template
  // that leaves nothing of itself in the note — an empty file, or one that
  // carries only what is meant for the template alone — is none in that sense.
  if (templateLeavesNothing(body)) {
    body = `# ${title}\n`;
    if (caret !== null) caret = 0;
  }

  // OKF write rule: a template's own `type` wins, missing pieces are added.
  // `{{cursor}}` was measured in the template; the shared builder finds it
  // again behind the frontmatter the file carries in front of the text.
  const { content, caret: cursor } = templateAsNewNote({ text: body, cursor: caret }, config.noteType);
  await files.createNote(path, content);
  return { path, title, created: true, content, cursor };
}
