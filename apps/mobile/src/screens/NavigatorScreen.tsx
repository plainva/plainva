import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Bookmark, Folder } from "lucide-react";
import { AreaBoundary, Chip, FirstNotePrompt, ICON, bookmarkKey, useBookmarkTargets, toast, type BookmarkEntry, noteDisplayName, SectionLabel, Segmented, ScrollEdge, useVaultEmptiness } from "@plainva/ui";
import { AppBar } from "../components/AppBar";
import { SyncIndicator } from "../components/SyncIndicator";
import { useSyncSubtitle } from "../components/syncSubtitle";
import { usePullToRefresh } from "../lib/usePullToRefresh";
import { relTimeAt } from "../lib/relTime";
import { getNavigatorTab, setNavigatorTab, type NavigatorTab } from "../services/navigatorPlace";
import { vaultOps, type MobileVault } from "../services/vaultService";
import { getSyncStatus, isFirstPullPending, subscribeSyncStatus } from "../services/syncService";
import { loadRecentList } from "../lib/recentList";
import { vaultFileIcon } from "../lib/vaultFileIcon";
import { fileRowKind, useFileRowSheet, type FileRowSheetTarget } from "../lib/useFileRowSheet";
import { useLongPress } from "../lib/useLongPress";
import { BrowseScreen } from "./BrowseScreen";
import { DatabasesScreen } from "./DatabasesScreen";
import { TagsScreen } from "../TagsScreen";

/**
 * The navigator (redesign P2 / S9) — the mobile shape of the desktop's LEFT
 * sidebar, and the answer to "what do I have?".
 *
 * The desktop puts three tabs (Files / Tags / Databases) under two pinned
 * sections (Recently opened / Bookmarks). Mobile had the same five things as
 * five SEPARATE destinations: three of them were tabs competing for the
 * navigation bar with the mail client and the calendar, and the other two were
 * a carousel and a chip row buried in the file listing.
 *
 * That is the redesign's decisive cut (plan §2.1): the navigation bar carries
 * WORK surfaces; everything that answers "what do I have" lives here. Tags,
 * bookmarks and databases lose their tab status in the same step — silently,
 * per decision E3: there are no users but the maintainer yet.
 *
 * It also removes a genuine inconsistency: the same list entry behaved
 * differently depending on whether its area happened to sit in the bar (in the
 * bar → tab switch; outside → an overlay push with NO tab lit).
 */
