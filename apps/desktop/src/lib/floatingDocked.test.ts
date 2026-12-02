// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { DOCKED_BOTTOM_ATTR, withoutDockedBars } from "@plainva/ui";

/**
 * A floating panel never lies over a bar docked at the bottom (GitHub issue
 * 118, review of 02.12., G1): the formatting bar below a selection in the
 * last lines covered the phone's docked editing toolbar.
 */
function bar(box: { left: number; top: number; right: number; bottom: number }) {
  const el = document.createElement("div");
  el.setAttribute(DOCKED_BOTTOM_ATTR, "");
  el.getBoundingClientRect = () => ({ ...box, width: box.right - box.left, height: box.bottom - box.top, x: box.left, y: box.top, toJSON() { return this; } }) as DOMRect;
  document.body.appendChild(el);
  return el;
}

afterEach(() => { document.body.innerHTML = ""; });

describe("withoutDockedBars", () => {
  const room = { left: 8, top: 8, right: 404, bottom: 472 };

  it("ends the room above a bar docked at the bottom", () => {
    bar({ left: 0, top: 426, right: 412, bottom: 480 });
    expect(withoutDockedBars(document, room)).toEqual({ ...room, bottom: 422 });
  });

  it("takes the highest of several, and ignores one that is hidden, off screen, beside the room or in its upper half", () => {
    bar({ left: 0, top: 440, right: 412, bottom: 480 });
    bar({ left: 0, top: 400, right: 412, bottom: 430 });
    bar({ left: 0, top: 0, right: 0, bottom: 0 });
    bar({ left: 0, top: 500, right: 412, bottom: 560 });
    bar({ left: 420, top: 300, right: 500, bottom: 480 });
    bar({ left: 0, top: 20, right: 412, bottom: 60 });
    expect(withoutDockedBars(document, room).bottom).toBe(396);
  });

  it("leaves the room as it is without a docked bar", () => {
    expect(withoutDockedBars(document, room)).toEqual(room);
  });
});
