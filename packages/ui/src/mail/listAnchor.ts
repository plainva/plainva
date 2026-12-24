/**
 * The place in a list, held at a row rather than at a pixel offset (N4
 * `mail-neulesen-scrollstelle`). A mail list read again comes back with new
 * mail on top and deleted mail gone: the same `scrollTop` then shows other
 * rows. The anchor is the first row at least partly in view and how far its
 * top lies from the top of the scroller; after the new rows are drawn, the
 * scroller moves so that row stands where it stood. Not every engine keeps
 * this on its own (WebKit has no scroll anchoring), so both shells do it here.
 *
 * At the very top there is no anchor: what arrived then shows above, as on
 * any read of the newest mail.
 */
export interface ListAnchor {
  id: string;
  offset: number;
}

/** The element that scrolls `el`: itself or its nearest ancestor that can scroll vertically. */
export function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let at = el; at; at = at.parentElement) {
    const overflow = getComputedStyle(at).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && at.scrollHeight > at.clientHeight) return at;
  }
  return null;
}

function rowsIn(list: HTMLElement, attr: string): HTMLElement[] {
  return [...list.querySelectorAll<HTMLElement>(`[${attr}]`)];
}

/** The anchor of `list` (rows carry their id in `attr`), or none at the top or without rows. */
export function takeListAnchor(list: HTMLElement | null, attr: string): ListAnchor | null {
  const scroller = scrollerOf(list);
  if (!list || !scroller || scroller.scrollTop <= 0) return null;
  const top = scroller.getBoundingClientRect().top;
  for (const row of rowsIn(list, attr)) {
    const box = row.getBoundingClientRect();
    if (box.bottom > top) return { id: row.getAttribute(attr) ?? "", offset: box.top - top };
  }
  return null;
}

/**
 * Moves the scroller so the anchor's row stands where it stood. A row that is
 * gone leaves the place as it is: the list says what changed.
 */
export function restoreListAnchor(list: HTMLElement | null, attr: string, anchor: ListAnchor | null): void {
  if (!list || !anchor) return;
  const scroller = scrollerOf(list);
  if (!scroller) return;
  const row = rowsIn(list, attr).find((el) => el.getAttribute(attr) === anchor.id);
  if (!row) return;
  const shift = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - anchor.offset;
  if (shift !== 0) scroller.scrollTop += shift;
}
