// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AiAnswer } from "@plainva/ui/ai";

let root: Root | null = null;
let host: HTMLElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

function mount(node: React.ReactElement): HTMLElement {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

describe("AiAnswer", () => {
  it("renders untrusted text as elements: no HTML, no image that loads, links only through the handlers", () => {
    const onOpenNote = vi.fn();
    const onOpenUrl = vi.fn();
    const container = mount(
      <AiAnswer
        text={"See [[Offer 2026]] and ![beacon](https://evil.example/p.png?d=secret).\n\n<img src=x onerror=alert(1)><script>alert(2)</script>\n\n- [ ] open task"}
        onOpenNote={onOpenNote}
        onOpenUrl={onOpenUrl}
      />,
    );
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("input")).toBeNull();
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
    const [wiki, beacon] = Array.from(container.querySelectorAll("a"));
    act(() => wiki!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    expect(onOpenNote).toHaveBeenCalledWith("Offer 2026", "wiki");
    act(() => beacon!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
    expect(onOpenUrl).toHaveBeenCalledWith("https://evil.example/p.png?d=secret");
    expect(container.querySelector(".pv-ai-box")).not.toBeNull();
  });
});

describe("AiAnswer, the blocks with a head and a foot (plan KI-Gespräch, package 1)", () => {
  it("sizes headings by level and gives code and tables their head and foot — still no HTML", () => {
    const container = mount(
      <AiAnswer text={"# One\n\n### Three\n\n#### Four\n\n```html\n<script>alert(1)</script>\n```\n\n| a |\n|---:|\n| <b>1</b> |"} onOpenNote={() => undefined} onOpenUrl={() => undefined} />,
    );
    expect(container.querySelector(".pv-ai-heading--lg")?.textContent).toBe("One");
    expect(container.querySelector(".pv-ai-heading--md")?.textContent).toBe("Three");
    expect(container.querySelector(".pv-ai-heading--sm")?.textContent).toBe("Four");
    expect(container.querySelector(".pv-ai-codelang")?.textContent).toBe("html");
    expect(container.querySelector('[data-testid="ai-code-copy"]')?.getAttribute("aria-label")).toBeTruthy();
    expect(container.querySelector('[data-testid="ai-table-copy"]')?.getAttribute("aria-label")).toBeTruthy();
    expect(container.querySelector("td.pv-ai-cell--right")?.textContent).toBe("<b>1</b>");
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
  });

  it("names a code block's language only where the answer named one (review ki-chat-1-turn-1, rule 10)", () => {
    const container = mount(<AiAnswer text={"```\nplain words\n```\n\n```python\nprint(1)\n```"} onOpenNote={() => undefined} onOpenUrl={() => undefined} />);
    const heads = Array.from(container.querySelectorAll(".pv-ai-codehead"));
    expect(heads).toHaveLength(2);
    // The block without a language: its head carries the copy and nothing that claims a language.
    expect(heads[0]!.querySelector(".pv-ai-codelang")).toBeNull();
    expect(heads[0]!.textContent).toBe("");
    expect(container.querySelectorAll("pre")[0]!.hasAttribute("data-lang")).toBe(false);
    expect(heads[1]!.querySelector(".pv-ai-codelang")?.textContent).toBe("python");
  });
});
