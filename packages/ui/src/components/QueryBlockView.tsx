import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, FileText, RefreshCw, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ICON } from "../lib/iconSizes";
import { setPendingSearchJump } from "../lib/searchJump";
import { backlinkSections, type BacklinkSection } from "../lib/backlinks";
import { BacklinkSectionBody } from "./BacklinkSectionBody";
import { Button } from "./ui/Button";

export interface QueryBlockHit {
  path: string;
  title?: string | null;
  snippet?: string | null;
  line?: number | null;
}

export interface QueryBlockSearchPort {
  search(query: string, limit?: number): Promise<QueryBlockHit[]>;
}

/**
 * Normalizes Obsidian-style embedded `query` blocks so:
 * - scope prefixes like `block:`, `line:`, `section:` don't become literal FTS words
 * - bare `#tag` / `-#tag` tokens (including wildcards like `#PD_Level6/*`)
 *   query the exact tag index (`tag:#...`) instead of falling through to FTS token splitting.
 */
export function normalizeQueryBlockSource(source: string): string {
  const joined = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .join(" ");
  if (!joined) return "";
  // Strip Obsidian scope prefixes (block:, line:, section:) outside quotes.
  const unscoped = joined.replace(
    /("[^"]*")|(^|\s)(?:block|line|section):\s*/giu,
    (full, quoted: string | undefined, lead: string) => {
      if (quoted) return full;
      return lead;
    },
  );
  // Rewrite bare #tag and -#tag (including trailing wildcard *) outside quotes.
  return unscoped
    .replace(
      /("[^"]*")|(^|\s)(-?)#([\p{L}\p{N}_/*-]+)/gu,
      (full, quoted: string | undefined, lead: string, neg: string, tag: string) => {
        if (quoted) return full;
        return `${lead}${neg}tag:#${tag}`;
      },
    )
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parses an Obsidian `tag-page` block (e.g. `tags: #PD_Level6/2026-kw28` or
 * `tags: #PD_Level6/*` or a YAML list under `tags:`) into a query string that
 * `searchFullText` understands.
 */
export function normalizeTagPageBlockSource(source: string): string {
  const lines = source.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const terms: string[] = [];
  let inTagsList = false;
  for (const line of lines) {
    const kv = /^tags:[ \t]*(\S.*)?$/i.exec(line);
    if (kv) {
      inTagsList = true;
      const rest = (kv[1] ?? "").trim();
      if (rest) {
        const cleaned = rest.replace(/^\[|\]$/g, "");
        for (const part of cleaned.split(/[,\s]+/).filter(Boolean)) {
          terms.push(part.startsWith("#") ? `tag:${part}` : `tag:#${part}`);
        }
        inTagsList = false;
      }
      continue;
    }
    if (inTagsList) {
      const item = /^-[ \t]*(\S.*)$/.exec(line);
      if (item) {
        const val = item[1].trim().replace(/^["']|["']$/g, "");
        if (val) terms.push(val.startsWith("#") ? `tag:${val}` : `tag:#${val}`);
        continue;
      }
      inTagsList = false;
    }
    // Ignore non-tag display settings (`sort:`, `show:`, `filter:`, etc.)
    if (/^[a-zA-Z_-]+:\s*/.test(line)) continue;
    if (line.startsWith("#") || line.startsWith("-#")) {
      terms.push(normalizeQueryBlockSource(line));
    }
  }
  return terms.filter(Boolean).join(" ");
}

/**
 * Finds 1-based line numbers in `content` that match any positive `tag:` filter
 * (exact, nested, or trailing `/*` / `*` wildcard) or positive search term from
 * the normalized query, so `backlinkSections()` can render rich block previews
 * identical to the Backlinks panel.
 */
function findMatchingLines(
  content: string,
  normalizedQuery: string,
): { lines: number[]; highlight?: string } {
  const positiveTags: string[] = [];
  const plainTerms: string[] = [];
  const tokRe = /(-)?(path:|tag:)?(?:"([^"]*)"|([^\s"]+))/gi;
  for (const m of normalizedQuery.matchAll(tokRe)) {
    if (m[1] === "-") continue;
    const op = m[2]?.toLowerCase();
    const raw = (m[3] ?? m[4] ?? "").trim();
    if (!raw) continue;
    if (op === "tag:") {
      const tag = raw.replace(/^#+/, "");
      if (tag) positiveTags.push(tag);
    } else if (!op && /[\p{L}\p{N}]/u.test(raw)) {
      plainTerms.push(raw);
    }
  }
  const tagMatchesLine = (line: string, spec: string): boolean => {
    const lowerLine = line.toLowerCase();
    const lowerSpec = spec.toLowerCase();
    if (lowerSpec.endsWith("/*")) {
      const prefix = lowerSpec.slice(0, -2);
      return lowerLine.includes(`#${prefix}/`) || lowerLine.includes(`${prefix}/`);
    }
    if (lowerSpec.endsWith("*")) {
      const prefix = lowerSpec.slice(0, -1);
      return lowerLine.includes(`#${prefix}`) || lowerLine.includes(prefix);
    }
    const escaped = lowerSpec.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?:#|\\b)${escaped}(?:/|\\b)`, "i").test(line);
  };
  const lines: number[] = [];
  const allLines = content.split(/\r?\n/);
  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    const hitTag = positiveTags.some((t) => tagMatchesLine(line, t));
    const hitTerm = plainTerms.some((term) => line.toLowerCase().includes(term.toLowerCase()));
    if (hitTag || hitTerm) lines.push(i + 1);
  }
  // Prefer highlighting a plain search term; otherwise highlight the tag prefix/name.
  const firstTag = positiveTags[0];
  const highlight = plainTerms[0] ?? (firstTag ? `#${firstTag.replace(/\/?\*$/, "")}` : undefined);
  return { lines, highlight };
}

