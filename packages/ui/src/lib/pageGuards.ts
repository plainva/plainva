import { installCompositionEnterGuard } from "./compositionEnter";
import { installFieldHtmlOnlyPaste } from "./smartPaste";
import { installSystemMenuFocusGuard } from "./systemMenuFocus";

/**
 * The guards both shells install on their page at start, in one place, so neither shell can leave one out (review of
 * the Linux follow-up of issue 214, F1: the shells called each on their own, and a test could only read that they
 * did): the Enter that confirms an input method's composition is the method's (`compositionEnter.ts`), a field keeps
 * its edit while the system's text menu stands over it (`systemMenuFocus.ts`), and an HTML-only paste into a field
 * inserts its text (`smartPaste.ts`, issue 214). Returns the uninstall.
 */
export function installPageGuards(): () => void {
  const off = [installCompositionEnterGuard(), installSystemMenuFocusGuard(), installFieldHtmlOnlyPaste()];
  return () => {
    for (const stop of off) stop();
  };
}
