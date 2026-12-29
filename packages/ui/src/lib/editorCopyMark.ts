/**
 * The mark a copy out of a Plainva editor leaves in its HTML (issue #209): the attribute that
 * names the copy, and its id. Its own module, so a paste that only asks whether the HTML is such
 * a copy (`htmlOnlyPaste`, `smartPaste.ts`) does not load the editor's clipboard code.
 */

/** The attribute that names the copy in the HTML fragment. */
export const COPY_ATTRIBUTE = "data-plainva-copy";

/**
 * The attribute in an element's tag, never the words in a text (review 4, F-A): a text that tells of
 * `data-plainva-copy=…` names no copy. The id ends where the attribute's value ends.
 */
const COPY_ID_IN_HTML = new RegExp(`<[A-Za-z][^<>]*?\\s${COPY_ATTRIBUTE}\\s*=\\s*(["']?)([0-9A-Za-z-]{8,64})\\1(?=[\\s/>])`);

/** The id of the copy the HTML names in an element's attribute, or null. */
export function copyIdInHtml(html: string): string | null {
  if (!html.includes(COPY_ATTRIBUTE)) return null;
  return COPY_ID_IN_HTML.exec(html)?.[2] ?? null;
}
