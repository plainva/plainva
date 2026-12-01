/**
 * The characters that steer the direction a text is drawn in (Unicode Bidirectional Algorithm): the marks (ALM U+061C,
 * LRM U+200E, RLM U+200F), the embeddings and overrides with their end (U+202A–202E) and the isolates with theirs
 * (U+2066–2069). Nothing else in a plain text changes the order its characters stand in on screen.
 *
 * A mail's text outside its HTML part — the plain text, the subject, sender and recipients, the names of its files — is
 * shown by the app and read by the assistant without them (plan Umsetzung 0.9.x, B7; review B7-13, S-3: "read as on
 * screen or not at all"). Without them a text is drawn in the plain order of the algorithm, which is the order it is
 * read in: a word under an override no longer stands mirrored on screen while the assistant reads it as written, and two
 * numbers a mark turned round stand as they are written. The assistant's own fence removes every format character
 * (`stripInvisible`), these among them; the app's side removes these and no other, so a joiner or a soft hyphen keeps
 * drawing as it did.
 */
export const DIRECTION_STEERING_CLASS = "\\u061C\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069";

const STEERING = new RegExp(`[${DIRECTION_STEERING_CLASS}]`, "gu");

/** `text` without a character that steers its direction (`DIRECTION_STEERING_CLASS`). */
export function withoutDirectionSteering(text: string): string {
  return text.replace(STEERING, "");
}
