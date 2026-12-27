/**
 * The mark a copy out of a Plainva editor leaves in its HTML (issue #209): the attribute that
 * names the copy, and its id. Its own module, so a paste that only asks whether the HTML is such
 * a copy (`htmlOnlyPaste`, `smartPaste.ts`) does not load the editor's clipboard code.
 */

/** The attribute that names the copy in the HTML fragment. */
export const COPY_ATTRIBUTE = "data-plainva-copy";

const COPY_ID_IN_HTML = new RegExp(`${COPY_ATTRIBUTE}\\s*=\\s*["']?([0-9A-Za-z-]{8,64})`);

/** The id of the copy the HTML names, or null. */
export function copyIdInHtml(html: string): string | null {
  if (!html.includes(COPY_ATTRIBUTE)) return null;
  return COPY_ID_IN_HTML.exec(html)?.[1] ?? null;
}
