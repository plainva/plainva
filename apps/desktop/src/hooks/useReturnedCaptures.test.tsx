// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";

/**
 * The window of a vault shows its returned entries one at a time, lets each go only when the dialog is done, takes
 * none that already stands in its note, looks each up only once, never pulls an open dialog away, and waits for a pause
 * in the typing before the dialog takes the focus (follow-up reviews of the day stream, FA, nachzug-5 and nachzug-5a).
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("../services/windowContext", () => ({ isOwnerWindow: () => true }));

const { useReturnedCaptures, RETURNED_TYPING_PAUSE_MS } = await import("./useReturnedCaptures");
const ways = await import("../services/capturesOnTheWay");

const ONE = "/vaults/one";
let store: ReturnType<typeof ways.createCapturesOnTheWay>;
let before: ReturnType<typeof ways.capturesOnTheWay>;
beforeEach(() => {
  store = ways.createCapturesOnTheWay({ run: "main", locks: ways.memoryCaptureLocks(true) });
  before = ways.setCapturesOnTheWayForTests(store);
});
afterEach(() => {
  store.dispose();
  ways.setCapturesOnTheWayForTests(before);
  localStorage.clear();
  vi.useRealTimers();
});
const keysOf = (vaultPath: string) => Object.keys(localStorage).filter((k) => k.startsWith(ways.capturesOnTheWayVaultPrefix(vaultPath)));
/** An entry of this window whose write failed after its line was gone. */
const returned = (text: string, vaultPath = ONE, task = false) =>
  store.writeOwned(store.keepOnTheWay({ vaultPath, dayKey: "2026-11-11", text, task, at: Date.now() }), vaultPath, async () => "failed", () => false);
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });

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
  it("shows what comes back to its vault, in order, and lets each go once the dialog is done", async () => {
    expect.hasAssertions();
    const { seen, text, unmount } = mount();
    await returned("Erster");
    await returned("Anderer Vault", "/vaults/two");
    await returned("Zweiter");
    await settle();
    expect(text()).toBe("Erster");
    act(() => seen.current!.done());
    await settle();
    expect(text()).toBe("Zweiter");
    // Done means gone (follow-up review 4, F2).
    expect(keysOf(ONE)).toHaveLength(1);
    act(() => seen.current!.done());
    await settle();
    expect(text()).toBe("");
    expect(keysOf(ONE)).toEqual([]);
    expect((await store.claimOnTheWay("/vaults/two", false)).map((e) => e.text)).toEqual(["Anderer Vault"]);
    unmount();
  });

  it("takes an entry that already stands in its note out of the list without a dialog", async () => {
    expect.hasAssertions();
    const { text, unmount } = mount(async (e) => e.text === "Steht schon");
    await returned("Steht schon");
    await returned("Fehlt noch");
    await settle();
    expect(text()).toBe("Fehlt noch");
    expect(keysOf(ONE)).toHaveLength(1);
    unmount();
  });

  it("looks each entry up in its note once, and an open dialog stays when its entry turns up in the note (rule 5)", async () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let standing = false;
    const stands = vi.fn(async () => standing);
    const { text, unmount } = mount(stands);
    await returned("Im Dialog");
    await flush();
    expect(text()).toBe("Im Dialog");
    standing = true;
    for (let i = 0; i < 4; i++) {
      act(() => { vi.advanceTimersByTime(ways.RUN_BEAT_MS); });
      await flush();
    }
    expect(text()).toBe("Im Dialog");
    expect(stands).toHaveBeenCalledTimes(1);
    expect(keysOf(ONE)).toHaveLength(1);
    unmount();
  });

  it("waits for a pause in the typing before it shows one, and keeps it shown while the dialog is typed in", async () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const { text, unmount } = mount();
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })); });
    await act(async () => { await returned("Während getippt wird"); });
    await flush();
    expect(text()).toBe("");
    act(() => { vi.advanceTimersByTime(RETURNED_TYPING_PAUSE_MS + 10); });
    expect(text()).toBe("Während getippt wird");
    act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "b" })); });
    expect(text()).toBe("Während getippt wird");
    unmount();
  });

  it("keeps an entry handed to the tasks view until the view took it, and shows it again with the handed text if it comes back", async () => {
    expect.hasAssertions();
    const { seen, text, unmount } = mount();
    await returned("Als Aufgabe", ONE, true);
    await settle();
    let handed!: ReturnType<NonNullable<typeof seen.current>["handOff"]>;
    act(() => { handed = seen.current!.handOff(); });
    expect(text()).toBe("");
    expect(keysOf(ONE)).toHaveLength(1);
    act(() => handed.kept("Als Aufgabe, geändert"));
    expect(text()).toBe("Als Aufgabe, geändert");
    expect(seen.current!.current?.task).toBe(true);
    act(() => { handed = seen.current!.handOff(); });
    act(() => handed.done());
    await settle();
    expect(keysOf(ONE)).toEqual([]);
    unmount();
  });

  it("a hand-over that never answers holds no other entry up, and its own stays kept (rule 7)", async () => {
    expect.hasAssertions();
    const { seen, text, unmount } = mount();
    await returned("Übergeben, nie beantwortet");
    await returned("Der nächste");
    await settle();
    act(() => { seen.current!.handOff(); });
    await settle();
    expect(text()).toBe("Der nächste");
    act(() => seen.current!.done());
    await settle();
    expect(text()).toBe("");
    // Kept for the next start: the tasks view never took it.
    expect((await store.claimOnTheWay(ONE, false)).map((e) => e.text)).toEqual(["Übergeben, nie beantwortet"]);
    unmount();
  });
});
