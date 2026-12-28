import { useState, useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useVault } from "../contexts/VaultContext";
import { ChevronDown, ChevronRight, FileText, Hash } from "lucide-react";
import { pruneTagTree, type TagNode } from "./tagTreeModel";
import { renameTagInText, updateVaultText } from "@plainva/core";
import { EmptyState, ICON, normalizeRenameTarget, renameTagAcrossVault, tagColorIndex } from "@plainva/ui";
import { appPrompt, appMessage } from "../services/appDialogs";

interface TagTreeProps {
  onSelectPath: (path: string, newTab?: boolean) => void;
  /** Sidebar search query (plan Suche O5): prunes the tag tree to branches
   *  whose full tag contains the filter (case-insensitive). */
  filter?: string;
  /** A tag clicked in a note (finding 2026-09-19): select it and unfold the way
   *  to it. The nonce lets a second click on the same tag select it again. */
  focusTag?: { tag: string; nonce: number } | null;
}

export function TagTree({ onSelectPath, filter, focusTag }: TagTreeProps) {
  const { t } = useTranslation();
  const { queryService, fileTreeVersion, vaultAdapter, triggerFileTreeUpdate } = useVault();
  const [tagTree, setTagTree] = useState<Record<string, TagNode>>({});
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [filesForTag, setFilesForTag] = useState<{path: string, title: string}[]>([]);
  const [expandedTags, setExpandedTags] = useState<Set<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);

  // Adopt a tag handed in from outside - during render, the way React asks for
  // state that follows a prop, so the pane never paints the old selection first.
  const [seenFocus, setSeenFocus] = useState(0);
  if (focusTag && focusTag.nonce !== seenFocus) {
    setSeenFocus(focusTag.nonce);
    const tag = focusTag.tag.replace(/^#/, "");
    setSelectedTag(tag);
    const parts = tag.split("/");
    setExpandedTags((prev) => {
      const next = new Set(prev);
      for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join("/"));
      return next;
    });
  }
  useEffect(() => {
    if (!focusTag) return;
    const wanted = focusTag.tag.replace(/^#/, "");
    for (const row of listRef.current?.querySelectorAll<HTMLElement>("[data-tag-row]") ?? []) {
      if (row.getAttribute("data-tag-row") === wanted) row.scrollIntoView?.({ block: "nearest" });
    }
  }, [focusTag, tagTree]);

  useEffect(() => {
    let active = true;
    const fetchTags = async () => {
      if (!queryService) return;
      try {
        const rawTags = await queryService.getAllTags();
        if (!active) return;
        
        const tree: Record<string, TagNode> = {};
        
        for (const row of rawTags) {
          // Remove leading # if any
          const tag = row.tag.startsWith("#") ? row.tag.substring(1) : row.tag;
          const parts = tag.split("/");
          
          let currentLevel = tree;
          let currentFullTag = "";
          
          for (let i = 0; i < parts.length; i++) {
            const part = parts[i];
            currentFullTag = currentFullTag ? `${currentFullTag}/${part}` : part;
            
            if (!currentLevel[part]) {
              currentLevel[part] = {
                name: part,
                fullTag: currentFullTag,
                count: 0,
                children: {},
                isExpanded: false
              };
            }
            
            // Only add count to the exact leaf node, or maybe bubble it up?
            // Obsidian tags bubble up counts usually. Let's add it to all ancestors.
            currentLevel[part].count += row.count;
            
            if (i < parts.length - 1) {
              currentLevel = currentLevel[part].children;
            }
          }
        }
        
        setTagTree(tree);
        // Retain selected tag if it still exists, otherwise clear
        if (selectedTag && !rawTags.find(r => r.tag === selectedTag || r.tag === `#${selectedTag}`)) {
           setSelectedTag(null);
           setFilesForTag([]);
        }
      } catch (err) {
        console.error("Failed to fetch tags", err);
      }
    };
    
    void fetchTags();
    return () => { active = false; };
  }, [queryService, fileTreeVersion, selectedTag]);

  useEffect(() => {
    if (selectedTag && queryService) {
      queryService.getFilesByTag(selectedTag).then(files => {
        setFilesForTag(files);
      }).catch(err => {
        console.error("Failed to fetch files for tag", err);
      });
    } else {
      setFilesForTag([]);
    }
  }, [selectedTag, queryService, fileTreeVersion]);

  const isFiltering = !!filter && filter.trim() !== "";
  const visibleTree = useMemo(() => pruneTagTree(tagTree, filter ?? ""), [tagTree, filter]);

  const toggleExpand = (node: TagNode) => {
    setExpandedTags(prev => {
      const next = new Set(prev);
      if (next.has(node.fullTag)) {
        next.delete(node.fullTag);
      } else {
        next.add(node.fullTag);
      }
      return next;
    });
  };

  // Vault-wide tag rename (B6): right-click a tag -> new name -> rewrite every
  // note that carries it (frontmatter + inline #tag, plus its `tag/sub` children)
  // through the adapter's atomic + backup chain.
  const handleRenameTag = async (fullTag: string) => {
    if (!queryService || !vaultAdapter) return;
    const next = await appPrompt({
      title: t("tags.renameTag", { defaultValue: "Tag umbenennen" }),
      message: t("tags.renameMessage", { defaultValue: "Neuer Name für #{{tag}} (im ganzen Vault):", tag: fullTag }),
      initial: fullTag,
      confirmLabel: t("tags.renameAction", { defaultValue: "Umbenennen" }),
    });
    if (next === null) return;
    const target = normalizeRenameTarget(next, fullTag);
    if ("refused" in target) return;
    const newName = target.name;
    // Which notes, what on failure, what to report: one shared rule, so the
    // phone cannot decide any of it differently.
    const { notes, failed, refused, refusedAt } = await renameTagAcrossVault(
      {
        findNotesWithTag: (tag) => queryService.findNotesWithTag(tag),
        readTextFile: (p) => vaultAdapter.readTextFile(p),
        writeTextFile: (p, c) => vaultAdapter.writeTextFile(p, c),
        updateTextFile: (p, change) => updateVaultText(vaultAdapter, p, change),
        rename: renameTagInText,
      },
      fullTag,
      newName,
    );
    // A name a note would not read as this tag is said, never renamed to in silence.
    if (refused) {
      await appMessage({ title: t("tags.renameTag"), message: t(refused === "text" ? "tags.renameInvalid" : "tags.renameInvalidProperties", refusedAt ?? { old: fullTag, name: newName }) });
      return;
    }
    triggerFileTreeUpdate?.();
    setSelectedTag(null);
    // The helper counts per-note write failures for a reason. Reporting only
    // `notes` called a rename in which every write failed a completed rename —
    // the note still carries the old tag, and nothing said so (S6; the phone
    // was fixed in 1797007e, the desktop kept swallowing it).
    await appMessage({
      title: t("tags.renameTag", { defaultValue: "Tag umbenennen" }),
      message: failed > 0
        ? t("tags.renamePartial", { old: fullTag, new: newName, notes, failed })
        : t("tags.renameDone", { defaultValue: "#{{old}} in {{notes}} Notizen zu #{{new}} umbenannt", old: fullTag, new: newName, notes }),
    });
  };

  const renderNode = (node: TagNode, level: number) => {
    const hasChildren = Object.keys(node.children).length > 0;
    const isSelected = selectedTag === node.fullTag;
    // While filtering, matched branches stay fully expanded so hits are visible.
    const isExpanded = isFiltering || expandedTags.has(node.fullTag);
    
    return (
      <div key={node.fullTag}>
        <div
          className="pv-rowhover"
          style={{
            display: 'flex', alignItems: 'center', padding: '4px 8px',
            paddingLeft: `${level * 12 + 8}px`,
            cursor: 'pointer',
            backgroundColor: isSelected ? 'var(--accent-container)' : undefined,
            color: isSelected ? 'var(--on-accent-container)' : 'var(--text-muted)'
          }}
          onClick={() => setSelectedTag(node.fullTag)}
          data-tag-row={node.fullTag}
          data-selected={isSelected ? "true" : undefined}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); void handleRenameTag(node.fullTag); }}
          data-tip={t("tags.renameHint", { defaultValue: "Rechtsklick: Tag umbenennen" })}
        >
          <div
            style={{ width: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            // The glyph takes the tag's colour under "Colour tags" (ui.css).
            data-tag-ink={tagColorIndex(node.fullTag)}
            onClick={(e) => {
              if (hasChildren) {
                e.stopPropagation();
                toggleExpand(node);
              }
            }}
          >
            {hasChildren ? (
              isExpanded ? <ChevronDown size={ICON.ui} /> : <ChevronRight size={ICON.ui} />
            ) : <Hash size={ICON.meta} />}
          </div>
          <span style={{ marginLeft: '4px', fontSize: 'var(--text-ui)' }}>{node.name}</span>
          <span style={{ marginLeft: 'auto', fontSize: 'var(--text-sm)', color: 'var(--text-muted)', opacity: 0.7 }}>
            {node.count}
          </span>
        </div>
        {hasChildren && isExpanded && (
          <div>
            {Object.values(node.children).map(child => renderNode(child, level + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <div ref={listRef} style={{ flex: 1, overflowY: 'auto', borderBottom: selectedTag ? '1px solid var(--border-color)' : 'none' }}>
        {Object.keys(tagTree).length === 0 ? (
          <EmptyState icon={<Hash size={ICON.empty} />}>{t("sidebar.noTags", "No tags found.")}</EmptyState>
        ) : Object.keys(visibleTree).length === 0 ? (
          <EmptyState icon={<Hash size={ICON.empty} />}>{t("sidebar.noResults")}</EmptyState>
        ) : (
          <div style={{ padding: '0.5rem 0' }}>
            {Object.values(visibleTree).map(node => renderNode(node, 0))}
          </div>
        )}
      </div>
      
      {selectedTag && (
        <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: '8px 12px', fontSize: 'var(--text-ui)', fontWeight: 600, color: 'var(--text-muted)', backgroundColor: 'var(--bg-secondary)', borderBottom: '1px solid var(--border-color-light)' }}>
            {t("sidebar.filesWithTag", "Files with #{{tag}}", { tag: selectedTag })}
          </div>
          <div style={{ padding: '0.5rem' }}>
            {filesForTag.length === 0 ? (
              <EmptyState>{t("sidebar.noFiles", "No files.")}</EmptyState>
            ) : (
              filesForTag.map(file => (
                <div
                  key={file.path}
                  className="pv-rowhover"
                  onClick={(e) => onSelectPath(file.path, e.ctrlKey || e.metaKey)}
                  style={{
                    padding: '6px 8px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    borderRadius: "var(--radius-xs)"
                  }}
                >
                  <FileText size={ICON.ui} color="var(--accent-color)" />
                  <span style={{ fontSize: 'var(--text-ui)', color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {file.title || file.path.split(/[/\\]/).pop()}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
