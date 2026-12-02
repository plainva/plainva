// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * Storage of the bar arrangements (plan § 3). The point of these tests is the
 * INHERITANCE: a vault without its own value follows the global default, so
 * changing the default reaches every vault that was never adapted. Only a
 * deliberate change writes a vault value — and "reset" deletes it again.
 */

let storeValues: Record<string, unknown> = {};
const setSpy = vi.fn(async (key: string, value: unknown) => {
  storeValues[key] = value;
});
const deleteSpy = vi.fn(async (key: string) => {
  delete storeValues[key];
});
import {
  loadBarLayout,
  saveBarLayout,
  resetBarLayout,
  saveBarLayoutAsDefault,
  barLayoutIsInherited,
  loadAllBarLayouts,
  barLayoutKey,
  barLayoutDefaultKey,
  barDef,
  migrateLegacyBarLayouts,
  adoptNewBarAreas,
  BAR_DEFS,
  BAR_LAYOUT_CHANGED_EVENT,
  RIGHT_SECTION_IDS,
  setPlatformServices,
} from "@plainva/ui";
import { isAreaVisible, visibleAreas } from "@plainva/ui";

const VAULT = "C:/vaults/wiki";

beforeEach(() => {
  storeValues = {};
  setSpy.mockClear();
  deleteSpy.mockClear();
  // The module reaches its store through the platform registry (S10) — the
  // same seam both shells use, rather than a mock of the desktop's plugin.
  setPlatformServices({
    loadSettings: () =>
      Promise.resolve({
        get: <T,>(key: string) => Promise.resolve(storeValues[key] as T | undefined),
        set: setSpy,
        delete: async (key: string) => {
          await deleteSpy(key);
          return true;
        },
        keys: () => Promise.resolve(Object.keys(storeValues)),
        save: () => Promise.resolve(),
      }),
    credentials: {
      readSecret: () => Promise.resolve(null),
      writeSecret: () => Promise.resolve(),
      removeSecret: () => Promise.resolve(),
    },
    openExternal: () => Promise.resolve(),
  });
});

describe("bar definitions", () => {
  it("covers every bar and pins the files tab", () => {
    // The phone's bar joined the model in S10 — one place decides how a bar
    // behaves, which is what let the desktop settings page pick it up without
    // knowing about it.
    expect(BAR_DEFS.map((d) => d.id)).toEqual(["ribbon", "leftTabs", "leftSections", "rightSections", "mobileBar"]);
    expect(barDef("leftTabs").spec.alwaysVisible).toEqual(["files"]);
  });

  it("gives every area a label key", () => {
    for (const def of BAR_DEFS) {
      expect(def.areas.map((a) => a.id).sort()).toEqual([...def.spec.known].sort());
      for (const area of def.areas) expect(area.labelKey).toMatch(/\w+\.\w+/);
    }
  });

  it("keeps the rail's bottom group out of the model (E3)", () => {
    const ids = barDef("ribbon").spec.known;
    expect(ids).not.toContain("help");
    expect(ids).not.toContain("settings");
  });
});

describe("inheritance", () => {
  it("uses the factory order when nothing is stored", async () => {
    const v = await loadBarLayout("rightSections", VAULT);
    expect(v.order[0]).toBe("calendar");
    // The journal follows the calendar: the calendar's day, written out.
    expect(v.order[1]).toBe("journal");
    expect(v.visibleCount).toBe(RIGHT_SECTION_IDS.length);
  });

  it("follows the global default while the vault has nothing of its own", async () => {
    storeValues[barLayoutDefaultKey("rightSections")] = {
      order: ["properties", "calendar", "outline", "graph", "databases", "backlinks"],
      visibleCount: 2,
    };
    const v = await loadBarLayout("rightSections", VAULT);
    expect(v.order[0]).toBe("properties");
    expect(visibleAreas(v)).toEqual(["properties", "calendar"]);
    expect(await barLayoutIsInherited("rightSections", VAULT)).toBe(true);
  });

  it("lets the vault value win once it exists", async () => {
    storeValues[barLayoutDefaultKey("rightSections")] = { order: ["properties"], visibleCount: 1 };
    storeValues[barLayoutKey("rightSections", VAULT)] = { order: ["backlinks"], visibleCount: 1 };
    const v = await loadBarLayout("rightSections", VAULT);
    expect(v.order[0]).toBe("backlinks");
    expect(await barLayoutIsInherited("rightSections", VAULT)).toBe(false);
  });

  it("a changed default reaches every vault that never adapted", async () => {
    const a = "C:/vaults/a";
    const b = "C:/vaults/b";
    storeValues[barLayoutKey("leftSections", b)] = { order: ["bookmarks", "recents"], visibleCount: 1 };
    await saveBarLayoutAsDefault("leftSections", { order: ["bookmarks", "recents"], visibleCount: 2 });
    expect((await loadBarLayout("leftSections", a)).order[0]).toBe("bookmarks");
    // b keeps its own value, including its own line
    expect((await loadBarLayout("leftSections", b)).visibleCount).toBe(1);
  });
});

