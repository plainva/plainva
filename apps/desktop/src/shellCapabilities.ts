/**
 * What the app shell needs from the window it runs in (multi-window stage C).
 *
 * The shell — sidebars, ribbon, tabs, editor, status bar — is the same in every
 * window. What differs is what a window is ALLOWED to do: the central window
 * owns the indexer, the sync worker, the schedulers and every write path, and a
 * client window has none of them (see `services/clientVault.ts`, whose header
 * carries that list and whose test pins it).
 *
 * This is deliberately an object of functions rather than a `mode` flag. A flag
 * would become `if (owner)` at thirty call sites, each of them free to forget;
 * an object forces every surface to NAME the thing it depends on, and a
 * capability that is `undefined` is a compile-time fact rather than a runtime
 * surprise. Where a client cannot do something itself, the capability is still
 * present — it brings the central window forward instead (plan § 5.3: an
 * greyed-out command explains nothing).
 */
export interface ShellCapabilities {
  /** Opens the settings, optionally on a given sync provider / vault area. */
  openSettings: (opts?: { provider?: string; area?: string }) => void;
  /** Opens the sync error dialog (vault switcher warning, status bar). */
  openSyncError: () => void;
  /** Import wizard — a run that writes across the whole vault. */
  openImport: () => void;
  /**
   * Reports every path this window has open, so the app-wide "content is open
   * once" rule can be answered (plan E2). The owner mirrors it into the window
   * registry; a client sends it over the bus.
   *
   * `active` rides along because it answers a second question with the same
   * data: the active tab names the window and decides what a restart puts back,
   * while the full list decides dedup. They change together, so they travel
   * together.
   */
  reportOpenContents?: (contents: readonly string[], active: string | null) => void;
  /**
   * Asks where content should be drawn (multi-window C1). Absent in the owner:
   * it holds the window registry and answers the question itself.
   *
   * Present in a client, it is handed straight to `usePaneLayout`, so every door
   * into a pane routes without any surface knowing about it — the alternative
   * was a rule that has to be remembered at each of the twenty openers, and the
   * one that gets forgotten is the one that opens a second editor on a file
   * somebody is typing in.
   */
  routeOpen?: (path: string, openHere: () => void, opts?: { newWindow?: boolean; onElsewhere?: () => void }) => boolean;
  /**
   * A run that touches the whole vault (multi-window C2): the index.md sweep,
   * the manual backup.
   *
   * Present ONLY in a client, where it brings the central window forward and
   * lets it run there. The reason is not that a client could not write — every
   * write already travels the bus — but that these runs belong to the window
   * that holds the indexer and the schedulers, and watching a thousand files
   * change through a request queue is the slow way to do it.
   *
   * The buttons stay where they are in both windows; only what happens behind
   * them differs, and the shell decides that in ONE place rather than at each
   * of the three entry points these runs have (ribbon, palette, tree, settings).
   */
  deferToOwner?: (run: "update-indexes" | "backup" | "new-window") => void;
  /** Leaves the vault THIS window shows (stage D: every window has its own). */
  closeVault?: () => void;
  /** Shows another known vault in THIS window. */
  openVault?: (path: string) => void;
  /** The vaults offered in the switcher. */
  recentVaults?: readonly string[];
  /**
   * Opens a known vault in a window of its own (stage D).
   *
   * Present only in a CLIENT: creating a window is owner-only by capability, so
   * a second window asks. The owner shell opens it directly and leaves this
   * absent, which is also what tells the two apart at the call site.
   */
  openVaultWindow?: (vaultPath: string) => void;
}
