/**
 * Shared mail core (feinplan G0.1) — everything above the platform seam:
 * account model, backend branching, folder logic, MIME/reply building,
 * sanitising and the compose text operations. Exposed as its own subpath
 * (`@plainva/ui/mail`) rather than through the main barrel so that a shell
 * which does not use mail never pulls in DOMPurify & friends.
 *
 * A shell must call `setMailPlatform({ transport, http })` before the first
 * mail call.
 */

export * from "./types";
export * from "./transport";
export * from "./credentialsError";
export * from "./mailErrorText";
export * from "./mailAccounts";
export * from "./mailboxSignIn";
export * from "./imapMailboxForm";
export * from "./orphanedMailAccounts";
export * from "./useOrphanedMailAccounts";
export * from "./gmailAccount";
export * from "./mailClient";
export * from "./graphMail";
export * from "./checkMailbox";
export * from "./mailOut";
export * from "./addressList";
export * from "./junk";
export * from "./remoteImages";
export * from "./mailLinks";
export * from "./mailtoDraft";
export * from "./MailLinkViews";
export * from "./sieveScript";
export * from "./net/sieve";
export * from "./vacation";
export * from "./rules";
export * from "./sieveRules";
export * from "./graphRules";
export * from "./sieveSync";
export * from "./mailboxReplacement";
export * from "./mailboxDuplicates";
export * from "./defaultMailAccount";
export * from "./replyQuote";
export * from "./messageText";
export * from "./mailSanitize";
export * from "./engineShared";
export * from "./whiteSpace";
export * from "./mailCanvas";
export * from "./frameFit";
export * from "./listNavigation";
export * from "./bulkActions";
export * from "./MailBulkReport";
export * from "./MailHeadLimitNotice";
export * from "./inviteIcs";
export * from "./composeMarkdown";
export * from "./composeSession";
export * from "./composeLinks";
export * from "./composeChange";
export * from "./carriedFiles";
export * from "./useCarriedFiles";
export * from "./attachmentSave";
export * from "./mailCapture";
export * from "./replyNote";
export * from "./mailCache";
export * from "./autoRead";
export * from "./snooze";
export * from "./unsubscribe";
export * from "./undoSend";
export * from "./heldSend";
export * from "./threading";
export * from "./unified";
export * from "./net/socket";
export * from "./net/mime";
export * from "./net/headerLines";
export * from "./net/charsets";
export * from "./net/mimeBuild";
export * from "./net/imap";
export * from "./net/smtp";
export * from "./net/sessionPool";
export * from "./net/socketTransport";
export * from "./net/lazySocketTransport";
export * from "./mailTree";
export * from "./mailRefs";
export * from "./graphCall";
export * from "./newestPage";
export * from "./listAnchor";
