/**
 * "The mail may be stale: read it again", on the desktop (plan `mail-abruf`,
 * review F10): the twin of the phone's `m-mail-due`, which the phone sends
 * when the app comes back to the front.
 *
 * The desktop's moment is the window coming back from hidden — minimised, or
 * shut into the tray — when mail may have come that nothing told the list of.
 * Not every focus: switching to another window and back says nothing about the
 * mailbox, and each one would be a full read of the folder. A window that was
 * never hidden is not called.
 */
export function onWindowBackFromHidden(onBack: () => void, doc: Document = document): () => void {
  let hidden = doc.visibilityState === "hidden";
  const onChange = () => {
    if (doc.visibilityState === "hidden") {
      hidden = true;
      return;
    }
    if (!hidden) return;
    hidden = false;
    onBack();
  };
  doc.addEventListener("visibilitychange", onChange);
  return () => doc.removeEventListener("visibilitychange", onChange);
}
