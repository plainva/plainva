// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { MailPlainText } from "@plainva/ui/mail";
import { styles } from "@plainva/ui/testing/sourceFacts";

/**
 * A plain-text mail reads in one font on both shells. The desktop's body
 * inherited the font of the surrounding chrome, the phone's took the content
 * font: the same message looked like two. One rule now, the component's own
 * (`.pv-mailtext` in ui.css), and each shell's class only places it.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const UI_CSS = "packages/ui/src/styles/ui.css";
const MOBILE_CSS = "apps/mobile/src/mobile.css";
const MAIL_CSS = "apps/desktop/src/components/mail/mail.css";

describe("the look of a plain-text mail", () => {
  it("is the component's: it always carries the shared class", () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(<MailPlainText text="Hallo" events={{ onOpen: () => {} }} className="m-mailtext" />));
    expect(host.querySelector("pre")?.className).toBe("pv-mailtext m-mailtext");
    act(() => root.render(<MailPlainText text="Hallo" events={{ onOpen: () => {} }} />));
    expect(host.querySelector("pre")?.className).toBe("pv-mailtext");
    act(() => root.unmount());
  });

  it("sets the content font once, for both shells, and neither shell sets a font of its own", () => {
    // The component's own rule: the content font, whatever order or spelling the stylesheet gives it.
    const shared = styles(UI_CSS);
    const at = shared.rulesFor(".pv-mailtext", null)[0];
    expect(shared.decl(".pv-mailtext", "font-family", null), `the shared rule sets the content font once, in ${UI_CSS}${at ? `:${at.line}` : ""}`).toBe("var(--font-content)");
    // The phone's class only places the text: no font, size or wrapping of its own, in any rule of that class
    // (a `font` shorthand counts as a font-family).
    const phone = styles(MOBILE_CSS);
    const own = phone.rulesFor(".m-mailtext", null);
    expect(own.length, `${MOBILE_CSS} no longer has a .m-mailtext rule: the class only places the text and must stay`).toBeGreaterThan(0);
    for (const prop of ["font-family", "font-size", "white-space"]) {
      expect(phone.decl(".m-mailtext", prop, null), `the phone's .m-mailtext must not set ${prop} (${own.map((r) => `${MOBILE_CSS}:${r.line}`).join(", ") || "no rule"})`).toBeUndefined();
    }
    // The desktop has no second class for the same body.
    const second = styles(MAIL_CSS).rules.filter((r) => r.selectors.some((s) => /\.pv-mail-text(?![\w-])/.test(s)));
    expect(second.map((r) => `${MAIL_CSS}:${r.line}`), "the desktop mail stylesheet must not style a second plain-text class").toEqual([]);
  });
});
