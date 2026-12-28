import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import type { i18n as I18nInstance } from "i18next";
import { AreaBoundary, QueryBlockView, type QueryBlockSearchPort, type TasksQueryHost } from "@plainva/ui";
import { VaultQueryService } from "@plainva/core";

function cleanSnippet(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return raw.split(VaultQueryService.SNIPPET_MARK_START).join("").split(VaultQueryService.SNIPPET_MARK_END).join("");
}

const searcherCache = new WeakMap<VaultQueryService, QueryBlockSearchPort>();

export function createVaultQuerySearcher(queryService: VaultQueryService | null | undefined): QueryBlockSearchPort | null {
  if (!queryService) return null;
  const existing = searcherCache.get(queryService);
  if (existing) return existing;
  const created: QueryBlockSearchPort = {
    async search(query, limit = 200) {
      const results = await queryService.searchFullText(query, limit);
      return results.map((r) => ({
        path: r.path,
        title: r.title,
        snippet: cleanSnippet(r.snippet),
        line: r.occurrence?.line ?? null,
      }));
    },
  };
  searcherCache.set(queryService, created);
  return created;
}

export interface QueryBlockHostProps {
  i18n: I18nInstance;
  queryService: VaultQueryService | null | undefined;
  readFile?: (path: string) => Promise<string>;
  refreshKey: number;
  onOpenPath?: (path: string, newTab: boolean) => void;
}

export interface DesktopQueryBlockHost extends TasksQueryHost {
  update(props: QueryBlockHostProps): void;
}

export function createQueryBlockHost(): DesktopQueryBlockHost {
  let props: QueryBlockHostProps | null = null;
  const mounted = new Set<() => void>();
  return {
    update(next) {
      props = next;
      for (const draw of mounted) draw();
    },
    render(container, context) {
      const root = createRoot(container);
      const draw = () => {
        if (!props) return;
        const searcher = createVaultQuerySearcher(props.queryService);
        root.render(
          <I18nextProvider i18n={props.i18n}>
            <AreaBoundary area="block:query" size="section">
              <QueryBlockView
                source={context.source}
                lang={(context as { lang?: "query" | "tag-page" }).lang ?? "query"}
                searcher={searcher}
                readFile={props.readFile}
                refreshKey={props.refreshKey}
                onOpenPath={props.onOpenPath}
                onEditQuery={context.editQuery}
              />
            </AreaBoundary>
          </I18nextProvider>,
        );
      };
      mounted.add(draw);
      draw();
      return () => {
        mounted.delete(draw);
        queueMicrotask(() => root.unmount());
      };
    },
  };
}
