// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, Suspense, useState, type ReactNode, useEffect } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { AreaBoundary, PART_LOAD_TIMEOUT_MS } from "@plainva/ui";
import { deferredPart } from "./lib/deferredParts";

/**
 * Review B1b round 3. (1) A dialog is closed while its part still loads, and the load then fails or hits its end
 * while no boundary shows it: does opening it again load again, or show the old failure at once? (2) A part inside a
 * portal below a dialog boundary: does its failure reach that boundary (way out), not the app?
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

const ctl = { setOpen: (_: boolean) => undefined as void };
function Host({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    ctl.setOpen = setOpen;
  }, []);
  return (
    <div>
      <p data-testid="shell">shell</p>
      <Suspense fallback={null}>
        {open && (
          <AreaBoundary area="dialog:probe" size="dialog" exit={{ label: "Close", onExit: () => setOpen(false) }}>
            {children}
          </AreaBoundary>
        )}
      </Suspense>
    </div>
  );
}
function mount(node: ReactNode) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  return { root, render: () => act(async () => root.render(node)) };
}
const state = () => ({
  fallback: !!document.querySelector("[data-testid=area-fallback-dialog]"),
  part: !!document.querySelector("[data-testid=part]"),
  shell: !!document.querySelector("[data-testid=shell]"),
});

describe("(review of B1b, round 3) closed while loading", () => {
  it("hangs, closed before the end, end passes while closed, opened again", async () => {
    expect.hasAssertions();
    vi.useFakeTimers();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Shown = () => <p data-testid="part">part</p>;
    let calls = 0;
    const Part = deferredPart<object>(() => (++calls === 1 ? new Promise(() => undefined) : Promise.resolve(Shown)));
    const view = mount(<Host><Part /></Host>);
    await view.render();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await act(async () => { ctl.setOpen(false); await vi.advanceTimersByTimeAsync(10); });
    await act(async () => { await vi.advanceTimersByTimeAsync(PART_LOAD_TIMEOUT_MS + 10); });
    await act(async () => { ctl.setOpen(true); await vi.advanceTimersByTimeAsync(10); });
    const after = { ...state(), calls };
    process.stdout.write(`PROBE closed-while-loading hang: reopen -> ${JSON.stringify(after)}\n`);
    // and the reload button of that card
    const reload = document.querySelector<HTMLButtonElement>("[data-testid=area-fallback-reload]");
    if (reload) await act(async () => { reload.click(); await vi.advanceTimersByTimeAsync(10); });
    process.stdout.write(`PROBE closed-while-loading hang: after reload -> ${JSON.stringify({ ...state(), calls })}\n`);
    expect(after.shell).toBe(true);
    // A named limit (H-4): a failure nobody was shown is shown at the next opening; its reload loads anew.
    expect(document.querySelector("[data-testid=part]")).not.toBeNull();
    quiet.mockRestore();
    act(() => view.root.unmount());
  });

  it("part inside a portal below a dialog boundary fails to load", async () => {
    expect.hasAssertions();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const Part = deferredPart<object>(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module: /assets/P.js")));
    const portalTarget = document.createElement("div");
    document.body.appendChild(portalTarget);
    function InPortal() {
      return createPortal(<Suspense fallback={null}><Part /></Suspense>, portalTarget);
    }
    const view = mount(<Host><InPortal /></Host>);
    await view.render();
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const s = { ...state(), exit: !!document.querySelector("[data-testid=area-fallback-exit]"), sectionCards: document.querySelectorAll(".pv-areafail--section").length };
    process.stdout.write(`PROBE portal: ${JSON.stringify(s)}\n`);
    expect(s.shell).toBe(true);
    quiet.mockRestore();
    act(() => view.root.unmount());
  });
});
