/**
 * The characters that steer the direction a text is drawn in (Unicode Bidirectional Algorithm): the marks (ALM U+061C,
 * LRM U+200E, RLM U+200F), the embeddings and overrides with their end (U+202A–202E) and the isolates with theirs
 * (U+2066–2069). The one definition of them, for the pass that measures what the reader shows (`screenOrder.ts`): a
 * flow with one of them is no plain flow.
 *
 * Nothing in the app removes them from a mail (review B7-14, rule 4): the subject, the names, the plain text and the
 * names of a mail's files are shown and written as the mail has them, and the assistant reads only the words of them
 * that stand on screen in reading order (`fieldsInEngine.ts`).
 */
export const DIRECTION_STEERING_CLASS = "\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069";
