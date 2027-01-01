import { applyMotionPref, readMotionPref, MOTION_PREF_KEY, type MotionPref } from "@plainva/ui";
import { getSettingsStore } from "./settingsStore";
import { notifyAppearanceChanged } from "./appearanceSync";

/**
 * Motion on this device (Appearance -> Display, issue 245): follow the system,
 * keep motion on, or take it out - the phone's setting, through the same
 * applier (lib/motion.ts in @plainva/ui). Persistence mirrors
 * services/tagColors.ts: the Tauri store, global, device-local.
 */
export async function getStoredMotionPref(): Promise<MotionPref> {
  try {
    const store = await getSettingsStore();
    return readMotionPref(await store.get<unknown>(MOTION_PREF_KEY));
  } catch {
    return readMotionPref(undefined);
  }
}

export async function setStoredMotionPref(pref: MotionPref): Promise<void> {
  const store = await getSettingsStore();
  await store.set(MOTION_PREF_KEY, pref);
  await store.save();
  applyMotionPref(pref);
  notifyAppearanceChanged();
}

/**
 * Applies the stored choice once the store has answered, and nothing before it
 * (see initTagColors): at a cold start the attribute is absent, which is
 * "system" already, and the tokens follow the operating system until then.
 */
export function initMotionPref(): void {
  getStoredMotionPref()
    .then((pref) => applyMotionPref(pref))
    .catch(() => {});
}
