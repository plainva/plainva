import React, { Suspense, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import { boundReaderMarkdown, resolveVaultRelative, readAnchorRegions, rehypeReadAnchors, imageCandidates, rehypeReaderSource, rehypeReaderDirection, resolveNoteEmbed, AudioEmbed, Button, embedKindOf, embedTargetKindOf, FileEmbedCard, imageBasename, parseWikiImageTarget, type AnchorHighlight } from '@plainva/ui';
import { markdownLinkTarget, prepareReaderSource, remarkFormulasYieldToLinks, resolveMarkdownLinkIndexed, selectNoteFragment } from '@plainva/core';
import { loadImageBlob, imageMimeType } from '@plainva/ui';
import { openContextMenu } from '../services/contextMenuStore';
import { parseHeadings, requestAnchorJump, slugify } from '@plainva/ui';
import { isWikiTargetResolved, opensOutside } from '@plainva/ui';
import { useWikiResolver } from '../hooks/useWikiResolver';
import { openExternalUrl as openUrl } from '../services/openExternal';
import { Folder, FileText } from 'lucide-react';
import { useVault } from '../contexts/VaultContext';
import { calloutColor, calloutColorKey, calloutLine, calloutTint, calloutIconPath, parseCalloutMarker } from '@plainva/ui';
import { CodeBlock } from './CodeBlock';
import { MermaidDiagram } from './MermaidDiagram';
import { formatRelativeDate } from '@plainva/ui';
import { isDoneTaskItem, loadReaderMath, READER_REMARK_PLUGINS } from './markdownReaderModel';
import { openLink } from '../services/openLink';
import { TasksQueryView } from './tasks/TasksQueryView';
import { DocIcon, isRenderableDocIcon } from '@plainva/ui';
import type { DocIconEntry } from '../hooks/useDocumentIcons';
import { AreaBoundary, ICON } from "@plainva/ui";
import { deferredPart } from "../lib/deferredParts";
import { loadPart } from "@plainva/ui/partLoad";

// An embedded database loads its viewer with the first one (performance plan L5).
const BaseViewer = deferredPart(() => import('./BaseViewer').then((m) => m.BaseViewer));
const InlineBaseView = deferredPart(() => import('./base/InlineBaseView').then((m) => m.InlineBaseView));
import { QueryBlockView } from '@plainva/ui';
import { createVaultQuerySearcher } from './QueryBlockPlugin';

interface MarkdownReaderProps {
  content: string;
  onOpenPath?: (path: string, newTab: boolean) => void;
  embedDepth?: number;
  /** When true, use the full pane width instead of the centered readable column. */
  fullWidth?: boolean;
  /** Vault path of the rendered file — resolves its relative markdown links. */
  sourcePath?: string;
  /** Path -> document icon; drawn in front of listing links (managed index.md). */
  docIcons?: Map<string, DocIconEntry>;
  /** Show file/folder icons in front of resolved relative links. */
  showLinkIcons?: boolean;
  /**
   * Makes task checkboxes clickable (P3.1): called with the 0-based document
   * order of the toggled checkbox. Absent = read-only rendering (embeds,
   * managed index.md).
   */
  onToggleTask?: (index: number, checked: boolean) => void;
  /**
   * Ticks an `<input type="checkbox">` written as HTML — the only way to put
   * a box in a table cell (finding 2026-09-22). Its own ordinal space: these
   * boxes carry no task metadata and no recurrence. Absent = read-only, which
   * is right for a card or a preview.
   */
  onToggleHtmlBox?: (index: number, checked: boolean) => void;
  /**
   * Open comment anchors of this note, in source offsets (Sammelplan C28):
   * the read view tints, frames and marks them exactly as the editor does.
   * Absent = nothing to draw (embeds, managed index.md).
   */
  anchors?: readonly AnchorHighlight[];
  /** A click on a tint, frame or region opens that comment's card. */
  onActivateAnchor?: (commentId: string) => void;
  /**
   * "Edit query" of a ```tasks block (plan Tasks-Abfragen, T5): the editor
   * switches to writing with the caret on this 1-based line of the note.
   * Absent (embeds, managed index.md): no such button.
   */
  onEditAtLine?: (line: number) => void;
}

/**
 * Vault image in read mode, loaded as a BLOB URL through the adapter (P5.11)
 * — the asset protocol (and its filesystem-wide scope) is disabled. The URL
 * is revoked on unmount/path change.
 */
/** The regions a comment marked on a picture, laid over it (C28). */
const AnchorRegions: React.FC<{ regions: string | undefined; onActivate?: (commentId: string) => void }> = ({ regions, onActivate }) => {
  const list = readAnchorRegions(regions);
  if (list.length === 0) return null;
  return (
    <>
      {list.map((r, i) => (
        <span
          key={i}
          className={r.active ? 'pv-read-anchor-region pv-read-anchor-region--active' : 'pv-read-anchor-region'}
          style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}
          data-comment-id={r.commentId}
          onClick={(e) => { e.stopPropagation(); onActivate?.(r.commentId); }}
        />
      ))}
    </>
  );
};

/**
 * A vault file as a blob URL, through the one embed rule (P3): the literal
 * path, beside the note, the attachment folder, and - last, because it costs a
 * query - the index by basename.
 *
 * Shared by the picture and the sound (plan Journal-Erweiterungen, X3). Never
 * the asset protocol: that needed a filesystem-wide scope and is disabled, and
 * a blob URL cannot show a stale cache after a save.
 */
