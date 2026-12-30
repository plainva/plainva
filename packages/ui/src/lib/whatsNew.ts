/**
 * Release highlights shown after an update — shared by both shells (H5).
 *
 * The highlight TEXTS live in i18n (`whatsNew.highlightN`) so they exist in all
 * ten languages; this catalog only says which version they belong to and how
 * many there are. Both are updated together at release time, and the release
 * definition of done says so.
 *
 * It sits here rather than in the desktop because the mobile bundle already
 * carried those hundred translated keys per language while having no way to
 * show them: a phone updated, and its owner never learned what changed.
 *
 * Only the FIRST entry has texts. The `whatsNew.highlightN` keys are flat, not
 * versioned, so each release overwrites them — older entries stay as a record of
 * what shipped when, and rendering one would show the current release's words.
 */

/**
 * The glyph a highlight carries. A NAME, not a component: this file is data
 * that both shells read, and the phone draws its icons at other sizes than the
 * desktop. `whatsNewIcon()` maps a name to a lucide glyph.
 */
export type WhatsNewIconName =
  | "cloud"
  | "layout"
  | "mail"
  | "repeat"
  | "database"
  | "sync"
  | "import"
  | "lock"
  | "trash"
  | "calendar"
  | "phone"
  | "paperclip"
  | "sparkles"
  | "wand"
  | "tabs"
  | "bell"
  | "gantt"
  | "key"
  | "shield"
  | "external"
  | "clipboard"
  | "link"
  | "upload"
  | "tasks"
  | "code"
  | "windows"
  | "message"
  | "palette"
  | "journal"
  | "mic"
  | "languages"
  | "zap";

export interface WhatsNewHighlight {
  icon: WhatsNewIconName;
  /**
   * Draws the "Experimental" pill. It belongs in the data, not in the sentence:
   * a warning inside prose is the first thing a reader skips, and a translator
   * can drop it without anyone noticing.
   */
  experimental?: boolean;
}

export interface WhatsNewItem {
  version: string;
  /** Distinct copy in an internal build of the same public release. */
  contentRevision?: string;
  releaseDate: string;
  /**
   * One entry per `whatsNew.highlightN` key, in order — the FIRST one is the
   * lead and is rendered large. Its length is what says how many keys this
   * release ships (`localeParity.test.ts` pins the pair).
   */
  highlights: WhatsNewHighlight[];
  /**
   * The release's blog post. Every release from 0.9.2 on has one, in ten
   * languages, except a hotfix (`releaseBlog.test.ts` holds this).
   */
  blogUrl?: string;
  /** A hotfix: out of turn, without a blog post (no `blogUrl`). */
  hotfix?: boolean;
  /** Languages actually published for this post; older entries default to EN/DE. */
  blogLanguages?: string[];
}

export { getWhatsNewBlogUrl, getWhatsNewReleaseNotesUrl } from "./releaseBlog.mjs";

