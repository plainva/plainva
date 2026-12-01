// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { EditorState } from "@codemirror/state";
import { prepareReaderSource } from "@plainva/core";
import { boundReaderMarkdown, ReadAsTextNotice, rehypeReaderSource } from "@plainva/ui";
import { readAsTextField } from "../../../../packages/ui/src/components/readAsText";
import en from "../../../../packages/ui/src/locales/en.json";

/**
 * An inner error of the note budget's reading (the block stage, the scan) in
 * the shells: the note opens, read whole as text, and says so — in the
 * editor (both shells build it from `@plainva/ui`; the phone reads a note in
 * it), in its notice and in the desktop's reading view. Before, the error
 * went up to the tab's area box, and on the phone the note could not be
 * opened at all. The fault is injected into the block stage for notes that
 * carry a mark; the core's own test (`budget-reading-net.test.ts`) holds the
 * index, the note source, the links and a rename.
 */

const MARK = "BUDGET-FAULT-MARK";
vi.mock("../../../../packages/core/src/blockStage.ts", async (original) => {
  const stage = await original<typeof import("../../../../packages/core/src/blockStage.ts")>();
  return {
    ...stage,
    readNoteBlocks: (text: string, ...rest: unknown[]) => {
      if (text.includes(MARK)) throw new Error("an injected fault of the block stage");
      return (stage.readNoteBlocks as (...args: unknown[]) => ReturnType<typeof stage.readNoteBlocks>)(text, ...rest);
    },
  };
});
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key.split(".").reduce<any>((o, k) => o?.[k], en) ?? key,
    i18n: { language: "en" },
  }),
}));

const faulty = `# Faulty\n\n${MARK}\n\n| a | b |\n|---|---|\n| [[A]] | c |\n\n${Array.from({ length: 300 }, (_, i) => `Line ${i} names [[A]] and #tag${i}.`).join("\n\n")}\n`;

const mounted: { root: Root; host: HTMLDivElement }[] = [];
beforeEach(() => {
  expect.hasAssertions();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  for (const { root, host } of mounted.splice(0)) {
    await act(async () => root.unmount());
    host.remove();
  }
  vi.restoreAllMocks();
});

describe("an inner error of the budget's reading in the shells", () => {
  it("opens the note in the editor, read whole as text and not read for its links", () => {
    const state = EditorState.create({ doc: faulty, extensions: [readAsTextField] });
    const field = state.field(readAsTextField);
    expect(field.ranges).toEqual([{ from: 0, to: faulty.length, block: true }]);
    expect(field.unread).toEqual([{ from: 0, to: faulty.length }]);
  });

  it("says so in the notice over the note", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    mounted.push({ root, host });
    await act(async () => root.render(<ReadAsTextNotice content={faulty} />));
    expect(host.querySelector("[data-testid='read-as-text-notice']")).not.toBeNull();
  });

  it("shows the note in the desktop's reading view as its text", () => {
    const source = prepareReaderSource(faulty);
    const bounded = boundReaderMarkdown(source.text);
    const html = renderToStaticMarkup(
      <ReactMarkdown remarkPlugins={[bounded.remarkRestore, remarkGfm]} rehypePlugins={[rehypeReaderSource(source, faulty) as never]}>
        {bounded.text}
      </ReactMarkdown>,
    );
    const container = document.createElement("div");
    container.innerHTML = html;
    // One paragraph of the note's text: no heading, no table, no link drawn; every word of it there.
    expect(container.querySelector("h1")).toBeNull();
    expect(container.querySelector("table")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain(MARK);
    expect(container.textContent).toContain("Line 299 names [[A]] and #tag299.");
  });
});