function useVaultMedia(path: string, fallbacks: string[] | undefined, basename: string | null | undefined) {
  const { vaultAdapter, queryService } = useVault();
  const [url, setUrl] = React.useState<string | null>(null);
  const [loadedPath, setLoadedPath] = React.useState(path);
  const [failed, setFailed] = React.useState(false);
  const fallbackKey = (fallbacks ?? []).join('\n');

  React.useEffect(() => {
    if (!vaultAdapter) return;
    let alive = true;
    let objectUrl: string | null = null;
    setUrl(null);
    setFailed(false);
    void (async () => {
      const candidates = [path, ...(fallbackKey ? fallbackKey.split('\n') : [])];
      // The index answers last: it is the only candidate that costs a query.
      if (basename && queryService) {
        const indexed = await queryService.findByFileName(basename, path).catch(() => null);
        if (indexed && !candidates.includes(indexed)) candidates.push(indexed);
      }
      for (const candidate of candidates) {
        try {
          const blob = await loadImageBlob(vaultAdapter, candidate);
          if (!alive) return;
          objectUrl = URL.createObjectURL(blob);
          setLoadedPath(candidate);
          setUrl(objectUrl);
          return;
        } catch {
          /* try the next candidate */
        }
      }
      if (alive) setFailed(true);
    })();
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [vaultAdapter, queryService, path, fallbackKey, basename]);

  return { url, loadedPath, failed };
}

/** A sound embed in the reading mode: the one file rule, the shared player. */
const VaultAudio: React.FC<{ path: string; notePath?: string; label: string }> = ({ path, notePath, label }) => {
  const candidates = imageCandidates(path, { notePath: notePath ?? '' });
  const { url, failed } = useVaultMedia(candidates[0] ?? path, candidates.slice(1), imageBasename(path));
  if (candidates.length === 0) return <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>{label}</span>;
  return <AudioEmbed url={failed ? null : url ?? undefined} label={label} {...(notePath ? { place: { notePath, target: path } } : {})} />;
};

const VaultImage: React.FC<{
  path: string;
  /** Further vault-relative paths to try when `path` does not load (P3). */
  fallbacks?: string[];
  /** The bare file name for the index lookup — Obsidian's way of naming attachments. */
  basename?: string | null;
  /** Obsidian's `|300`: a display width in CSS pixels. */
  width?: number | null;
  alt: string;
  frameClass?: string;
  regions?: string;
  commentId?: string;
  onActivate?: (commentId: string) => void;
  onOpenPath?: (path: string, newTab: boolean) => void;
  /** The note the picture stands in: with it the menu's "Explain image" also asks that note's rules (plan KI-Harness P4-5). */
  notePath?: string;
}> = ({ path, fallbacks, basename, width, alt, frameClass, regions, commentId, onActivate, onOpenPath, notePath }) => {
  const { vaultAdapter } = useVault();
  const { t } = useTranslation();
  const { url, loadedPath, failed } = useVaultMedia(path, fallbacks, basename);

  if (failed) return <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>{alt || path}</span>;
  if (!url) return <span aria-hidden="true" />;
  const img = (
    <img
      src={url}
      alt={alt}
      className={frameClass}
      onClick={commentId ? () => onActivate?.(commentId) : undefined}
      onContextMenu={(e) => {
        if (!vaultAdapter) return;
        e.preventDefault();
        e.stopPropagation();
        openContextMenu({
          x: e.clientX,
          y: e.clientY,
          selection: "",
          editable: null,
          image: { open: () => onOpenPath?.(loadedPath, false), loadBytes: () => vaultAdapter.readBinaryFile(loadedPath), filename: loadedPath.split(/[/\\]/).pop() ?? "image", mime: imageMimeType(loadedPath), place: { path: loadedPath, ...(notePath ? { notePath } : {}) } },
        });
      }}
      style={{ maxWidth: '100%', borderRadius: 'var(--radius-xs)', ...(width ? { width: `${width}px` } : {}) }}
    />
  );
  return (
    <span className="pv-image-embed">
      <span className="pv-read-anchor-host pv-image-frame">
        {img}
        {frameClass && <AnchorRegions regions={regions} onActivate={onActivate} />}
      </span>
      {onOpenPath && <Button variant="ghost" size="sm" className="pv-image-open" onClick={() => onOpenPath(loadedPath, false)}>{t("contextMenu.openImage")}</Button>}
    </span>
  );
};

export const EmbeddedNote: React.FC<{ target: string; depth: number; onOpenPath?: (path: string, newTab: boolean) => void; hostPath?: string }> = ({ target, depth, onOpenPath, hostPath }) => {
  const { vaultAdapter, queryService, fileTreeVersion } = useVault();
  const { t } = useTranslation();
  const [result, setResult] = React.useState<{ path?: string; anchor?: string | null; content?: string; error?: string; file?: { size: number | null } } | null>(null);
  React.useEffect(() => {
    let alive = true;
    setResult(null);
    if (depth >= 3) { setResult({ error: t("noteEmbed.depth") }); return; }
    if (!vaultAdapter) return;
    void (async () => {
      const resolved = await resolveNoteEmbed(target, hostPath, { resolve: async (name, from) => queryService ? queryService.resolveNotePath(name, from) : null });
      if (!alive) return;
      if (resolved.status !== "found") { setResult({ error: t("noteEmbed." + resolved.status, { target }) }); return; }
      // A file that is no note (a PDF, an archive, a spreadsheet) is a card
      // with "Open", never text read from its bytes (plan Rückmeldungen 05.11., P4).
      if (embedTargetKindOf(resolved.path) !== "note") {
        const info = await vaultAdapter.getFileInfo(resolved.path).catch(() => null);
        if (alive) setResult({ path: resolved.path, file: { size: info ? info.size : null } });
        return;
      }
      if (resolved.path.toLowerCase().endsWith(".base")) { setResult(resolved); return; }
      const text = await vaultAdapter.readTextFile(resolved.path);
      if (!alive) return;
      const fragment = selectNoteFragment(text, resolved.anchor);
      setResult(fragment.status === "found" ? { ...resolved, content: fragment.text } : { ...resolved, error: t("noteEmbed." + fragment.status, { target }) });
    })().catch(() => { if (alive) setResult({ error: t("noteEmbed.unreadable", { target }) }); });
    return () => { alive = false; };
  }, [target, hostPath, depth, vaultAdapter, queryService, fileTreeVersion, t]);
  const open = () => {
    if (!result?.path) return;
    onOpenPath?.(result.path, false);
    if (result.anchor && !result.error) requestAnchorJump(result.path, result.anchor);
  };
  // Still loading: a print of the note around it waits (services/printWhenReady.ts).
  if (!result) return <div className="embedded-note" data-reader-pending="embed">{t("editor.loading")}</div>;
  if (result.file && result.path) return <FileEmbedCard path={result.path} size={result.file.size} onOpen={(p) => onOpenPath?.(p, false)} />;
  const base = result.path?.toLowerCase().endsWith(".base");
  return <div className={base ? "embedded-note embedded-note--base" : "embedded-note"}>
    {result.error ? <p role="status">{result.error}</p> : base && result.path
      // A boundary of its own (review of L5, 2026-11-25): a database that fails to load or draw takes its embed, never the tab.
      ? <AreaBoundary area="embed:base" size="section" resetKey={result.path}><Suspense fallback={<div className="embedded-note" data-reader-pending="embed">{t("editor.loading")}</div>}><BaseViewer activePath={result.path} onOpenPath={onOpenPath} embedded hostPath={hostPath} /></Suspense></AreaBoundary>
      : <MarkdownReader content={result.content ?? ""} onOpenPath={onOpenPath} embedDepth={depth + 1} sourcePath={result.path} />}
    {result.path && <Button variant="ghost" size="sm" onClick={open}>{t("noteEmbed.openSource")}: {target}</Button>}
  </div>;
};

/** A list nested in an item - rendered by our own ul/ol, which still carries its hast node. */
function isNestedList(child: React.ReactNode): boolean {
  if (!React.isValidElement(child)) return false;
  const tag = (child.props as { node?: { tagName?: string } } | null)?.node?.tagName;
  return tag === "ul" || tag === "ol";
}

// Concatenate all text within a hast node (soft breaks come through as "\n").
function hastText(node: any): string {
  if (!node) return "";
  if (node.type === "text") return node.value || "";
  if (Array.isArray(node.children)) return node.children.map(hastText).join("");
  return "";
}

// Remove the leading "[!type] title" header line from the first text node so the
// callout body does not repeat the title shown in the callout header.
function stripCalloutHeader(children: React.ReactNode): React.ReactNode {
  let done = false;
  const walk = (node: React.ReactNode): React.ReactNode => {
    if (done) return node;
    if (typeof node === "string") {
      const replaced = node.replace(/^\s*\[![^\]]+\][+-]?[^\n]*\n?/, "");
      if (replaced !== node) done = true;
      return replaced;
    }
    if (Array.isArray(node)) {
      const out: React.ReactNode[] = [];
      for (let i = 0; i < node.length; i++) {
        const wasDone = done;
        out.push(<React.Fragment key={i}>{walk(node[i])}</React.Fragment>);
        // The header line ends in a line break of its own; with the line gone
        // it would stand as an empty first line of the card (finding 2026-09-19).
        const next = node[i + 1];
        if (!wasDone && done && React.isValidElement(next) && next.type === "br") i++;
      }
      return out;
    }
    if (React.isValidElement(node)) {
      const el = node as React.ReactElement<{ children?: React.ReactNode }>;
      if (el.props && el.props.children != null) {
        return React.cloneElement(el, { ...el.props, children: walk(el.props.children) });
      }
    }
    return node;
  };
  return walk(children);
}

