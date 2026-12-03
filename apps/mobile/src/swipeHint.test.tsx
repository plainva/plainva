// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { code } from "@plainva/ui/testing/sourceFacts";

/**
 * The one-time hint that makes the swipe findable (round 3, R1.1 / E1).
 *
 * The gesture had been complete since S12 and announced by NOTHING — no edge
 * marker, no hint, no first run, no word in the manual. These pin the two
 * halves of what "announced" has to mean: it appears where a swipeable row is,
 * and it appears exactly ONCE per vault.
 */

const settings = { swipeHintSeen: false };
const update = vi.fn(async (patch: Record<string, unknown>) => {
  Object.assign(settings, patch);
});
vi.mock("./services/mobileSettings", () => ({
  getMobileSettings: () => settings,
  updateMobileSettings: update,
}));
// The real module is loaded elsewhere in the app's boot chain, so the mock has
// to keep the exports that chain uses — a bare useTranslation stub breaks the
// import, not the test.
vi.mock("react-i18next", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  useTranslation: () => ({ t: (k: string) => k }),
}));

const { SwipeHint } = await import("./components/SwipeHint");

// cwd-relative, not `import.meta.url`: under the jsdom environment that is not
// a file URL, and resolving it throws before a single assertion runs.
const read = (rel: string) => readFileSync(join(process.cwd(), "src", rel), "utf8");

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  settings.swipeHintSeen = false;
  update.mockClear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const mount = () => act(() => root.render(<SwipeHint />));
const text = () => container.textContent ?? "";

/** A count that says the list has rows (`x.length > 0`, `!!x.length`, `0 < x.length`) and one that says it has none (`x.length === 0`). */
const NONEMPTY = /\.length\s*(>\s*0|!==?\s*0|>=\s*1)(?!\d)|\b0\s*<\s*[\w.]*\.length|!!\s*[\w.]*\.length/;
const EMPTY = /\.length\s*(===?\s*0|<\s*1)(?!\d)/;

describe("the swipe hint", () => {
  it("shows on a vault that has not seen it", () => {
    mount();
    expect(text()).toContain("mobile.swipeHint");
  });

  it("never comes back once dismissed — and remembers it per vault", () => {
    mount();
    const ack = [...container.querySelectorAll("button")].find((b) =>
      (b.textContent ?? "").includes("mobile.swipeHintAck"),
    );
    expect(ack, "the hint has no way to dismiss it").toBeTruthy();
    act(() => ack!.click());
    // Gone from THIS render without waiting for a settings round-trip …
    expect(text()).not.toContain("mobile.swipeHint");
    // … and written to the per-vault record, so the next mount stays silent.
    expect(update).toHaveBeenCalledWith({ swipeHintSeen: true });
    mount();
    expect(text()).not.toContain("mobile.swipeHint");
  });

  it("stays silent on a vault that has seen it", () => {
    settings.swipeHintSeen = true;
    mount();
    expect(text()).toBe("");
  });

  it("sits on every surface that HAS a swipeable row, above the list", () => {
    // A hint is worthless where the gesture is not, and worthless BELOW the
    // list it describes. The anchor is the LIST CONTAINER, not the first
    // `<SwipeRow`: a row may be built in a helper defined further up the file,
    // so source order is not render order.
    const surfaces: Array<[string, (f: ReturnType<typeof code>) => ReturnType<ReturnType<typeof code>["elementsOf"]>]> = [
      ["screens/BrowseScreen.tsx", (f) => f.elementsOf("RowList")],
      ["screens/MailListScreen.tsx", (f) => f.elementsOf("ul").filter((e) => e.has("className", "m-maillist"))],
    ];
    for (const [file, listOf] of surfaces) {
      const f = code(`apps/mobile/src/${file}`);
      const hints = f.elementsOf("SwipeHint");
      const lists = listOf(f);
      expect(hints.length, `${file}: no hint on a surface with swipe rows`).toBeGreaterThan(0);
      expect(lists.length, `${file}: list container gone`).toBeGreaterThan(0);
      expect(hints[0].node.getStart(hints[0].file), `${file}: the hint sits below the list it describes — ${hints[0].where} against ${lists[0].where}`).toBeLessThan(lists[0].node.getStart(lists[0].file));
      // And the surface really does have the gesture it is talking about.
      expect(f.elementsOf("SwipeRow").length, `${file}: a hint about a gesture the surface does not have`).toBeGreaterThan(0);
    }
  });

  it("is not shown on an empty list", () => {
    // Teaching a gesture on a surface that has no rows to perform it on spends
    // the ONE showing this hint gets per vault on nothing.
    const browse = code("apps/mobile/src/screens/BrowseScreen.tsx");
    const browseHint = browse.elementsOf("SwipeHint")[0];
    expect(browseHint, "BrowseScreen: no hint").toBeDefined();
    expect(
      browse.conditionsOf(browseHint).some((c) => (c.holds && NONEMPTY.test(c.test.text)) || (!c.holds && EMPTY.test(c.test.text))),
      `the file list shows the hint even when it is empty — ${browseHint?.where}`,
    ).toBe(true);

    // In the mailbox the hint sits in the branch that renders the list; the
    // empty/error branch is a sibling, so an empty mailbox never teaches.
    const mail = code("apps/mobile/src/screens/MailListScreen.tsx");
    const mailHint = mail.elementsOf("SwipeHint")[0];
    const list = mail.elementsOf("ul").filter((e) => e.has("className", "m-maillist"));
    expect(list.length, "the mail list container is missing").toBeGreaterThan(0);
    expect(mailHint, "MailListScreen: no hint").toBeDefined();
    // The hint and the list stand in the same branch, so whatever empties the list takes the hint along.
    const test = (c: { test: { text: string }; holds: boolean }) => `${c.holds}:${c.test.text}`;
    const hintBranch = mail.conditionsOf(mailHint).map(test);
    const listBranch = mail.conditionsOf(list[0]).map(test);
    expect(hintBranch.length, `the hint is not in a branch of its own — ${mailHint?.where}`).toBeGreaterThan(0);
    expect(hintBranch.every((c) => listBranch.includes(c)), `the hint is separated from the list it belongs to — ${mailHint?.where} against ${list[0].where}`).toBe(true);
    // ... and that branch is the one where the view is NOT empty: the empty state is its sibling, never in it.
    expect(
      mail.conditionsOf(mailHint).some((c) => c.test.uses("isEmpty") && !c.holds),
      `the hint must stand where the list is not empty, or an empty mailbox would teach the swipe — ${mailHint?.where}`,
    ).toBe(true);
    const inHintBranch = mail.elementsOf("EmptyState").filter((e) => hintBranch.every((c) => mail.conditionsOf(e).map(test).includes(c)));
    expect(inHintBranch.map((e) => e.where), "an empty state stands in the branch of the hint: an empty mailbox would teach the swipe").toEqual([]);
  });

  it("is a per-vault field, not an app-wide one", () => {
    // App-wide would mean: teach once, and every other vault silently assumes
    // the person already knows.
    const scope = read("services/mobileSettingsScope.ts");
    expect(scope).toContain('"swipeHintSeen",');
    expect(scope).toContain("swipeHintSeen: false,");
  });
});