interface GroupedQueryHit {
  path: string;
  title: string;
  items: QueryBlockHit[];
}

export interface QueryBlockViewProps {
  source: string;
  /** Optional block language (`"query"` or `"tag-page"`). Defaults to `"query"`. */
  lang?: "query" | "tag-page";
  searcher: QueryBlockSearchPort | null;
  /** Optional file reader enabling Backlink-style rendered section previews. */
  readFile?: (path: string) => Promise<string>;
  refreshKey?: number;
  onOpenPath?: (path: string, newTab: boolean) => void;
  onEditQuery?: (line: number | null) => void;
}

const PAGE_SIZE = 20;

interface CachedQueryState {
  hits: QueryBlockHit[];
  sections: Map<string, { items: BacklinkSection[]; highlight?: string }>;
  refreshKey: number;
}

const QUERY_CACHE = new Map<string, CachedQueryState>();
const MAX_CACHE_ENTRIES = 60;

function writeQueryCache(key: string, value: CachedQueryState) {
  if (QUERY_CACHE.has(key)) QUERY_CACHE.delete(key);
  QUERY_CACHE.set(key, value);
  if (QUERY_CACHE.size > MAX_CACHE_ENTRIES) {
    const oldest = QUERY_CACHE.keys().next().value;
    if (oldest !== undefined) QUERY_CACHE.delete(oldest);
  }
}