/**
 * Read-mode task-checkbox ordinal, computed at CLICK time from the DOM so it
 * exactly matches the visual order. The previous render-time counter drifted
 * under React.StrictMode's double render — clicking the first box toggled the
 * second. Scoped to the checkbox's OWN reader, so an embedded note's nested
 * `.markdown-reader` checkboxes never shift the outer note's count.
 */
export function taskCheckboxOrdinal(box: HTMLInputElement): number {
  const root = box.closest(".markdown-reader");
  if (!root) return 0;
  let ord = 0;
  for (const el of root.querySelectorAll('input[type="checkbox"]:not([data-html-box])')) {
    if (el === box) return ord;
    if (el.closest(".markdown-reader") === root) ord++;
  }
  return ord;
}

export const MarkdownReader: React.FC<MarkdownReaderProps> = ({ content, onOpenPath, embedDepth = 0, fullWidth = false, sourcePath, docIcons, showLinkIcons = false, onToggleTask, onToggleHtmlBox, anchors, onActivateAnchor, onEditAtLine }) => {
  const { vaultAdapter, queryService, fileTreeVersion } = useVault();
  const { t, i18n } = useTranslation();
  const source = useMemo(() => prepareReaderSource(content, {
    formatDate: (date) => formatRelativeDate(date, new Date(), (i18n.language || "de").slice(0, 2)),
    embedKind: (target) => embedKindOf(parseWikiImageTarget(target).target) ?? "note",
    // A GFM renderer: it reads tables.
    tables: true,
  }), [content, i18n.language]);
  const anchorPlugin = useMemo(() => {
    if (!anchors?.length) return null;
    return rehypeReadAnchors(anchors.map((a) => ({ ...a, from: source.toRendered(a.from), to: source.toRendered(a.to, "end") })));
  }, [anchors, source]);
  const sourcePlugin = useMemo(() => rehypeReaderSource(source, content), [source, content]);
  // A formula over a wiki link is shown as what is written there, the link a link (Fehlerliste 0.9.0, B4).
  const formulasYield = useMemo(() => remarkFormulasYieldToLinks(source), [source]);
  // Right-to-left text (issue 111): each block gets the direction the editor
  // gives its lines - one rule, read from the same source. Runs after the
  // source plugin, whose line addresses it reads.
  const directionPlugin = useMemo(() => rehypeReaderDirection(content), [content]);
  // Unresolved-link styling in read mode (maintainer 2026-07-18): same resolver
  // set as the editor, so a link to a not-yet-created note reads as muted here too.
  const wikiResolver = useWikiResolver();

  // Task checkboxes are matched back to the source by DOCUMENT ORDER; the
  // ordinal is read from the DOM at click time (taskCheckboxOrdinal) rather
  // than from a render-time counter, which drifted under StrictMode.

  // LaTeX math (P3.4): remark-math/rehype-katex/KaTeX CSS load lazily and
  // only when the note actually contains math syntax — the bundle stays out
  // of every math-free session. Until loaded, $…$ renders as plain text for
  // one frame.
  const hasMath = /\$\$[\s\S]+?\$\$|(?<![\\$])\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d)/.test(content);
  const [mathPlugins, setMathPlugins] = React.useState<{ remark: unknown; rehype: unknown } | null>(null);
  // KaTeX could not load: the formulas stay as written, and nothing waits for them any more.
  const [mathFailed, setMathFailed] = React.useState(false);
  React.useEffect(() => {
    if (!hasMath || mathPlugins) return;
    let alive = true;
    void Promise.all([loadReaderMath(), loadPart(() => import("katex/dist/katex.min.css"))])
      .then(([math]) => {
        if (alive) setMathPlugins(math);
      })
      .catch((e) => {
        console.warn("[MarkdownReader] loading KaTeX failed", e);
        if (alive) setMathFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [hasMath, mathPlugins]);

  // A click on a link is the desktop's one opener's (`services/openLink`), as
  // in the editor: a Markdown link (generated index.md listings!) is read from
  // this note's folder first, a folder link prefers the folder's index.md and
  // otherwise reveals the folder in the tree, a wiki link that leads nowhere
  // offers the note. Without interception the webview would navigate and
  // reload the whole vault.
  //
  // Until 2026-10-22 this view resolved a Markdown link itself, from the
  // note's folder alone: `[x](Letter)` and `[x](Letter.md)` for a note in
  // another folder said "not found" here and opened in the editor, and a path
  // that climbed out of the vault was left to the webview as an ordinary anchor.
  const openReaderLink = (text: string, kind: 'wiki' | 'markdown', newTab: boolean) => {
    if (!onOpenPath) return;
    void openLink(
      // `href` is the URL the parser read: angle brackets and a title are off already.
      { text, kind, sourcePath, parsed: kind === 'markdown' },
      // `[[#Heading]]` is a place in THIS note: no reopening, the pane that shows it scrolls.
      { queryService, vaultAdapter, onOpenPath, newTab, t, onSameNoteAnchor: (anchor) => { if (sourcePath) requestAnchorJump(sourcePath, anchor); } },
    );
  };

  /**
   * The tooltip host reads `data-tip` when the pointer or the focus arrives,
   * and React hears both first: the attribute is set right then, and only
   * while the tile shows less than the whole name.
   */
  const offerFullName = (link: HTMLElement) => {
    const name = link.querySelector<HTMLElement>(".pv-index-link-name");
    if (name && name.scrollWidth > name.clientWidth) link.setAttribute("data-tip", name.textContent ?? "");
    else link.removeAttribute("data-tip");
  };

  /** The symbol in front of a Markdown link of a listing: a folder, the note's own icon, or a sheet. */
  const linkIconFor = (href: string): React.ReactNode => {
    if (!showLinkIcons) return null;
    const { target } = markdownLinkTarget(href);
    // Where the link leads by the rule — the file a click opens.
    const answer = wikiResolver && sourcePath != null ? resolveMarkdownLinkIndexed(sourcePath, target, wikiResolver) : null;
    if (target.endsWith('/') || answer?.kind === 'folder') return <Folder size={ICON.ui} style={{ flexShrink: 0, opacity: 0.75 }} aria-hidden="true" />;
    const entry = answer?.kind === 'file' ? docIcons?.get(answer.path) : undefined;
    if (entry && isRenderableDocIcon(entry.icon)) {
      return (
        <span aria-hidden="true" style={{ display: "inline-flex", width: 16, justifyContent: "center", flexShrink: 0 }}>
          <DocIcon icon={entry.icon} color={entry.color} size={ICON.ui} />
        </span>
      );
    }
    return <FileText size={ICON.ui} style={{ flexShrink: 0, opacity: 0.75 }} aria-hidden="true" />;
  };

  // A stretch over the parse budget is read as written (open-items plan 3.133
  // no. 4): the parser gets it as plain text, the first remark plugin gives
  // the values back their characters. Every place stays where it was.
  const bounded = useMemo(() => boundReaderMarkdown(source.text, { original: content, source }), [source, content]);
  const processedContent = bounded.text;

  // The reading view's heading ids are the outline's slugs, looked up by the
  // heading's source line (issue #92): the second "Heading" is `heading-1`
  // here as it is there. By LINE, not by a counter — React may render one
  // heading component more than once, and a counter would drift.
  const headingIdByLine = new Map(parseHeadings(content).map((h) => [h.line, h.slug] as const));
  const headingId = (node: any): string => headingIdByLine.get(node?.properties?.dataSourceLine) ?? slugify(hastText(node));
  return (
    <div
      className="markdown-reader"
      // Not drawn whole yet: the formulas' renderer still loads. A print waits for it (services/printWhenReady.ts).
      data-reader-pending={hasMath && !mathPlugins && !mathFailed ? "math" : undefined}
      // A tag pill (finding 2026-09-19) opens the notes with the tag - the same
      // event the live editor raises, so the shell has one way in.
      onClick={(e) => {
        const tag = (e.target as HTMLElement).closest?.('.pv-tag-pill')?.getAttribute('data-tag');
        if (tag) window.dispatchEvent(new CustomEvent('plainva-open-tag', { detail: { tag } }));
      }}
      style={{ padding: '2rem', maxWidth: fullWidth ? 'none' : '800px', margin: '0 auto', fontSize: 'var(--content-font-size, 16px)', lineHeight: '1.6', color: 'var(--text-main)', fontFamily: 'var(--font-content)' }}>
      <ReactMarkdown
        // A formula over a wiki link gives way to it before anything else reads the tree (Fehlerliste 0.9.0, B4).
        remarkPlugins={[bounded.remarkRestore, ...(mathPlugins ? [formulasYield] : []), ...READER_REMARK_PLUGINS, ...(mathPlugins ? [mathPlugins.remark as never] : [])]}
        rehypePlugins={[sourcePlugin as never, directionPlugin as never, ...(mathPlugins ? [mathPlugins.rehype as never] : []), ...(anchorPlugin ? [anchorPlugin as never] : [])]}
        urlTransform={(url) => url}
        components={{
          // A tinted run of text (C28): the click opens the comment it belongs to.
          mark: ({ node, ...props }) => {
            const id = (node as { properties?: { dataCommentId?: unknown } } | undefined)?.properties?.dataCommentId;
            return <mark {...props} onClick={typeof id === 'string' ? () => onActivateAnchor?.(id) : undefined} />;
          },
          // A proposal standing at its place (K5) opens its card the same way
          // (finding 2026-09-03) - an insertion has no struck passage to click.
          ins: ({ node, ...props }) => {
            const id = (node as { properties?: { dataCommentId?: unknown } } | undefined)?.properties?.dataCommentId;
            return <ins {...props} onClick={typeof id === 'string' ? () => onActivateAnchor?.(id) : undefined} />;
          },
          a: ({ node: _node, href, children, ...props }) => {
            if (href?.startsWith('wiki://')) {
              const target = decodeURIComponent(href.replace('wiki://', ''));
              const unresolved = !isWikiTargetResolved(target, wikiResolver, sourcePath);
              return (
                <a
                  href="#"
                  className={unresolved ? 'pv-wiki-link pv-wiki-link--unresolved' : 'pv-wiki-link'}
                  data-tip={unresolved ? t('editor.unresolvedLinkTip', "Note doesn't exist yet — click to create") : undefined}
                  onClick={(e) => { e.preventDefault(); openReaderLink(target, 'wiki', e.ctrlKey || e.metaKey); }}
                >
                  {children}
                </a>
              );
            }
            if (href?.startsWith('http://') || href?.startsWith('https://')) {
              return (
                <a
                  href={href}
                  onClick={(e) => {
                    e.preventDefault();
                    openUrl(href).catch(console.error);
                  }}
                  className="pv-web-link"
                >
                  {children}
                </a>
              );
            }
            // A fragment alone (issue #92, GitHub style): a place in this note —
            // intercepted, so the WebView never touches its location hash.
            if (href?.startsWith('#')) {
              return (
                <a
                  href="#"
                  onClick={(e) => { e.preventDefault(); if (sourcePath) requestAnchorJump(sourcePath, href); }}
                  className="pv-wiki-link"
                >
                  {children}
                </a>
              );
            }
            // Every other target without a scheme is a link into the vault; a
            // mail or phone address goes to the system through the same opener
            // as in the editor (review 2026-10-22: it was left to the webview).
            if (href != null && href !== '' && (!/^[a-z][a-z0-9+.-]*:/i.test(href) || opensOutside(href))) {
              const icon = opensOutside(href) ? null : linkIconFor(href);
              if (icon) {
                // A tile of the managed index.md (finding 2026-10-19): the name
                // is its own element so a long one ends in "…" inside its tile
                // instead of running into the next; the full name is the tip,
                // offered only when the tile actually cuts it.
                return (
                  <a
                    href="#"
                    className="pv-index-link"
                    onClick={(e) => { e.preventDefault(); openReaderLink(href, 'markdown', e.ctrlKey || e.metaKey); }}
                    onPointerEnter={(e) => offerFullName(e.currentTarget)}
                    onFocus={(e) => offerFullName(e.currentTarget)}
                  >
                    {icon}
                    <span className="pv-index-link-name">{children}</span>
                  </a>
                );
              }
              return (
                <a
                  href="#"
                  onClick={(e) => { e.preventDefault(); openReaderLink(href, 'markdown', e.ctrlKey || e.metaKey); }}
                  className="pv-wiki-link"
                >
                  {children}
                </a>
              );
            }
            return <a href={href} className="pv-web-link" {...props}>{children}</a>;
          },
          img: ({ node, src, alt, ...props }) => {
            // What applyReadAnchors left on the picture (C28), if anything.
            const anchorProps = (node as { properties?: Record<string, unknown> } | undefined)?.properties ?? {};
            const frameClass = Array.isArray(anchorProps.className) ? (anchorProps.className as string[]).join(' ') : typeof anchorProps.className === 'string' ? anchorProps.className : undefined;
            const regions = typeof anchorProps.dataAnchorRegions === 'string' ? anchorProps.dataAnchorRegions : undefined;
            const commentId = typeof anchorProps.dataCommentId === 'string' ? anchorProps.dataCommentId : undefined;
            if (src?.startsWith('wiki-embed://')) {
              const target = decodeURIComponent(src.replace('wiki-embed://', ''));
              return <EmbeddedNote target={target} depth={embedDepth} onOpenPath={onOpenPath} hostPath={sourcePath} />;
            }
            if (src?.startsWith('wiki-audio://')) {
              // Sound was read as TEXT until X3 and appeared as character
              // salad: every embed that was not a picture went down the note
              // path. Same file rule as the picture - literal, beside the
              // note, the attachment folder, the index by basename.
              const embed = parseWikiImageTarget(decodeURIComponent(src.replace('wiki-audio://', '')));
              return <VaultAudio path={embed.target} notePath={sourcePath} label={embed.alt || alt || embed.target} />;
            }
            if (src?.startsWith('wiki-image://')) {
              const inner = decodeURIComponent(src.replace('wiki-image://', ''));
              const embed = parseWikiImageTarget(inner);
              // Embed targets come from note content (possibly synced/foreign):
              // every candidate passes the vault guard — absolute paths and
              // escapes never load. Loading goes through a BLOB URL (P5.11) —
              // the filesystem-wide asset protocol is disabled entirely. The
              // candidates are the one image rule (P3): literal, beside the
              // note, then the index by basename, as Obsidian writes them.
              const candidates = imageCandidates(embed.target, { notePath: sourcePath ?? '' });
              if (candidates.length === 0) {
                return <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>{alt || embed.target}</span>;
              }
              return <VaultImage onOpenPath={onOpenPath} notePath={sourcePath} path={candidates[0]} fallbacks={candidates.slice(1)} basename={imageBasename(embed.target)} width={embed.width} alt={embed.alt || alt || embed.target} frameClass={frameClass} regions={regions} commentId={commentId} onActivate={onActivateAnchor} />;
            }
            if (src && !/^(https?:|data:|blob:)/.test(src)) {
              // Plain markdown image with a FILE-relative path (standard MD:
              // relative to the note). Resolve against the note's folder and
              // load from the vault; escaping/absolute targets never load.
              const baseFolder = sourcePath && sourcePath.includes('/') ? sourcePath.substring(0, sourcePath.lastIndexOf('/')) : '';
              const rel = resolveVaultRelative(baseFolder ? `${baseFolder}/${decodeURIComponent(src)}` : decodeURIComponent(src));
              if (!rel) {
                return <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>{alt || src}</span>;
              }
              return <VaultImage onOpenPath={onOpenPath} notePath={sourcePath} path={rel} alt={alt || rel} frameClass={frameClass} regions={regions} commentId={commentId} onActivate={onActivateAnchor} />;
            }
            return <img src={src} alt={alt} style={{ maxWidth: '100%', borderRadius: "var(--radius-xs)" }} {...props} />;
          },
          h1: ({ node, ...props }) => <h1 id={headingId(node)} style={{ fontSize: '2em', marginTop: '0.67em', marginBottom: '0.4em', color: 'var(--text-main)', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.2em' }} {...props} />,
          h2: ({ node, ...props }) => <h2 id={headingId(node)} style={{ fontSize: '1.5em', marginTop: '0.83em', marginBottom: '0.4em', color: 'var(--text-main)', borderBottom: '1px solid var(--border-color-light)', paddingBottom: '0.2em' }} {...props} />,
          h3: ({ node, ...props }) => <h3 id={headingId(node)} style={{ fontSize: '1.17em', marginTop: '1em', marginBottom: '0.4em', color: 'var(--text-main)' }} {...props} />,
          h4: ({ node, ...props }) => <h4 id={headingId(node)} style={{ fontSize: '1em', marginTop: '1.1em', marginBottom: '0.4em', color: 'var(--text-main)' }} {...props} />,
          h5: ({ node, ...props }) => <h5 id={headingId(node)} style={{ fontSize: '0.9em', marginTop: '1.2em', marginBottom: '0.4em', color: 'var(--text-muted)' }} {...props} />,
          h6: ({ node, ...props }) => <h6 id={headingId(node)} style={{ fontSize: '0.85em', marginTop: '1.2em', marginBottom: '0.4em', color: 'var(--text-muted)' }} {...props} />,
          p: ({ node, ...props }) => {
            const hasEmbed = node?.children.some((child) => child.type === "element" && child.tagName === "img" && String(child.properties.src ?? "").startsWith("wiki-embed://"));
            return hasEmbed ? <div {...props} /> : <p style={{ margin: '0.6em 0', color: 'var(--text-main)' }} {...props} />;
          },
          hr: ({ node: _node, ...props }) => <hr style={{ border: 'none', borderTop: '2px solid var(--border-color)', margin: '1.5em 0' }} {...props} />,
          ul: ({ node: _node, ...props }) => <ul style={{ paddingInlineStart: '1.5em', margin: '0.5em 0' }} {...props} />,
          ol: ({ node: _node, ...props }) => <ol style={{ paddingInlineStart: '1.5em', margin: '0.5em 0' }} {...props} />,
          li: ({ node, className, children, ...props }) => {
            const isTask = className?.includes('task-list-item');
            // A done task reads like one (finding 2026-09-19): muted and struck
            // through, as in the live editor. Only the item's OWN text - a
            // text-decoration cannot be undone further down, so a list nested
            // under a done task stays outside the struck box.
            if (isTask && isDoneTaskItem(node)) {
              const all = React.Children.toArray(children);
              const nested = all.filter(isNestedList);
              return (
                <li className={className} style={{ listStyleType: 'none', marginInlineStart: '-1.2em' }} {...props}>
                  <div className="pv-reader-task-done">{all.filter((child) => !isNestedList(child))}</div>
                  {nested}
                </li>
              );
            }
            // `[/]` in progress: the native "indeterminate" dash. It is a property,
            // not an attribute, so it is set on the box once the item is in the DOM.
            if (isTask && (props as Record<string, unknown>)['data-task-state'] === 'progress') {
              return (
                <li
                  className={className}
                  style={{ listStyleType: 'none', marginInlineStart: '-1.2em' }}
                  {...props}
                  ref={(el: HTMLLIElement | null) => {
                    const box = el?.querySelector<HTMLInputElement>(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]');
                    if (box) box.indeterminate = true;
                  }}
                >
                  {children}
                </li>
              );
            }
            return (
              <li className={className} style={isTask ? { listStyleType: 'none', marginInlineStart: '-1.2em' } : undefined} {...props}>
                {children}
              </li>
            );
          },
          input: ({ node: _node, ...props }) => {
            if (props.type === "checkbox") {
              // A box written as HTML (the only way to put one in a table
              // cell) has its own ordinal space and its own writer; a GFM box
              // keeps the task one, with its dates and its recurrence.
              const htmlBox = (props as { "data-html-box"?: string })["data-html-box"];
              const toggle = htmlBox === undefined ? onToggleTask : onToggleHtmlBox;
              const ordinalOf = (el: HTMLInputElement) => (htmlBox === undefined ? taskCheckboxOrdinal(el) : Number(htmlBox));
              return (
                <input
                  {...props}
                  // remark-gfm renders task checkboxes disabled; with a toggle
                  // handler they become the real thing and write [x] back.
                  disabled={!toggle}
                  onChange={toggle ? (e) => toggle(ordinalOf(e.currentTarget), e.currentTarget.checked) : undefined}
                  style={{ marginInlineEnd: '0.5em', verticalAlign: 'middle', accentColor: 'var(--accent-color)', cursor: toggle ? 'pointer' : undefined }}
                />
              );
            }
            return <input style={{ marginInlineEnd: '0.5em', verticalAlign: 'middle', accentColor: 'var(--accent-color)' }} {...props} />;
          },
          blockquote: ({ node, children, ...props }: any) => {
            // .trim() first: the hast blockquote text starts with a "\n"
            // (whitespace before the inner paragraph), which previously made the
            // first line empty so callouts never rendered in read mode.
            const firstLine = hastText(node).trim().split("\n")[0] || "";
            const parsed = parseCalloutMarker(firstLine);
            if (parsed) {
              const color = calloutColor(parsed.type);
              const colorKey = calloutColorKey(parsed.type);
              // ONE card, the same in both modes (finding 2026-09-19): a fine
              // line in the callout's colour, its tint, no bar. The live
              // editor builds the same silhouette from its lines.
              return (
                <div {...props} className="pv-reader-callout" style={{ border: `1px solid ${calloutLine(colorKey)}`, background: calloutTint(colorKey), borderRadius: "var(--radius-md)", padding: "0.5em 0.8em", margin: "0.8em 0" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "0.4em", fontWeight: 600, color, marginBottom: "0.3em" }}>
                    <svg viewBox="0 0 24 24" width="1.1em" height="1.1em" style={{ flexShrink: 0 }} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: calloutIconPath(parsed.type) }} />
                    {/* The title is note text and isolates itself; the type name that stands in
                        for a missing title is a Latin label and never turns the card (issue 111). */}
                    <span dir={parsed.title ? "auto" : "ltr"} style={parsed.title ? undefined : { textTransform: "capitalize" }}>{parsed.title || parsed.type}</span>
                  </div>
                  <div style={{ color: "var(--text-main)" }}>{stripCalloutHeader(children)}</div>
                </div>
              );
            }
            return <blockquote {...props} style={{ borderInlineStart: '4px solid var(--quote-border)', margin: '0.6em 0', paddingInlineStart: '16px', color: 'var(--text-muted)' }}>{children}</blockquote>;
          },
          // A wide table scrolls inside its own box; the page never scrolls
          // sideways (feedback round 2026-09-01, T2 — same rule as the editor).
          table: ({ node: _node, ...props }) => (
            <div className="pv-reader-table-wrap">
              <table style={{ borderCollapse: 'collapse', width: 'auto' }} {...props} />
            </div>
          ),
          thead: ({ node: _node, ...props }) => <thead style={{ background: 'var(--bg-secondary)' }} {...props} />,
          // A commented cell carries the frame class from applyReadAnchors (C28)
          // and opens its comment on click.
          th: ({ node, ...props }) => { const id = (node as { properties?: { dataCommentId?: unknown } } | undefined)?.properties?.dataCommentId; return <th style={{ border: '1px solid var(--border-color)', padding: 'var(--pad-cell)', minWidth: '90px', lineHeight: 1.6, textAlign: 'start', verticalAlign: 'top', color: 'var(--text-main)' }} onClick={typeof id === 'string' ? () => onActivateAnchor?.(id) : undefined} {...props} />; },
          td: ({ node, ...props }) => { const id = (node as { properties?: { dataCommentId?: unknown } } | undefined)?.properties?.dataCommentId; return <td style={{ border: '1px solid var(--border-color)', padding: 'var(--pad-cell)', minWidth: '90px', lineHeight: 1.6, verticalAlign: 'top', color: 'var(--text-main)' }} onClick={typeof id === 'string' ? () => onActivateAnchor?.(id) : undefined} {...props} />; },
          code: ({ node, className, children, ...props }) => {
            const text = Array.isArray(children) ? children.join("") : String(children ?? "");
            const isBlock = !!className || text.includes("\n");
            if (isBlock) {
              const lang = className?.match(/language-([\w-]+)/)?.[1];
              // ```mermaid renders as a diagram (P3.5); the mermaid bundle
              // loads lazily inside the component.
              if (lang === "mermaid") {
                return <MermaidDiagram code={text.replace(/\n$/, "")} />;
              }
              // A query of the Tasks plugin draws its tasks (plan Tasks-Abfragen,
              // T5) — in an embedded note only to look at.
              if (lang === "tasks") {
                const fenceLine = Number((node as { properties?: { dataSourceLine?: unknown } } | undefined)?.properties?.dataSourceLine) || 0;
                return (
                  <TasksQueryView
                    source={text.replace(/\n$/, "")}
                    notePath={sourcePath ?? ""}
                    readOnly={embedDepth > 0}
                    onOpenPath={onOpenPath}
                    onEditQuery={onEditAtLine && fenceLine > 0 && embedDepth === 0 ? (line) => onEditAtLine(fenceLine + (line ?? 1)) : undefined}
                  />
                );
              }
              if (lang === "query" || lang === "tag-page") {
                const fenceLine = Number((node as { properties?: { dataSourceLine?: unknown } } | undefined)?.properties?.dataSourceLine) || 0;
                return (
                  <AreaBoundary area="block:query" size="section" resetKey={`${sourcePath ?? ""}:${fenceLine}`}>
                    <QueryBlockView
                      source={text.replace(/\n$/, "")}
                      lang={lang}
                      searcher={createVaultQuerySearcher(queryService)}
                      readFile={vaultAdapter ? (p) => vaultAdapter.readTextFile(p) : undefined}
                      refreshKey={fileTreeVersion}
                      onOpenPath={onOpenPath}
                      onEditQuery={onEditAtLine && fenceLine > 0 && embedDepth === 0 ? (line) => onEditAtLine(fenceLine + (line ?? 1)) : undefined}
                    />
                  </AreaBoundary>
                );
              }
              if (lang === "base") {
                const fenceLine = Number((node as { properties?: { dataSourceLine?: unknown } } | undefined)?.properties?.dataSourceLine) || 0;
                return (
                  <AreaBoundary area="block:inlineBase" size="section" resetKey={`${sourcePath ?? ""}:${fenceLine}`}>
                    <Suspense fallback={<div className="pv-inline-base-status">{t("editor.loading")}</div>}>
                      <InlineBaseView
                        source={text.replace(/\n$/, "")}
                        hostPath={sourcePath}
                        onOpenPath={onOpenPath}
                        onEditQuery={onEditAtLine && fenceLine > 0 && embedDepth === 0 ? (line) => onEditAtLine(fenceLine + (line ?? 1)) : undefined}
                      />
                    </Suspense>
                  </AreaBoundary>
                );
              }
              return <CodeBlock code={text.replace(/\n$/, "")} lang={lang} />;
            }
            return <code style={{
              background: 'var(--code-bg)',
              padding: '2px 4px',
              borderRadius: "var(--radius-xs)",
              fontFamily: 'monospace',
              fontSize: '0.9em',
              color: 'var(--text-main)',
            }} {...props}>{children}</code>;
          },
          // The CodeBlock component renders its own <pre>; unwrap react-markdown's.
          pre: ({ node, children }) => <div data-source-from={node?.properties.dataSourceFrom} data-source-to={node?.properties.dataSourceTo} data-source-line={node?.properties.dataSourceLine}>{children}</div>,
        }}
      >
        {processedContent}
      </ReactMarkdown>
    </div>
  );
};
