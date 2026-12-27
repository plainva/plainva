/**
 * "Open the other file" on the note screen (issue 209, maintainer
 * 2026-12-21: "card with button"): the screen's text is laid down in the draft
 * journal first, and only once that held does the screen leave for the file
 * that lies at the path now. When the journal cannot hold it, the screen stays
 * with its text and says so — nothing is let go that is kept nowhere.
 */
export async function leaveForOtherFile(deps: {
  record: () => Promise<void>;
  failed: (error: unknown) => void;
  leave: () => void;
}): Promise<boolean> {
  try {
    await deps.record();
  } catch (error) {
    deps.failed(error);
    return false;
  }
  deps.leave();
  return true;
}
