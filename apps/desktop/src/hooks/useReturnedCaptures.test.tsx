// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";

/**
 * The window of a vault shows its returned entries one at a time, lets each go only when the dialog is done, takes
 * none that already stands in its note, and waits for a pause in the typing before the dialog takes the focus
 * (follow-up reviews of the day stream, FA and nachzug-5).
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("../services/windowContext", () => ({ isOwnerWindow: () => true }));

const { useReturnedCaptures, RETURNED_TYPING_PAUSE_MS } = await import("./useReturnedCaptures");
const ways = await import("../services/capturesOnTheWay");

const ONE = "/vaults/one";
afterEach(() => localStorage.clear());
const returned = (text: string, vaultPath = ONE, task = false) =>
  ways.returnOnTheWay(ways.keepOnTheWay({ vaultPath, dayKey: "2026-11-11", text, task, at: Date.now() }), vaultPath);
const settle = () => act(async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0)); });

function mount(stands?: (e: { text: string }) => Promise<boolean>) {
  const seen: { current: ReturnType<typeof useReturnedCaptures> | null } = { current: null };
  function Probe() {
    const r = useReturnedCaptures(ONE, stands);
    seen.current = r;
    return <i data-testid="text">{r.current?.text ?? ""}</i>;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() => root.render(<Probe />));
  return { seen, text: () => host.querySelector("[data-testid='text']")!.textContent, unmount: () => { act(() => root.unmount()); host.remove(); } };
}

describe("useReturnedCaptures", () => {
  it("shows what comes back to its vault, in order, and takes each out of the list once the dialog is done", async () => {
    expect.hasAssertions();
    const { seen, text, unmount } = mount();
    returned("Erster");
    returned("Anderer Vault", "/vaults/two");
    returned("Zweiter");
    await settle();
    expect(text()).toBe("Erster");
    act(() => seen.current!.done());
    await settle();
    expect(text()).toBe("Zweiter");
    // Done means gone: the list no longer holds it (follow-up review 4, F2).
    expect(JSON.parse(localStorage.getItem(ways.capturesOnTheWayKey(ONE))!).map((e: { text: string }) => e.text)).toEqual(["Zweiter"]);
    act(() => seen.current!.done());
    await settle();
    expect(text()).toBe("");
    expect(localStorage.getItem(ways.capturesOnTheWayKey(ONE))).toBeNull();
    expect(ways.claimOnTheWay("/vaults/two", false).map((e) => e.text)).toEqual(["Anderer Vault"]);
    unmount();
  });

  it("takes an entry that already stands in its note out of the list without a dialog", async () => {
    expect.hasAssertions();
    const { text, unmount } = mount(async (e) => e.text === "Steht schon");
    returned("Steht schon");
    returned("Fehlt noch");
    await settle();
    expect(text()).toBe("Fehlt noch");
    expect(JSON.parse(localStorage.getItem(ways.capturesOnTheWayKey(ONE))!).map((e: { text: string }) => e.text)).toEqual(["Fehlt noch"]);
    unmount();
  });

  it("waits for a pause in the typing before it shows one, and keeps it shown while the dialog is typed in", async () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    try {
      const { text, unmount } = mount();
      act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })); });
      act(() => { returned("Während getippt wird"); });
      await act(async () => { await Promise.resolve(); });
      expect(text()).toBe("");
      act(() => { vi.advanceTimersByTime(RETURNED_TYPING_PAUSE_MS + 10); });
      expect(text()).toBe("Während getippt wird");
      act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" })); });
      expect(text()).toBe("Während getippt wird");
      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps an entry handed to the tasks view until the view took it, and shows it again with the handed text if it comes back", async () => {
    expect.hasAssertions();
    const { seen, text, unmount } = mount();
    returned("Als Aufgabe", ONE, true);
    await settle();
    act(() => seen.current!.handOff());
    expect(text()).toBe("");
    expect(ways.claimOnTheWay(ONE, false)).toHaveLength(1);
    act(() => seen.current!.kept("Als Aufgabe, geändert"));
    expect(text()).toBe("Als Aufgabe, geändert");
    expect(seen.current!.current?.task).toBe(true);
    act(() => seen.current!.handOff());
    act(() => seen.current!.done());
    await settle();
    expect(localStorage.getItem(ways.capturesOnTheWayKey(ONE))).toBeNull();
    unmount();
  });
});
