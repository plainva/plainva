export interface FloatingAnchor { left: number; top: number; bottom: number }
export interface FloatingBounds { left: number; top: number; right: number; bottom: number }

export function visibleFloatingBounds(owner: Window, insets: Partial<Record<"left" | "right" | "top" | "bottom", number>> = {}, margin = 8): FloatingBounds {
  const viewport = owner.visualViewport;
  const left = viewport?.offsetLeft ?? 0, top = viewport?.offsetTop ?? 0;
  return { left: left + Math.max(margin, insets.left ?? 0), top: top + Math.max(margin, insets.top ?? 0),
    right: left + (viewport?.width ?? owner.innerWidth) - Math.max(margin, insets.right ?? 0),
    bottom: top + (viewport?.height ?? owner.innerHeight) - Math.max(margin, insets.bottom ?? 0) };
}

/** The same placement for element anchors and virtual editor selections. */
export function placeFloatingPanel(anchor: FloatingAnchor, size: { width: number; height: number }, bounds: FloatingBounds, above = false, gap = 4) {
  const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));
  const before = anchor.top - gap - size.height, after = anchor.bottom + gap;
  let top = above ? before : after;
  const alternate = above ? after : before;
  const fits = (value: number) => value >= bounds.top && value + size.height <= bounds.bottom;
  if (!fits(top) && fits(alternate)) top = alternate;
  return { left: clamp(anchor.left, bounds.left, bounds.right - size.width), top: clamp(top, bounds.top, bounds.bottom - size.height) };
}

/**
 * A bar docked at the bottom of the screen (the editing toolbar over the
 * keyboard, the tab bar) carries this attribute. A floating panel never lies
 * over it: its top is the lower edge of the room a panel may take (GitHub
 * issue 118, review of 02.12.: the formatting bar below a selection in the
 * last lines covered the docked editing toolbar).
 */
export const DOCKED_BOTTOM_ATTR = "data-pv-docked-bottom";

/** The bounds without what docked bars at the bottom take, beside and below them. */
export function withoutDockedBars(doc: Document, bounds: FloatingBounds, gap = 4): FloatingBounds {
  let bottom = bounds.bottom;
  for (const bar of doc.querySelectorAll<HTMLElement>(`[${DOCKED_BOTTOM_ATTR}]`)) {
    const box = bar.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) continue;
    // Only a bar that shares the panel's room counts: on screen, across its width.
    if (box.bottom <= bounds.top || box.top >= bounds.bottom || box.right <= bounds.left || box.left >= bounds.right) continue;
    // Docked at the bottom: in the lower half of the room.
    if (box.top < (bounds.top + bounds.bottom) / 2) continue;
    bottom = Math.min(bottom, box.top - gap);
  }
  return { ...bounds, bottom };
}
