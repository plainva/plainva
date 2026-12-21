import i18n from "i18next";
import { connectionFailureCode, withoutParseExcerpt } from "@plainva/core";

/** Shared across setup dialogs and both shells' running sync status. */
export function connectionErrorText(error: unknown): string | null {
  const code = connectionFailureCode(error);
  if (!code) return null;
  return i18n.t(`connectionFailure.${code}`, { defaultValue: code });
}

/**
 * A failure as both shells' sync status line shows, keeps in its history and
 * logs it: the connection's own words where there are some, and never what a
 * parse failure quoted (review F-B1: the phone's line did not cut).
 */
export function syncLineText(message: string): string {
  return withoutParseExcerpt(connectionErrorText(message) ?? message);
}
