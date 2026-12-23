import i18n from "i18next";
import { errorText } from "./errorText";
import { logDiagnostic } from "../services/diagnosticsLog";

/**
 * What a folder picker of the vault or the device says when a level cannot be
 * listed (review of 2026-12-20, F2): one sentence in the reader's language,
 * the same in both shells. The reason itself goes to the diagnostics log,
 * cut of any parse excerpt before it is shortened (`errorText` cuts,
 * `logDiagnostic` redacts and shortens), never into the sheet.
 *
 * A cloud folder picker keeps the provider's own text: there the reason
 * (signed out, offline, no permission) tells the person what to do.
 */
export function folderListFailureText(err: unknown): string {
  logDiagnostic("folder-picker", errorText(err));
  return i18n.t("webDavPicker.folderUnreadable");
}
