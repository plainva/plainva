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
        const searcher: QueryBlockSearchPort | null = qs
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
        root.render(
          <AreaBoundary area="block:query" size="section">
            <QueryBlockView
              source={context.source}
              lang={(context as { lang?: "query" | "tag-page" }).lang ?? "query"}
              searcher={searcher}
              readFile={(p) => props!.vault.adapter.readTextFile(p)}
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
