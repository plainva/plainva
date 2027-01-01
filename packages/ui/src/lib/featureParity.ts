/**
 * The catalog of KNOWN desktop/mobile asymmetries.
 *
 * Plainva is one product with two shells, and the working rule is that a
 * feature or a fix reaches both. The rule needed a place where breaking it is
 * a written fact instead of an omission nobody sees: the same failure kept
 * surfacing and the maintainer kept finding it on the device. The account
 * import existed on the desktop and simply did not exist on the phone; the
 * "sign in on this device" surface existed only on the phone while the desktop
 * could not even render the state; a comment on the mobile calendar card
 * promised since P7 that the mail client would render "the same two" and that
 * promise went unredeemed for months. A promise in a comment is not a guard.
 *
 * WHAT THIS FILE IS: the list of places where the two shells differ, each with
 * a reason. An entry is either a `gap` (should be closed; belongs in the
 * maintainer's open-items plan) or a `decision` (stays asymmetric because the
 * platform demands it). Both are legitimate. The third state — a difference
 * nobody wrote down — is the one this file exists to make impossible.
 *
 * WHAT THIS FILE IS NOT: a feature inventory. An entry whose two sides are both
 * `"yes"` is noise, and the guard rejects it — when a gap is closed, the entry
 * is DELETED. The catalog stays short on purpose, so that reading it end to end
 * remains the honest answer to "what does the phone still not do".
 *
 * HONEST LIMIT: `featureParity.test.ts` enforces that every entry IN here is
 * complete, dated and justified. It cannot know about a feature someone built
 * for one shell and never entered — no test can. That part is carried by the
 * working rule in the AI entry files and by review. Do not let this file's
 * existence read as a guarantee it cannot give.
 *
 * The shape follows `profileFields.ts`, where the same "a null REQUIRES a
 * documented reason" pattern already earns its keep.
 */

/**
 * How well a shell serves a feature. `"partial"` means reachable but reduced —
 * it REQUIRES a reason just like `null` does, because "it kind of works there"
 * is exactly the state that silently drifts into "it does not".
 */
export type ParityShellState = "yes" | "partial" | null;

/**
 * Why the difference exists. `gap` is a debt with an intended end; `decision`
 * is permanent. Keeping them apart matters: "not yet" and "not ever" call for
 * different follow-ups, and collapsing them turns the catalog into a list of
 * excuses.
 */
export type ParityKind = "gap" | "decision";

/**
 * Grouping for reading the catalog by subsystem. `ai` belongs to the AI
 * harness (harness plan §21a.4): sorted first, its entries sit at the top of
 * the catalog, away from the lines other sessions append to.
 */
export type ParityArea =
  | "ai"
  | "editor"
  | "database"
  | "graph"
  | "search"
  | "sync"
  | "security"
  | "pim"
  | "vault"
  | "appearance"
  | "platform";

export interface ParityFeatureDef {
  /** Stable kebab-case identifier. Never reused for a different feature. */
  id: string;
  /** Short English label — what a user would call it. */
  title: string;
  area: ParityArea;
  kind: ParityKind;
  /** Desktop coverage; `"partial"` or `null` REQUIRES `desktopReason`. */
  desktop: ParityShellState;
  /** Why the desktop side is reduced or absent. */
  desktopReason?: string;
  /** Mobile coverage; `"partial"` or `null` REQUIRES `mobileReason`. */
  mobile: ParityShellState;
  /** Why the mobile side is reduced or absent. */
  mobileReason?: string;
  /**
   * When this entry was last checked AGAINST THE CODE (YYYY-MM-DD).
   *
   * Required, because a "verified" without a date next to it is a claim with an
   * expiry: on 2026-08-18 the open-items plan still listed Windows code signing
   * as unwired, carrying a "verified" from three weeks before the signing
   * actually shipped. Re-check the date when you touch the area.
   */
  verified: string;
}

const ID_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const PLACEHOLDER = /\b(tbd|todo|tbc|fixme|xxx|\?\?\?)\b/i;
const MIN_REASON = 20;

/**
 * Every rule the catalog must satisfy, as a pure function so the guard can run
 * it against the real catalog AND against deliberately broken fixtures. A test
 * that only ever sees valid input proves nothing about what it would catch.
 *
 * Returns one human-readable line per violation; empty means clean.
 */
