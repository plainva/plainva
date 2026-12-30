import "../../../../packages/ui/src/styles/tokens.css";
import "../../../../packages/ui/src/styles/ui.css";
import { applyMotionPref, motionReduced, type MotionPref } from "../../../../packages/ui/src/lib/motion";

/**
 * The motion setting in the page's own engine (issue 245): the shared
 * applier, the duration tokens and a spinner that stops under reduced motion,
 * read with the real stylesheets. Runs in the WebKit job (Linux shell, macOS,
 * iPhone) and in the Chromium suite (Android, WebView2).
 */
export interface MotionProbeWindow {
  motionProbe: {
    /** Applies the choice and reads what it did. */
    read(pref: MotionPref): { attribute: string | null; dur2: string; spin: string; reduced: boolean };
  };
}

const spinner = document.createElement("span");
spinner.className = "pv-ai-spin";
document.body.appendChild(spinner);

(window as unknown as MotionProbeWindow).motionProbe = {
  read(pref) {
    applyMotionPref(pref);
    const root = document.documentElement;
    return {
      attribute: root.getAttribute("data-motion"),
      dur2: getComputedStyle(root).getPropertyValue("--dur-2").trim(),
      spin: getComputedStyle(spinner).animationName,
      reduced: motionReduced(),
    };
  },
};