export const WHATS_NEW_CATALOG: WhatsNewItem[] = [
  {
    version: "0.9.5",
    releaseDate: "2026-12-31",
    blogUrl: "https://plainva.com/blog/plainva-0-9-5",
    blogLanguages: ["de", "en", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"],
    highlights: [
      { icon: "clipboard" },
      { icon: "windows" },
      { icon: "trash" },
      { icon: "calendar" },
      { icon: "shield" },
    ],
  },
  {
    version: "0.9.4",
    releaseDate: "2026-12-24",
    blogUrl: "https://plainva.com/blog/plainva-0-9-4",
    blogLanguages: ["de", "en", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"],
    highlights: [
      { icon: "message", experimental: true },
      { icon: "database" },
      { icon: "sync" },
      { icon: "sparkles", experimental: true },
      { icon: "shield" },
    ],
  },
  {
    version: "0.9.3",
    releaseDate: "2026-12-17",
    blogUrl: "https://plainva.com/blog/plainva-0-9-3",
    blogLanguages: ["de", "en", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"],
    highlights: [
      { icon: "code" },
      { icon: "tasks" },
      { icon: "mail" },
      { icon: "zap" },
      { icon: "shield" },
    ],
  },
  {
    version: "0.9.2",
    releaseDate: "2026-12-09",
    blogUrl: "https://plainva.com/blog/plainva-0-9-2",
    blogLanguages: ["de", "en", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"],
    highlights: [
      { icon: "journal" },
      { icon: "sparkles" },
      { icon: "message" },
      { icon: "wand" },
      { icon: "mail" },
      { icon: "phone" },
      { icon: "calendar" },
      { icon: "shield" },
    ],
  },
  {
    version: "0.9.1",
    releaseDate: "2026-12-04",
    highlights: [
      { icon: "journal" },
      { icon: "zap" },
      { icon: "tasks" },
      { icon: "sync" },
      { icon: "calendar" },
      { icon: "phone" },
      { icon: "shield" },
    ],
  },
  {
    version: "0.9.0",
    releaseDate: "2026-11-21",
    highlights: [
      { icon: "sparkles", experimental: true },
      { icon: "wand", experimental: true },
      { icon: "database", experimental: true },
      { icon: "link" },
      { icon: "shield" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-9-0",
    blogLanguages: ["de", "en", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"],
  },
  {
    version: "0.8.7",
    releaseDate: "2026-11-04",
    highlights: [
      { icon: "key" },
      { icon: "layout" },
      { icon: "tasks" },
      { icon: "bell" },
      { icon: "wand" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-8-7",
    blogLanguages: ["de", "en", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"],
  },
  {
    version: "0.8.6",
    releaseDate: "2026-10-23",
    highlights: [
      { icon: "wand" },
      { icon: "tasks" },
      { icon: "layout" },
      { icon: "link" },
      { icon: "database" },
      { icon: "shield" },
      { icon: "mail" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-8-6",
    blogLanguages: ["de", "en", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"],
  },
  {
    version: "0.8.5",
    releaseDate: "2026-10-13",
    highlights: [
      { icon: "mail" },
      { icon: "calendar" },
      { icon: "languages" },
      { icon: "wand" },
      { icon: "tasks" },
      { icon: "phone" },
      { icon: "link" },
      { icon: "sync" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-8-5",
    blogLanguages: ["de", "en", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"],
  },
  {
    version: "0.8.4",
    releaseDate: "2026-09-30",
    highlights: [
      { icon: "journal" },
      { icon: "tasks" },
      { icon: "phone" },
      { icon: "mic", experimental: true },
      { icon: "database" },
      { icon: "languages" },
      { icon: "mail" },
      { icon: "sync" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-8-4",
    blogLanguages: ["en", "de", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"],
  },
  {
    version: "0.8.3",
    releaseDate: "2026-09-17",
    highlights: [
      { icon: "sync" },
      { icon: "layout" },
      { icon: "database" },
      { icon: "key" },
      { icon: "paperclip" },
      { icon: "shield" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-8-3",
    blogLanguages: ["en", "de", "es", "fr", "it", "ja", "nl", "pl", "pt-BR", "zh-CN"],
  },
  {
    version: "0.8.2",
    contentRevision: "feedback-2026-09-16",
    releaseDate: "2026-09-16",
    highlights: [
      { icon: "shield" },
      { icon: "layout" },
      { icon: "database" },
      { icon: "tasks" },
      { icon: "phone" },
      { icon: "paperclip" },
    ],
  },
  {
    version: "0.8.1",
    releaseDate: "2026-09-07",
    highlights: [
      // "My theme": a palette.
      { icon: "palette" },
      { icon: "database" },
      // The device's own calendars (EventKit / CalendarContract). The native
      // layer compiles in CI and had not run on a real device when this
      // shipped -- the release builds are the first ones. The pill says so;
      // the sentence names the phone, because the desktop has no such thing.
      { icon: "calendar", experimental: true },
      { icon: "shield" },
      { icon: "layout" },
      { icon: "phone" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-8-1",
  },
  {
    version: "0.8.0",
    releaseDate: "2026-09-04",
    highlights: [
      { icon: "message" },
      { icon: "wand" },
      // The only experimental point of this release. Comments themselves do NOT
      // hang on the unreviewed cryptography -- they work in a vault with no
      // encrypted workspace at all. Publishing to outside recipients does, and
      // it is the first thing that sends content towards other people, so the
      // sentence says so as well: a pill is a label, not a warning.
      { icon: "upload", experimental: true },
      { icon: "phone" },
      { icon: "sync" },
      { icon: "layout" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-8-0",
  },
  {
    version: "0.7.0",
    releaseDate: "2026-08-24",
    highlights: [
      // Multi-window is desktop-only, and this dialog shows on both shells --
      // highlights 1-3 say "on the desktop" in every language for that reason.
      { icon: "windows" },
      { icon: "database" },
      { icon: "layout" },
      { icon: "import" },
      { icon: "phone" },
      { icon: "bell" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-7-0",
  },
  {
    version: "0.6.8",
    releaseDate: "2026-08-22",
    highlights: [
      { icon: "key" },
      // OKF 0.2 trust signals are display, not enforcement — no experimental
      // pill: nothing here is gated on the unreviewed cryptography.
      { icon: "shield" },
      { icon: "phone" },
      { icon: "bell" },
      { icon: "paperclip" },
      { icon: "database" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-6-8",
  },
  {
    version: "0.6.7",
    releaseDate: "2026-08-20",
    highlights: [
      { icon: "tasks" },
      { icon: "trash" },
      { icon: "database" },
      { icon: "cloud" },
      { icon: "phone" },
      { icon: "paperclip" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-6-7",
  },
  {
    version: "0.6.6",
    releaseDate: "2026-08-15",
    highlights: [
      { icon: "sync" },
      { icon: "bell" },
      { icon: "trash" },
      { icon: "phone" },
      { icon: "calendar" },
      { icon: "layout" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-6-6",
  },
  {
    version: "0.6.5",
    releaseDate: "2026-08-14",
    highlights: [
      { icon: "upload" },
      { icon: "tasks" },
      { icon: "code" },
      // The workspace actions are new on the phone, but the cryptography still
      // has no independent review — the pill says so where the feature is
      // announced, not only in the handbook.
      { icon: "shield", experimental: true },
      { icon: "key" },
      { icon: "trash" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-6-5",
  },
  {
    version: "0.6.4",
    releaseDate: "2026-08-12",
    highlights: [
      { icon: "external" },
      { icon: "clipboard" },
      { icon: "paperclip" },
      { icon: "link" },
    ],
    // No blogUrl: this release ships without a blog post, so the dialog must not
    // offer a button that leads nowhere (0.6.1 is the precedent).
  },
  {
    version: "0.6.3",
    releaseDate: "2026-08-11",
    highlights: [
      { icon: "bell" },
      { icon: "mail" },
      { icon: "gantt" },
      { icon: "calendar" },
      { icon: "key" },
      { icon: "shield" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-6-3",
  },
  {
    version: "0.6.2",
    releaseDate: "2026-08-08",
    highlights: [
      { icon: "phone" },
      { icon: "calendar" },
      { icon: "mail" },
      { icon: "import" },
      { icon: "database" },
      { icon: "sync" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-6-2",
  },
  {
    version: "0.6.1",
    releaseDate: "2026-07-31",
    highlights: [{ icon: "sync" }],
  },
  {
    version: "0.6.0",
    releaseDate: "2026-07-30",
    highlights: [
      { icon: "mail" },
      { icon: "database" },
      { icon: "wand" },
      { icon: "calendar" },
      { icon: "sync" },
      { icon: "tabs" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-6-0",
  },
  {
    version: "0.5.2",
    releaseDate: "2026-07-29",
    highlights: [
      { icon: "import" },
      { icon: "sync" },
      { icon: "cloud" },
      { icon: "phone" },
      { icon: "paperclip" },
      { icon: "mail" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-5-2",
  },
  {
    version: "0.5.1",
    releaseDate: "2026-07-28",
    highlights: [
      { icon: "cloud" },
      { icon: "layout" },
      { icon: "mail" },
      { icon: "repeat" },
      { icon: "database" },
      { icon: "sync" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-5-1",
  },
  {
    version: "0.5.0",
    releaseDate: "2026-07-25",
    highlights: [
      { icon: "import" },
      { icon: "lock", experimental: true },
      { icon: "trash" },
      { icon: "calendar" },
      { icon: "phone" },
    ],
    blogUrl: "https://plainva.com/blog/plainva-0-5-0",
  },
];

export function getLatestWhatsNew(): WhatsNewItem {
  return WHATS_NEW_CATALOG[0];
}

export function getWhatsNewContentId(item: WhatsNewItem): string {
  return item.contentRevision ? `${item.version}@${item.contentRevision}` : item.version;
}

/**
 * The public release represented by a native build version.
 *
 * Android internal builds append one numeric segment (X.Y.Z.N), while the
 * release catalog and all package manifests stay on X.Y.Z. Other version
 * formats are returned unchanged so this helper cannot silently reinterpret
 * a future prerelease scheme.
 */
export function releaseBaseVersion(version: string): string {
  const trimmed = version.trim();
  return /^(\d+\.\d+\.\d+)(?:\.\d+)?$/.exec(trimmed)?.[1] ?? trimmed;
}

/**
 * True when this build's highlights have not been acknowledged yet.
 *
 * A missing marker means the dialog has never been seen. Whether that makes
 * someone a NEW user (first run) or one upgrading from before the marker
 * existed is decided by the caller, which knows whether a vault was ever
 * opened.
 */
export function shouldShowWhatsNew(seenVersion: string | null | undefined, currentVersion: string): boolean {
  if (!seenVersion) return true;
  return releaseBaseVersion(seenVersion) !== releaseBaseVersion(currentVersion);
}
