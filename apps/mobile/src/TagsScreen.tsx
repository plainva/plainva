import { Fragment, useEffect, useMemo, useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronRight, FileText, Hash, Pencil } from "lucide-react";
import { renameTagInText } from "@plainva/core";
import { AreaBoundary, DocIcon, EmptyState, GroupCard, ICON, IconButton, normalizeRenameTarget, renameTagAcrossVault, Row, RowList, tagColorIndex, toast } from "@plainva/ui";
import { usePullToRefresh } from "./lib/usePullToRefresh";
import { useLongPress } from "./lib/useLongPress";
import { mPrompt } from "./services/mobileDialogs";
import { RowActionSheet } from "./components/RowActionSheet";
import { vaultTextFiles, type MobileVault } from "./services/vaultService";
import { AppBar } from "./components/AppBar";

/**
 * Tags (P3; hierarchical in package I): index-backed tag list with counts.
 * The overview groups by the first segment; a root row aggregates its nested
 * tags and expands them indented (desktop tag-tree parity, touch sized).
 * Tapping a tag lists its notes; `tag` empty = the overview level.
 */
export function TagsScreen({
  vault,
  tag,
  bump = 0,
  onBack,
  onOpenTag,
  onOpenNote,
  pane = false,
}: {
  vault: MobileVault;
  tag: string;
  bump?: number;
  /** Absent when rendered as a tab root — the app shell owns the top bar. */
  onBack?: () => void;
  /** Rendered as a pane INSIDE the navigator: no page wrapper, no own pull. */
  pane?: boolean;
  onOpenTag: (tag: string) => void;
  onOpenNote: (path: string) => void;
}) {
  const { t } = useTranslation();
  const [tags, setTags] = useState<Array<{ tag: string; count: number }>>([]);
  const [files, setFiles] = useState<Array<{ path: string; title: string }>>([]);
  const [docIcons, setDocIcons] = useState<Map<string, { icon: string; color?: string }>>(new Map());
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const tagPress = useLongPress<string>((x) => setSheet(x));
  const ptrRef = useRef<HTMLDivElement>(null);
  const ptrIndicator = usePullToRefresh(ptrRef);

  // Hierarchy (package I): group by the first segment; the root row carries
  // the aggregate count and expands its nested tags.
  const groups = useMemo(() => {
    const map = new Map<
      string,
      { total: number; hasSelf: boolean; children: Array<{ tag: string; count: number }> }
    >();
    for (const row of tags) {
      const root = row.tag.split("/")[0];
      let g = map.get(root);
      if (!g) {
        g = { total: 0, hasSelf: false, children: [] };
        map.set(root, g);
      }
      g.total += row.count;
      if (row.tag === root) g.hasSelf = true;
      else g.children.push(row);
    }
    return [...map.entries()];
  }, [tags]);

  useEffect(() => {
    let stale = false;
    if (!vault.queryService) return;
    if (tag) {
      void vault.queryService.getFilesByTag(tag).then((rows) => {
        if (!stale) setFiles(rows.map((r) => ({ path: r.path, title: r.title })));
      });
      void vault.queryService.getDocumentIcons().then((m) => {
        if (!stale) setDocIcons(m);
      }).catch(() => {});
    } else {
      void vault.queryService.getAllTags().then((rows) => {
        if (!stale) setTags(rows);
      });
    }
    return () => {
      stale = true;
    };
  }, [vault, tag, bump, tick]);

  /**
   * Vault-wide rename (S32). The desktop has had this since B6; the phone had
   * no way to correct a typo in a tag that already sits in forty notes, and
   * doing it by hand on a phone is not a real option.
   *
   * Which notes, what on failure, what to report: all decided by the shared
   * rule, so the two shells cannot answer it differently.
   */
  const renameTag = async (fullTag: string) => {
    const res = await mPrompt({
      title: t("tags.renameTag"),
      message: t("tags.renameMessage", { tag: fullTag }),
      initial: fullTag,
    });
    if (res.cancelled) return;
    const target = normalizeRenameTarget(res.value, fullTag);
    if ("refused" in target) return;
    const newName = target.name;
    if (!vault.queryService) return;
    const service = vault.queryService;
    const out = await renameTagAcrossVault(
      {
        findNotesWithTag: (tg) => service.findNotesWithTag(tg),
        ...vaultTextFiles(vault),
        rename: renameTagInText,
      },
      fullTag,
      newName,
    );
    // A name a note would not read as this tag is said, never renamed to in silence.
    if (out.refused) {
      toast.warning(t(out.refused === "text" ? "tags.renameInvalid" : "tags.renameInvalidProperties", out.refusedAt ?? { old: fullTag, name: newName }));
      return;
    }
    // The helper counts per-note write failures for a reason; reporting only
    // `notes` called a rename in which every write failed a completed rename
    // (S45).
    if (out.failed > 0) toast.warning(t("tags.renamePartial", { old: fullTag, new: newName, notes: out.notes, failed: out.failed }));
    else toast.info(t("tags.renameDone", { old: fullTag, new: newName, notes: out.notes }));
    setTick((x) => x + 1);
  };

  const body = (
    <>
      {onBack && (
        <AppBar onBack={onBack} title={tag ? `#${tag}` : t("mobile.tags")} testId="appbar-tags" />
      )}
      {ptrIndicator}
      {tag ? (
        <GroupCard>
          <RowList>
            {files.map((f) => (
              <Row
                icon={docIcons.get(f.path)
                  ? <DocIcon color={docIcons.get(f.path)!.color} icon={docIcons.get(f.path)!.icon} size={ICON.ui} />
                  : <FileText size={ICON.ui} />}
                key={f.path}
                onClick={() => onOpenNote(f.path)}
                title={f.title}
              />
            ))}
          </RowList>
        </GroupCard>
      ) : tags.length === 0 ? (
        <EmptyState icon={<Hash size={ICON.head} />}>{t("mobile.noTags")}</EmptyState>
      ) : (
        <GroupCard><RowList>{groups.map(([root, g]) => (
          <Fragment key={root}>
            <Row
              data-testid="tag-row"
              end={<>
                <span className="m-badge-muted">{g.total}</span>
              {g.children.length > 0 && (
                <IconButton
                  label={root}
                  aria-expanded={open.has(root)}
                  onClick={() =>
                    setOpen((prev) => {
                      const next = new Set(prev);
                      if (next.has(root)) next.delete(root);
                      else next.add(root);
                      return next;
                    })
                  }
                >
                  {open.has(root) ? (
                    <ChevronDown className="m-chevron" size={ICON.ui} />
                  ) : (
                    <ChevronRight className="m-chevron" size={ICON.ui} />
                  )}
                </IconButton>
              )}
              </>}
              icon={<Hash className="m-accent" data-tag-ink={tagColorIndex(root)} size={ICON.ui} />}
              onClick={() => { if (tagPress.clicked()) onOpenTag(root); }}
              onContextMenu={(e) => { e.preventDefault(); setSheet(root); }}
              onPointerCancel={tagPress.clear}
              onPointerDown={() => tagPress.start(root)}
              onPointerLeave={tagPress.clear}
              onPointerUp={tagPress.clear}
              title={root}
            />
            {/* Same height as its parent, only indented — the child used to be
                44 px against the root's 56 in the SAME list. */}
            {open.has(root) &&
              g.children.map((row) => (
                <Row
                  end={<span className="m-badge-muted">{row.count}</span>}
                  icon={<Hash className="m-chevron" data-tag-ink={tagColorIndex(row.tag)} size={ICON.ui} />}
                  indent={1}
                  key={row.tag}
                  onClick={() => { if (tagPress.clicked()) onOpenTag(row.tag); }}
                  onContextMenu={(e) => { e.preventDefault(); setSheet(row.tag); }}
                  onPointerCancel={tagPress.clear}
                  onPointerDown={() => tagPress.start(row.tag)}
                  onPointerLeave={tagPress.clear}
                  onPointerUp={tagPress.clear}
                  title={row.tag.slice(root.length + 1)}
                />
              ))}
          </Fragment>
        ))}</RowList></GroupCard>
      )}
      {sheet && (
        <AreaBoundary area="sheet:rowAction" size="dialog" exit={{ label: t("common.close"), onExit: () => setSheet(null) }}>
        <RowActionSheet
          title={`#${sheet}`}
          onClose={() => setSheet(null)}
          actions={[
            {
              icon: <Pencil size={ICON.head} />,
              label: t("tags.renameTag"),
              onClick: () => { const tg = sheet; setSheet(null); void renameTag(tg); },
            },
          ]}
        />
        </AreaBoundary>
      )}
    </>
  );

  if (pane) return body;
  return (
    <div className="m-page" ref={ptrRef}>
      {body}
    </div>
  );
}
