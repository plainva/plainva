// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";

/** The window of a vault shows its returned entries one at a time, and lets each go when the dialog is done (FA). */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("../services/windowContext", () => ({ isOwnerWindow: () => true }));

const { useReturnedCaptures } = await import("./useReturnedCaptures");
const ways = await import("../services/capturesOnTheWay");

afterEach(() => localStorage.removeItem("plainva:captures-on-the-way"));

describe("useReturnedCaptures", () => {
  it("shows what comes back to its vault, in order, and lets each go once the dialog is done", async () => {
    expect.hasAssertions();
    const seen: { current: ReturnType<typeof useReturnedCaptures> | null } = { current: null };
    function Probe({ vault }: { vault: string }) {
      const returned = useReturnedCaptures(vault);
      seen.current = returned;
      return <i data-testid="text">{returned.current?.text ?? ""}</i>;
    }
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    act(() => root.render(<Probe vault="/vaults/one" />));
    const text = () => host.querySelector("[data-testid='text']")!.textContent;
    expect(text()).toBe("");
    act(() => {
      ways.returnOnTheWay(ways.keepOnTheWay({ vaultPath: "/vaults/one", dayKey: "2026-11-11", text: "Erster", task: false, at: Date.now() }));
      ways.returnOnTheWay(ways.keepOnTheWay({ vaultPath: "/vaults/two", dayKey: "2026-11-11", text: "Anderer Vault", task: false, at: Date.now() }));
      ways.returnOnTheWay(ways.keepOnTheWay({ vaultPath: "/vaults/one", dayKey: "2026-11-11", text: "Zweiter", task: true, at: Date.now() }));
    });
    expect(text()).toBe("Erster");
    act(() => seen.current!.done());
    expect(text()).toBe("Zweiter");
    act(() => seen.current!.done());
    expect(text()).toBe("");
    // Vault two's entry waits for its own window.
    expect(ways.claimOnTheWay("/vaults/two", false).map((e) => e.text)).toEqual(["Anderer Vault"]);
    act(() => root.unmount());
    host.remove();
  });
});
