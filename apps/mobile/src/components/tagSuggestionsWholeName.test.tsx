// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { JournalCaptureField, tagCompletionSource, type TriggerQuerySource } from "@plainva/ui";
import { ShellProviders } from "./ShellProviders";

/**
 * Tag suggestions on the phone (Rückmeldungen 2026-12-28, Nr. 5): after `#` the capture field — under the
 * shell's own wrapper — and the note editor find a tag by any part of its name, the ones that begin with what was
 * typed first, then the index's order. The desktop pins the same in inlineTriggers.test.tsx and editorTriggers.test.ts.
 */

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init() {} },
  useTranslation: () => ({ i18n: { language: "en" }, t: (key: string, vars?: { count?: number }) => (key === "editor.tagCount" ? `${vars?.count}×` : key) }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// `aclient` stands before `client` in the index (by name): only the rule "beginning first" puts `client` ahead.
const TAGS = [{ tag: "aclient", count: 3 }, { tag: "client", count: 4 }, { tag: "home", count: 9 }, { tag: "newclient", count: 2 }, { tag: "work/client", count: 7 }];
const index: TriggerQuerySource = { db: { query: async () => [] }, getAllTags: async () => TAGS };

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function Journal() {
  const [value, setValue] = useState("");
  return <JournalCaptureField value={value} onChange={setValue} asTask={false} onAsTask={() => {}} onSubmit={() => {}} onCancel={() => {}} />;
}

async function settle() {
  for (let i = 0; i < 5; i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

describe("tag suggestions on the phone", () => {
  it("the capture field finds a tag by any part of its name, the ones that begin with it first", async () => {
    expect.hasAssertions();
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => root!.render(<ShellProviders index={index} embeddings={null} gists={null}><Journal /></ShellProviders>));
    const field = host.querySelector<HTMLTextAreaElement>('[data-testid="journal-capture-input"]')!;
    const typeIn = async (text: string) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
        field.setSelectionRange(text.length, text.length);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await settle();
    };
    const shown = () => Array.from(document.querySelectorAll('[data-testid="inline-suggest-option"]')).map((option) => option.textContent);
    await typeIn("Call #cli");
    expect(shown()).toEqual(["#client4×", "#aclient3×", "#newclient2×", "#work/client7×"]);
    await typeIn("Call #lient");
    expect(shown()).toEqual(["#aclient3×", "#client4×", "#newclient2×", "#work/client7×"]);
  });

  it("the note editor finds a tag by any part of its name, the ones that begin with it first", async () => {
    expect.hasAssertions();
    const source = tagCompletionSource({ getQueryService: () => index } as unknown as Parameters<typeof tagCompletionSource>[0]);
    // The slice of CodeMirror's CompletionContext the source reads: the phone has no CodeMirror of its own to import.
    const at = (doc: string) => ({
      matchBefore: (pattern: RegExp) => {
        const found = new RegExp(`(?:${pattern.source})$`, pattern.flags).exec(doc);
        return found ? { from: found.index, to: doc.length, text: found[0] } : null;
      },
      state: { sliceDoc: (from: number, to: number) => doc.slice(from, to) },
    }) as unknown as Parameters<ReturnType<typeof tagCompletionSource>>[0];
    expect((await source(at("Call #client")))!.options.map((option) => option.apply)).toEqual(["#client", "#aclient", "#newclient", "#work/client"]);
    expect((await source(at("Call #ome")))!.options.map((option) => option.apply)).toEqual(["#home"]);
  });
});
