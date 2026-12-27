import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import type { i18n as I18nInstance } from "i18next";
import { AreaBoundary, type TasksQueryHost } from "@plainva/ui";
import { VaultContext } from "../contexts/VaultContext";
import { InlineBaseView } from "./base/InlineBaseView";

export interface InlineBaseHostProps {
  i18n: I18nInstance;
  vaultContext: unknown;
  notePath: string;
  onOpenPath?: (path: string, newTab: boolean) => void;
}

export interface DesktopInlineBaseHost extends TasksQueryHost {
  update(props: InlineBaseHostProps): void;
}

export function createInlineBaseHost(): DesktopInlineBaseHost {
  let props: InlineBaseHostProps | null = null;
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
        root.render(
          <I18nextProvider i18n={props.i18n}>
            <AreaBoundary area="block:inlineBase" size="section">
              <VaultContext.Provider value={props.vaultContext as never}>
                <InlineBaseView
                  source={context.source}
                  hostPath={props.notePath}
                  onOpenPath={props.onOpenPath}
                  onEditQuery={context.editQuery}
                  changeNote={context.changeNote}
                />
              </VaultContext.Provider>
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
