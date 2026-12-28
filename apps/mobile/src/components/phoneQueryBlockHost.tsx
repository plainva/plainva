import { createRoot } from "react-dom/client";
import { AreaBoundary, QueryBlockView, type QueryBlockSearchPort, type TasksQueryHost } from "@plainva/ui";
import { VaultQueryService } from "@plainva/core";
import type { MobileVault } from "../services/vaultService";

function cleanSnippet(raw: string | null | undefined): string | null {
  if (!raw) return null;
  return raw.split(VaultQueryService.SNIPPET_MARK_START).join("").split(VaultQueryService.SNIPPET_MARK_END).join("");
}

export interface PhoneQueryBlockHostProps {
  vault: MobileVault;
  onOpenNote: (path: string) => void;
  onEditAt?: (range: { from: number; to: number }) => void;
}

export interface PhoneQueryBlockHost extends TasksQueryHost {
  update(props: PhoneQueryBlockHostProps): void;
}

export function createPhoneQueryBlockHost(): PhoneQueryBlockHost {
  let props: PhoneQueryBlockHostProps | null = null;
  let cachedQs: MobileVault["queryService"] | null = null;
  let cachedSearcher: QueryBlockSearchPort | null = null;
  let cachedAdapter: MobileVault["adapter"] | null = null;
  let cachedReadFile: ((path: string) => Promise<string>) | undefined;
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
        const qs = props.vault.queryService;
        if (qs !== cachedQs) {
          cachedQs = qs;
          cachedSearcher = qs
            ? {
                async search(query, limit = 200) {
                  const results = await qs.searchFullText(query, limit);
                  return results.map((r) => ({
                    path: r.path,
                    title: r.title,
                    snippet: cleanSnippet(r.snippet),
                    line: r.occurrence?.line ?? null,
                  }));
                },
              }
            : null;
        }
        const adapter = props.vault.adapter;
        if (adapter !== cachedAdapter) {
          cachedAdapter = adapter;
          cachedReadFile = (p) => adapter.readTextFile(p);
        }
        root.render(
          <AreaBoundary area="block:query" size="section">
            <QueryBlockView
              source={context.source}
              lang={(context as { lang?: "query" | "tag-page" }).lang ?? "query"}
              searcher={cachedSearcher}
              readFile={cachedReadFile}
              onOpenPath={(p) => props?.onOpenNote(p)}
              onEditQuery={
                props.onEditAt
                  ? (line) => {
                      const pos = context.positionOf(line);
                      props?.onEditAt?.({ from: pos, to: pos });
                    }
                  : undefined
              }
            />
          </AreaBoundary>,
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
