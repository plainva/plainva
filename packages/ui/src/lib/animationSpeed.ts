export type AnimationSpeed = "fast" | "slow" | "off";

export const ANIMATION_SPEEDS: readonly AnimationSpeed[] = ["fast", "slow", "off"];
export const DEFAULT_ANIMATION_SPEED: AnimationSpeed = "fast";

const ANIMATION_SPEED_KEY = "plainva-animation-speed";

export function readStoredAnimationSpeed(): AnimationSpeed {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_ANIMATION_SPEED;
    const raw = localStorage.getItem(ANIMATION_SPEED_KEY);
    if (raw === "fast" || raw === "slow" || raw === "off") return raw;
    return DEFAULT_ANIMATION_SPEED;
  } catch {
    return DEFAULT_ANIMATION_SPEED;
  }
}

export function applyAnimationSpeed(speed: AnimationSpeed): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-motion-speed", speed);
}

export function applyStoredAnimationSpeed(): void {
  try {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem(ANIMATION_SPEED_KEY);
    if (raw === "fast" || raw === "slow" || raw === "off") {
      applyAnimationSpeed(raw);
    }
  } catch {
    /* ignore storage errors */
  }
}

export function writeStoredAnimationSpeed(speed: AnimationSpeed): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(ANIMATION_SPEED_KEY, speed);
  } catch {
    /* ignore storage errors */
  }
  applyAnimationSpeed(speed);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("plainva-animation-speed-changed", { detail: speed }));
  }
}
