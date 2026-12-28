import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import type { EditorState, Extension } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { fenceOpenerFor, findFencedBlocks, findFencedBlocksIn, type FencedBlock } from "./fencedBlocks";
import { blockDecorationsFromScratch, incrementalBlockField, nodeScopedDiscovery, selectionTouches, type BlockEntry, type BlockFieldConfig, type BlockKind } from "./incrementalBlocks";
import { changeEditorNote, type TasksQueryHost } from "./tasksQueryLive";

type HeightObserverHost = HTMLElement & { __pvHeightObs?: ResizeObserver; __pvUnmount?: () => void };

const HEIGHT_CACHE = new Map<string, number>();

function heightKey(lang: string, source: string): string {
  return `${lang}:${source}`;
}

class QueryBlockWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly quoteClass: string,
    readonly lang: "query" | "tag-page",
    readonly host: () => TasksQueryHost | null | undefined,
  ) {
    super();
  }

  get estimatedHeight(): number {
    return HEIGHT_CACHE.get(heightKey(this.lang, this.source)) ?? -1;
  }

  eq(other: QueryBlockWidget) {
    return this.source === other.source && this.quoteClass === other.quoteClass && this.lang === other.lang;
  }

  toDOM(view: EditorView) {
    const el = document.createElement("div") as HeightObserverHost;
    el.className = this.quoteClass ? `pv-query-block-live ${this.quoteClass}` : "pv-query-block-live";
    el.dataset.testid = "query-block-live";
    el.dataset.queryLang = this.lang;
    const hKey = heightKey(this.lang, this.source);
    if (typeof ResizeObserver !== "undefined") {
      let lastHeight = -1;
      const ro = new ResizeObserver((entries) => {
        const entry = entries[0];
        const nextHeight = entry ? Math.round(entry.contentRect.height) : Math.round(el.getBoundingClientRect().height);
        if (nextHeight === lastHeight) return;
        lastHeight = nextHeight;
        if (nextHeight > 0) HEIGHT_CACHE.set(hKey, nextHeight);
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
        lang: this.lang,
        view,
        positionOf,
        editQuery: (line) => {
          view.dispatch({ selection: { anchor: positionOf(line) }, scrollIntoView: true });
          view.focus();
        },
        changeNote: (change) => changeEditorNote(view, change),
      } as Parameters<TasksQueryHost["render"]>[1]);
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

const QUERY_OPEN = fenceOpenerFor("query");
const TAG_PAGE_OPEN = fenceOpenerFor("tag-page");

interface QueryInfo {
  readonly source: string;
  readonly quoteClass: string;
  readonly lang: "query" | "tag-page";
}

interface QueryContext {
  readonly editable: boolean;
  readonly hasHost: boolean;
}

const queryEntry = (lang: "query" | "tag-page") => (block: FencedBlock): BlockEntry<QueryInfo> => ({
  from: block.from,
  to: block.to,
  info: { source: block.code, quoteClass: block.quoteClass, lang },
});

function queryBlockKind(
  opener: ReturnType<typeof fenceOpenerFor>,
  lang: "query" | "tag-page",
  host: () => TasksQueryHost | null | undefined,
): BlockKind<QueryInfo, QueryContext> {
  const toEntry = queryEntry(lang);
  return {
    ...nodeScopedDiscovery<QueryInfo>(
      (state) => findFencedBlocks(state, opener).map(toEntry),
      (state, top, out) => {
        const found: FencedBlock[] = [];
        findFencedBlocksIn(state, opener, top, found);
        for (const block of found) out.push(toEntry(block));
      },
    ),
    decorate(state, ctx, block) {
      if (ctx.editable && selectionTouches(state.selection, block.from, block.to)) return null;
      return Decoration.replace({ widget: new QueryBlockWidget(block.info.source, block.info.quoteClass, block.info.lang, host), block: true });
    },
  };
}

function queryBlockConfig(host: () => TasksQueryHost | null | undefined): BlockFieldConfig<QueryContext> {
  return {
    label: "queryBlockLive",
    kinds: [
      queryBlockKind(QUERY_OPEN, "query", host),
      queryBlockKind(TAG_PAGE_OPEN, "tag-page", host),
    ],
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

export function queryBlockDecorationsFromScratch(state: EditorState, host: () => TasksQueryHost | null | undefined): DecorationSet {
  return blockDecorationsFromScratch(queryBlockConfig(host), state);
}

export function queryBlockField(host: () => TasksQueryHost | null | undefined): Extension {
  return incrementalBlockField(queryBlockConfig(host));
}
