import { isNoteLinkAddress } from "@plainva/core";
import { deliverNoteLink, logDiagnostic } from "@plainva/ui";
import { APP_URL } from "./appScheme";
import { handleOAuthRedirect } from "./oauthService";
import { handlePimOAuthRedirect } from "./pim/pimOAuth";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * Where a URL on the app's own scheme goes (`com.plainva.app://…`, see
 * `appScheme.ts` for the Labs build).
 *
 * Its own module because this is a LIST, and lists in `App.tsx` are what the
 * structure ratchet exists to stop — the shell's job is to hand the URL over,
 * not to know every kind there is. It moved out when the widgets added a
 * fourth kind (plan Widgets, W3) and the shell hit its budget, which is
 * exactly the moment the ratchet is for.
 *
 * The order matters in one place: the calendar's OAuth handler looks first,
 * and it only consumes a redirect that matches its own pending state — so
 * anything it does not recognise falls through to the sync handler.
 */
export async function routeAppUrl(url: string): Promise<void> {
  logDiagnostic("app-url", describeAppUrl(url));
  // A note link (`plainva://open?…`, F2): first, because the sign-in handlers
  // below take any address they do not know for an answer to a sign-in. It
  // waits in the inbox until a vault is open (`useNoteLinkReceiver`).
  if (isNoteLinkAddress(url)) {
    deliverNoteLink(url);
    return;
  }
  // Launcher shortcuts (package J) ride the app scheme.
  if (url.startsWith(`${APP_URL}shortcut/`)) {
    const which = url.split("/").pop();
    window.dispatchEvent(new CustomEvent("m-shortcut", { detail: { which } }));
    return;
  }
  // A tapped widget row (plan Widgets, W3). The URL carries a position, never
  // a path — resolving it belongs to the service that wrote the table.
  if (url.startsWith(`${APP_URL}widget/open/`)) {
    await loadPart(() => import("./widgetService"))
      .then((m) => m.routeWidgetOpen(url))
      .catch(() => {});
    return;
  }
  // The way back from a sign-in to a remote MCP server (plan KI-Harness P4.5). The native side decides
  // whether it is the answer to what was begun; this only hands it over.
  if (url.startsWith(`${APP_URL}mcp/`)) {
    await loadPart(() => import("./ai/mobileMcpBrowser"))
      .then((m) => m.handleMcpOAuthRedirect(url))
      .catch(() => {});
    return;
  }
  if (await handlePimOAuthRedirect(url)) return;
  void handleOAuthRedirect(url);
}

/**
 * What arrived, for the diagnostics export: the address without its query and
 * the names of the parameters (`code`, `state`, `error`), never their values -
 * a sign-in that "came back to the same screen" must show whether its answer
 * reached the app at all (device finding 2026-10-28).
 */
export function describeAppUrl(url: string): string {
  const [address, query = ""] = url.split(/[?#]/, 2);
  const names = [...new URLSearchParams(query).keys()];
  return names.length ? `${address} (${names.join(", ")})` : address;
}
