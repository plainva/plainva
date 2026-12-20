/**
 * "The mail may be stale: read it again." Sent when the app comes back to the
 * front (`onAppForeground`), the one moment on a phone when mail can have
 * arrived unseen — a phone runs no timer in the background, and the sockets
 * were dropped on the way out.
 *
 * Its own word on purpose (plan `mail-abruf`, 2026-12-18): the mail list used
 * to read itself again on every `m-vault-changed`, and that event fires for
 * each sync run, each index update and each note saved, none of which says
 * anything about the mailbox. Only this constant lives here, so the start
 * code that sends it does not load mail code.
 */
export const MAIL_DUE_EVENT = "m-mail-due";
