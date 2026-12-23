/**
 * "Print / Save as PDF…" from live or source mode: the editor switches to
 * the read view, and the print waits until that view is drawn — never a
 * fixed number of frames (until 0.9.4 two frames; a note whose read view
 * took longer silently printed nothing).
 *
 * The read view is drawn when the note has loaded, `.markdown-reader` is there and nothing in it
 * still marks itself pending (`data-reader-pending`: formulas whose renderer
 * still loads, an embedded note or database still loading). ReactMarkdown
 * draws the whole note in one commit, so a reader that is there and pending
 * nowhere is the whole note.
 *
 * - It prints only the note it was asked for: when the note or the view
 *   changes meanwhile, the pane stops being the active one, or the editor
 *   goes away, it prints nothing and says nothing. A pane that was not the
 *   active one when asked (its own menu, reached by keyboard) still prints.
 * - A second request while one waits is that request: one print.
 * - When the read view is not drawn within `READER_WAIT_MS`, the person is
 *   told (`failed`), and that request never prints afterwards.
 *
 * Known limit: while it waits, the person sees only the switch to the read
 * view — no text of its own.
 */

/**
 * How long a read view may take to be drawn. Measured on the macOS smoke
 * runner on 2026-12-21 (run 50874748904, P6): the read view of a note of
 * 136 855 characters (1000 sections) was drawn after 648 ms — see
 * docs/engineering/WebDriver_Smoke.md. The deadline is the one for a part of
 * the app to load (`loadPart`, 20 s), far above that.
 */
export const READER_WAIT_MS = 20_000;
const LOOK_EVERY_MS = 50;

/** What the editor is showing now. */
export type PrintViewState = { path: string | null; mode: string; active: boolean; loading?: boolean };

export type ReaderPrintRequest = {
  /** The editor now: read on each look. */
  state: () => PrintViewState;
  /** The pane's read view, if it is there. */
  findReader: () => HTMLElement | null;
  print: (reader: HTMLElement) => void;
  /** The read view was not drawn in time. */
  failed: () => void;
};

/** Whether `reader` is drawn whole: nothing in it still pending. */
export function readerDrawn(reader: HTMLElement): boolean {
  return !reader.hasAttribute("data-reader-pending") && reader.querySelector("[data-reader-pending]") === null;
}

/** One per editor pane. */
export function createReaderPrint(waitMs: number = READER_WAIT_MS): { request: (req: ReaderPrintRequest) => void; cancel: () => void } {
  let waiting: { timer: ReturnType<typeof setTimeout> | null } | null = null;

  const cancel = () => {
    if (waiting?.timer) clearTimeout(waiting.timer);
    waiting = null;
  };

  const request = (req: ReaderPrintRequest) => {
    if (waiting) return;
    const asked = req.state();
    const startedAt = Date.now();
    let sawRead = asked.mode === "read";
    const own = { timer: null as ReturnType<typeof setTimeout> | null };
    waiting = own;
    const look = () => {
      if (waiting !== own) return;
      own.timer = null;
      const now = req.state();
      if (now.mode === "read") sawRead = true;
      // Another note, another pane, another view, or the editor gone: nothing.
      // Only a CHANGE of pane counts: a pane's own menu prints it while
      // another pane is the active one (a pane turns active on a mouse down,
      // not on the keyboard), as before 0.9.4.
      if (now.path !== asked.path || (asked.active && !now.active) || (sawRead && now.mode !== "read")) {
        cancel();
        return;
      }
      const reader = now.mode === "read" && !now.loading ? req.findReader() : null;
      if (reader && readerDrawn(reader)) {
        cancel();
        req.print(reader);
        return;
      }
      if (Date.now() - startedAt >= waitMs) {
        cancel();
        req.failed();
        return;
      }
      own.timer = setTimeout(look, LOOK_EVERY_MS);
    };
    look();
  };

  return { request, cancel };
}
