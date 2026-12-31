/**
 * Motion - a device setting, the same in both shells (issue 245; maintainer,
 * 2026-12-28: "the setting 'Motion' comes to the desktop").
 *
 * Three choices:
 * - "system" (the default): follow the operating system's "reduce motion";
 * - "on": keep chrome motion even when the system asks to reduce it (somebody
 *   who switched animation effects off for another reason still sees them here);
 * - "off": take motion out even when the system allows it.
 *
 * The choice is an attribute on <html>, `data-motion`, absent for "system".
 * Everything that moves reads it, never the media query alone:
 * - the duration tokens (`--dur-1..3`, tokens.css) collapse under it, so every
 *   transition and animation that takes its time from a token follows;
 * - a stylesheet rule that switches an animation off under
 *   `@media (prefers-reduced-motion: reduce)` writes the same rule for
 *   `:root[data-motion="off"]` and scopes the media one to
 *   `:root:not([data-motion="on"])` (designGuards.test.ts, "reduced motion
 *   follows the motion setting");
 * - code asks `motionReduced()` below, never `matchMedia` itself, and a scroll
 *   that would glide takes its behavior from `scrollMotion()`.
 *
 * Device-local on purpose, like the phone has always kept it: how much a
 * screen moves is about the person in front of that device and its hardware,
 * not about the vault. It is not a profile field and does not travel with the
 * settings sync.
 */

export type MotionPref = "system" | "on" | "off";

export const MOTION_PREFS: readonly MotionPref[] = ["system", "on", "off"];
export const DEFAULT_MOTION_PREF: MotionPref = "system";

/** Settings key, the same in both shells' device stores. */
export const MOTION_PREF_KEY = "motion";

/** The locale keys of the three choices, shared by both settings pages. */
export const MOTION_PREF_LABEL: Record<MotionPref, string> = {
  system: "settings.motionSystem",
  on: "settings.motionOn",
  off: "settings.motionOff",
};

export function readMotionPref(value: unknown): MotionPref {
  return MOTION_PREFS.includes(value as MotionPref) ? (value as MotionPref) : DEFAULT_MOTION_PREF;
}

/** Writes the choice onto <html>. "system" is the absence of the attribute. No-op without a DOM. */
export function applyMotionPref(pref: MotionPref): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (pref === DEFAULT_MOTION_PREF) root.removeAttribute("data-motion");
  else root.setAttribute("data-motion", pref);
}

/**
 * Whether motion is to be left out right now: the setting first, the system
 * only under "system". The one place code asks; a bare
 * `matchMedia("(prefers-reduced-motion: reduce)")` would ignore the setting.
 */
export function motionReduced(): boolean {
  if (typeof document !== "undefined") {
    const pref = document.documentElement.getAttribute("data-motion");
    if (pref === "off") return true;
    if (pref === "on") return false;
  }
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The behavior of a scroll that would glide (`scrollIntoView`, `scrollTo`):
 * "smooth" while motion is on, "auto" (a jump) when it is left out. No call
 * writes `behavior: "smooth"` itself (motion.test.ts in the desktop shell).
 */
export function scrollMotion(): ScrollBehavior {
  return motionReduced() ? "auto" : "smooth";
}