export const QueryBlockView: React.FC<QueryBlockViewProps> = ({
  source,
  lang = "query",
  searcher,
  readFile,
  refreshKey = 0,
  onOpenPath,
  onEditQuery,
}) => {
  const { t } = useTranslation();
  const normalized = useMemo(
    () => (lang === "tag-page" ? normalizeTagPageBlockSource(source) : normalizeQueryBlockSource(source)),
    [source, lang],
  );
  const cacheKey = `${lang}:${normalized}`;
  const cached = normalized ? QUERY_CACHE.get(cacheKey) : undefined;
  const displayQuery = useMemo(
    () => source.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(" "),
    [source],
  );
  const [hits, setHits] = useState<QueryBlockHit[]>(() => cached?.hits ?? []);
  const [sections, setSections] = useState<Map<string, { items: BacklinkSection[]; highlight?: string }>>(
    () => cached?.sections ?? new Map(),
  );
  const [loading, setLoading] = useState(() => !cached);
  const [error, setError] = useState<string | null>(null);
  const [localTick, setLocalTick] = useState(0);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const hasSearcher = Boolean(searcher);
  const hasReadFile = Boolean(readFile);
  const searcherRef = useRef(searcher);
  const readFileRef = useRef(readFile);
  const searchSeqRef = useRef(0);
  const hasLoadedRef = useRef(Boolean(cached));
  const sectionsRef = useRef(sections);
  useEffect(() => {
    searcherRef.current = searcher;
    readFileRef.current = readFile;
    sectionsRef.current = sections;
  });
  const lastFetchedRefreshRef = useRef<string | null>(
    cached && cached.refreshKey === refreshKey ? `${cacheKey}@${refreshKey}` : null,
  );

  const runSearch = useCallback(async (force = false) => {
    const seq = ++searchSeqRef.current;
    const activeSearcher = searcherRef.current;
    if (!normalized) {
      setHits([]);
      setError(null);
      setLoading(false);
      hasLoadedRef.current = true;
      return;
    }
    if (!activeSearcher) {
      setHits([]);
      setLoading(false);
      return;
    }
    const fetchToken = `${cacheKey}@${refreshKey}`;
    if (!force && lastFetchedRefreshRef.current === fetchToken && hasLoadedRef.current) {
      return;
    }
    // Only collapse to the loading status before the first result arrives;
    // refreshes keep existing hits mounted to prevent height jitter/flicker.
    if (!hasLoadedRef.current) setLoading(true);
    setError(null);
    try {
      const result = await activeSearcher.search(normalized, 200);
      if (seq !== searchSeqRef.current) return;
      hasLoadedRef.current = true;
      lastFetchedRefreshRef.current = fetchToken;
      setHits(result);
      writeQueryCache(cacheKey, {
        hits: result,
        sections: sectionsRef.current,
        refreshKey,
      });
    } catch (e) {
      if (seq !== searchSeqRef.current) return;
      setHits([]);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (seq === searchSeqRef.current) setLoading(false);
    }
  }, [normalized, cacheKey, refreshKey, hasSearcher]);

  useEffect(() => {
    void runSearch(localTick > 0);
  }, [runSearch, localTick]);

  const grouped = useMemo<GroupedQueryHit[]>(() => {
    const map = new Map<string, GroupedQueryHit>();
    for (const hit of hits) {
      let g = map.get(hit.path);
      if (!g) {
        const fallback = hit.path.split(/[/\\]/).pop()?.replace(/\.md$/i, "") ?? hit.path;
        g = { path: hit.path, title: hit.title?.trim() || fallback, items: [] };
        map.set(hit.path, g);
      }
      g.items.push(hit);
    }
    return [...map.values()];
  }, [hits]);

  const visible = grouped.slice(0, visibleCount);

  useEffect(() => {
    let active = true;
    const reader = readFileRef.current;
    if (!hasReadFile || !reader || !normalized || visible.length === 0) {
      setSections((prev) => (prev.size === 0 ? prev : new Map()));
      return;
    }
    void (async () => {
      const next = new Map<string, { items: BacklinkSection[]; highlight?: string }>();
      const BATCH = 6;
      for (let i = 0; i < visible.length; i += BATCH) {
        if (!active) return;
        const slice = visible.slice(i, i + BATCH);
        await Promise.all(
          slice.map(async (g) => {
            try {
              const content = await reader(g.path);
              const { lines, highlight } = findMatchingLines(content, normalized);
              const fallbackLines = g.items
                .map((it) => it.line)
                .filter((n): n is number => typeof n === "number" && n > 0);
              const targetLines = lines.length > 0 ? lines : fallbackLines;
              if (targetLines.length > 0) {
                const secs = backlinkSections(content, targetLines);
                if (secs.length > 0) next.set(g.path, { items: secs, highlight });
              }
            } catch {
              /* keep the file header row when reading fails */
            }
          }),
        );
      }
      if (active) {
        setSections(next);
        const existing = QUERY_CACHE.get(cacheKey);
        if (existing) {
          writeQueryCache(cacheKey, { ...existing, sections: next, refreshKey });
        }
      }
    })();
    return () => { active = false; };
  }, [hasReadFile, normalized, cacheKey, hits, visibleCount, refreshKey, localTick]);

  return (
    <div className="pv-query-block" data-testid="query-block">
      <div className="pv-query-block-head">
        <Search size={ICON.meta} aria-hidden="true" className="pv-query-block-icon" />
        <div
          role="button"
          tabIndex={0}
          className="pv-query-block-title"
          onClick={() => onEditQuery?.(1)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onEditQuery?.(1);
            }
          }}
        >
          {displayQuery || t("search.placeholder", { defaultValue: "Abfrage" })}
        </div>
        <span className="pv-query-block-count">{grouped.length}</span>
        <Button
          variant="ghost"
          size="sm"
          icon={<RefreshCw size={ICON.meta} />}
          aria-label={t("common.refresh", { defaultValue: "Aktualisieren" })}
          onClick={() => setLocalTick((n) => n + 1)}
        />
      </div>
      {error ? (
        <div className="pv-query-block-status" role="status">{error}</div>
      ) : loading ? (
        <div className="pv-query-block-status">{t("editor.loading")}</div>
      ) : !normalized ? (
        <div className="pv-query-block-status">{t("search.placeholder", { defaultValue: "Keine Abfrage angegeben." })}</div>
      ) : grouped.length === 0 ? (
        <div className="pv-query-block-status">{t("search.noResults", { defaultValue: "Keine Ergebnisse gefunden." })}</div>
      ) : (
        <div className="pv-query-block-results">
          {visible.map((g) => {
            const secEntry = sections.get(g.path);
            const hasSections = Boolean(secEntry && secEntry.items.length > 0);
            const hasSnippets = g.items.some((it) => it.snippet && it.snippet.trim().length > 0);
            const hasBody = hasSections || hasSnippets;
            const isOpen = !collapsed[g.path];
            return (
              <div key={g.path} className="pv-query-block-group">
                <div className="pv-query-block-row pv-rowhover">
                  {hasBody ? (
                    <div
                      role="button"
                      tabIndex={0}
                      className="pv-query-block-toggle"
                      aria-expanded={isOpen}
                      aria-label={g.title}
                      onClick={() => setCollapsed((prev) => ({ ...prev, [g.path]: !prev[g.path] }))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setCollapsed((prev) => ({ ...prev, [g.path]: !prev[g.path] }));
                        }
                      }}
                    >
                      {isOpen ? <ChevronDown size={ICON.meta} /> : <ChevronRight size={ICON.meta} />}
                    </div>
                  ) : (
                    <FileText size={ICON.meta} className="pv-query-block-fileicon" aria-hidden="true" />
                  )}
                  <div
                    role="button"
                    tabIndex={0}
                    className="pv-query-block-link"
                    onClick={(e) => onOpenPath?.(g.path, e.ctrlKey || e.metaKey)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onOpenPath?.(g.path, e.ctrlKey || e.metaKey);
                      }
                    }}
                  >
                    <span className="pv-query-block-name">{g.title}</span>
                    <span className="pv-query-block-path">{g.path}</span>
                  </div>
                </div>
                {hasSections && isOpen ? (
                  <div className="pv-query-block-sections">
                    {secEntry!.items.map((sec) => {
                      const chain = sec.headings.join(" › ");
                      return (
                        <div
                          key={`${g.path}:s${sec.line}`}
                          role="button"
                          tabIndex={0}
                          className="pv-bl-section pv-backlink-place"
                          data-testid="query-block-section"
                          onClick={(e) => {
                            setPendingSearchJump({ path: g.path, line: sec.line, term: secEntry?.highlight ?? displayQuery });
                            onOpenPath?.(g.path, e.ctrlKey || e.metaKey);
                            window.dispatchEvent(new CustomEvent("plainva-search-jump", { detail: { path: g.path } }));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              setPendingSearchJump({ path: g.path, line: sec.line, term: secEntry?.highlight ?? displayQuery });
                              onOpenPath?.(g.path, e.ctrlKey || e.metaKey);
                              window.dispatchEvent(new CustomEvent("plainva-search-jump", { detail: { path: g.path } }));
                            }
                          }}
                        >
                          {chain && <div className="pv-bl-section-chain">{chain}</div>}
                          <BacklinkSectionBody markdown={sec.markdown} truncated={sec.truncated} highlight={secEntry?.highlight} />
                        </div>
                      );
                    })}
                  </div>
                ) : hasSnippets && isOpen ? (
                  <div className="pv-query-block-snippets">
                    {g.items.map((it, idx) =>
                      it.snippet ? (
                        <div
                          key={`${g.path}:${it.line ?? idx}`}
                          role="button"
                          tabIndex={0}
                          className="pv-query-block-snippet pv-rowhover"
                          onClick={(e) => {
                            if (typeof it.line === "number" && it.line > 0) {
                              setPendingSearchJump({ path: g.path, line: it.line, term: displayQuery });
                            }
                            onOpenPath?.(g.path, e.ctrlKey || e.metaKey);
                            window.dispatchEvent(new CustomEvent("plainva-search-jump", { detail: { path: g.path } }));
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              if (typeof it.line === "number" && it.line > 0) {
                                setPendingSearchJump({ path: g.path, line: it.line, term: displayQuery });
                              }
                              onOpenPath?.(g.path, e.ctrlKey || e.metaKey);
                              window.dispatchEvent(new CustomEvent("plainva-search-jump", { detail: { path: g.path } }));
                            }
                          }}
                        >
                          {it.snippet}
                        </div>
                      ) : null,
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
          {grouped.length > visibleCount && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
            >
              {t("common.loadMore", { defaultValue: "Weitere laden" })} ({grouped.length - visibleCount})
            </Button>
          )}
        </div>
      )}
    </div>
  );
};
