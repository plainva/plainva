import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import type { EditorState, Extension } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { fenceOpenerFor, findFencedBlocks, findFencedBlocksIn, type FencedBlock } from "./fencedBlocks";
import { blockDecorationsFromScratch, incrementalBlockField, nodeScopedDiscovery, selectionTouches, type BlockEntry, type BlockFieldConfig, type BlockKind } from "./incrementalBlocks";
import { changeEditorNote, type TasksQueryHost } from "./tasksQueryLive";

/**
 * The ```base inline database block in the live editor: when the caret is
 * outside the block, the YAML lines give way to the rendered database view;
 * when the caret enters it, the raw YAML is shown for editing.
 */

type HeightObserverHost = HTMLElement & { __pvHeightObs?: ResizeObserver; __pvUnmount?: () => void };

const BASE_HEIGHT_CACHE = new Map<string, number>();

class InlineBaseWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly quoteClass: string,
    readonly host: () => TasksQueryHost | null | undefined,
  ) {
    super();
  }

  get estimatedHeight(): number {
    return BASE_HEIGHT_CACHE.get(this.source) ?? -1;
  }

  eq(other: InlineBaseWidget) {
    return this.source === other.source && this.quoteClass === other.quoteClass;
  }

  toDOM(view: EditorView) {
    const el = document.createElement("div") as HeightObserverHost;
    el.className = this.quoteClass ? `pv-inline-base-live ${this.quoteClass}` : "pv-inline-base-live";
    el.dataset.testid = "inline-base-live";
    const hKey = this.source;
    if (typeof ResizeObserver !== "undefined") {
      let lastHeight = -1;
      const ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        const nextHeight = entry ? Math.round(entry.contentRect.height) : Math.round(el.getBoundingClientRect().height);
        if (nextHeight === lastHeight) return;
        lastHeight = nextHeight;
        if (nextHeight > 0) BASE_HEIGHT_CACHE.set(hKey, nextHeight);
        view.requestMeasure();
      });
      ro.observe(el);
      el.__pvHeightObs = ro;
    }
    const host = this.host();
    if (host) {
      const positionOf = (line: number | null): number => {
        const doc = view.state.doc;
        const first = doc.lineAt(Math.min(view.posAtDOM(el), doc.length)).number;
        return doc.line(Math.min(doc.lines, first + Math.max(1, line ?? 1))).to;
      };
      el.__pvUnmount = host.render(el, {
        source: this.source,
        view,
        positionOf,
        editQuery: (line) => {
          view.dispatch({ selection: { anchor: positionOf(line) }, scrollIntoView: true });
          view.focus();
        },
        changeNote: (change) => changeEditorNote(view, change),
      });
    }
    return el;
  }

  ignoreEvent() {
    return true;
  }

  destroy(dom: HTMLElement) {
    const host = dom as HeightObserverHost;
    host.__pvHeightObs?.disconnect();
    host.__pvHeightObs = undefined;
    const unmount = host.__pvUnmount;
    host.__pvUnmount = undefined;
    unmount?.();
  }
}

const BASE_OPEN = fenceOpenerFor("base");

interface BaseInfo {
  readonly source: string;
  readonly quoteClass: string;
}

interface BaseContext {
  readonly editable: boolean;
  readonly hasHost: boolean;
}

const baseEntry = (block: FencedBlock): BlockEntry<BaseInfo> => ({
  from: block.from,
  to: block.to,
  info: { source: block.code, quoteClass: block.quoteClass },
});

function inlineBaseConfig(host: () => TasksQueryHost | null | undefined): BlockFieldConfig<BaseContext> {
  const kind: BlockKind<BaseInfo, BaseContext> = {
    ...nodeScopedDiscovery<BaseInfo>(
      (state) => findFencedBlocks(state, BASE_OPEN).map(baseEntry),
      (state, top, out) => {
        const found: FencedBlock[] = [];
        findFencedBlocksIn(state, BASE_OPEN, top, found);
        for (const block of found) out.push(baseEntry(block));
      },
    ),
    decorate(state, ctx, block) {
      if (ctx.editable && selectionTouches(state.selection, block.from, block.to)) return null;
      return Decoration.replace({ widget: new InlineBaseWidget(block.info.source, block.info.quoteClass, host), block: true });
    },
  };
  return {
    label: "inlineBaseLive",
    kinds: [kind],
    context: (state) => ({ editable: state.facet(EditorView.editable), hasHost: !!host() }),
    sameContext: (a, b) => a.editable === b.editable && a.hasHost === b.hasHost,
    enabled: (ctx) => ctx.hasHost,
    triggers: (tr) =>
      tr.docChanged ||
      !!tr.selection ||
      tr.startState.facet(EditorView.editable) !== tr.state.facet(EditorView.editable) ||
      syntaxTree(tr.startState) !== syntaxTree(tr.state),
  };
}

export function inlineBaseDecorationsFromScratch(state: EditorState, host: () => TasksQueryHost | null | undefined): DecorationSet {
  return blockDecorationsFromScratch(inlineBaseConfig(host), state);
}

export function inlineBaseBlockField(host: () => TasksQueryHost | null | undefined): Extension {
  return incrementalBlockField(inlineBaseConfig(host));
}