describe("writing", () => {
  it("stores a deliberate change under the vault key", async () => {
    await saveBarLayout("leftSections", VAULT, { order: ["bookmarks", "recents"], visibleCount: 1 });
    expect(storeValues[barLayoutKey("leftSections", VAULT)]).toEqual({
      order: ["bookmarks", "recents"],
      visibleCount: 1,
    });
  });

  it("announces the change so open surfaces re-read", async () => {
    const seen: string[] = [];
    const onChange = (e: Event) => seen.push((e as CustomEvent<{ bar: string }>).detail.bar);
    window.addEventListener(BAR_LAYOUT_CHANGED_EVENT, onChange);
    await saveBarLayout("ribbon", VAULT, { order: ["open", "new"], visibleCount: 2 });
    window.removeEventListener(BAR_LAYOUT_CHANGED_EVENT, onChange);
    expect(seen).toEqual(["ribbon"]);
  });

  it("does not rewrite an unchanged value", async () => {
    await saveBarLayout("leftSections", VAULT, { order: ["recents", "bookmarks"], visibleCount: 2 });
    setSpy.mockClear();
    await saveBarLayout("leftSections", VAULT, { order: ["recents", "bookmarks"], visibleCount: 2 });
    expect(setSpy).not.toHaveBeenCalled();
  });

  it("sanitizes on the way in — a stray id never reaches the store", async () => {
    await saveBarLayout("leftSections", VAULT, { order: ["bookmarks", "nonsense"], visibleCount: 9 });
    const stored = storeValues[barLayoutKey("leftSections", VAULT)] as { order: string[]; visibleCount: number };
    expect(stored.order).toEqual(["bookmarks", "recents"]);
    expect(stored.visibleCount).toBe(2);
  });

  it("ignores writes without a vault", async () => {
    await saveBarLayout("ribbon", null, { order: ["new"], visibleCount: 1 });
    expect(setSpy).not.toHaveBeenCalled();
  });
});

describe("reset and default", () => {
  it("reset deletes the vault value so inheritance resumes", async () => {
    storeValues[barLayoutDefaultKey("ribbon")] = { order: ["palette"], visibleCount: 1 };
    await saveBarLayout("ribbon", VAULT, { order: ["mail"], visibleCount: 1 });
    await resetBarLayout("ribbon", VAULT);
    expect(deleteSpy).toHaveBeenCalledWith(barLayoutKey("ribbon", VAULT));
    expect(await barLayoutIsInherited("ribbon", VAULT)).toBe(true);
    expect((await loadBarLayout("ribbon", VAULT)).order[0]).toBe("palette");
  });

  it("saving as default does not touch the vault value", async () => {
    await saveBarLayout("ribbon", VAULT, { order: ["mail"], visibleCount: 1 });
    await saveBarLayoutAsDefault("ribbon", { order: ["graph"], visibleCount: 1 });
    expect((await loadBarLayout("ribbon", VAULT)).order[0]).toBe("mail");
    expect((await loadBarLayout("ribbon", "C:/vaults/other")).order[0]).toBe("graph");
  });
});