export function NavigatorScreen({
  vault,
  vaultName,
  bump,
  onSearch,
  onOpenNote,
  onOpenAttachment,
  onOpenBase,
  onOpenFolder,
  onOpenTag,
  onMenu,
  onCreateDatabase,
  onCreateNote,
  onOpenRecent,
  onOpenBookmarks,
  onOpenVaults,
}: {
  vault: MobileVault;
  vaultName: string;
  bump: number;
  onSearch: () => void;
  onOpenNote: (path: string) => void;
  onOpenAttachment: (path: string, isImage: boolean) => void;
  onOpenBase: (path: string) => void;
  onOpenFolder: (path: string) => void;
  onOpenTag: (tag: string) => void;
  /** App settings in the leading slot of the app bar (N1.5). */
  onMenu?: () => void;
  /** Without this the root Files pane — an empty vault's landing surface —
   *  rendered no empty state at all, not even the sentence (S45). */
  onCreateNote?: () => void;
  onCreateDatabase?: () => void;
  /**
   * The headings of the two bands open their whole lists (plan Rückmeldungen
   * 2026-10-24, E8). A band scrolls sideways and shows a few entries; a tester
   * needed too many swipes to reach its end. "Recent" opens the list by day,
   * "Bookmarks" the list in the user's order — which is also where they are
   * arranged (plan Befunde 2026-10-06, W6: a drag on the band is a scroll, so
   * the order is changed in a list with a grip per row).
   */
  onOpenRecent?: () => void;
  onOpenBookmarks?: () => void;
  /** The vault name in the head opens vault switching (the desktop's vault switcher). */
  onOpenVaults?: () => void;
}) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<NavigatorTab>(getNavigatorTab);
  // The remembered section can also be cleared from OUTSIDE this screen — an
  // explicit Home tap does exactly that (N1.4). Without following the setting
  // the reset would be invisible whenever the navigator happens to stay
  // mounted: already at the notes root on a phone, and permanently so in the
  // two-column layout, where this screen never unmounts at all.
  useEffect(() => {
    const onChanged = () => setTab(getNavigatorTab());
    window.addEventListener("m-settings-changed", onChanged);
    return () => window.removeEventListener("m-settings-changed", onChanged);
  }, []);
  const [recent, setRecent] = useState<Array<{ path: string; title: string; rel?: string }>>([]);
  const [marks, setMarks] = useState<BookmarkEntry[]>([]);
  const targets = useBookmarkTargets(vault.adapter, marks, bump);
  // What a bookmark chip can do on a hold: the sheet of the bookmarks list's row (useFileRowSheet), the one grammar of
  // a vault row on the phone. A chip whose target is gone holds into a sheet of its own kind ("Remove bookmark" only).
  const rows = useFileRowSheet({ vault, bump, onOpenNote, onOpenFolder, onOpenBase });
  const chipHold = useLongPress<FileRowSheetTarget>((x) => rows.setSheet(x));
  const [docIcons, setDocIcons] = useState<Map<string, { icon: string; color?: string }>>(new Map());
  // An empty vault is ONE prompt, "Write your first note" (O8, T11): the
  // tabs, the search field and a listing of the managed index.md said
  // "this is full of things" about a vault with nothing in it. The core's
  // rule, the same one the desktop's empty pane asks — read on a bump only
  // while the vault can still be empty, and a cloud vault whose first pull is
  // running is being loaded, not empty.
  const firstPullPending = useSyncExternalStore(subscribeSyncStatus, () => isFirstPullPending(getSyncStatus()));
  const vaultStart = useVaultEmptiness(vault.files, bump, firstPullPending);
  const ptrRef = useRef<HTMLDivElement>(null);
  const syncSubtitle = useSyncSubtitle();
  const ptrIndicator = usePullToRefresh(ptrRef);

  useEffect(() => {
    let stale = false;
    // Real MRU first; the mtime fallback covers a first run (nothing opened
    // yet, but synced files exist). The full list behind the heading reads the
    // same source (`loadRecentList`).
    const readRecent = () => void loadRecentList(vault, 8, 4).then(({ entries, opened }) => {
      // Relative-time labels are computed here — effects may read the clock,
      // render must stay pure for the React compiler. A first-run entry shows
      // its folder instead: "changed 3 days ago" is not "opened".
      const now = Date.now();
      if (!stale) {
        setRecent(
          entries.map((e) => ({
            path: e.path,
            title: e.title,
            rel: opened ? relTimeAt(now, e.at) ?? undefined : undefined,
          })),
        );
      }
    });
    readRecent(); window.addEventListener("m-recents-changed", readRecent);
    const readMarks = () => void vaultOps.getBookmarks(vault).then((b) => {
      if (!stale) setMarks(b);
    }).catch(() => { if (!stale) toast.error(t("sidebar.bookmarkSaveFailed")); });
    readMarks(); window.addEventListener("m-bookmarks-changed", readMarks);
    if (vault.queryService) {
      void vault.queryService
        .getDocumentIcons()
        .then((m) => {
          if (!stale) setDocIcons(m);
        })
        .catch(() => {});
    }
    return () => {
      stale = true; window.removeEventListener("m-bookmarks-changed", readMarks); window.removeEventListener("m-recents-changed", readRecent);
    };
  }, [vault, bump, t]);

  const caroIcon = (p: string) => vaultFileIcon(p, docIcons);

  const pick = (next: NavigatorTab) => {
    setTab(next);
    setNavigatorTab(next);
  };

  return (
    <div className="m-page" ref={ptrRef}>
      {/* The vault's own surface, so its state belongs here: the sync cloud sat
          in the shell's head until S11 and would otherwise be nowhere. */}
      <AppBar
        large
        onMenu={onMenu}
        onSearch={onSearch}
        onTitleClick={onOpenVaults}
        subtitle={syncSubtitle}
        title={vaultName}
        titleActionLabel={onOpenVaults ? `${vaultName} — ${t("sidebar.switchVault")}` : undefined}
        titleTestId="home-vault-switch"
        actions={<SyncIndicator />}
      />
      {ptrIndicator}

      {vaultStart !== "content" && onCreateNote ? (
        <FirstNotePrompt fetching={vaultStart === "fetching"} onCreate={onCreateNote} />
      ) : (
      <>
      {/* Pinned sections, exactly the desktop's `leftSections` — above the
          tabs, because they answer "where was I" before "what is there". */}
      {recent.length > 0 && (
        <>
          <SectionLabel onOpen={onOpenRecent} openTestId="home-recent-open">{t("mobile.recent")}</SectionLabel>
          <div className="m-caro">
            {recent.map((n) => (
              <button
                className="pv-card pv-card--flat m-caro-card"
                key={n.path}
                // A mousedown on a half-visible card focuses it, the browser
                // auto-scrolls it into view, and the click lands elsewhere —
                // suppress the focus scroll (keyboard focus is unaffected).
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onOpenNote(n.path)}
              >
                <span className="m-caro-ic">{caroIcon(n.path)}</span>
                <b>{n.title}</b>
                <span className="m-caro-sub">
                  {n.rel ?? (n.path.includes("/") ? n.path.slice(0, n.path.lastIndexOf("/")) : t("mobile.vaultRoot"))}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      {marks.length > 0 && (
        <>
          <SectionLabel onOpen={onOpenBookmarks} openTestId="home-bookmarks-open">{t("mobile.bookmarks")}</SectionLabel>
          <ScrollEdge axis="x" className="m-chiprow">
            {marks.map((entry) => {
              const missing = targets.get(bookmarkKey(entry)) === false;
              // No cross (TestFlight 5.12., maintainer 7.12., variant A): a tap opens, a hold — or a right click, the
              // context-menu key, a screen reader's long press — opens the row's sheet, as in the bookmarks list and
              // as the desktop's row menu; a bookmark whose target is gone gets a sheet with "Remove bookmark" alone.
              const kind = fileRowKind(entry.path, entry.type === "folder");
              const target = { path: entry.path, title: entry.type === "folder" ? entry.path.split("/").pop()! : noteDisplayName(entry.path) };
              const sheetFor = { ...target, isFolder: kind === "folder", isBase: kind === "base", isFile: kind === "file", missing };
              const hold = rows.pressFor(kind);
              return <Chip key={bookmarkKey(entry)} disabled={missing} title={entry.path} testId="home-bookmark-chip" icon={entry.type === "folder" ? <Folder size={ICON.meta} /> : <Bookmark size={ICON.meta} />}
                // A tap opens as on main (review home-bookmark-chips-1, H1): a folder as a folder, a database as one, and
                // every other file through the router — a picture in the viewer, a CSV in the editor, a PDF outside.
                onClick={() => { if (!hold.clicked() || missing) return; (kind === "folder" ? onOpenFolder : kind === "base" ? onOpenBase : onOpenNote)(entry.path); }}
                actionsHint={t("common.moreActions")}
                onPointerDown={() => { if (missing) chipHold.start(sheetFor); else hold.start(target); }}
                onPointerUp={() => { hold.clear(); chipHold.clear(); }}
                onPointerLeave={() => { hold.clear(); chipHold.clear(); }}
                onPointerCancel={() => { hold.clear(); chipHold.clear(); }}
                onContextMenu={(e) => { e.preventDefault(); rows.setSheet(sheetFor); }}>
                {entry.type === "folder" ? entry.path.split("/").pop() : noteDisplayName(entry.path)}{missing ? ` (${t("sidebar.bookmarkMissing")})` : ""}
              </Chip>;
            })}
          </ScrollEdge>
        </>
      )}
      {/* Outside the band: a sheet that leads on (move, history) stays when its action empties the bookmarks. */}
      {rows.sheetLayer}

      {/* Only WITH a band above it (N9.1). A rule at the top of an otherwise
          empty page would divide nothing from nothing. */}
      {(recent.length > 0 || marks.length > 0) && <div className="m-bandrule" />}

      {/* The desktop's own left-tab labels, verbatim: the phone shows the same
          three tabs, so it says the same three words in all ten languages —
          and needs no new keys to do it. */}
      <Segmented
        ariaLabel={t("sidebar.viewSwitch", { defaultValue: "Ansicht" })}
        options={[
          { value: "files", label: t("sidebar.files"), testId: "navigator-files" },
          { value: "tags", label: t("sidebar.tags"), testId: "navigator-tags" },
          { value: "databases", label: t("sidebar.databases"), testId: "navigator-databases" },
        ]}
        value={tab}
        onChange={(v) => pick(v as NavigatorTab)}
      />

      {/* Each pane an area of its own (stability plan R3), as the desktop's
          sidebar views: the segment control above stays. */}
      <AreaBoundary area={`navigator:${tab}`} resetKey={tab} size="section">{() => (
      tab === "files" ? (
        <BrowseScreen
          bump={bump}
          folder=""
          onCreateNote={onCreateNote}
          onOpenAttachment={onOpenAttachment}
          onOpenBase={onOpenBase}
          onOpenFolder={onOpenFolder}
          onOpenNote={onOpenNote}
          pane
          vault={vault}
        />
      ) : tab === "tags" ? (
        <TagsScreen bump={bump} onOpenNote={onOpenNote} onOpenTag={onOpenTag} pane tag="" vault={vault} />
      ) : (
        <DatabasesScreen bump={bump} onCreate={onCreateDatabase} onOpenBase={onOpenBase} pane vault={vault} />
      )
      )}</AreaBoundary>
      </>
      )}

    </div>
  );
}
