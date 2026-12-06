// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { buildDeletionPlan, buildNoteDatabaseContext } from "@plainva/ui";
import { MEMBERSHIP_BASES, MEMBERSHIP_NOTES, withMembershipVault } from "../../../../../packages/core/test/helpers/baseMembershipVault";
import { buildDesktopPlanDeps } from "../../services/cascadeDelete";

vi.mock("@tauri-apps/plugin-fs", () => ({}));
vi.mock("@tauri-apps/api/path", () => ({}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null, Channel: class {} }));

/**
 * Which notes belong to which database, as each caller of `baseMembership`
 * answered it on `main` before display and deletion got a lookup each (R16):
 * the note's database bar (`buildNoteDatabaseContext`) and the cascade
 * deletion (`buildDeletionPlan`), over a real index of a vault where
 * databases share notes in every way (`baseMembershipVault.ts`). The mobile
 * caller (`resolveGoverningBaseOf`) is pinned in the mobile app.
 *
 * Known and kept here on purpose (C2 changes the display, never the
 * deletion): a database whose only filter is on a property, or without any
 * filter, holds every note of the vault, and two databases of one name show
 * the same label.
 */

describe("membership of a note in the databases, per caller (R16 pin)", () => {
  it("the note's database bar and the cascade deletion answer as on main", async () => {
    expect.hasAssertions();
    await withMembershipVault(async (query, vault) => {
      const deps = buildDesktopPlanDeps(vault, query);
      const display: Record<string, unknown> = {};
      for (const path of MEMBERSHIP_NOTES) {
        const ctx = await buildNoteDatabaseContext(deps, path);
        display[path] = {
          memberOf: ctx.memberships.map((m) => `${m.basePath} (${m.baseLabel}, ${m.viewName ?? "-"})`),
          linked: ctx.linked.map((l) => `${l.basePath} x${l.count}`),
        };
      }
      const deletion: Record<string, unknown> = {};
      for (const base of MEMBERSHIP_BASES) {
        const plan = await buildDeletionPlan(deps, [base]);
        deletion[base] = plan.groups
          .filter((g) => g.kind === "dbItems")
          .flatMap((g) => g.items.map((i) => `${i.path}${i.alsoMemberOf.length ? ` also ${i.alsoMemberOf.join(", ")}` : ""}`));
      }
      if (process.env.PIN_PRINT === "1") console.log(JSON.stringify({ display, deletion }, null, 2));
      expect(display).toEqual(DISPLAY);
      expect(deletion).toEqual(DELETION);
    });
  });
});

/** The note database bar: which databases a note is a member of, and which are linked to it. */
const DISPLAY: Record<string, unknown> = {
  "A/Pakete.md": {
    "memberOf": [
      "A/Pakete.base (Pakete, -)",
      "DB/Eigenschaft.base (Eigenschaft, Offen)",
      "DB/Obsidian.base (Obsidian, Obsidian)",
      "DB/Ohne.base (Ohne, Alles)"
    ],
    "linked": []
  },
  "Archiv/Projekte/Alpha.md": {
    "memberOf": [
      "DB/Eigenschaft.base (Eigenschaft, Offen)",
      "DB/Obsidian.base (Obsidian, Obsidian)",
      "DB/Ohne.base (Ohne, Alles)",
      "DB/Tag.base (Tag, Getaggt)"
    ],
    "linked": []
  },
  "B/Pakete.md": {
    "memberOf": [
      "B/Pakete.base (Pakete, -)",
      "DB/Eigenschaft.base (Eigenschaft, Offen)",
      "DB/Obsidian.base (Obsidian, Obsidian)",
      "DB/Ohne.base (Ohne, Alles)"
    ],
    "linked": []
  },
  "Inbox/Gamma.md": {
    "memberOf": [
      "B/Pakete.base (Pakete, -)",
      "DB/Eigenschaft.base (Eigenschaft, Offen)",
      "DB/Obsidian.base (Obsidian, Obsidian)",
      "DB/Ohne.base (Ohne, Alles)"
    ],
    "linked": []
  },
  "Kontakte/Kim.md": {
    "memberOf": [
      "DB/Ansicht.base (Ansicht, Kunden)",
      "DB/Eigenschaft.base (Eigenschaft, Offen)",
      "DB/Obsidian.base (Obsidian, Obsidian)",
      "DB/Ohne.base (Ohne, Alles)"
    ],
    "linked": [
      "DB/Ordner.base x1"
    ]
  },
  "Projekte/Alpha.md": {
    "memberOf": [
      "DB/Eigenschaft.base (Eigenschaft, Offen)",
      "DB/Obsidian.base (Obsidian, Obsidian)",
      "DB/Ohne.base (Ohne, Alles)",
      "DB/Ordner.base (Ordner, Alle)",
      "DB/Tag.base (Tag, Getaggt)"
    ],
    "linked": [
      "B/Pakete.base x1"
    ]
  },
  "Projekte/Beta.md": {
    "memberOf": [
      "DB/Eigenschaft.base (Eigenschaft, Offen)",
      "DB/Obsidian.base (Obsidian, Obsidian)",
      "DB/Ohne.base (Ohne, Alles)",
      "DB/Ordner.base (Ordner, Alle)"
    ],
    "linked": []
  }
};