describe("pinned entries", () => {
  it("keeps the files tab visible no matter what was stored", async () => {
    storeValues[barLayoutKey("leftTabs", VAULT)] = { order: ["tags", "databases", "files"], visibleCount: 1 };
    const v = await loadBarLayout("leftTabs", VAULT);
    expect(isAreaVisible(v, "files")).toBe(true);
  });
});

describe("loadAllBarLayouts", () => {
  it("returns every bar", async () => {
    const all = await loadAllBarLayouts(VAULT);
    expect(Object.keys(all).sort()).toEqual(["leftSections", "leftTabs", "mobileBar", "ribbon", "rightSections"]);
  });
});

describe("migration of the three places that carried an arrangement before", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("lifts the rail order into the global default", async () => {
    storeValues["ribbonOrder"] = { top: ["palette", "new"], bottom: ["settings", "help"] };
    await migrateLegacyBarLayouts(VAULT);
    // A rail the user sorted before per-vault existed follows them into every
    // vault, which is the arrangement they know.
    expect((await loadBarLayout("ribbon", "C:/vaults/other")).order.slice(0, 2)).toEqual(["palette", "new"]);
    // The fixed bottom group is not part of the model and is simply ignored.
    expect((await loadBarLayout("ribbon", VAULT)).order).not.toContain("settings");
  });

  it("lifts the right sidebar order out of localStorage", async () => {
    localStorage.setItem("plainva-right-panels-order", JSON.stringify(["properties", "backlinks"]));
    await migrateLegacyBarLayouts(VAULT);
    expect((await loadBarLayout("rightSections", VAULT)).order.slice(0, 2)).toEqual(["properties", "backlinks"]);
  });

  it("keeps the per-vault left sections per vault", async () => {
    localStorage.setItem(`plainva-left-sections-${VAULT}-order`, JSON.stringify(["bookmarks", "recents"]));
    await migrateLegacyBarLayouts(VAULT);
    expect((await loadBarLayout("leftSections", VAULT)).order[0]).toBe("bookmarks");
    // Another vault is untouched by it.
    expect((await loadBarLayout("leftSections", "C:/vaults/other")).order[0]).toBe("recents");
  });

  it("never overwrites a deliberate choice, so it can run on every start", async () => {
    await saveBarLayoutAsDefault("ribbon", { order: ["mail"], visibleCount: 1 });
    storeValues["ribbonOrder"] = { top: ["palette", "new"] };
    await migrateLegacyBarLayouts(VAULT);
    // The saved choice already names the AI button and Today (behind the line): they stay as they stand (c5 review,
    // round 2: visible stays visible, hidden stays hidden); the legacy order changes nothing.
    expect(visibleAreas(await loadBarLayout("ribbon", VAULT))).toEqual(["mail"]);
    setSpy.mockClear();
    await migrateLegacyBarLayouts(VAULT);
    expect(setSpy).not.toHaveBeenCalled();
    expect((await loadBarLayout("ribbon", VAULT)).order[0]).toBe("mail");
  });

  it("does nothing when there is nothing to migrate, but remember that the defaults show the AI button", async () => {
    setSpy.mockClear();
    await migrateLegacyBarLayouts(VAULT);
    // Only the protocol and what this device shows (c5 review, round 3, rule 2: the seen arrangement is the default it
    // inherits): no arrangement is written where none was stored.
    expect(setSpy.mock.calls.map(([key]) => key)).toEqual(["barLayoutIntroduced", "barLayoutSeen"]);
    expect(Object.keys(storeValues).filter((k) => k.startsWith("barLayout_") || k.startsWith("barLayoutDefault_"))).toEqual([]);
    setSpy.mockClear();
    await migrateLegacyBarLayouts(VAULT);
    expect(setSpy).not.toHaveBeenCalled();
  });
});

