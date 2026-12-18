// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import "@plainva/ui/i18n";
import { DialogHost } from "./DialogHost";
import { ToastHost } from "@plainva/ui";
import { appConfirm, appConfirmOption, appMessage, appPrompt, appPromptChecked, dialogStore } from "../../services/appDialogs";
import { toast } from "@plainva/ui";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  dialogStore.clearAll();
  toast.clearAll();
});

const flush = () => act(async () => {});

function footerButtons(): HTMLButtonElement[] {
  return Array.from(container.querySelectorAll<HTMLButtonElement>(".pv-modal-footer button"));
}

/** The confirm button. No `.at(-1)`: the build tsconfig targets a lib without it. */
function lastFooterButton(): HTMLButtonElement {
  const all = footerButtons();
  return all[all.length - 1]!;
}

describe("appDialogs + DialogHost", () => {
  it("confirm renders title/message and resolves true on the primary action", async () => {
    render(<DialogHost />);
    let result: boolean | undefined;
    act(() => {
      void appConfirm({ title: "Löschen?", message: "Datei A.md löschen?", kind: "danger" }).then(
        (r) => (result = r)
      );
    });
    expect(container.querySelector(".pv-modal-heading")!.textContent).toBe("Löschen?");
    expect(container.querySelector(".pv-dialog-msg")!.textContent).toContain("A.md");
    // Danger dialogs start focused on Cancel (safe default).
    const [cancelBtn, confirmBtn] = footerButtons();
    expect(document.activeElement).toBe(cancelBtn);
    expect(confirmBtn.className).toContain("pv-btn--danger");
    act(() => confirmBtn.click());
    await flush();
    expect(result).toBe(true);
    expect(container.querySelector(".pv-modal-heading")).toBeNull();
  });

  it("Escape cancels a confirm (false)", async () => {
    render(<DialogHost />);
    let result: boolean | undefined;
    act(() => {
      void appConfirm({ title: "Frage", message: "Ok?" }).then((r) => (result = r));
    });
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await flush();
    expect(result).toBe(false);
  });

  it("prompt returns the typed value on Enter and null on cancel", async () => {
    render(<DialogHost />);
    let value: string | null | undefined;
    act(() => {
      void appPrompt({ title: "Name", initial: "Alt" }).then((v) => (value = v));
    });
    const input = container.querySelector<HTMLInputElement>(".pv-modal input.pv-field")!;
    expect(document.activeElement).toBe(input);
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "Neu");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await flush();
    expect(value).toBe("Neu");

    let second: string | null | undefined;
    act(() => {
      void appPrompt({ title: "Nochmal" }).then((v) => (second = v));
    });
    act(() => footerButtons()[0].click()); // Cancel
    await flush();
    expect(second).toBeNull();
  });

  it("message shows a single OK action; queued dialogs appear in order", async () => {
    render(<DialogHost />);
    let firstDone = false;
    let secondDone = false;
    act(() => {
      void appMessage({ title: "Erste", message: "eins" }).then(() => (firstDone = true));
      void appMessage({ title: "Zweite", message: "zwei" }).then(() => (secondDone = true));
    });
    expect(container.querySelector(".pv-modal-heading")!.textContent).toBe("Erste");
    expect(footerButtons()).toHaveLength(1);
    act(() => footerButtons()[0].click());
    await flush();
    expect(firstDone).toBe(true);
    expect(container.querySelector(".pv-modal-heading")!.textContent).toBe("Zweite");
    act(() => footerButtons()[0].click());
    await flush();
    expect(secondDone).toBe(true);
    expect(container.querySelector(".pv-modal-heading")).toBeNull();
  });
});

describe("toastStore + ToastHost", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows a toast, auto-dismisses and supports manual dismiss", () => {
    render(<ToastHost />);
    act(() => {
      toast.success("Gespeichert");
      toast.error("Fehlgeschlagen");
    });
    const toasts = container.querySelectorAll(".pv-toast");
    expect(toasts).toHaveLength(2);
    expect(toasts[0].textContent).toContain("Gespeichert");
    expect(toasts[1].className).toContain("pv-toast--error");

    act(() => {
      vi.advanceTimersByTime(5500); // success gone (5s), error still visible (8s)
    });
    expect(container.querySelectorAll(".pv-toast")).toHaveLength(1);

    act(() => container.querySelector<HTMLButtonElement>(".pv-toast-x")!.click());
    expect(container.querySelectorAll(".pv-toast")).toHaveLength(0);
  });

  it("progress toast stays put (no auto-dismiss) until dismissed, even after hover", () => {
    render(<ToastHost />);
    let id = 0;
    act(() => {
      id = toast.progress("Installiere…");
    });
    expect(container.querySelector(".pv-toast")!.textContent).toContain("Installiere…");

    // A persistent toast must survive far past any auto-dismiss window…
    act(() => vi.advanceTimersByTime(30000));
    expect(container.querySelectorAll(".pv-toast")).toHaveLength(1);

    // …and a hover in/out (pause then resume) must not re-arm a dismissal.
    act(() => {
      toast.pause(id);
      toast.resume(id);
      vi.advanceTimersByTime(30000);
    });
    expect(container.querySelectorAll(".pv-toast")).toHaveLength(1);

    // Only an explicit dismiss removes it (the install path does this on error).
    act(() => toast.dismiss(id));
    expect(container.querySelectorAll(".pv-toast")).toHaveLength(0);
  });

  it("an action dismisses at once, whatever it returns; one that closes on success only waits for it (G7)", async () => {
    render(<ToastHost />);
    const click = () => act(() => container.querySelector<HTMLButtonElement>(".pv-toast-action")!.click());
    // An ordinary action: the notice goes on the click, a pending promise or not.
    act(() => { toast.heldText("Öffnen?", { label: "Öffnen", run: () => new Promise<void>(() => {}) }); });
    click();
    expect(container.querySelectorAll(".pv-toast")).toHaveLength(0);
    act(() => { toast.heldText("Öffnen?", { label: "Öffnen", run: async () => false }); });
    click();
    await flush();
    expect(container.querySelectorAll(".pv-toast")).toHaveLength(0);
    // Closing on success: a failure keeps the notice up, a success takes it down.
    let ok = false;
    act(() => { toast.heldText("Text", { label: "Kopieren", closesOnSuccess: true, run: async () => ok }); });
    click();
    await flush();
    expect(container.querySelectorAll(".pv-toast")).toHaveLength(1);
    ok = true;
    click();
    await flush();
    expect(container.querySelectorAll(".pv-toast")).toHaveLength(0);
  });
});

