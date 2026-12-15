import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initialNavState, pushEntry, type NavState } from "../navigation";
import { draftPath } from "../screens/mail/mailNavRefs";
import {
  flushNavSave,
  markSessionReady,
  parseNavState,
  readNavState,
  resetSessionState,
  restoreNavState,
  scheduleNavSave,
  installNavFlushOnLeave,
  serializeNavState,
  sessionKey,
  writeNavState,
} from "./sessionState";

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

/** Build-91 feedback, P6: the navigation the user left comes back. */
describe("sessionState", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    resetSessionState();
    vi.useRealTimers();
  });

  const session = (): NavState => {
    let s = initialNavState("notes");
    s = pushEntry(s, { kind: "folder", path: "Inbox" });
    s = pushEntry(s, { kind: "base", path: "Zettel.base", configOpen: true });
    s = { ...s, activeTab: "today" };
    s = pushEntry(s, { kind: "note", path: "Tagebuch/26.08.31.md" });
    return s;
  };

  it("round-trips the stacks, the tab and the overlay — without the moment's flags", () => {
    const parsed = parseNavState(serializeNavState(session()))!;
    expect(parsed.activeTab).toBe("today");
    expect(parsed.stacks.notes.map((e) => e.path)).toEqual(["Inbox", "Zettel.base"]);
    expect(parsed.stacks.today.map((e) => e.path)).toEqual(["Tagebuch/26.08.31.md"]);
    expect((parsed.stacks.notes[1] as { configOpen?: boolean }).configOpen).toBeUndefined();
  });

  it("drops unfinished input except the note, unknown kinds and garbage", () => {
    const raw = JSON.stringify({
      activeTab: "notes",
      stacks: {
        notes: [
          { kind: "sync", path: "" },
          { kind: "securitywizard", path: "" },
          { kind: "note", path: "a.md" },
          { kind: "teleport", path: "x" },
          { kind: "base" },
          null,
        ],
      },
      overlay: [{ kind: "mailcompose", path: "" }, { kind: "settings", path: "" }],
    });
    const parsed = parseNavState(raw)!;
    expect(parsed.stacks.notes).toEqual([{ kind: "note", path: "a.md" }]);
    expect(parsed.overlay).toEqual([{ kind: "settings", path: "" }]);
    expect(parseNavState("{not json")).toBeNull();
    expect(parseNavState(JSON.stringify({ activeTab: "nowhere", stacks: {} }))).toBeNull();
    expect(parseNavState(null)).toBeNull();
  });

  it("never writes unfinished input — the path of a mail draft IS the draft", () => {
    // The reader has always dropped these kinds. The writer stored them all the
    // same (until 2026-10-09), so the text of a message and a note attached to
    // it stood in local storage in the clear until the next navigation.
    const storage = fakeStorage();
    let s = pushEntry(
      session(),
      {
        kind: "mailcompose",
        path: draftPath({ accountId: "", to: "", subject: "Angebot", body: "vertraulich", attachments: [{ name: "Angebot.md", mime: "text/markdown", contentBase64: "dmVydHJhdWxpY2g=" }] }),
      },
    );
    s = pushEntry(s, { kind: "securitywizard", path: "workspace" });
    s = pushEntry(s, { kind: "note", path: "Entwurf.md" });
    writeNavState("v", s, storage);
    const raw = storage.map.get(sessionKey("v"))!;
    for (const leaked of ["vertraulich", "dmVydHJhdWxpY2g=", "Angebot", "mailcompose", "securitywizard"]) expect(raw).not.toContain(leaked);
    // The note is the one exception on both sides: its draft has its own journal.
    expect(readNavState("v", storage)?.stacks.today.map((e) => e.path)).toEqual(["Tagebuch/26.08.31.md", "Entwurf.md"]);
  });

  it("restores only what still exists and keeps the tab inside the bar", async () => {
    const onDisk = new Set(["Inbox", "Tagebuch/26.08.31.md"]);
    const stored = parseNavState(serializeNavState(session()))!;
    const next = (await restoreNavState(stored, { exists: async (p) => onDisk.has(p), visible: ["notes", "calendar"] }))!;
    expect(next.activeTab).toBe("notes"); // "today" is not in the bar
    expect(next.stacks.notes.map((e) => e.path)).toEqual(["Inbox"]); // the base is gone
    expect(next.stacks.today.map((e) => e.path)).toEqual(["Tagebuch/26.08.31.md"]);
  });

  it("the root folder needs no file, a throwing exists counts as gone, nothing left is null", async () => {
    let s = initialNavState("notes");
    s = pushEntry(s, { kind: "folder", path: "" });
    s = pushEntry(s, { kind: "note", path: "gone.md" });
    const next = (await restoreNavState(s, {
      exists: async (p) => {
        if (p === "gone.md") throw new Error("io");
        return true;
      },
      visible: ["notes"],
    }))!;
    expect(next.stacks.notes).toEqual([{ kind: "folder", path: "" }]);
    expect(await restoreNavState(initialNavState("notes"), { exists: async () => true, visible: ["notes"] })).toBeNull();
  });

  it("brings a stored database entry on another file back as what the file is; a PDF leaves the screen beneath (home-bookmark-chips-nachzug)", async () => {
    const stored: NavState = {
      ...initialNavState("notes"),
      stacks: { ...initialNavState("notes").stacks, notes: [{ kind: "folder", path: "Inbox" }, { kind: "base", path: "Inbox/Doc.pdf" }] },
      overlay: [
        { kind: "base", path: "Real.base" },
        { kind: "base", path: "Zoom.svg" },
        { kind: "base", path: "Data.csv" },
        { kind: "base", path: "Doc.pdf" },
      ],
    };
    const next = (await restoreNavState(stored, { exists: async () => true, visible: ["notes"] }))!;
    expect(next.overlay).toEqual([
      { kind: "base", path: "Real.base" },
      { kind: "imageviewer", path: "Zoom.svg" },
      { kind: "note", path: "Data.csv" },
    ]);
    // The PDF on top of the folder is dropped: the folder it was opened from is what shows.
    expect(next.stacks.notes).toEqual([{ kind: "folder", path: "Inbox" }]);
  });

  it("makes one entry of a note and its database entry next to it, and keeps a later visit of the same file (nachzug-1, N6)", async () => {
    const stored: NavState = {
      ...initialNavState("notes"),
      stacks: {
        ...initialNavState("notes").stacks,
        notes: [{ kind: "folder", path: "" }, { kind: "note", path: "Data.csv" }, { kind: "base", path: "Data.csv" }, { kind: "note", path: "Other.md" }, { kind: "note", path: "Data.csv" }],
      },
    };
    const next = (await restoreNavState(stored, { exists: async () => true, visible: ["notes"] }))!;
    expect(next.stacks.notes).toEqual([
      { kind: "folder", path: "" },
      { kind: "note", path: "Data.csv" },
      { kind: "note", path: "Other.md" },
      { kind: "note", path: "Data.csv" },
    ]);
  });

  it("keeps two entries of one path that are not the same kind: a note and the viewer of the same file (nachzug-2-1, F5)", async () => {
    const stored: NavState = {
      ...initialNavState("notes"),
      stacks: { ...initialNavState("notes").stacks, notes: [{ kind: "note", path: "Zoom.svg" }, { kind: "imageviewer", path: "Zoom.svg" }] },
    };
    const next = (await restoreNavState(stored, { exists: async () => true, visible: ["notes"] }))!;
    expect(next.stacks.notes).toEqual([{ kind: "note", path: "Zoom.svg" }, { kind: "imageviewer", path: "Zoom.svg" }]);
  });

  it("writes debounced, never before the stored session was read, and flushes on demand", () => {
    const storage = fakeStorage();
    scheduleNavSave("local", session(), storage);
    vi.advanceTimersByTime(1000);
    expect(storage.map.has(sessionKey("local"))).toBe(false); // not ready: the boot state must not clobber
    markSessionReady("local");
    scheduleNavSave("local", session(), storage);
    expect(storage.map.has(sessionKey("local"))).toBe(false);
    vi.advanceTimersByTime(300);
    expect(readNavState("local", storage)?.activeTab).toBe("today");
    scheduleNavSave("local", initialNavState("notes"), storage);
    flushNavSave(storage);
    expect(readNavState("local", storage)?.activeTab).toBe("notes");
  });

  it("read/write are symmetric and tolerate a missing storage", () => {
    const storage = fakeStorage();
    writeNavState("v", session(), storage);
    expect(readNavState("v", storage)?.stacks.notes).toHaveLength(2);
    expect(readNavState("v", null)).toBeNull();
    writeNavState("v", session(), null); // no throw
  });

  it("a reload right after a navigation keeps it: leaving the page writes what is pending (B12)", () => {
    const storage = fakeStorage();
    markSessionReady("local");
    scheduleNavSave("local", session(), storage);
    vi.advanceTimersByTime(300);
    // "Back", then a reload before the debounce fires: the page goes without a background callback.
    const page = new EventTarget();
    const uninstall = installNavFlushOnLeave(page);
    try {
      scheduleNavSave("local", initialNavState("notes"), storage);
      page.dispatchEvent(new Event("pagehide"));
      expect(readNavState("local", storage)?.stacks.notes ?? []).toHaveLength(0);
      expect(readNavState("local", storage)?.activeTab).toBe("notes");
    } finally {
      uninstall();
    }
    // Uninstalled, a leave writes nothing more.
    scheduleNavSave("local", session(), storage);
    page.dispatchEvent(new Event("pagehide"));
    expect(readNavState("local", storage)?.activeTab).toBe("notes");
  });
});