// Befunde 06.11., B1 (plan KB2, E3): the AI button was missing from the rail of a stored arrangement — appended at the
// end, in the hidden part, by an earlier start, and never looked at again; and a rail from the sync was never adopted.
describe("the AI button is introduced into every stored rail, once", () => {
  const rail = () => storeValues[barLayoutKey("ribbon", VAULT)] as { order: string[]; visibleCount: number };
  const NINE = ["new", "open", "palette", "journal", "tasks", "calendar", "mail", "graph", "comments", "newFolder", "newBase", "daily"];

  it("a rail without it gets it behind the palette, visible", async () => {
    storeValues[barLayoutKey("ribbon", VAULT)] = { order: NINE, visibleCount: 9 };
    await adoptNewBarAreas(VAULT);
    expect(rail().order.indexOf("ai")).toBe(rail().order.indexOf("palette") + 1);
    expect(isAreaVisible(rail(), "ai")).toBe(true);
    // Today (plan C5) is introduced the same way, right behind it.
    expect(rail().order.indexOf("today")).toBe(rail().order.indexOf("ai") + 1);
    expect(rail().visibleCount).toBe(11);
  });

  it("a rail whose palette is hidden gets it at the end of its visible part", async () => {
    storeValues[barLayoutKey("ribbon", VAULT)] = { order: ["new", "open", "journal", "palette", ...NINE.filter((id) => !["new", "open", "journal", "palette"].includes(id))], visibleCount: 3 };
    await adoptNewBarAreas(VAULT);
    expect(visibleAreas(rail())).toEqual(["new", "open", "journal", "ai", "today"]);
  });

  it("a rail that already names it keeps it as it stands — hidden at the end stays hidden, on a device without a protocol too", async () => {
    storeValues[barLayoutKey("ribbon", VAULT)] = { order: [...NINE, "ai"], visibleCount: 9 };
    await adoptNewBarAreas(VAULT);
    await adoptNewBarAreas(VAULT);
    expect(isAreaVisible(rail(), "ai")).toBe(false);
    // "today", which the rail does not name, is introduced.
    expect(isAreaVisible(rail(), "today")).toBe(true);
  });

  it("a rail that arrives with the settings sync from a device that never knew it gets it, once, after the sync", async () => {
    // Nothing was introduced on this device yet: the rail predates the buttons.
    storeValues[barLayoutKey("ribbon", VAULT)] = { order: NINE, visibleCount: 5 };
    const announced = vi.fn();
    window.addEventListener(BAR_LAYOUT_CHANGED_EVENT, announced);
    await adoptNewBarAreas(VAULT);
    window.removeEventListener(BAR_LAYOUT_CHANGED_EVENT, announced);
    expect(visibleAreas(rail())).toEqual(["new", "open", "palette", "ai", "today", "journal", "tasks"]);
    // The rail on screen re-reads it.
    expect(announced).toHaveBeenCalled();
  });

  /**
   * An older device rewrites the rail through the settings sync without the ids it does not know and keeps its number
   * of visible areas (c5 review, round 2, S-2). Visible stays visible, hidden stays hidden, nothing slides in: the
   * reviewer's seven rows, each against "nothing lost, nothing appears, the order holds".
   */
  const FULL = ["new", "open", "palette", "ai", "today", "journal", "tasks", "calendar", "mail", "graph", "comments", "newFolder", "newBase", "daily"];
  const arranged = (hide: string[]) => {
    const visible = FULL.slice(0, 11).filter((id) => !hide.includes(id));
    return { order: [...visible, ...hide, ...FULL.slice(11)], visibleCount: visible.length };
  };
  const rewrite = (before: { order: string[]; visibleCount: number }, drop: string[]) => ({ order: before.order.filter((id) => !drop.includes(id)), visibleCount: before.visibleCount });
  const PRE_090 = ["ai", "today"];
  const V090 = ["today"];
  for (const [n, hide, drop, label] of [
    [1, [], PRE_090, "both visible, a device before 0.9.0 writes back — the visible AI button stays visible"],
    [2, ["ai"], PRE_090, "the AI button hidden, a device before 0.9.0 writes back"],
    [3, ["today"], PRE_090, "Today hidden, a device before 0.9.0 writes back"],
    [4, [], V090, "both visible, a device on 0.9.0 writes back"],
    [5, ["ai"], V090, "the AI button hidden, a device on 0.9.0 writes back"],
    [6, ["today"], V090, "Today hidden, a device on 0.9.0 writes back"],
  ] as const) {
    it(`row ${n}: ${label} — nothing lost, nothing appears, the order holds`, async () => {
      const before = arranged([...hide]);
      storeValues[barLayoutKey("ribbon", VAULT)] = before;
      await adoptNewBarAreas(VAULT);
      expect(rail()).toEqual(before);
      storeValues[barLayoutKey("ribbon", VAULT)] = rewrite(before, [...drop]);
      await adoptNewBarAreas(VAULT);
      await adoptNewBarAreas(VAULT);
      expect(visibleAreas(rail())).toEqual(visibleAreas(before));
      expect(rail().order).toEqual(before.order);
    });
  }

  it("row 7: a new device (no protocol) takes a rail with both hidden from the sync as it stands", async () => {
    const before = arranged(["ai", "today"]);
    storeValues[barLayoutKey("ribbon", VAULT)] = before;
    await adoptNewBarAreas(VAULT);
    await adoptNewBarAreas(VAULT);
    expect(visibleAreas(rail())).toEqual(visibleAreas(before));
    expect(isAreaVisible(rail(), "ai")).toBe(false);
    expect(isAreaVisible(rail(), "today")).toBe(false);
  });
});