export function findParityViolations(features: readonly ParityFeatureDef[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  for (const f of features) {
    const at = `${f.area}/${f.id}`;

    if (!ID_PATTERN.test(f.id)) out.push(`${at}: id must be kebab-case`);
    if (seen.has(f.id)) out.push(`${at}: duplicate id`);
    seen.add(f.id);
    if (!f.title.trim()) out.push(`${at}: needs a title`);
    if (!DATE_PATTERN.test(f.verified)) out.push(`${at}: verified must be YYYY-MM-DD`);

    // Both sides served: the entry is noise. Closing a gap means DELETING it,
    // otherwise the catalog stops reading as "what still differs".
    if (f.desktop === "yes" && f.mobile === "yes") {
      out.push(`${at}: both shells are "yes" — delete the entry instead of keeping it`);
    }
    // Nothing anywhere is not an asymmetry, it is an unbuilt feature.
    if (f.desktop === null && f.mobile === null) {
      out.push(`${at}: neither shell has it — this belongs in planning, not here`);
    }

    for (const shell of ["desktop", "mobile"] as const) {
      const state = f[shell];
      const reason = shell === "desktop" ? f.desktopReason : f.mobileReason;
      const where = `${at}.${shell}`;

      // The type says "yes" | "partial" | null, but this catalog is edited by
      // hand, and a plausible-looking "no" once slipped past every rule below:
      // it is not "yes", so it merely had to carry a reason, and it did. Only
      // the typecheck objected. A guard over this file should not need the
      // compiler to notice a state that does not exist.
      if (state !== null && state !== "yes" && state !== "partial") {
        out.push(
          `${where}: ${JSON.stringify(state)} is not a shell state - use "yes", "partial" or null`,
        );
        continue;
      }

      if (state === "yes") {
        // A leftover reason next to a served shell goes stale unnoticed and
        // then reads as fact.
        if (reason !== undefined) out.push(`${where}: is "yes" — drop the stale reason`);
        continue;
      }
      if ((reason?.trim().length ?? 0) < MIN_REASON) {
        out.push(`${where}: ${state === null ? "absent" : "partial"} needs a reason`);
      } else if (PLACEHOLDER.test(reason ?? "")) {
        out.push(`${where}: placeholder is not a reason`);
      }
    }
  }

  const keys = features.map((f) => `${f.area}/${f.id}`);
  const sorted = [...keys].sort();
  if (keys.some((k, i) => k !== sorted[i])) {
    out.push("PARITY_FEATURES must stay sorted by (area, id)");
  }

  return out;
}

/**
 * A `@parity-mobile <id>` marker found above an assertion in a MOBILE source
 * guard. It says: this assertion requires the named capability to exist on the
 * phone.
 */
export interface ParityGuardMarker {
  /** The catalog id the marker names. */
  id: string;
  /** Human-readable location, e.g. `mobileLint.test.ts:1074`. */
  where: string;
}

/**
 * Catches the failure that made this rule necessary.
 *
 * On 2026-08-20 the catalog said `note-to-mail` had "no path from an open note"
 * on the phone, while `mobileLint.test.ts` carried an assertion named "offers
 * the note itself as mail" that PINNED the two paths the catalog called
 * missing. Two guards in the same repo contradicted each other and the suite
 * stayed green, because neither knew about the other — the entry was simply
 * describing a state that had moved on.
 *
 * `featureParity.test.ts` cannot detect that on its own: the reason is prose.
 * So the mobile guard states which entry it speaks for, and this function holds
 * the two sides together. A marker means the capability is REQUIRED to exist on
 * the phone, so the entry may not claim the phone is without it.
 *
 * Deliberately NOT inferred from titles or file names: a fuzzy match would
 * either miss the real case or fire on unrelated ones, and a guard that cries
 * wolf gets silenced within a week.
 *
 * Its reach, measured on 2026-08-24 when the SAME class slipped past it twice:
 *
 *  - **A marker is only as sharp as the assertion it names.** `note-to-mail`
 *    survived as a gap because the guard pinned two of the three routes and the
 *    entry claimed the third (the attachment) was missing — which the phone had
 *    grown on 2026-08-20, in the very commit that wrote the marker. No
 *    contradiction, because the marker never spoke about that route.
 *  - **It only looks one way.** `recent-searches` was a DESKTOP gap
 *    (`desktop: null`) closed by `4ec8cd76`, and there is no `@parity-desktop`
 *    counterpart to notice. Not built here: with the catalog holding no gaps at
 *    all any more, a second mechanism would have nothing to guard.
 *
 * What actually keeps this honest is the shape of what is left: every remaining
 * entry is a `decision`, and a decision describes a platform limit — those do
 * not quietly get built. A `gap` is the entry that rots, because the work
 * happens and the line stays.
 *
 * The one gap written back since (`palette-command-reach`, 2026-09-24) was held
 * from the code's side instead: MOBILE_ABSENT_COMMANDS pointed at it command by
 * command, and mobileCommands.test.ts wanted a line deleted as soon as the
 * phone offered that command, and the entry deleted once no line pointed at
 * it. That is how it went on 2026-10-06 — the twelve lines and the entry left
 * in one change — and the same mechanism waits for the next such gap.
 */
export function findGuardContradictions(
  features: readonly ParityFeatureDef[],
  markers: readonly ParityGuardMarker[],
): string[] {
  const out: string[] = [];
  const byId = new Map(features.map((f) => [f.id, f]));

  for (const m of markers) {
    const f = byId.get(m.id);
    if (!f) {
      // A marker pointing nowhere is a typo or the leftover of a deleted entry;
      // either way it silently stops guarding.
      out.push(`${m.where}: @parity-mobile "${m.id}" names no catalog entry`);
      continue;
    }
    if (f.mobile === null) {
      out.push(
        `${m.where}: a mobile guard requires "${m.id}", but the catalog says the ` +
          `phone does not have it — one of the two is out of date`,
      );
    }
  }

  return out;
}

/**
 * Kept sorted by (area, id) — the guard enforces it. A deterministic order
 * keeps diffs readable and stops two sessions from appending to the same line.
 */
export const PARITY_FEATURES: ParityFeatureDef[] = [
  {
    id: "ai-answer-in-background",
    title: "An AI answer keeps arriving while the app is in the background",
    area: "ai",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The answer streams into the web view, and iOS and Android suspend a " +
      "backgrounded app's web view: on the phone an answer arrives only while " +
      "Plainva is open, which the handbook says. A run that outlives the app " +
      "needs the whole loop native; the routines of plan KI-Harness P8 were " +
      "built without one (entry ai-routines-while-open).",
    verified: "2026-10-24",
  },
  {
    id: "ai-conversation-docked",
    title: "The AI conversation docked in the right column beside the note, or popped out into a floating window (plan Oberfläche O7, E1)",
    area: "ai",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "A phone has no column beside the note and no windows to float: the " +
      "conversation is a screen of its own (Areas > AI) and, at a note, the " +
      "AI part of the note's sheet - the phone's way of keeping it beside " +
      "the text (design language: peek window on the desktop, pushed screen " +
      "or sheet on the phone). What the conversation shows and does is the " +
      "same shared component in every dress.",
    verified: "2026-11-16",
  },
  {
    id: "ai-external-agents",
    title: "An external agent — another maker's program with its own sign-in — works in the vault, with the settings and commands it offers (Agent Client Protocol, plan KI-Harness P4.6, P9-7)",
    area: "ai",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "An external agent is a program the user installed on a computer; Plainva " +
      "starts it as a process of its own and, where it wants to sign in, opens " +
      "its own program in a terminal. Neither iOS nor Android lets an app start " +
      "another program, there is no place to install one and no terminal to " +
      "sign in at. On the phone the assistant is Plainva's own, with the user's " +
      "provider or the system's model (plan KI-Harness §19.5).",
    verified: "2026-10-26",
  },
  {
    id: "ai-local-servers",
    title: "AI models on this computer (Ollama, LM Studio)",
    area: "ai",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "Ollama and LM Studio are servers that run on a computer; neither exists " +
      "for a phone, and a phone cannot reach a computer's localhost. A server " +
      "elsewhere is added as an OpenAI-compatible server over https, which " +
      "both shells offer. The guided setup follows this (aiSetupOffer): on the " +
      "phone its own server is an address, never a server on this device.",
    verified: "2026-09-24",
  },
  {
    id: "ai-mcp-client-programs",
    title: "A program on this device as a server whose tools the assistant uses (MCP client, plan KI-Harness P4.5)",
    area: "ai",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "An MCP server that is a program is started by the app and spoken to over " +
      "its standard input and output. Neither iOS nor Android lets an app start " +
      "another program, and there is no place to install one. The phone uses " +
      "the servers that are services on the internet, over https, exactly as " +
      "the desktop does (AiMcpPlugin on both platforms).",
    verified: "2026-10-07",
  },
  {
    id: "ai-mcp-server",
    title: "AI apps on this computer read the vault through Plainva and, where allowed, propose changes (MCP server)",
    area: "ai",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "The clients that speak MCP locally (Claude Code, Claude Desktop, editors) " +
      "run on computers and start Plainva's helper as a program of their own. " +
      "A phone runs no such client, and neither iOS nor Android lets one app " +
      "offer another a local pipe or socket; reaching a phone from outside would " +
      "need a server on the internet, which Plainva does not run (plan KI-Harness " +
      "§17.3, §22). The phone's own assistant reads the vault directly. What an " +
      "app proposes on a computer is a suggestion in the note's comments: it " +
      "reaches the phone with them and is decided there like every suggestion, " +
      "under the app's name and a machine's mark (plan P5-5).",
    verified: "2026-10-07",
  },
  {
    id: "ai-mcp-sign-in-pinned-address",
    title: "A sign-in to a remote MCP server asks exactly the addresses that were checked (plan KI-Harness P4.5)",
    area: "ai",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Android connects to the checked addresses like the desktop. On iOS, " +
      "URLSession offers no way to name the address a request connects to, so " +
      "the check stands on both sides of every request of a sign-in instead: " +
      "each address of the name is found public before it starts, and the far " +
      "end the system reports afterwards is checked again before anything of " +
      "the answer is used. A name server that answers twice differently can " +
      "make one such request reach a private address there; its answer is " +
      "thrown away (AiMcpAuthExchange in AiMcpAuthPlugin.swift).",
    verified: "2026-10-07",
  },
  {
    id: "ai-platform-models",
    title: "The system's own AI model on this device (plan KI-Harness P2c)",
    area: "ai",
    kind: "decision",
    desktop: null,
    desktopReason:
      "Windows and Linux bring no model an app may call. macOS has one on " +
      "Apple-silicon Macs, but the desktop's way without a key is a model of " +
      "the user's choice on the computer itself, through Ollama or LM Studio " +
      "(ADR 0021, decision 5); a second, smaller system model would add a " +
      "native bridge for less than that path already gives. The guided setup " +
      "follows this (aiSetupOffer): \"On this device\" is offered only where " +
      "the system has a model, on the desktop the way without a key is \"Own server\".",
    mobile: "yes",
    verified: "2026-10-01",
  },
  {
    id: "ai-routines-while-open",
    title: "A routine runs at its time while Plainva is open but not in front (plan KI-Harness P8, ADR 0033)",
    area: "ai",
    kind: "gap",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Routines are the same on both shells: set up, confirmed, run, caught up " +
      "at the next opening. A desktop window that is open behind other windows " +
      "keeps looking at the clock and runs them; iOS and Android suspend a " +
      "backgrounded app's web view, so on the phone a routine runs only while " +
      "Plainva is in front and catches up when it comes back - which the " +
      "settings and the handbook say. A run while the app is suspended or " +
      "closed needs the run loop outside the web view (WorkManager, " +
      "BGTaskScheduler), as a closed desktop app would need an entry point " +
      "without a window for the system's schedulers; neither is built. In the " +
      "maintainer's open-items plan since 2026-10-24.",
    verified: "2026-10-24",
  },
  {
    id: "ai-system-intents",
    title: "The system's assistant finds notes and takes down entries (Siri and Shortcuts; plan KI-Harness P4.7)",
    area: "ai",
    kind: "gap",
    desktop: null,
    desktopReason:
      "Not the gap of this entry. The desktop's way for another program to use " +
      "the vault is the MCP server (entry ai-mcp-server), and these intents are " +
      "its counterpart on the phone. Windows and Linux have no assistant of the " +
      "system that takes actions from apps; on macOS the intents would have to " +
      "be compiled into the app by Xcode's build, and the desktop bundle is made " +
      "by Tauri's bundler.",
    mobile: "partial",
    mobileReason:
      "iPhone and iPad only (App Intents: open a note, search, a journal entry, " +
      "a task). The gap is Android: its counterpart, AppFunctions (Android 16), " +
      "is an experimental preview - the library is an alpha, and only apps " +
      "Google admits to its early access program reach the assistant (Android " +
      "developer documentation, read 2026-10-07). Until that opens, an Android " +
      "phone captures through the launcher shortcuts, the widgets and the share " +
      "target, and no assistant finds a note. In the maintainer's open-items " +
      "plan since 2026-10-07.",
    verified: "2026-10-07",
  },
  {
    id: "ai-web-fetch-pinned-address",
    title: "A page the assistant fetches comes from exactly the address that was checked (plan KI-Harness P4)",
    area: "ai",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Android connects to the checked addresses like the desktop. On iOS, " +
      "URLSession offers no way to name the address a request connects to, so " +
      "the check stands on both sides of the request instead: every address of " +
      "the name is found public before it starts, and the far end the system " +
      "reports afterwards is checked again; an answer from an address that is " +
      "not public is thrown away. A name server that answers twice differently " +
      "can make one GET without a body reach a private address there — never " +
      "its answer a model (AiWebFetch in AiWebPlugin.swift).",
    verified: "2026-10-06",
  },
  {
    id: "density-mode",
    title: "Comfortable/compact density choice",
    area: "appearance",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "The phone is pinned to a single touch density (mobileSettings.ts sets " +
      "data-density=\"touch\"). Offering the desktop's compact mode would put " +
      "targets below the 44px floor the touch guard enforces, so this is a fixed " +
      "value rather than a missing setting.",
    verified: "2026-08-19",
  },
  {
    id: "theme-quick-toggle",
    title: "Switching between light and dark with one click",
    area: "appearance",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "The desktop has a toggle in the title bar and in the palette, beside the " +
      "Appearance setting. The phone keeps the choice in one place, Appearance " +
      "(System, Light, Dark): the system's own dark mode is a quick setting on both " +
      "platforms, and a second switch inside the app would drift from the one that " +
      "owns the choice. So the phone's palette has no toggle-theme.",
    verified: "2026-09-24",
  },
  {
    id: "ui-zoom",
    title: "Zoom the whole interface (80-150%)",
    area: "appearance",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "Rests on the webview's setZoom, which the Capacitor shell does not expose. " +
      "The phone covers the underlying need through the content font size scale " +
      "and the OS-level display size, both of which reach the same reader.",
    verified: "2026-08-19",
  },
  {
    id: "base-board-column-drag",
    title: "Reordering the columns of a board by dragging",
    area: "database",
    kind: "gap",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "The desktop drags a board column by its header: a select or status board " +
      "reorders the property's options, any other board writes the view's " +
      "boardColumnOrder. The phone shows the board in that saved order (both " +
      "shells order it with orderBoardGroups) but has no way to change it; a " +
      "held drag on a column header, as its pinboard has for cards, is not " +
      "built. Found with B17 of the 0.9.0 defect list; in the maintainer's " +
      "open-items plan since 2026-11-16.",
    verified: "2026-11-16",
  },
  {
    id: "base-bulk-range-select",
    title: "Selecting a RANGE of database rows in one gesture",
    area: "database",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Both shells select several rows; the range shortcut is the difference. " +
      "The desktop extends from the anchor with Shift+click. A phone has no " +
      "Shift, and inventing a drag-across-rows gesture would collide with the " +
      "scroll it shares the surface with — so the phone selects one row per tap " +
      "after a hold opens the sheet. Everything the selection then does (delete, " +
      "set a value) is identical on both.",
    verified: "2026-08-20",
  },
  {
    id: "base-column-width-drawn",
    title: "How a database table draws a column's stored width",
    area: "database",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Both tables draw the widths a view stores (views[i].plainva.widths) " +
      "through the same layout, tableColumnLayout, and both set them: the " +
      "desktop by pulling the edge of a column head, the phone by the steps " +
      "of a column's sheet (Automatic, 80, 140, 220; a tap on the head opens " +
      "it, the name column's sheet holds only the width; maintainer " +
      "2026-12-29). The phone sets only those three steps and Automatic, " +
      "never a width of its own: a deliberately different interaction " +
      "model (maintainer 2026-12-29), because an edge dragged under the " +
      "finger would fight the sideways scroll the head's swipe starts; a " +
      "width pulled on the desktop is shown and kept until a step replaces " +
      "it. Only a column the table draws offers its width (review " +
      "2026-12-30, F6), as only those have an edge on the desktop. They draw alike except below a column's needs: the " +
      "desktop head carries sort and menu buttons, so a desktop column is " +
      "never narrower than them (about 84 px), nor than a rating's marks or " +
      "the disclosure of sub-items, which also set the floor a pull stores; " +
      "it widens for an open editor, a suggested value or a comments button " +
      "only while they are there, and stores without them; a pull starts " +
      "from that width, so beside a suggested value in the pulled column the " +
      "edge moves to it when the pull begins (suggestions only come with " +
      "Plainva AI (Beta); review round 1 of the follow-up, F-B). The phone head " +
      "has no buttons and draws the stored width exactly, down to 60 px " +
      "(review 2026-12-29, F6); a shared floor would mean the phone drawing " +
      "room for buttons it does not have. In a column with a width a long " +
      "value wraps in both tables; a column without one wraps on the desktop " +
      "and stays one line on the phone, whose rows are one line high.",
    verified: "2026-12-30",
  },
  {
    id: "base-file-columns-phone",
    title: "File properties and the default columns in a database view",
    area: "database",
    kind: "gap",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The phone's table and list leave out every file.* column of a view " +
      "(size, modified, created, folder, extension), and a view without an " +
      "order shows only the title, where the desktop shows the file " +
      "properties read-only in the view's order and, without an order, the " +
      "properties the entries share. Inherited from main (orderedColumns " +
      "in BaseScreen.tsx drops file.*); found in review 2026-12-29 of the " +
      "phone list (issue 243). Built for 0.9.6 as db-telefon-datei-spalten, " +
      "both phone views, read-only as on the desktop.",
    verified: "2026-12-29",
  },
  {
    id: "base-peek-depth",
    title: "Peek preview of a database entry",
    area: "database",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Both shells peek, in the modality that fits: the desktop opens a floating " +
      "window carrying the full editor, a .base or the image viewer; the phone " +
      "opens a bottom sheet with the row's fields and prev/next. Rendering a full " +
      "editor inside a sheet would nest two scroll surfaces on a small screen.",
    verified: "2026-08-19",
  },
  {
    id: "base-rating-press-in-cell",
    title: "A rating in a database cell is pressed where it stands",
    area: "database",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "On the desktop the marks of a rating are pressed in the table cell " +
      "itself, under a pointer that hits one mark. On the phone the cell " +
      "shows the marks as text and a tap opens the cell's sheet, where the " +
      "rating is set with marks of a touch size: five touch targets do not " +
      "fit a table cell or a list field, and a tap while scrolling would " +
      "write a value. The same value is written the same way (decided in " +
      "review 2026-12-29 of the phone list).",
    verified: "2026-12-29",
  },
  {
    id: "base-url-cell-one-tap",
    title: "A value of a URL column opens as a whole with one tap or click",
    area: "database",
    kind: "gap",
    desktop: "partial",
    mobile: "yes",
    desktopReason:
      "The phone opens a URL cell's whole value with one tap through " +
      "contactPropertyHref, the shared rule of the property panel: a value " +
      "without a scheme becomes https:// (plainva.com opens " +
      "https://plainva.com), and only web, mail and phone addresses pass the " +
      "guarded opener. The desktop draws the same cell as text whose " +
      "http:// or https:// address is a live link and leaves a value " +
      "without a scheme as text. What shall hold in both: the phone's way, " +
      "with the same check of the column's schema. Inherited from main, " +
      "found in review 2026-12-28; the desktop follows for 0.9.6.",
    verified: "2026-12-28",
  },
  {
    id: "board-card-color-entry",
    title: "Setting a note's colour from its board card",
    area: "database",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Both shells tint a board card with the note's colour (2026-09-19). The desktop " +
      "sets it from the card's context menu. On the phone a long press on a board card " +
      "arms the drag - the only way to move a card by hand - so the card has no menu; the " +
      "colour is set in the note's own menu, one tap away, and the card shows it on return.",
    verified: "2026-09-19",
  },
  {
    id: "embedded-pinboard-new-entry",
    title: "\"New entry\" from a pinboard embedded in a note",
    area: "database",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "Both shells make a pinboard entry the same way - a title and the full editor, the same " +
      "file (plan Befunde 2026-09-24, E14/E17). An EMBEDDED board is a different surface on " +
      "each: the desktop draws the whole board inside the note, head and \"Entry\" included; " +
      "the phone draws an embedded database as a few rows that lead to the database itself, " +
      "because a masonry of cards inside a note on a 360 px screen is unreadable. So on the " +
      "phone a new entry is made one tap further, on the board's own page, with its FAB.",
    verified: "2026-09-29",
  },
  {
    id: "tag-colors-table-cell",
    title: "Coloured tags in a database table cell",
    area: "database",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "\"Colour tags\" reaches every surface that DRAWS a tag as a chip: the note, the " +
      "properties, the pinboard label and the tag list in both shells, and the desktop's " +
      "table cell (2026-09-19). The phone's table draws chips only for the notes a " +
      "relation, link or reverse-relation cell leads to (2026-12-28), as taps that open " +
      "them; a tags or option list stays one line of text, because a row of coloured " +
      "chips per cell does not fit a 44 px row on a 360 px screen.",
    verified: "2026-12-28",
  },
  {
    id: "editor-replace-in-note",
    title: "Replacing text in the note: the replace row of the find bar",
    area: "editor",
    kind: "gap",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Both shells find in a note with the same bar and the same matches. On the " +
      "desktop the bar has a second row that replaces one match or all of them; " +
      "on the phone the search in a note does not reach that row, so a phone " +
      "finds but does not replace there. To be closed (maintainer 2026-12-30), in " +
      "the follow-up strand ersetzen-am-telefon, which first lays the ways out " +
      "in a mockup; replacing stays where the note may be written, never in the " +
      "reader.",
    verified: "2026-12-30",
  },
  {
    id: "fold-in-reading-view",
    title: "Folding a heading's section or a list item in the reading view (issue #242)",
    area: "editor",
    kind: "gap",
    desktop: "partial",
    desktopReason:
      "The desktop folds headings and lists in the live preview and with the keymap " +
      "(headingFold.ts, the bullet's tap), the same as the phone in both of its modes. " +
      "The phone's reading view IS the live preview, read-only, so it folds there too; " +
      "the desktop's reading view is a renderer of its own (MarkdownReader, react-markdown) " +
      "and draws neither the heading arrow nor the foldable bullet. Folding there needs a " +
      "section reading of the rendered blocks; named for the maintainer's open-items plan " +
      "with the branch heading-fold-arrows (2026-12-28).",
    mobile: "yes",
    verified: "2026-12-28",
  },
  {
    id: "image-editor",
    title: "Crop, rotate and draw on an attached image",
    area: "editor",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "Deliberately not rebuilt for touch (stated in ImageViewerScreen.tsx). Every " +
      "phone ships a capable image editor, and the share sheet hands the file to " +
      "it; a finger-sized reimplementation of crop handles would be worse than the " +
      "one the platform already has.",
    verified: "2026-08-19",
  },
  {
    id: "journal-place-stamp",
    title: "Adding your position to a journal entry",
    area: "editor",
    kind: "decision",
    desktop: "partial",
    mobile: "yes",
    desktopReason:
      "The phone asks its native receiver through @capacitor/geolocation and " +
      "always has one to ask. The desktop asks the WebView: WebView2 and " +
      "WebKitGTK answer navigator.geolocation and prompt the user, but a " +
      "system that refuses the API - a Linux build without a location " +
      "service, a machine with the permission switched off for the whole OS - " +
      "gives the WebView nothing. Where that happens the button is ABSENT " +
      "rather than present and always failing, which is the deliberate part: " +
      "a control that cannot work should not be offered. The feature is opt-in " +
      "per device and off by default on both shells, and the line it writes " +
      "is the same plain Markdown (plan Journal-Erweiterungen, E6).",
    verified: "2026-09-22",
  },
  {
    id: "keyboard-toolbar-keyboard",
    title: "Put the on-screen keyboard away from the writing toolbar",
    area: "editor",
    kind: "decision",
    desktop: null,
    desktopReason:
      "A desktop has a hardware keyboard and no on-screen keyboard covering the " +
      "text. On the phone the keyboard toolbar ends in a fixed button that puts the " +
      "keyboard away and brings it back while the note stays in writing mode (W1).",
    mobile: "yes",
    verified: "2026-10-29",
  },
  {
    id: "list-indent-controls",
    title: "Indent and outdent list items",
    area: "editor",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Same commands, different trigger: Tab and Shift+Tab on the desktop, and on " +
      "the phone two toolbar buttons that appear while the caret stands in a list " +
      "(W2, shiftListIndent). The phone has no Tab key; there is no swipe gesture " +
      "for it.",
    verified: "2026-10-29",
  },
  {
    id: "managed-index-tiles",
    title: "A managed index.md shown as tiles",
    area: "editor",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Both shells open a managed index.md read-only, with the same banner and the " +
      "same two buttons. The desktop's reader lays its link list out as a grid of " +
      "tiles (a long name ends in \"…\" inside its tile, the tip names it whole - " +
      "finding 2026-10-19). The mobile shell reads every note in the editor's live " +
      "preview, which has no tile layout: the list stays a list, one link per line, " +
      "and a long name wraps instead of running into a neighbour, so the finding " +
      "has no counterpart there. Tiles would be a reader of their own for one file.",
    verified: "2026-10-21",
  },
  {
    id: "note-head-button-choice",
    title: "Choose the first button of a note's bar (bookmark, outline or backlinks)",
    area: "editor",
    kind: "decision",
    desktop: null,
    desktopReason:
      "The desktop shows outline, backlinks and properties side by side in the " +
      "right sidebar and the bookmark in the tab's menu and the palette - nothing " +
      "competes for one slot. On the phone the bar has room for one such button " +
      "(F9); the others stay in the note menu and the note details.",
    mobile: "yes",
    verified: "2026-10-29",
  },
  {
    id: "note-read-formatted-up-to",
    title: "How large a note may grow before its heaviest parts are shown as text",
    area: "editor",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The phone reads a note formatted up to a budget calibrated on a heap of " +
      "128 MB with its index and its note source (its read mode is its editor); " +
      "the desktop's budget is four times that, calibrated on 512 MB with its " +
      "reading view among its readers (noteBudgetShells.json). A phone's WebView " +
      "ends the app's process for its memory without a word, a computer has the " +
      "memory. Every phone shows the same parts of a note formatted, every " +
      "desktop the same. A part shown as text is read for its facts in pieces " +
      "on both shells, the whole note; a part too heavy for a piece and not cut " +
      "(one paragraph, a list under one item), and the rest of a note behind a " +
      "single line of megabytes, is not read for its links and " +
      "tags - on the phone at a smaller size than on the desktop, since a " +
      "piece's share is of each shell's budget (a single long paragraph from " +
      "about 250 KB on the phone, 360 KB on the desktop, where the paragraph " +
      "budget, alike on both, comes first; a list or a quote of one paragraph " +
      "at a quarter of the desktop's size). Both say so over the note, and a " +
      "rename on either counts every link-shaped target in such a part that " +
      "its resolver leads to the renamed note, and says so; where a " +
      "definition a part does not see may change its brackets, both read " +
      "nothing there, by one rule (docs/engineering/Note_Budget_Readings.md). " +
      "What is filed from a mail makes every picture from the web a link on " +
      "both; in a part not read, every picture whose address is not one on " +
      "the device.",
    verified: "2026-11-30",
  },
  {
    id: "print-note",
    title: "Print a note or save it as PDF",
    area: "editor",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "There is no print dialog on the phone; the share sheet carries the system's " +
      "own Print and Save-to-Files entries, which is how printing works on iOS and " +
      "Android. The capability is reachable, the affordance is the platform's " +
      "rather than ours.",
    verified: "2026-08-20",
  },
  {
    id: "read-mode-edit-verb",
    title: "Switch from reading to writing at the marked passage",
    area: "editor",
    kind: "decision",
    desktop: "partial",
    desktopReason:
      "The desktop's read mode is its own renderer without a selection bar; the " +
      "mode switch is Mod+E or the mode button, and a mouse double-click must keep " +
      "selecting the word. The phone's read mode is the editor itself, so the bar " +
      "docked at the bottom while something is selected carries Edit (Build-91 " +
      "feedback, E5; docked since GitHub issue 118), Copy and Select all.",
    mobile: "yes",
    verified: "2026-12-07",
  },
  {
    id: "reader-chrome-auto-hide",
    title: "Automatically hide controls while reading and writing",
    area: "editor",
    kind: "decision",
    desktop: "partial",
    desktopReason:
      "Desktop uses its explicit focus-mode command and shortcut. On a touch screen " +
      "one device setting (\"Hide bars while scrolling\") hides the note's header " +
      "and pencil, the bottom bar and the \"+\" while scrolling down, brings them " +
      "back on the way up and at the end of a list, and takes the note's header " +
      "away while writing with the keyboard up (wishes 2026-10-25, W3/F8). A " +
      "desktop window has no soft keyboard and no floating bottom bar to make " +
      "room from; the tablet navigation rail stays available.",
    mobile: "yes",
    verified: "2026-10-29",
  },
  {
    id: "selection-actions-floating",
    title: "The actions over a text selection float beside it (formatting while editing; copy, comment, edit while reading)",
    area: "editor",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "A different interaction model for touch (GitHub issue 118, Fassung A " +
      "decided 2026-12-03): over a selection the phone's own menu stands " +
      "(Android's text toolbar, the iOS callout) and below it the last lines, " +
      "so a floating bar covered it or was covered. On the phone the same " +
      "actions dock at the bottom: in the editing toolbar while something is " +
      "selected, and in the reader's bar in the place and shape of the tab " +
      "capsule over the note's column (and, editing a plain text file, the AI " +
      "in such a bar). " +
      "Same actions, same results; only where they stand differs.",
    verified: "2026-12-07",
  },
  {
    id: "tag-pill-open-while-editing",
    title: "Opening a tag from its pill while the note is being edited",
    area: "editor",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "A tag in a note is a pill in both shells, and opening it shows the notes that carry " +
      "it (2026-09-19). On the desktop the mouse opens it at any time, as it opens a wiki " +
      "link. On the phone a tap while EDITING places the caret - a finger has no other way " +
      "to put it inside a word - so the pill opens while the note is being read, which is " +
      "how the phone treats every link in a note.",
    verified: "2026-09-19",
  },
  {
    id: "vanished-card-who-deleted",
    title: "The card of a note gone with unsaved text says who deleted it",
    area: "editor",
    kind: "gap",
    desktop: "partial",
    mobile: "partial",
    mobileReason:
      "The note screen says it as the desktop's editor does, and the sync deletes through " +
      "the chain there, so its card is right. The database and image screens " +
      "(MissingFileState.tsx) still say \"removed outside Plainva\" for any file gone while " +
      "they hold a change, because the chain's word does not reach them; the same follow-up " +
      "strand as on the desktop (loeschen-mit-ungespeichertem-text-nachzug).",
    desktopReason:
      "Both shells say \"This file was deleted\" where the chain told the editor of the " +
      "deletion and \"removed outside Plainva\" where nothing of Plainva can have done it " +
      "(vanishedGoneKey in movedNote.ts; issue #209, maintainer 2026-12-21). On the phone " +
      "the sync deletes through the chain, so a file found gone without that word was " +
      "removed outside. On the desktop the sync deletes outside the chain and the file " +
      "watcher cannot tell it from another app: while a sync runs, a file removed by another " +
      "app is said to be deleted too (\"a sync switched on\" is the worker the vault holds, not " +
      "a cycle under way: the watcher hears of a sync's deletion only after the cycle ended). " +
      "A second window holds a stand-in worker whatever the vault does (clientSyncWorker.ts), " +
      "so there the card always says deleted. And three surfaces still say \"removed outside " +
      "Plainva\" for any file gone while they hold a change, because the word of the chain " +
      "does not reach them - a deletion through it closes their tab: the image tab " +
      "(ImageViewer.tsx), the database tab (MissingFileView.tsx) and the phone's database and " +
      "image screens (MissingFileState.tsx). Closing it means the desktop sync telling what it " +
      "deleted and those surfaces hearing it; follow-up strand " +
      "loeschen-mit-ungespeichertem-text-nachzug in the implementation plan.",
    verified: "2026-12-25",
  },
  {
    id: "blockers-follow-their-event",
    title: "Blockers follow their event, and a moved or changed blocker asks",
    area: "pim",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The rule is one file for both shells (pim/blockFollow.ts): the chain mark, " +
      "what a blocker takes over, the message with its way back, and the two " +
      "questions. Two differences in shape, none in result. The phone's time grid " +
      "has no drag for an event (a horizontal drag pages, a vertical one scrolls), " +
      "so a blocker asks when it is saved from the edit sheet, not when it is " +
      "dropped. And the question at a deletion is two action rows - the event with " +
      "its blockers, or the event alone - where the desktop ticks a box: the " +
      "phone's form for one decision with two outcomes (useEventEditor.tsx). " +
      "Blockers written into the device's own calendars carry no link on either " +
      "side: DevicePimTarget has no place to store one (plan Befunde 2026-10-06, E4).",
    verified: "2026-10-06",
  },
  {
    id: "calendar-drag-to-move",
    title: "Move or resize an event by dragging it in the calendar's time grid",
    area: "pim",
    kind: "gap",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The desktop's day and week grids move an event by dragging it and change " +
      "its length at its edge. The phone's grid has no drag for an event: a " +
      "horizontal drag pages to the next day or week and a vertical one scrolls " +
      "the hours, so an event moves only through its edit sheet (date, start, " +
      "end) - the same result in more steps. A hold-then-drag that does not " +
      "collide with paging and scrolling is not built; decided for after " +
      "release 0.9.0 (known-defects list B14, open-items plan § 3.43).",
    verified: "2026-11-16",
  },
  {
    id: "created-event-unconfirmed",
    title: "A new event the provider has not listed yet stays on screen until a sync lists it or the provider, asked three times, says it does not have it (issue 119)",
    area: "pim",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Same shared watch (`watchCreatedEvents`) on both shells. The phone's own " +
      "calendars (the device account, which the desktop does not have) are not " +
      "asked: the device store takes a create at once and the next run lists it, " +
      "so asking is not needed - such an event stays until that run and is never " +
      "reported as missing (decided 2026-11-25).",
    verified: "2026-11-25",
  },
  {
    id: "device-pim-accounts",
    title: "The device's own calendars and reminder lists as a calendar account",
    area: "pim",
    kind: "decision",
    desktop: null,
    desktopReason:
      "EventKit exists on macOS only; Windows and Linux have no system calendar " +
      "store, and a provider that exists on one desktop platform is the kind of " +
      "asymmetry nobody can explain. The desktop reaches the same calendars " +
      "through CalDAV, Google and Graph; the device account never travels in the " +
      "settings profile (plan EventKit E3/E8, 2026-09-04).",
    mobile: "partial",
    mobileReason:
      "Calendars on both platforms (EventKit / CalendarContract). Reminder lists " +
      "only on iOS, because Android has no system task store. Conflict detection " +
      "on Android rests on a hash of the visible fields instead of a modification " +
      "date the provider does not expose - a change that leaves every visible " +
      "field alone is invisible to it. Both named on the account card.",
    verified: "2026-09-04",
  },
  {
    id: "mail-edit-servers",
    title: "Edit a mailbox's servers in place",
    area: "pim",
    kind: "gap",
    desktop: "partial",
    desktopReason:
      "The phone's mail settings edit an IMAP mailbox in its own form (server, " +
      "port, SMTP, password; B4). The desktop has no such form: its servers " +
      "change by connecting the mailbox again in the account wizard, whose " +
      "fields start empty. The result for the address rule is the same on both " +
      "(review of F57, O3): an endpoint typed in the form is confirmed by " +
      "sending, one the form came with must be confirmed first. The desktop " +
      "form is to build - recorded 2026-11-20 for the maintainer's open-items plan.",
    mobile: "yes",
    verified: "2026-11-20",
  },
  {
    id: "mail-header-limits",
    title: "A mail with an unusually large header is read in full",
    area: "pim",
    kind: "gap",
    desktop: "partial",
    desktopReason:
      "The desktop reads a message with mail-parser 1.0.6, whose header limits " +
      "(a header block over 1 MiB, more than 65 536 fields or 262 144 values in " +
      "a message) bound the memory a message costs: the fields past a limit are " +
      "skipped: the date stays empty, a file whose part lost its head is " +
      "missing, and a text whose Content-Transfer-Encoding comes before the " +
      "limit and its Content-Type after it is shown wrong (sender, recipients " +
      "and subject are read again from the header lines as sent). The reader " +
      "says the message was not read in full " +
      "(MailMessage.headLimit, mail.headLimit; the assistant is told the same). " +
      "The phone's reader (parseMessage in net/mime.ts) has no such limits and " +
      "reads the whole head: measured 2026-12-24, 4.5 MB of empty fields in " +
      "1.7 s. The aim is one explicit limit both shells read alike; counting " +
      "mail-parser's values the same way in TypeScript is a strand of its own " +
      "(review sec-0-9-11-1, F1; open-items plan since 2026-12-24).",
    mobile: "yes",
    verified: "2026-12-24",
  },
  {
    id: "mail-reply-field-name",
    title: "The reply field keeps the sender's name (\"Name <addr>\")",
    area: "pim",
    kind: "gap",
    desktop: "partial",
    desktopReason:
      "Both shells read the sender's mailboxes by the same rules and reply " +
      "to the same addresses (senderMailboxes, headerMailboxes, " +
      "addressList.ts), and a mail " +
      "sent over SMTP carries every recipient with its name on both. The " +
      "phone's reply field shows the sender " +
      "as \"Name <addr>\" and the desktop's the address alone, as each did " +
      "before; a reply to a Reply-To shows its addresses alone on both " +
      "(replyFieldText). The mail arrives at the same address either way. Whether the " +
      "desktop takes the name too is the maintainer's to decide - recorded " +
      "2026-12-18 as follow-up mail-antwortfeld-name-paritaet.",
    mobile: "yes",
    verified: "2026-12-18",
  },
  {
    id: "note-copy-as-email",
    title: "Copying a note as formatted text for an email",
    area: "pim",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "The desktop puts the note on the clipboard as HTML and as plain text, to be " +
      "pasted into a mail program's window beside the note. The phone deliberately " +
      "leaves the copy out (NoteScreen.tsx): it keeps no mail window open next to " +
      "the note, so its note menu hands the note to mail directly - through mailto, " +
      "Plainva's own composer, or as an attachment. Getting a note into a mail works " +
      "on both shells; only the clipboard route is the desktop's.",
    verified: "2026-09-24",
  },
  {
    id: "task-reminder-actions",
    title: "Done and Later on a task reminder",
    area: "pim",
    kind: "decision",
    desktop: "partial",
    desktopReason:
      "The desktop backend of the notification plugin builds a notification from " +
      "title and body only and registers neither buttons nor click reports " +
      "(tauri-plugin-notification 2.3.3, src/desktop.rs - the same limit that makes " +
      "the desktop keep its own timers). The OS notification therefore cannot carry " +
      "Done or Later; the toast that accompanies it opens the task, where ticking it " +
      "off is one click. Task time, the task lead and the per-task `remind` exception " +
      "apply on both shells (plan Aufgaben-Oberflaeche B4, 2026-09-20). The same holds for " +
      "the reminder of a checkbox task with a due time, which opens its note at the line " +
      "(Sammelplan 3.145 no. 1, E3, 2026-11-02).",
    mobile: "yes",
    verified: "2026-11-02",
  },
  {
    id: "back-history",
    title: "Jump back several steps at once by holding Back",
    area: "platform",
    kind: "decision",
    desktop: null,
    desktopReason:
      "The desktop has no back button and no screen stack: notes open in tabs and " +
      "panes that stay visible, and each tab has its own back and forward " +
      "(Mod+Alt+Left/Right). Holding Back on the phone (F6, 2026-10-29) lists the " +
      "places behind the current screen - the tab's root first - because there " +
      "the stack is the only way back.",
    mobile: "yes",
    verified: "2026-10-29",
  },
  {
    id: "camera-capture",
    title: "Insert a photo from camera or gallery",
    area: "platform",
    kind: "decision",
    desktop: null,
    desktopReason:
      "No camera path on the desktop; the equivalent there is dragging a file in " +
      "from the file manager or pasting it. Both shells can therefore get an image " +
      "into a note — through the input each device actually has.",
    mobile: "yes",
    verified: "2026-08-19",
  },
  {
    id: "clipboard-template-token",
    title: "A template's {{clipboard}} reads the text another program copied",
    area: "platform",
    kind: "gap",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Both shells read through the same way (readClipboardOnAction, issue #214). On the " +
      "desktop under Linux WebKitGTK refuses every script read, so the desktop hands in the " +
      "system's reader there. The phone reads through its web view: WKWebView asks the person " +
      "(\"Paste\"); whether Android's WebView reads another app's text there or refuses has not " +
      "been seen on a device (21.12.2026, none attached). A refusal leaves the token unresolved " +
      "and says so, nothing is lost. Named follow-up vorlage-zwischenablage-telefon in the " +
      "maintainer's open-items plan (section 3.190, item 8): try it on Android, and give the " +
      "phone a reader of its own if the WebView refuses.",
    verified: "2026-12-21",
  },
  {
    id: "compare-merge",
    title: "Merging two versions line by line in the comparison view",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
        "Both shells identify the current file and conflict copy with full paths, " +
        "check both displayed contents before resolving, and offer the same exits: " +
        "replace the current file with the copy, keep both, delete the copy, or " +
        "decide later. Proven different tasks can only be kept separately. What " +
      "the phone does not offer is the per-chunk arrow that pulls one block over " +
      "while the rest stays — that is a mouse gesture on a side-by-side editor, " +
      "and a phone shows the differences stacked, not side by side. Whoever needs " +
      "to merge does it at the desk (feedback round 2026-09-01, P2 / mockup " +
      "\"Zwei Fassungen auf 375 Pixeln\").",
      verified: "2026-09-11",
  },
  {
    id: "context-column-layout",
    title: "The context column's layout: one row grammar, width steps, collapsible section heads",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "What the column SHOWS is the same on both shells and comes from shared " +
      "code: which properties are rows, the trust group, the lifecycle rows " +
      "(propertyPanelModel), and for a note that is a row of a database its " +
      "membership, position and the columns the database computes " +
      "(computedFieldKind). How it is laid out is the desktop's alone - a row of " +
      "icon, name, value and edge whose value is edited in place and whose " +
      "actions a pointer reveals in the edge, three width steps of a draggable " +
      "panel, and section heads that collapse. The phone's context sheet has one " +
      "width class, tabs instead of sections, and touch rows: a row is the button " +
      "that opens the shared cell editor in a sheet, a long press opens its " +
      "actions. The width rule, the fixed head grid and the edge column have " +
      "nothing to act on there (findings 2026-10-06, plan Teil R).",
    verified: "2026-10-06",
  },
  {
    id: "daily-note-sign-in-lists",
    title: "A note of the daily-notes folder wears the daily note's sign in the lists of recent and saved notes",
    area: "platform",
    kind: "gap",
    desktop: "partial",
    desktopReason:
      "The phone draws a note of the daily-notes folder with the daily note's sign (DAILY_NOTE_ICON, the calendar " +
      "leaf) in Recent, in the home screen's band and in the bookmarks (vaultFileIcon). The desktop draws such a " +
      "note like any other - the note's own icon or a page in Recently opened, the bookmarks and the tabs, a clock " +
      "for a recent entry in the quick switcher; its rows have no reading of the daily-notes folder yet. Found in review daily-icon-1 " +
      "(2026-12-07, follow-up 5) as a state of main; recorded, not closed, by the maintainer's open-items plan " +
      "since 2026-12-07 (Sammelplan § 3.190 Nr. 5).",
    mobile: "yes",
    verified: "2026-12-08",
  },
  {
    id: "editor-tabs",
    title: "Tabs: closing one, reopening the last one closed, new notes in a new tab",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "The phone has no tab strip. It shows one screen at a time and moves between " +
      "them on a navigation stack: going back pops it (see system-back), and the " +
      "bottom bar switches between the main screens rather than between open notes. " +
      "With no strip there is no tab to close and no closed tab to bring back, so " +
      "the phone's palette has no close-tab and no reopen-tab. The desktop's choice " +
      "to open new notes in a new tab (issue 135) is what the phone always does: a " +
      "new note is pushed as a screen of its own, and the one before stays a " +
      "'back' away.",
    verified: "2026-10-21",
  },
  {
    id: "external-change-watcher",
    title: "Notice files changed or moved outside Plainva while the app is open",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "No file watcher on the phone: neither Android nor iOS gives an app a " +
      "reliable one for its own container or a picked folder, and a backgrounded " +
      "app runs no code to receive events anyway. The phone re-reads the vault " +
      "instead - every vault, on every return to the app (at most once a minute) " +
      "and on every pull-to-refresh, both through the core's reconcile that also " +
      "removes what vanished (issue 110, E9). A note, a database or an image " +
      "that went missing follows its file the same way on both shells. What " +
      "differs is only the moment: the desktop within a second, the phone when " +
      "it comes back to the front.",
    verified: "2026-09-24",
  },
  {
    id: "global-quick-capture",
    title: "Global quick capture: a system-wide shortcut opens a small capture window",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "A phone gives an app no system-wide key. What the shortcut is for — an entry " +
      "without opening the app first — the phone reaches its own way: the launcher " +
      "shortcut and quick action \"Journal entry\" and the share target \"Into the journal\". " +
      "On the desktop it is opt-in and off by default; under a Wayland session the " +
      "platform gives applications no global shortcut either, and the setting says " +
      "so instead of registering one that never fires.",
    verified: "2026-09-20",
  },
  {
    id: "haptics",
    title: "Haptic feedback at gesture thresholds",
    area: "platform",
    kind: "decision",
    desktop: null,
    desktopReason:
      "Desktop hardware has no haptic actuator to speak of. The feedback the phone " +
      "gives by vibrating is carried on the desktop by hover and cursor states, " +
      "which touch in turn does not have.",
    mobile: "yes",
    verified: "2026-08-19",
  },
  {
    id: "home-screen-widgets",
    title: "Home-screen widgets for today's list and quick capture",
    area: "platform",
    kind: "decision",
    desktop: null,
    desktopReason:
      "A Windows widget needs the app shipped as an MSIX package with its own " +
      "widget provider service, a macOS widget a native app extension signed " +
      "beside the app — neither is something the Tauri shell carries, and either " +
      "would change how Plainva is packaged on that platform for one surface. " +
      "The desktop answers the same need from the tray (next appointment, new " +
      "task, journal entry), which is there whenever the window is not.",
    mobile: "yes",
    verified: "2026-09-23",
  },
  {
    id: "in-app-updates",
    title: "Checking for and installing updates from inside the app",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "On the desktop this is the group Updates of About & diagnostics (the page " +
      "of its own dissolved there, settings plan 2026-10-29, E10). The phone does " +
      "not update itself: Google Play and TestFlight own that, and every control the " +
      "group carries - check now, install, check on start - would be a button without " +
      "an effect. The phone's About & diagnostics therefore has no Updates group.",
    verified: "2026-10-29",
  },
  {
    id: "keyboard-shortcuts",
    title: "Keyboard shortcuts and the overview that lists them",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "The phone is operated by touch and has no app-level shortcut layer: no Mod+N, " +
      "no F1, only the arrow keys a focused list answers to. An overview would have " +
      "nothing to list, so the phone's palette has no show-shortcuts. A keyboard " +
      "attached to a tablet types and edits text through the system; the actions " +
      "themselves sit on the FAB, the bottom bar and the palette.",
    verified: "2026-09-24",
  },
  {
    id: "launcher-shortcuts",
    title: "Long-press launcher shortcuts (new note, new task, today, journal)",
    area: "platform",
    kind: "decision",
    desktop: null,
    desktopReason:
      "A launcher affordance of the phone (Android app shortcuts, iOS quick " +
      "actions — one table, guarded by launcherShortcuts.test.ts) with no desktop " +
      "counterpart; the same actions are one keystroke away there (Mod+N, " +
      "Mod+Shift+D, Mod+Shift+J) and sit in the ribbon, and the tray menu carries " +
      "\"New task\" and \"Journal entry\" for a window that is hidden.",
    mobile: "yes",
    verified: "2026-09-20",
  },
  {
    id: "lock-screen-widgets",
    title: "Lock-screen widgets: the due count and the next task, ticked off from there",
    area: "platform",
    kind: "decision",
    desktop: null,
    desktopReason:
      "A computer's lock screen takes no app content: neither Windows, macOS nor " +
      "the Linux desktops let an app place a widget there. The desktop's answer to " +
      "a glance without opening Plainva is the tray, as for the home-screen widgets.",
    mobile: "partial",
    mobileReason:
      "Own lock-screen widgets on the iPhone only (LockScreenWidgets.swift; the box " +
      "since issue 248, iOS 17 and up, while titles are on). Android took lock-screen " +
      "widgets out in Android 5 and brought them back with Android 16 QPR1 (tablets) " +
      "and QPR2 (phones, the lock screen's widget page): there the system offers every " +
      "home-screen widget unless it opts out (widgetCategory not_keyguard, Google's " +
      "lock-screen widget FAQ, March 2025). Plainva does not opt out, so its Today " +
      "widget can be placed there with the same box; Android has no small lock-screen " +
      "families like the iPhone's, and a tick is taken only while the device is " +
      "unlocked (WidgetTapReceiver.tick; plan Widgets, E9).",
    verified: "2027-01-01",
  },
  {
    id: "multi-vault",
    title: "Work in two vaults at the same time, one per window",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "Follows from multi-window: a second vault needs a second window to show it, " +
      "and the phone has none. Mobile also holds exactly ONE vault container at a " +
      "time by construction - switching stops the worker, closes the index and " +
      "boots the next one - which is the right shape for a device that shows one " +
      "screen anyway. Permanent by platform, not a backlog item.",
    verified: "2026-08-24",
  },
  {
    id: "multi-window",
    title: "Open notes, databases and views in separate OS windows, or a second full one",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "Mobile shells have no OS windows: Android and iOS present one activity or " +
      "scene at a time, so 'open this note in a second window' has no counterpart " +
      "to build. The need behind it — looking at two things at once — is answered " +
      "there by pushed screens, the context sheet and, on tablets, the adaptive " +
      "two-column layout. Desktop tabs can return to the main window with a " +
      "confirmed draft transfer; a version comparison can retain its selected " +
      "snapshot in a separate window. Mobile uses its full comparison screen " +
      "with the same line-change counts. Permanent by platform, not a backlog item.",
    verified: "2026-09-14",
  },
  {
    id: "process-exit-diagnostics",
    title: "Why the system ended the app, in the sync diagnostics and in the diagnostics export",
    area: "platform",
    kind: "decision",
    desktop: null,
    desktopReason:
      "A desktop OS has no per-app memory limiter and keeps no per-package exit " +
      "record the app could read; the entry exists for Android 17's limiter, " +
      "which kills without a trace the user could see (plan 2026-09-04, P1). " +
      "The phone's export carries the exits with their frames (release list " +
      "F51: Android from ApplicationExitInfo and the app's own crash handler, " +
      "iOS from MetricKit, where a memory kill is only a daily count); the " +
      "desktop export has no such section, because the platform keeps nothing to read.",
    mobile: "yes",
    verified: "2026-11-17",
  },
  {
    id: "quit-hold",
    title: "Quitting the app waits for what was typed, asks about a mail not sent, and says a cut-short quit at the next start",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "A phone app is never quit by the person: the system sends it to the background and " +
      "ends it there without a word. The phone writes what it holds on that step " +
      "(appLifecycle.ts: drafts, graph pins, task filters), which is the same result; a " +
      "question about an unsent mail has nobody to answer it there, and there is no " +
      "deadline that could run out, so nothing to say at the next start (decided 2026-11-17, " +
      "desktop windows A7).",
    verified: "2026-11-17",
  },
  {
    id: "recent-list-by-day",
    title: "The recently opened notes as a list under day headings, with the time of each open",
    area: "platform",
    kind: "decision",
    desktop: "partial",
    desktopReason:
      "Both shells show the whole list of recently opened notes, newest first, and " +
      "a row there does what it does in the file list (plan Rückmeldungen " +
      "2026-10-24, E8). The phone reaches it as a pushed screen behind the home " +
      "screen's Recent heading, with room for Today/Yesterday/date headings and " +
      "the folder and time of each open. The desktop keeps it as the pinned " +
      "Recently opened section of the sidebar, one tree-height row per entry " +
      "beside the file tree, scrolling inside its own box: a peek list, not a " +
      "screen, so it carries no day headings and no second line.",
    mobile: "yes",
    verified: "2026-10-24",
  },
  {
    id: "settings-overview-state",
    title: "A state beside each settings area in the overview",
    area: "platform",
    kind: "decision",
    desktop: null,
    desktopReason:
      "The phone's settings overview is a list one taps through, and Android's " +
      "pattern there is the current value beside each area (settings plan " +
      "2026-10-29, E15). The desktop's rail opens the page beside itself on a " +
      "click, so its state is on screen at once; a second copy in the rail would " +
      "repeat it in a 220 px column.",
    mobile: "yes",
    verified: "2026-10-30",
  },
  {
    id: "share-target",
    title: "Receive text, links and files with durable staging and destination review",
    area: "platform",
    kind: "decision",
    desktop: null,
    desktopReason:
      "Desktop operating systems have no comparable inbound share bus; the desktop " +
      "equivalent is drag & drop, paste and file import. The mobile inbox keeps " +
      "waiting transfers until the user confirms a vault destination. Worth " +
      "revisiting only if a platform grows a real share target.",
    mobile: "yes",
    verified: "2026-09-14",
  },
  {
    id: "side-panels",
    title: "Side panels beside the editor, shown and hidden at will",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "A phone screen has no room beside the note: the file tree is the Notes " +
      "screen and the note's context opens as a sheet. From 1024 px (a tablet) the " +
      "context docks beside the note, and the context button in the note's bar " +
      "docks and undocks it - the right sidebar's counterpart, kept on the note it " +
      "belongs to. The file tree stays a screen of its own there too, because the " +
      "tablet's two columns are navigator and work surface. So the desktop's two " +
      "sidebar toggles have no entry in the phone's palette.",
    verified: "2026-09-24",
  },
  {
    id: "split-editor",
    title: "Two editor panes side by side",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "A phone screen cannot carry two editing surfaces at a usable width. Tablets " +
      "do get a two-column layout (navigator plus one work surface), which is the " +
      "adaptive answer to the same need rather than a smaller version of the " +
      "desktop's split.",
    verified: "2026-08-19",
  },
  {
    id: "startup-and-background",
    title: "Start with the system, keep running in the tray, open the last vault on start",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "The desktop's Startup & behavior page carries these as the groups Startup and " +
      "Background (settings plan 2026-10-29, appendix 2.4). On Android and iOS the " +
      "system owns an app's lifecycle: an app does not register itself to start at " +
      "sign-in, there is no tray to keep running in, and the phone always reopens its " +
      "active vault, so a switch for it would decide nothing. The phone's page keeps " +
      "what does apply there - the widgets and the two hints.",
    verified: "2026-10-29",
  },
  {
    id: "system-back",
    title: "Go back with a system gesture or button, not only through the app's own arrow",
    area: "platform",
    kind: "decision",
    desktop: null,
    desktopReason:
      "A desktop window has no navigation stack to go back in: tabs, panes and " +
      "windows are all visible at once, and the browser-style history lives inside " +
      "one tab (its own back/forward arrows). There is nothing here for a system " +
      "back to act on. On the phone Android's system trigger and, since " +
      "2026-10-29, the app's own swipe from the left edge on iOS (wish W5; the " +
      "ruling of 2026-09-01 against it was reversed after a tester missed it) pop " +
      "the same stack as the app bar's arrow.",
    mobile: "yes",
    verified: "2026-10-29",
  },
  {
    id: "today-day-stream-form",
    title: "Today: the day as one stream — the desktop after mockup D, the phone after T1",
    area: "platform",
    kind: "decision",
    desktop: "partial",
    desktopReason:
      "Mockup D, chosen by the maintainer on 2026-12-07 (plan \"Heute als Tagesstrom\"): both shells draw the " +
      "same stream from the same blocks (buildDayStream, DayStreamList, journalStreamRow, untimedTasks - one " +
      "order, what is late first). What differs is the frame D gives the desktop: the week of the day in the " +
      "head (the phone keeps its strip of four weeks, which a phone scrolls and a desktop head has no room for); " +
      "the capture line embedded at the place of now (the phone opens its capture sheet from that place - its " +
      "keyboard needs the sheet); the word Today/Yesterday/Tomorrow over the date (the phone's app bar names " +
      "the day); \"New event\" in the head (the phone shows it under the stream on a day without an " +
      "appointment, and its FAB); no link \"Journal: all days\" (D draws none; the journal is one click away " +
      "in the rail); a task's date is changed from its menu (on the phone a late task's \"since\" is its touch " +
      "target, a task due on the day changes it from its sheet). Because the line stays in the stream while it " +
      "writes, an entry on its way stands as a waiting row before it (\"Saving...\") until it is written, " +
      "and the window, the app and a closing vault wait for it when they go - leaving asks only about " +
      "text in the field; " +
      "the phone's sheet keeps its field locked with the text while it saves, as on main, so it needs none " +
      "(review of the day stream, round 2, F7).",
    mobile: "partial",
    mobileReason:
      "Mockup T1, chosen by the maintainer on 2026-12-07: the daily note on top, then the stream, then what " +
      "has no time, drawn as the desktop draws it (DayLine: box, title, \"since\" when late, which opens the " +
      "date sheet on the phone); the edited notes are chips whose hold sheet names folder and time.",
    verified: "2026-12-10",
  },
  {
    id: "today-task-row-planner-actions",
    title: "Today: a due task's menu also moves it into the database, sets its repeat and blocks time for it",
    area: "platform",
    kind: "gap",
    desktop: "partial",
    desktopReason:
      "The desktop's Today view (plan C5) builds a task row's menu from the shared " +
      "plannerRowCaps and taskRowActions and carries out tick, due date, priority and " +
      "state itself. Move into the database, repeat and block time stay in the task " +
      "view: there they hang on its own state (the full checkbox record, the provider " +
      "lists, the writable calendars, the repeat and time-block dialogs), and a second " +
      "copy in the Today view would drift from it. The phone's Today screen has all " +
      "seven through useTaskRowActions. Deferred to lifting the task view's ways into " +
      "the shared code both views take them from (Sammelplan § 3.190 Nr. 1); a second " +
      "copy in the Today view is no way.",
    mobile: "yes",
    verified: "2026-12-01",
  },
  {
    id: "window-bounds-restore",
    title: "The main window comes back with its size, place and maximized state",
    area: "platform",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "The phone has no window to size or place: the system shows the app full " +
      "screen (or in the split the system offers on a tablet) and puts it back " +
      "itself. On the desktop the main window keeps its last place across " +
      "restarts (window_state.rs; issue 135, 2026-10-19).",
    verified: "2026-10-21",
  },
  {
    id: "comment-card-actions-hover",
    title: "When a comment card shows its actions",
    area: "security",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "On the desktop the reply/resolve/task row stays quiet until the card is " +
      "hovered, selected or focused (K3, decision E3): four buttons on every " +
      "card were the noise. A touch screen has no hover, so the phone's cards " +
      "keep the row visible - the shared stylesheet does the same for any " +
      "pointer that cannot hover.",
    verified: "2026-09-03",
  },
  {
    id: "comment-column-toggle",
    title: "Showing and hiding the comments beside a note",
    area: "security",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The desktop has a toolbar button with the open-thread count that shows " +
      "or hides the column, remembered per vault (K3, finding 2026-09-03). The " +
      "phone shows the same records in a sheet, and a sheet IS the toggle: it " +
      "opens from the note's menu and closes with a swipe. A second switch for " +
      "a surface that is never permanently on screen would be a control without " +
      "a state to show.",
    verified: "2026-09-03",
  },
  {
    id: "comment-notification-latency",
    title: "How soon you are told about a new remark",
    area: "security",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Everything ELSE about remark notifications is the same on both shells " +
      "since F3: the same three levels, the same preview switch, the same " +
      "per-note silencing, the same landing on the card that was pointed at. " +
      "What differs is WHEN, and only that. Plainva has no server that could " +
      "push a notification, so a remark can only be noticed where a device looks " +
      "anyway - in a sync cycle. The desktop worker runs continuously (15 s by " +
      "default), so it tells you almost at once. A phone runs no timer in the " +
      "background, so it notices after a sideband cycle and on returning to the " +
      "foreground - the same platform limit the PIM refresh hit " +
      "(services/appLifecycle.ts). This is a decision rather than a gap because " +
      "closing it would mean a push service, and a push service means a foreign " +
      "server learning when who commented on which note - exactly what the " +
      "encryption prevents. The settings screen says so in its own words rather " +
      "than making a promise the phone cannot keep.",
    verified: "2026-09-02",
  },
  {
    id: "suggest-mode-entry",
    title: "Where the suggestion mode is switched on",
    area: "security",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The desktop carries the mode as a fourth pill beside Read, Live and " +
      "Source (Vorschlagsmodus, V2): it IS a way of looking at the note, and " +
      "that row is where the ways of looking live. The phone keeps its view " +
      "switch in the note's menu, so the mode sits there too, as the entry " +
      "\"Suggest\" (V5). Band, counter, sentence, Discard and Send are the same; " +
      "only the switch is where each shell keeps its switches.",
    verified: "2026-09-03",
  },
  {
    id: "suggestion-inline-pill",
    title: "Accepting or declining a suggestion from its inline rendering",
    area: "security",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Both shells draw an open suggestion in the text (K5): the passage " +
      "struck, the proposal behind it. The desktop adds a hover pill with " +
      "accept and decline on the proposal itself. A touch screen has no hover, " +
      "and a permanently visible pair of buttons inside running text is a " +
      "tap target nobody asked for - the phone keeps accept and decline in the " +
      "comments sheet, where the same record already carries them.",
    verified: "2026-09-03",
  },
  {
    id: "table-cell-comment-affordance",
    title: "Finding the way to comment on a table cell",
    area: "security",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The desktop shows a speech bubble on the hovered cell (K2, finding " +
      "2026-09-03: the cell menu alone was not found). A touch screen has no " +
      "hover, and a bubble that appeared after a tap would stick to the last " +
      "tapped cell, so the phone keeps the long-press sheet with the same " +
      "entry - one gesture, not a hidden one. Both reach the same request.",
    verified: "2026-09-03",
  },
  {
    id: "workspace-leaving-interrupted",
    title: "Leaving an encrypted workspace when the step is interrupted midway (decommission, lift)",
    area: "security",
    kind: "gap",
    desktop: "partial",
    desktopReason:
      "Interrupted before its last step (the keychain entry, its gate) goes, the " +
      "vault stays a workspace that syncs encrypted, with its own buttons, and a " +
      "lift can be pressed again: its runtime knows whether this device is the " +
      "workspace's only one. Only where the app ends after the keychain entry " +
      "went and before the folder's departure was noted does the vault open as " +
      "no workspace with its folder still marked joined: the sync holds with " +
      "the folder's \"join it\" notice, and no row offers to finish.",
    mobile: "partial",
    mobileReason:
      "Neither shell finishes anything by itself, and neither syncs plain or " +
      "encrypted on a workspace half gone. The phone clears its gate (the " +
      "status) first, as it always did: past it, the runtime that carried the " +
      "workspace never syncs again and the vault opens anew without it; while " +
      "the decommission has not finished, the Security area says so " +
      "(decommissionUnfinished, liftUnfinished) and the sync stays held. Without " +
      "a runtime nobody can tell whether other devices use the folder, so a " +
      "lift can only be finished as a decommission and the folder stays theirs " +
      "(left). A lift whose decommission finished and whose queueing failed " +
      "opens plain, its files queued by the first plain sync. Closing the gap " +
      "needs the phone to keep what it knew of the workspace past its gate. In " +
      "the maintainer's open-items plan since 2026-11-26 (Sammelplan § 3.189 " +
      "Nr. 23; review B2, rounds 10 and 11).",
    verified: "2026-11-26",
  },
  {
    id: "workspace-passphrase-change",
    title: "Change the passphrase that seals the keys on this device",
    area: "security",
    kind: "decision",
    desktop: "yes",
    mobile: null,
    mobileReason:
      "There is no passphrase on the phone to change. A workspace falls back to a " +
      "passphrase only where no system keychain answers - a headless Linux desktop - " +
      "and the Capacitor shell always has the Android/iOS keystore, so its key " +
      "storage is invariably native (mobileWorkspaceSecurity.ts persists through " +
      "secureCredentialStore and carries no fallback branch). The desktop shows the " +
      "control on the same condition: only when its own storage is the passphrase.",
    verified: "2026-08-25",
  },
  {
    id: "workspace-quarantine-export",
    title: "Exporting the diagnosis of quarantined artifacts",
    area: "security",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The desktop writes the JSON diagnosis to a file through a save dialog; the " +
      "phone copies the same JSON to the clipboard. There is no save-as on the " +
      "phone, and a share sheet for a JSON nobody opens on a phone would only move " +
      "the copy step somewhere else - the reader of a diagnosis is a person at a " +
      "desktop, and the clipboard is the shortest way there. Grouping, the " +
      "explanations, check again, ignore and mark-as-fixed are the same on both " +
      "(finding 2026-09-03). The per-entry ciphertext export stays desktop-only for " +
      "the same reason.",
    verified: "2026-09-03",
  },
  {
    id: "workspace-slice-kinds",
    title: "Which kinds of Vault Slice can be created",
    area: "security",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "Folder slices only. A selection slice needs a multi-select across every " +
      "encrypted object in the vault, and a dynamic one needs the rule builder — " +
      "both are choosing surfaces that only make sense at desktop width. A folder is " +
      "the share people actually ask for and it is expressible in one field, so the " +
      "phone offers exactly that instead of a cramped version of the other two. " +
      "Slices of any kind made elsewhere are listed, previewed and honoured here.",
    verified: "2026-08-25",
  },
  {
    id: "connect-credentials-in-memory",
    title: "The credentials typed while connecting, until the setup ends",
    area: "sync",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "One form takes the credentials for every chosen service in both shells. " +
      "The phone's setup runs across screens and survives the app being killed " +
      "(the browser round trip needs that), but a password must not outlive the " +
      "run on the disk, so the phone holds what was typed in memory only; a run " +
      "resumed after the app was killed asks once more in the step that still " +
      "needs it. The desktop's wizard is one page and never loses them.",
    verified: "2026-10-30",
  },
  {
    id: "connect-metering",
    title: "Consent and queue for metered network work",
    area: "sync",
    kind: "decision",
    desktop: null,
    desktopReason:
      "A model built for phones: ask before spending mobile data, run only in the " +
      "foreground, queue the rest. A desktop on mains power and fixed-line network " +
      "has no equivalent cost to meter, so the desktop syncs on its interval.",
    mobile: "yes",
    verified: "2026-08-19",
  },
  {
    id: "connect-run-steps",
    title: "Connecting an account: provider, services, sign in, set up, done",
    area: "sync",
    kind: "decision",
    desktop: "partial",
    desktopReason:
      "The same steps in both shells, only drawn differently (settings plan " +
      "2026-10-29, P5). Both walk provider > services > sign in > set up > done " +
      "for every provider and draw the sign-in step from connectAccessPlan: the " +
      "head, the form of the access kind, Other sign-in at one place, one status " +
      "line per service with the failure's sender, the button that names the " +
      "method. The desktop shows sign-in, status and setup on one wizard page, " +
      "where a service is left out by not ticking it; the phone pushes one screen " +
      "per step inside its run frame with Skip, because the browser round trip " +
      "and the vault switch of the files step tear its navigation down.",
    mobile: "yes",
    verified: "2026-10-30",
  },
  {
    id: "external-folder-sync",
    title: "Cloud sync for a vault that lives in a folder another program keeps",
    area: "sync",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The phone can open a folder the user picked outside the app container " +
      "(external vault folder plan, P4), but cloud sync is deliberately off for " +
      "such a vault (E4): that folder exists because another program — Syncthing, " +
      "the Files app, a second sync client — already keeps it, and two syncs on " +
      "one store overwrite each other. The desktop runs the same risk and leaves " +
      "it to the user; the phone names the reason on the vault card instead of " +
      "offering the switch. Editing, indexing, backups and conflict copies work " +
      "the same on both.",
    verified: "2026-09-03",
  },
  {
    id: "http-platform-trust",
    title: "Secure self-hosted connections and actionable TLS diagnostics",
    area: "sync",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason: "Android explicitly includes user-installed CAs in the platform network security configuration. iOS uses URLSession platform trust and may report an indeterminate trust failure without distinguishing a hostname failure. Both retain TLS and hostname validation; no per-host trust bypass is offered.",
    verified: "2026-09-14",
  },
  {
    id: "first-index-in-background",
    title: "Working in a vault while its first index is built",
    area: "vault",
    kind: "decision",
    desktop: "partial",
    desktopReason:
      "The desktop opens a vault without an index behind its loading screen — vault name, " +
      "progress bar, \"Cancel / close vault\" — and shows the app once the first scan is " +
      "through. Its walk runs in the Rust process against the operating system's file " +
      "system and takes seconds even for large vaults, so the wait is short and a " +
      "background build would only add a state in which search, links and databases are " +
      "half there. The phone shows the same loading surface with the same way out " +
      "(issue 143) and builds in the background only for a vault in a picked folder: " +
      "there every folder and every file is a call through the Storage Access Framework " +
      "or a security-scoped bookmark to the app that provides the folder — minutes for a " +
      "large vault, and a call that never answered was a blank screen for good. The phone " +
      "therefore also puts a deadline on every call that only looks into such a folder; the " +
      "desktop's file system has no provider in between to hang. What needs the whole " +
      "index (rename, move, find & replace, clean-up, OKF) waits for it on the phone.",
    mobile: "yes",
    verified: "2026-10-26",
  },
  {
    id: "first-start-tour-one-click",
    title: "The tour vault on the first start, in one click",
    area: "vault",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The desktop's welcome makes the tour in one click, in a folder of the " +
      "user's Documents it names beforehand (mockup M8). The phone has no such " +
      "folder to name: its first vault lives in the app's own storage and " +
      "exists already when the first screen shows. So the phone's first screen " +
      "asks where the vault lives (this device, the cloud, one the user has) " +
      "and 'Start locally' leads to the template sheet with the tour first and " +
      "marked as recommended - one tap more, the same tour (plan Oberflaeche, " +
      "O8; mockup M8 'sinngemaess' for the phone).",
    verified: "2026-11-17",
  },
  {
    id: "settings-backup-zip-destination",
    title: "Where the daily ZIP archive goes: choose, reset and open the folder (Backup & version history)",
    area: "vault",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The platform offers no free target folder for an unattended write: a phone has no " +
      "directory picker like the desktop's, and a folder of one's own would need the " +
      "persistent folder grant of the external-folder vaults for every scheduled run. The " +
      "phone therefore writes its archives into its own documents folder (\"Plainva " +
      "Backups/<vault>\", visible in the Files app and part of the device backup) and the " +
      "system decides where else they go; there is no row to choose, reset or open a " +
      "folder (decided 2026-11-05, plan of 2026-11-05 E6). The rest of the card is the " +
      "same since the check of 2026-10-30: the switch, the archives kept, \"Back up now\" " +
      "and the three version pickers, with one list of choices (backupChoices.ts).",
    verified: "2026-11-05",
  },
  {
    id: "settings-reread-vault-row",
    title: "\"Re-read vault\" as a row of Maintenance › Search index",
    area: "vault",
    kind: "decision",
    desktop: "yes",
    mobile: "partial",
    mobileReason:
      "The phone's Maintenance › Search index offers only \"Rebuild index\" " +
      "(settings plan 2026-10-29, F8). The cheap reconcile the desktop's row " +
      "starts (F5 there) is already a gesture on the phone: pull-to-refresh on " +
      "every list, and a re-read on every return to the app (see " +
      "external-change-watcher). A settings row for it would be a second way to " +
      "the same reconcile, so the phone keeps the gesture.",
    verified: "2026-10-29",
  },
  {
    id: "vault-without-index-database",
    title: "Opening a vault whose index database does not open",
    area: "vault",
    kind: "gap",
    desktop: "partial",
    desktopReason:
      "Both shells say in words why the database did not open, and for a damaged one outside " +
      "an encrypted workspace both offer Rebuild index, asked first (indexDatabase.ts in " +
      "packages/ui). For the other reasons - locked by another program, a full disk, no " +
      "permission - the desktop does not open the vault and the start says what to do, " +
      "while the phone opens it restricted (stability plan R5): reading, writing and " +
      "creating notes work, deleting, renaming and moving are refused by the chain " +
      "(StructureRefusingVaultAdapter) because the sync queue lives in that database. " +
      "Whether the desktop opens such a vault restricted too is the maintainer's decision " +
      "(collection plan, R5 rest item).",
    mobile: "yes",
    verified: "2026-11-17",
  },
];
