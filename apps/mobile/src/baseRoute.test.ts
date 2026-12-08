import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import type { NavEntry } from "./navigation";
import { PUSHED_ROUTES, type RouteContext } from "./routes";

/**
 * Only a .base is drawn on the database screen (review home-bookmark-chips-1; nachzug-1, N2/O1): an entry of kind
 * "base" on another file — a list that pushed it — is drawn as the file is, a picture in the viewer and anything else
 * as the note route draws it. A stored session is rewritten on restore (sessionState); this holds the second layer.
 * Building an element does not call the component, so a stub context is enough (see tabRoutes.test.ts).
 */
const ctx = { push: () => undefined, pop: () => undefined, setNav: () => undefined, openNote: () => undefined, vault: { vaultId: "local" } } as unknown as RouteContext;
const typeOf = (kind: NavEntry["kind"], path: string) => (PUSHED_ROUTES[kind]({ kind, path } as NavEntry, ctx) as ReactElement).type;

describe("the base route", () => {
  it("draws a picture in the viewer, a text as a note, and only a .base as a database", () => {
    expect(typeOf("base", "Zoom.svg")).toBe(typeOf("imageviewer", "Zoom.svg"));
    expect(typeOf("base", "Photo.PNG")).toBe(typeOf("imageviewer", "Photo.PNG"));
    expect(typeOf("base", "Data.csv")).toBe(typeOf("note", "Data.csv"));
    expect(typeOf("base", "Real.base")).not.toBe(typeOf("note", "Real.base"));
    expect(typeOf("base", "Real.BASE")).toBe(typeOf("base", "Real.base"));
  });
});