describe("an action added by an app update", () => {
  beforeEach(() => {
    storeValues = {};
  });

  it("arrives beside the action it belongs to instead of landing in the hidden half", async () => {
    // What an install from before the two creation actions looks like: the old
    // eight ids, all visible. Such an install predates the comment overview, the
    // journal and the AI button too, so the same start adopts five ids, each
    // beside the action it belongs to.
    storeValues[barLayoutDefaultKey("ribbon")] = {
      order: ["new", "open", "daily", "graph", "tasks", "calendar", "mail", "palette"],
      visibleCount: 8,
    };

    await migrateLegacyBarLayouts(null);

    const stored = storeValues[barLayoutDefaultKey("ribbon")] as { order: string[]; visibleCount: number };
    expect(stored.order.slice(0, 3)).toEqual(["new", "newFolder", "newBase"]);
    expect(stored.order.slice(-6)).toEqual(["mail", "comments", "journal", "palette", "ai", "today"]);
    // Grown with them: appended at the end they would exist but be hidden, and
    // the update would look like it did nothing.
    expect(stored.visibleCount).toBe(14);
    expect(visibleAreas(stored)).toContain("newBase");
    expect(visibleAreas(stored)).toContain("comments");
    expect(visibleAreas(stored)).toContain("journal");
  });

  it("puts the comment overview beside the other views, not at the end", async () => {
    // The overview is NOT gated on a cloud service the way calendar and mail
    // are, but its slot is still anchored to mail: the order lists every known
    // id whether or not the service exists, so the anchor holds on a machine
    // that has never seen a mailbox.
    storeValues[barLayoutDefaultKey("ribbon")] = {
      order: ["new", "newFolder", "newBase", "open", "daily", "graph", "tasks", "calendar", "mail", "palette"],
      visibleCount: 10,
    };

    await migrateLegacyBarLayouts(null);

    const stored = storeValues[barLayoutDefaultKey("ribbon")] as { order: string[]; visibleCount: number };
    expect(stored.order.indexOf("comments")).toBe(stored.order.indexOf("mail") + 1);
    // The journal (plan Journal, J5) follows the overview it arrives with.
    expect(stored.order.indexOf("journal")).toBe(stored.order.indexOf("comments") + 1);
    expect(stored.visibleCount).toBe(14);
    expect(visibleAreas(stored)).toContain("comments");
    expect(visibleAreas(stored)).toContain("journal");
  });

  it("adopts the journal on an install that already has the comment overview", async () => {
    storeValues[barLayoutDefaultKey("ribbon")] = {
      order: ["new", "newFolder", "newBase", "open", "daily", "graph", "tasks", "calendar", "mail", "comments", "palette"],
      visibleCount: 11,
    };

    await migrateLegacyBarLayouts(null);

    const stored = storeValues[barLayoutDefaultKey("ribbon")] as { order: string[]; visibleCount: number };
    expect(stored.order.slice(-5)).toEqual(["comments", "journal", "palette", "ai", "today"]);
    expect(stored.visibleCount).toBe(14);
  });

  it("puts the AI button beside the command palette, visible only where the palette is", async () => {
    // Ctrl+J beside Ctrl+P (plan KI-Harness, P1a). The rail draws the button only
    // while the per-device AI switch is on, so a visible slot costs nothing when
    // the AI is off.
    storeValues[barLayoutDefaultKey("ribbon")] = {
      order: ["new", "newFolder", "newBase", "open", "palette", "daily", "graph", "tasks", "calendar", "mail", "comments", "journal"],
      visibleCount: 12,
    };
    await migrateLegacyBarLayouts(null);
    const stored = storeValues[barLayoutDefaultKey("ribbon")] as { order: string[]; visibleCount: number };
    expect(stored.order.indexOf("ai")).toBe(stored.order.indexOf("palette") + 1);
    // "Today" (plan C5) follows the AI button, introduced the same way.
    expect(stored.order.indexOf("today")).toBe(stored.order.indexOf("ai") + 1);
    expect(stored.visibleCount).toBe(14);

    // The palette hidden: the AI button is the way into a feature (Befunde 06.11., B1, E3) — it stands at the end of
    // the visible part instead of behind its hidden neighbour.
    storeValues[barLayoutDefaultKey("ribbon")] = {
      order: ["new", "open", "daily", "newFolder", "newBase", "graph", "tasks", "calendar", "mail", "comments", "journal", "palette"],
      visibleCount: 3,
    };
    storeValues["barLayoutIntroduced"] = {};
    await migrateLegacyBarLayouts(null);
    const hidden = storeValues[barLayoutDefaultKey("ribbon")] as { order: string[]; visibleCount: number };
    expect(hidden.visibleCount).toBe(5);
    expect(visibleAreas(hidden)).toEqual(["new", "open", "daily", "ai", "today"]);
  });

  it("counts an id that follows the last visible action as visible", async () => {
    // The anchor is the last visible slot; the new id lands right behind it,
    // which is exactly where the old rule ("insertion index < visible count")
    // cut it off into the hidden half.
    storeValues[barLayoutDefaultKey("rightSections")] = { order: ["calendar", "outline", "graph"], visibleCount: 1 };
    await migrateLegacyBarLayouts(null);
    const stored = storeValues[barLayoutDefaultKey("rightSections")] as { order: string[]; visibleCount: number };
    expect(stored.order.slice(0, 2)).toEqual(["calendar", "journal"]);
    expect(visibleAreas(stored)).toEqual(["calendar", "journal"]);
  });

  it("leaves them hidden when the action they follow is hidden — all but the introduced ones (AI, Today)", async () => {
    storeValues[barLayoutDefaultKey("ribbon")] = {
      order: ["open", "daily", "new", "graph", "tasks", "calendar", "mail", "comments", "palette"],
      visibleCount: 2, // only "open" and "daily" are visible
    };

    await migrateLegacyBarLayouts(null);

    const stored = storeValues[barLayoutDefaultKey("ribbon")] as { order: string[]; visibleCount: number };
    expect(stored.visibleCount).toBe(4);
    expect(visibleAreas(stored)).toEqual(["open", "daily", "ai", "today"]);
  });

  it("runs harmlessly on every start once the ids are stored", async () => {
    storeValues[barLayoutDefaultKey("ribbon")] = {
      order: ["new", "newFolder", "newBase", "open", "daily", "graph", "tasks", "calendar", "mail", "comments", "journal", "palette", "ai", "today"],
      visibleCount: 4,
    };
    // The AI button and Today were introduced on this device before; hidden since, they stay hidden.
    storeValues["barLayoutIntroduced"] = { [barLayoutDefaultKey("ribbon")]: ["ai", "today"] };
    setSpy.mockClear();

    await migrateLegacyBarLayouts(null);
    // The first start keeps what it saw (the measure for an older device's rewrite) and changes no arrangement.
    expect(setSpy.mock.calls.map(([key]) => key)).toEqual(["barLayoutSeen"]);
    setSpy.mockClear();
    await migrateLegacyBarLayouts(null);

    // Nothing new to adopt -> nothing written, so a user who hid them keeps them hidden.
    expect(setSpy).not.toHaveBeenCalled();
  });
});