describe("prompt with a checkbox (C18)", () => {
  /** Types into a React-controlled input the way the existing prompt test does. */
  const type = (input: HTMLInputElement, text: string) =>
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

  it("hands back the text and the switch, and starts it on", async () => {
    render(<DialogHost />);
    let result: { value: string; checked: boolean } | null | undefined;
    act(() => {
      void appPromptChecked({
        title: "New task",
        checkbox: { label: "Also create in Inbox" },
      }).then((r) => (result = r));
    });

    // The switch is ON before anyone touches it: choosing a list is already the
    // decision, and the box exists so a single task can stay in the vault.
    const box = container.querySelector<HTMLInputElement>('[data-testid="prompt-checkbox"]')!;
    expect(box.checked).toBe(true);
    expect(container.textContent).toContain("Also create in Inbox");

    type(container.querySelector<HTMLInputElement>(".pv-modal input.pv-field")!, "Call the notary");
    act(() => lastFooterButton().click());
    await flush();
    expect(result).toEqual({ value: "Call the notary", checked: true });
  });

  it("reports the switch turned off — the one task that stays in the vault", async () => {
    render(<DialogHost />);
    let result: { value: string; checked: boolean } | null | undefined;
    act(() => {
      void appPromptChecked({ title: "New task", checkbox: { label: "Also create" } }).then(
        (r) => (result = r)
      );
    });

    act(() => container.querySelector<HTMLInputElement>('[data-testid="prompt-checkbox"]')!.click());
    type(container.querySelector<HTMLInputElement>(".pv-modal input.pv-field")!, "Local only");
    act(() => lastFooterButton().click());
    await flush();
    expect(result).toEqual({ value: "Local only", checked: false });
  });

  // P21: generating an overview asks, where links to other overviews would
  // lead to the new one, whether to write them with their folder - one
  // confirmation with the box beneath, as the phone's `mConfirmOption`.
  it("a confirmation with an option hands back the box's answer with the yes", async () => {
    render(<DialogHost />);
    let result: { confirmed: boolean; checked: boolean } | undefined;
    act(() => {
      void appConfirmOption({ title: "Create overview", message: "Why", kind: "info", checkbox: { label: "Write links (2)", initial: true } }).then((r) => (result = r));
    });
    const box = container.querySelector<HTMLInputElement>('[data-testid="confirm-checkbox"]')!;
    expect(box.checked).toBe(true);
    expect(container.textContent).toContain("Write links (2)");
    act(() => box.click());
    act(() => lastFooterButton().click());
    await flush();
    expect(result).toEqual({ confirmed: true, checked: false });
  });

  it("a cancelled confirmation with an option is a no, and a plain confirmation shows no box", async () => {
    render(<DialogHost />);
    let result: { confirmed: boolean; checked: boolean } | undefined;
    act(() => {
      void appConfirmOption({ title: "Create overview", message: "Why", checkbox: { label: "Write links", initial: true } }).then((r) => (result = r));
    });
    act(() => footerButtons()[0]!.click());
    await flush();
    expect(result).toEqual({ confirmed: false, checked: true });

    let ok: boolean | undefined;
    act(() => {
      void appConfirm({ title: "Sure?", message: "" }).then((v) => (ok = v));
    });
    expect(container.querySelector('[data-testid="confirm-checkbox"]')).toBeNull();
    act(() => lastFooterButton().click());
    await flush();
    expect(ok).toBe(true);
  });

  it("asks nothing extra when no checkbox was requested, and appPrompt still resolves to a string", async () => {
    render(<DialogHost />);
    let value: string | null | undefined;
    act(() => {
      void appPrompt({ title: "Rename" }).then((v) => (value = v));
    });
    // The twenty existing call sites must be untouched by this: no box, and the
    // old `string | null` shape all the way through.
    expect(container.querySelector('[data-testid="prompt-checkbox"]')).toBeNull();

    type(container.querySelector<HTMLInputElement>(".pv-modal input.pv-field")!, "Notes");
    act(() => lastFooterButton().click());
    await flush();
    expect(value).toBe("Notes");
  });

  it("cancelling stays null, checkbox or not", async () => {
    render(<DialogHost />);
    let result: { value: string; checked: boolean } | null | undefined = undefined;
    act(() => {
      void appPromptChecked({ title: "New task", checkbox: { label: "Also create" } }).then(
        (r) => (result = r)
      );
    });
    act(() => footerButtons()[0]!.click());
    await flush();
    expect(result).toBeNull();
  });
});

function render(el: React.ReactElement) {
  act(() => root.render(el));
}