/** The cascade deletion of each database: its rows, and where each is also a member. */
const DELETION: Record<string, unknown> = {
  "A/Pakete.base": [
    "A/Pakete.md also Eigenschaft, Obsidian, Ohne"
  ],
  "B/Pakete.base": [
    "B/Pakete.md also Eigenschaft, Obsidian, Ohne",
    "Inbox/Gamma.md also Eigenschaft, Obsidian, Ohne"
  ],
  "DB/Ansicht.base": [
    "Kontakte/Kim.md also Eigenschaft, Obsidian, Ohne"
  ],
  "DB/Eigenschaft.base": [
    "B/Pakete.md also Pakete, Obsidian, Ohne",
    "A/Pakete.md also Pakete, Obsidian, Ohne",
    "Kontakte/Kim.md also Ansicht, Obsidian, Ohne",
    "Inbox/Gamma.md also Pakete, Obsidian, Ohne",
    "Archiv/Projekte/Alpha.md also Obsidian, Ohne, Tag",
    "Projekte/Beta.md also Obsidian, Ohne, Ordner",
    "Projekte/Alpha.md also Obsidian, Ohne, Ordner, Tag"
  ],
  "DB/Kaputt.base": [],
  "DB/Obsidian.base": [
    "B/Pakete.md also Pakete, Eigenschaft, Ohne",
    "A/Pakete.md also Pakete, Eigenschaft, Ohne",
    "Kontakte/Kim.md also Ansicht, Eigenschaft, Ohne",
    "Inbox/Gamma.md also Pakete, Eigenschaft, Ohne",
    "Archiv/Projekte/Alpha.md also Eigenschaft, Ohne, Tag",
    "Projekte/Beta.md also Eigenschaft, Ohne, Ordner",
    "Projekte/Alpha.md also Eigenschaft, Ohne, Ordner, Tag"
  ],
  "DB/Ohne.base": [
    "B/Pakete.md also Pakete, Eigenschaft, Obsidian",
    "A/Pakete.md also Pakete, Eigenschaft, Obsidian",
    "Kontakte/Kim.md also Ansicht, Eigenschaft, Obsidian",
    "Inbox/Gamma.md also Pakete, Eigenschaft, Obsidian",
    "Archiv/Projekte/Alpha.md also Eigenschaft, Obsidian, Tag",
    "Projekte/Beta.md also Eigenschaft, Obsidian, Ordner",
    "Projekte/Alpha.md also Eigenschaft, Obsidian, Ordner, Tag"
  ],
  "DB/Ordner.base": [
    "Projekte/Beta.md also Eigenschaft, Obsidian, Ohne",
    "Projekte/Alpha.md also Eigenschaft, Obsidian, Ohne, Tag"
  ],
  "DB/Tag.base": [
    "Archiv/Projekte/Alpha.md also Eigenschaft, Obsidian, Ohne",
    "Projekte/Alpha.md also Eigenschaft, Obsidian, Ohne, Ordner"
  ]
};
