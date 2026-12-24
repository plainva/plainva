import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Ban, BellOff, Copy, ExternalLink, FileText, Link2, ListChecks, Mail, MailOpen, MoreVertical, Paperclip, PenLine, Reply, ReplyAll, Forward, Star, Trash2, TriangleAlert } from "lucide-react";
import { AreaBoundary, Banner, Button, createTaskInDatabase, DockedToolbar, EmptyState, formatDateAndTime, getPlatformServices, ICON, IconButton, plainvaProducer, toast, useStableHandler, type LinkTarget } from "@plainva/ui";
import type { ForwardSource, MailAccountConfig, MailMessage, MailboxInfo } from "@plainva/ui/mail";
import { MailHeadLimitNotice, parseUnsubscribe, preferredRoute, mailErrorText, senderOrUnknown } from "@plainva/ui/mail";
import {
  applyFrameFit,
  attachMailLinks,
  LinkTargetText,
  MailPlainText,
  messageJunkState,
  remoteImagesDecision,
  buildMailFrameDoc,
  useMailCanvas,
  buildReplyBody,
  buildForwardBody,
  replyFieldText,
  replyTarget,
  replyAllRecipients,
  cacheMessage,
  cachedMessage,
  captureMailAsNote,
  writeReplyNote,
  fetchRawMessage,
  addEmlToMailNote,
  mailCaptureNotice,
  mailtoDraft,
  mailDayKey,
  fetchAttachment,
  forwardSource,
  formatAttachmentSize,
  saveMailAttachment,
  deleteMessagePermanently,
  fetchMessage,
  isTrashMailbox,
  pickTrashFolder,
  isJunkFolder,
  listMailboxesFor,
  mailFolderLabel,
  listEnvelopes,
  moveMessage,
  mailBodyView,
  setMessageFlagged,
  setMessageSeen,
  AUTO_READ_DELAY_MS,
  shouldScheduleAutoRead,
  actionRef,
  mailRef,
  type ActionRow,
  type MailRef,
} from "@plainva/ui/mail";

/** No hold — hoisted so the effect below does not allocate on every render. */
const EMPTY_HOLD: ReadonlySet<string> = new Set();
import { mConfirm } from "../services/mobileDialogs";
import { phoneTemplateVault } from "../services/templateVault";
import { LONG_PRESS_MS } from "../lib/useLongPress";
import { haptics } from "../services/haptics";
import { runJunkAction } from "./mail/junkAction";
import { listMobileMailAccounts, mailVaultId } from "../services/mail/mailRuntime";
import { mobileMailAccountAliases } from "../services/mail/mailAliases";
import { isImapUnavailable } from "../services/mail/mobileMailPlatform";
import { getMobileSettings } from "../services/mobileSettings";
import { configuredNoteType } from "../services/newNote";
import { sendTaskToProviderList } from "../services/pim/taskToProvider";
import { vaultTextFiles, type MobileVault } from "../services/vaultService";
import { AppBar } from "../components/AppBar";
import { mailStatus } from "./mail/mailStatus";
import { RowActionSheet } from "../components/RowActionSheet";
import { undoMoveToTrash } from "./mail/undoMove";

/**
 * Reading one message (mail feinplan G1). Two things carry over unchanged from
 * the desktop because they are safety decisions, not styling:
 *
 *  - the body is sanitised and rendered in a sandboxed frame with remote
 *    content BLOCKED by default; loading images is a per-message opt-in.
 *  - "Save as note" is the anchor-first capture, so capturing twice opens the
 *    existing note instead of piling up copies.
 *
 * Flagging, moving and deleting are deliberately NOT here yet: they belong
 * with multi-select in G3, and a star that always starts empty (the envelope
 * flag is not part of a fetched message) would be a lying control.
 */
export function MailMessageScreen({
  vault,
  accountId,
  mailbox,
  messageId,
  onBack,
  onOpenNote,
  onReply,
  flagged: initialFlagged = false,
  seen: initialSeen = false,
  uidValidity,
  proof,
  onStale,
}: {
  vault: MobileVault;
  accountId: string;
  mailbox: string;
  messageId: string;
  onBack: () => void;
  onOpenNote: (path: string) => void;
  /** `forward` names the message a forward was made from, so the composer can
   *  fetch its files — a reference, never the files themselves. */
  onReply: (draft: { accountId: string; to: string; subject: string; body: string; forward?: ForwardSource }) => void;
  /** Envelope flag from the list — a fetched message carries none, so the star
   *  would otherwise always start empty (the reason G1 left it out). */
  flagged?: boolean;
  /** Read state from the list, for the same reason: without it the auto-read
   *  timer would re-mark an already read message on every visit. */
  seen?: boolean;
  /** The epoch the list read the number under; or, where it knew none, what
   *  proves the message after a fresh read (plan `mail-einzelaktion-epoche`). */
  uidValidity?: number;
  proof?: ActionRow;
  /** An IMAP message with neither: a path from before the epoch was kept. */
  onStale?: (place: { accountId: string; mailbox: string }) => void;
}) {
  const { t, i18n } = useTranslation();
  const [account, setAccount] = useState<MailAccountConfig | null>(null);
  const [message, setMessage] = useState<MailMessage | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Bumped by the error state's retry — the loader is an effect (N7). */
  const [reload, setReload] = useState(0);
  const [showRemote, setShowRemote] = useState(false);
  const [busy, setBusy] = useState(false);
  const [flagged, setFlagged] = useState(initialFlagged);
  const [seen, setSeen] = useState(initialSeen);
  /** Set when the reader turned this message unread BY HAND — it then stays
   *  unread until the message is left and opened again (autoRead.ts). Only one
   *  message is open on a phone, so a flag does what the desktop set does. */
  const [held, setHeld] = useState(false);
  const [stale, setStale] = useState(false);
  const [menu, setMenu] = useState(false);
  const vaultId = mailVaultId();
  /**
   * The reference every action here takes: the epoch the list named, or the
   * one a fresh read proves for the row it was opened from (`actionRef`).
   * Kept once found — the message does not change its epoch while it is open.
   */
  const ref = useRef<MailRef | null>(null);
  const refNow = useStableHandler(async (acct: MailAccountConfig): Promise<MailRef> => {
    if (ref.current) return ref.current;
    const known = mailRef(acct, messageId, uidValidity);
    const found = known ?? (await actionRef(vaultId ?? "", acct, mailbox, messageId, proof));
    ref.current = found;
    return found;
  });

  useEffect(() => {
    void listMobileMailAccounts().then((rows) => setAccount(rows.find((a) => a.id === accountId) ?? null));
  }, [accountId]);

  useEffect(() => {
    if (!vaultId || !account) return;
    if (!mailRef(account, messageId, uidValidity) && !proof) {
      onStale?.({ accountId, mailbox });
      return;
    }
    let cancelled = false;
    // Cache first (F4a): a message read once appears instantly while the fetch
    // runs. Remote images stay blocked either way, so nothing loads early.
    void cachedMessage(vault?.db, accountId, mailbox, messageId, uidValidity).then((warm) => {
      if (cancelled || !warm) return;
      setMessage((shown) => shown ?? warm);
    });
    void refNow(account)
      .then((at) => fetchMessage(vaultId, account, mailbox, at))
      .then((m) => {
        if (cancelled) return;
        setMessage(m);
        void cacheMessage(vault?.db, accountId, mailbox, m);
      })
      .catch(async (e) => {
        if (cancelled) return;
        // Offline: show the copy from when it was last read, and say so.
        const cached = await cachedMessage(vault?.db, accountId, mailbox, messageId, uidValidity);
        if (cached) {
          setMessage(cached);
          setStale(true);
        } else {
          setError(describe(e, t));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [vaultId, account, vault, accountId, mailbox, messageId, reload, t]);

  /**
   * The folder list. Needed for three answers the name alone cannot give:
   * whether THIS folder is the junk one (Graph localizes it to names no word
   * list matches — it states the role instead), where a reported message goes,
   * and — since M2 — whether remote images may load here at all. Loaded once
   * and kept, so the ⋮ label is right the first time it opens.
   */
  const [boxes, setBoxes] = useState<MailboxInfo[]>([]);
  useEffect(() => {
    let alive = true;
    if (!vaultId || !account) return;
    void listMailboxesFor(vaultId, account)
      .then((list) => alive && setBoxes(list))
      .catch(() => {
        /* The junk action asks again and reports properly when it fails. */
      });
    return () => {
      alive = false;
    };
  }, [vaultId, account]);

  // ONE rule for both shells (plan Befunde 06.10., M2): "always" does not
  // reach into the junk folder, and a folder that is not known yet — the list
  // above has not arrived — counts as junk.
  const alwaysRemote = getMobileSettings().mailRemoteImages === true;
  const remoteImages = useMemo(
    () =>
      remoteImagesDecision({
        always: alwaysRemote,
        once: showRemote,
        folder: messageJunkState({ accountId, mailbox }, { accountId, boxes }),
      }),
    [alwaysRemote, showRemote, accountId, mailbox, boxes]
  );
  const mailCanvas = useMailCanvas();
  const frame = useMemo(() => {
    if (!message) return null;
    // The body the reader shows (`mailBodyView`): an HTML part that shows
    // nothing leaves the text part, as the assistant reads it — in the one
    // pass the assistant and the quote share.
    const allowRemote = remoteImages.allow;
    const clean = mailBodyView(message, { allowRemoteImages: allowRemote });
    // A part the pass could not make safe is never shown as it came (`mailBodyView`).
    if (clean?.unreadable) return { unreadable: true as const };
    if (clean) {
      // The theme's canvas for a mail that sets no colours of its own (finding X3).
      return { unreadable: false as const, doc: buildMailFrameDoc(clean.html, { allowRemoteImages: allowRemote, canvas: mailCanvas }), blocked: clean.blockedRemote };
    }
    return null;
  }, [message, remoteImages.allow, mailCanvas]);

  /**
   * Fit the message into the width it was given (P5). Mail is written for a
   * desktop column, and a table that declares its own cell widths cannot be
   * talked down by CSS — so we scale the document instead of reflowing it,
   * which would rewrite the layout the sender chose. growHeight is on because
   * the page scrolls here: a frame with its own scroller would swallow the
   * gesture that is meant to move the page.
   */
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const fitFrame = useCallback(() => {
    const el = frameRef.current;
    // `reader`: the width a mail is shown in here — portrait, landscape, split view, tablet — is the one the assistant
    // measures its mails at too (B7, review S2).
    if (el) applyFrameFit(el, { growHeight: true, reader: true });
  }, []);

  /**
   * What a link in a message does on the phone (plan Befunde 06.10., M1).
   * Until now: nothing the app had decided — the WebView did whatever it does
   * with a link inside a sandboxed frame, and a plain-text mail had no links.
   *
   *  - a TAP opens the link through the app's own opener: a web address in the
   *    browser, a mail address in the composer;
   *  - a HOLD shows where it leads first — the same line the desktop shows in
   *    its link bar — with the two things one may want from an address.
   */
  const [linkSheet, setLinkSheet] = useState<LinkTarget | null>(null);
  const openLink = useStableHandler((link: LinkTarget) => {
    // A mail address: the composer, as on the desktop (`mailtoDraft`, open-items plan 3.82).
    const draft = mailtoDraft(link.href);
    if (draft) {
      onReply({ accountId, ...draft });
      return;
    }
    void getPlatformServices()
      .openExternal(link.href)
      .catch(() => toast.error(t("mail.linkOpenFailed")));
  });
  const holdLink = useStableHandler((link: LinkTarget, _at?: { x: number; y: number }) => {
    // A hold can start a native text selection; clear it so the sheet does not
    // open over marked text (same as every other hold, `useLongPress`).
    window.getSelection?.()?.removeAllRanges();
    frameRef.current?.contentWindow?.getSelection?.()?.removeAllRanges();
    haptics.medium();
    setLinkSheet(link);
  });
  const linkEvents = useMemo(() => ({ onOpen: openLink, onHold: holdLink, holdMs: LONG_PRESS_MS }), [openLink, holdLink]);
  const detachFrameLinks = useRef<(() => void) | null>(null);
  useEffect(() => () => detachFrameLinks.current?.(), []);
  const onFrameLoad = useCallback(() => {
    fitFrame();
    // A new document per message (and per image release): the listeners of
    // the previous one go with it.
    detachFrameLinks.current?.();
    const doc = frameRef.current?.contentDocument;
    detachFrameLinks.current = doc ? attachMailLinks(doc, linkEvents) : null;
  }, [fitFrame, linkEvents]);

  const copyLink = async (link: LinkTarget) => {
    try {
      await navigator.clipboard.writeText(link.href);
      toast.success(t("mail.linkCopied"));
    } catch (e) {
      toast.error(describe(e, t));
    }
  };

  // Rotating the phone changes the frame's width; without this the message
  // would stay at the scale it was measured at in the other orientation.
  useEffect(() => {
    const el = frameRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => fitFrame());
    observer.observe(el);
    return () => observer.disconnect();
  }, [fitFrame, frame]);

  /**
   * One reply draft, two recipient sets: the quoting is identical, only WHO
   * receives it differs. The attribution line is built here because it needs
   * the app language and date format — and it marks where the quote begins,
   * so a signature lands above the original rather than inside it.
   */
  /**
   * The shared auto-read rule (P4): a message left open for three seconds
   * counts as read — unless the reader turned it unread by hand, which holds
   * until the message is left and opened again. Before S1 the phone marked a
   * message read the instant it opened, so "unread" could not survive a look.
   */
  useEffect(() => {
    if (!vaultId || !account) return;
    if (!shouldScheduleAutoRead({ openId: messageId, hasBody: !!message, seen, heldUnread: held ? new Set([messageId]) : EMPTY_HOLD }))
      return;
    // Read once the server took it, as on the desktop (plan
    // `mail-aktion-nach-fehler`, B2): a write that failed leaves the message
    // unread, and the timer is not asked again until the message is opened anew.
    const timer = setTimeout(() => {
      void refNow(account)
        .then((at) => setMessageSeen(vaultId, account, mailbox, at, true))
        .then(() => setSeen(true))
        .catch(() => undefined);
    }, AUTO_READ_DELAY_MS);
    return () => clearTimeout(timer);
  }, [vaultId, account, mailbox, messageId, message, seen, held]);

  /**
   * The hold goes up synchronously, before the write — see applyManualSeen.
   * The read state itself changes once the server took it (B2): a failure
   * leaves it as it was, and says so.
   */
  const setSeenByHand = (next: boolean) => {
    setHeld(!next);
    if (!vaultId || !account) return;
    void refNow(account)
      .then((at) => setMessageSeen(vaultId, account, mailbox, at, next))
      .then(() => setSeen(next))
      .catch((e) => toast.error(describe(e, t)));
  };

  /** Spam / not spam (S12) — the folder list is loaded above. */
  const junkLabel = isJunkFolder(mailbox, boxes) ? t("mail.notJunk") : t("mail.reportJunk");

  const reportJunk = async () => {
    if (!vaultId || !account) return;
    setBusy(true);
    try {
      const out = await runJunkAction({
        vault: vaultId,
        account,
        folders: boxes,
        items: [{ mailbox, uid: messageId }],
        refOf: () => refNow(account),
        confirmCreate: () => mConfirm({ title: t("mail.junkNoFolderTitle"), message: t("mail.junkNoFolderMsg") }),
      });
      if (out.kind !== "done") {
        if (out.kind === "noTarget") toast.error(t("mail.junkNoFolder"));
        return;
      }
      const folder = mailFolderLabel(out.folder, boxes[0]?.delimiter);
      toast.success(
        out.direction === "notJunk"
          ? t("mail.junkCleared", { n: out.moved, folder })
          : out.flagged > 0
            ? t("mail.junkReported", { n: out.moved, folder })
            : t("mail.junkMovedOnly", { n: out.moved, folder }),
      );
      onBack();
    } catch (e) {
      toast.error(describe(e, t));
    } finally {
      setBusy(false);
    }
  };

  /** The ⋮ entries, hoisted so the JSX below stays a plain opening tag. */
  const menuActions = [
    seen
      ? { icon: <Mail size={ICON.head} />, label: t("mail.markUnread"), onClick: () => { setMenu(false); setSeenByHand(false); } }
      : { icon: <MailOpen size={ICON.head} />, label: t("mail.markRead"), onClick: () => { setMenu(false); setSeenByHand(true); } },
    { icon: <ListChecks size={ICON.head} />, label: t("mail.captureTask"), onClick: () => { setMenu(false); void capture("task"); } },
    { icon: <FileText size={ICON.head} />, label: t("mail.captureWithEml"), onClick: () => { setMenu(false); void capture("eml"); } },
    { icon: <Reply size={ICON.head} />, label: t("mail.replyNote"), testId: "mail-reply-note", onClick: () => { setMenu(false); void replyAsNote(); } },
    { icon: <Ban size={ICON.head} />, label: junkLabel, onClick: () => { setMenu(false); void reportJunk(); } },
    { icon: <Trash2 size={ICON.head} />, label: t("mail.delete"), danger: true, onClick: () => { setMenu(false); void remove(); } },
  ];

  const status = mailStatus({ error: null, unifiedErrors: [], stale, refreshing: false });

  const replyDraft = (to: string) => ({
    accountId,
    to,
    subject: message!.subject.toLowerCase().startsWith("re:") ? message!.subject : `Re: ${message!.subject}`,
    body: buildReplyBody(
      message!,
      message!.from
        ? t("mail.replyAttribution", {
            date: message!.dateTs > 0 ? new Date(message!.dateTs).toLocaleString(i18n.language) : "",
            sender: message!.from,
            defaultValue: "Am {{date}} schrieb {{sender}}:",
          })
        : "",
    ),
  });

  const toggleFlag = async () => {
    if (!vaultId || !account) return;
    const next = !flagged;
    setFlagged(next); // optimistic: the star must answer the tap at once
    try {
      await setMessageFlagged(vaultId, account, mailbox, await refNow(account), next);
    } catch (e) {
      setFlagged(!next);
      toast.error(describe(e, t));
    }
  };

  /** Trash, not shred: the message moves to the trash folder, exactly like the
   *  desktop. Only a message ALREADY in the trash is deleted for good. */
  const undoMove = async (trash: string, back: string) => {
    if (!vaultId || !account || !message) return;
    try {
      const out = await undoMoveToTrash(
        {
          listNewest: async (box, limit) => (await listEnvelopes(vaultId, account, box, 0, limit)).messages,
          moveMessage: async (from, found, to) => moveMessage(vaultId, account, from, await actionRef(vaultId, account, from, found.id, found), to),
        },
        { subject: message.subject, dateTs: message.dateTs, from: message.from },
        trash,
        back,
      );
      if (out === "ok") toast.success(t("mail.undone"));
      else toast.info(t("mail.undoNotFound"));
    } catch (e) {
      toast.error(describe(e, t));
    }
  };

  /**
   * Deleting, with a way back (S30).
   *
   * Moving to Trash is reversible by construction — the message is still there,
   * in another folder — so it offers an undo instead of a confirmation: a
   * question before every delete trains people to dismiss questions, and the
   * cost of a wrong tap here is one tap back.
   *
   * Deleting FROM Trash is not reversible, and keeps its confirmation. The two
   * must not look alike, because only one of them can be taken back.
   */
  const remove = async () => {
    if (!vaultId || !account) return;
    setBusy(true);
    try {
      const boxes = await listMailboxesFor(vaultId, account);
      // One rule with the list and the desktop: the role the server states
      // first, then the name (`pickTrashFolder`) — German Outlook's
      // "Gelöschte Elemente" was no trash here (open-items plan 3.110 no. 7).
      const trash = pickTrashFolder(boxes);
      const inTrash = isTrashMailbox(mailbox, boxes);
      if (inTrash) {
        if (!(await mConfirm({ title: t("mail.deleteForeverConfirm"), danger: true }))) return;
        await deleteMessagePermanently(vaultId, account, mailbox, await refNow(account));
        toast.success(t("mail.deleted"));
      } else if (trash) {
        const from = mailbox;
        await moveMessage(vaultId, account, mailbox, await refNow(account), trash);
        toast.success(t("mail.movedToTrash"), {
          label: t("common.undo"),
          run: () => void undoMove(trash, from),
        });
      } else {
        toast.error(t("mail.noTrashFolder"));
        return;
      }
      onBack();
    } catch (e) {
      toast.error(describe(e, t));
    } finally {
      setBusy(false);
    }
  };

  /** Saves an attachment into the vault, next to where captured mail lands —
   *  a phone has no "download folder" the app may write to, and a file inside
   *  the vault syncs with everything else. Where it goes and what it is called
   *  is the shared rule (`saveMailAttachment`): the desktop saves the same file
   *  to the same place. */
  const saveAttachment = async (index: number, name: string, mime: string) => {
    if (!vaultId || !account) return;
    setBusy(true);
    try {
      const base64 = await fetchAttachment(vaultId, account, mailbox, await refNow(account), index);
      const path = await saveMailAttachment(vault.files, getMobileSettings().mailFolder, name, base64, mime);
      // The index hears of the file now, not at the next full scan (finding 2026-10-12).
      void vault.reindexPaths([path]);
      toast.success(t("mail.attachmentSaved", { name: path }));
    } catch (e) {
      toast.error(describe(e, t));
    } finally {
      setBusy(false);
    }
  };

  /**
   * Filing a message into the vault (S30). Three destinations, because a mail
   * is not one kind of thing: a note to think in, a task to act on, and the
   * raw `.eml` for when the note is not enough — a signed message, an invoice,
   * anything that has to survive as the original.
   *
   * All three are anchor-first, so capturing the same mail twice reopens what
   * is there instead of making a second copy.
   */
  const capture = async (mode: "note" | "eml" | "task") => {
    if (!message || !account || !vaultId) return;
    setBusy(true);
    try {
      const folder = getMobileSettings().mailFolder || "Mail";
      if (mode === "task") {
        const dbPath = getMobileSettings().taskDatabase.trim();
        if (!dbPath) {
          toast.info(t("tasks.promoteNoDb"));
          return;
        }
        // The same creation path as a promoted checkbox and as "+ Entry", so
        // a task born from a mail is not subtly unlike the others.
        // Through the vault's save, as the task view creates one: the index
        // hears of the note at once (finding 2026-10-12).
        const res = await createTaskInDatabase({
          adapter: vaultTextFiles(vault),
          dbPath,
          title: message.subject.trim() || t("mail.noSubject"),
          noteType: configuredNoteType(),
          templateVault: await phoneTemplateVault(),
          dueDate: mailDayKey(message),
          trailer: message.from ? `\n${t("mail.fromLabel")}: ${message.from}\n` : undefined,
        });
        if (!res.ok) {
          toast.error(res.reason === "noFolder" ? t("tasks.promoteNoFolder") : t("tasks.promoteNoDb"));
          return;
        }
        // ...and, like every other task in that database, to the provider list
        // it names (C4, S17). Its failures are reported; they never cost the
        // note, which is already written.
        await sendTaskToProviderList(
          vaultTextFiles(vault),
          dbPath,
          res.notePath,
          message.subject.trim() || t("mail.noSubject"),
          mailDayKey(message)
        );
        toast.success(t("tasks.promoted", { name: message.subject }));
        onOpenNote(res.notePath);
        return;
      }
      // OKF 0.2 provenance (plan P3b): the capture names its producer, the
      // Message-ID becomes the note's source — same stamp as the desktop.
      // Asked for by hand, a note of this message that holds none of its text
      // gets it now (finding 2026-10-09, decision b) - a rule never.
      const res = await captureMailAsNote({ adapter: vault.files, message, accountId: account.id, mailbox, folder, generatedBy: await plainvaProducer("mail-capture"), fillEmpty: true, accountAliases: await mobileMailAccountAliases() });
      // The index hears of what was filed now, not at the next full scan (finding 2026-10-12).
      const filed = [res.path];
      // S20: what decides is whether a raw copy is already linked, not whether
      // the note happens to be new — one rule for both shells (`addEmlToMailNote`).
      const eml =
        mode === "eml"
          ? await addEmlToMailNote({ adapter: vault.files, message, note: res, folder, fetchRaw: async () => fetchRawMessage(vaultId, account, mailbox, await refNow(account)) })
          : { emlPath: null, added: false };
      if (eml.emlPath) filed.push(eml.emlPath);
      void vault.reindexPaths(filed);
      // An editor that holds the note takes what was written into it: the chain does not report its own writes.
      if (res.filled || eml.added) window.dispatchEvent(new CustomEvent("m-external-update", { detail: { path: res.path, vaultId: vault.vaultId } }));
      toast.success(t(mailCaptureNotice(res, eml.added), { name: res.path }));
      onOpenNote(res.path);
    } catch (e) {
      toast.error(describe(e, t));
    } finally {
      setBusy(false);
    }
  };

  /**
   * "Reply as note" (Sammelplan § 3.171 Nr. 6: the desktop's only): a vault
   * note addressed at the sender, the original quoted below, naming the
   * mailbox the message is in (E6) — the one building block of both shells.
   */
  const replyAsNote = async () => {
    if (!message || !account) return;
    setBusy(true);
    try {
      const path = await writeReplyNote({ files: vault.files, message, folder: getMobileSettings().mailFolder || "Mail", account });
      void vault.reindexPaths([path]);
      onOpenNote(path);
    } catch (e) {
      toast.error(describe(e, t));
    } finally {
      setBusy(false);
    }
  };

  const unsubRoute = useMemo(
    () => (message ? preferredRoute(parseUnsubscribe({ listUnsubscribe: message.listUnsubscribe, listUnsubscribePost: message.listUnsubscribePost })) : null),
    [message]
  );

  const unsubscribeNow = async () => {
    if (!unsubRoute) return;
    if (unsubRoute.kind === "mailto") {
      // A mailto route is a message the READER sends — it opens the composer
      // with the sender's own address and subject rather than going out unseen.
      onReply({ accountId: account?.id ?? "", to: unsubRoute.target, subject: unsubRoute.subject || "unsubscribe", body: "" });
      return;
    }
    let host = unsubRoute.target;
    try {
      host = new URL(unsubRoute.target).host;
    } catch { /* show the raw target */ }
    const ok = await mConfirm({ title: t("mail.unsubscribe"), message: t("mail.unsubscribeConfirm", { host }) });
    if (!ok) return;
    try {
      await getPlatformServices().openExternal(unsubRoute.target);
    } catch {
      toast.error(t("mail.unsubscribeFailed"));
    }
  };

  return (
    <div className="m-page m-page--mailmsg">
      {/* Flag stays in the header — it is the one action you take repeatedly
          while reading. Delete moved into ⋮ (S30): a destructive action one
          thumb-width from the back arrow is a mis-tap waiting to happen, and
          the menu is also where the two other capture destinations belong. */}
      <AppBar onBack={onBack} title={message?.subject || t("mail.noSubject")} actions={<><IconButton label={t("mail.flag")} active={flagged} onClick={() => void toggleFlag()}>
          <Star size={ICON.head} className={flagged ? "m-mailrow-flag" : undefined} />
        </IconButton>
        <IconButton label={t("common.moreActions")} data-testid="mail-message-menu" onClick={() => setMenu(true)}>
          <MoreVertical size={ICON.head} />
        </IconButton></>} />

      {menu && (
        <AreaBoundary area="sheet:rowAction" size="dialog" exit={{ label: t("common.close"), onExit: () => setMenu(false) }}>
        <RowActionSheet actions={menuActions} onClose={() => setMenu(false)} title={message?.subject ?? ""} />
        </AreaBoundary>
      )}

      {/* Where a held link leads (M1): the target in full, its host
          emphasised, then what one may do with it. What opens — and what is
          copied — is the address as written, a Safe Link included. */}
      {linkSheet && (
        <AreaBoundary area="sheet:rowAction" size="dialog" exit={{ label: t("common.close"), onExit: () => setLinkSheet(null) }}>
        <RowActionSheet
          actions={[
            {
              icon: linkSheet.kind === "mailto" ? <PenLine size={ICON.head} /> : <ExternalLink size={ICON.head} />,
              label: linkSheet.kind === "web" ? t("mail.linkOpenBrowser") : linkSheet.kind === "mailto" ? t("mail.newMessage") : t("mail.linkOpen"),
              testId: "mail-link-open",
              onClick: () => { const link = linkSheet; setLinkSheet(null); openLink(link); },
            },
            {
              icon: <Copy size={ICON.head} />,
              label: t("mail.linkCopy"),
              testId: "mail-link-copy",
              onClick: () => { const link = linkSheet; setLinkSheet(null); void copyLink(link); },
            },
          ]}
          detail={
            <p className="m-linksheet-target" data-testid="mail-link-sheet" data-warn={linkSheet.textHost ? "" : undefined}>
              {linkSheet.textHost ? <TriangleAlert size={ICON.ui} aria-hidden /> : <Link2 size={ICON.ui} aria-hidden />}
              <LinkTargetText link={linkSheet} />
            </p>
          }
          onClose={() => setLinkSheet(null)}
          title=""
        />
        </AreaBoundary>
      )}

      {error ? (
        /* Fetching a message fails for reasons that pass — no network, a
           sleeping server. The state said so and offered nothing; going back
           and in again was the only retry there was (N7). */
        <EmptyState
          action={
            <Button
              data-testid="mail-message-retry"
              onClick={() => {
                setError(null);
                setReload((n) => n + 1);
              }}
              variant="tonal"
            >
              {t("sync.retryNow")}
            </Button>
          }
          icon={<FileText size={ICON.head} />}
        >
          {error}
        </EmptyState>
      ) : !message ? (
        <p className="m-hint">{t("common.loading", { defaultValue: "…" })}</p>
      ) : (
        <>
          {/* Same ranking as the list (S30), so both surfaces phrase it alike. */}
        {status && (
          <Banner kind={status.kind === "info" ? "info" : status.kind} rounded>
            {status.raw ?? t(status.key, status.values)}
          </Banner>
        )}

          {/* Set only by the desktop's parser today (parity catalog `mail-header-limits`); shown alike wherever it is set. */}
          <MailHeadLimitNotice message={message} rounded />

          <div className="m-mailmeta">
            <p className="m-mailmeta-from">{senderOrUnknown(message.from, t("mail.unknownSender"))}</p>
            <p className="m-mailmeta-to">{message.to}</p>
            {/* The day as before, the clock through the one formatter (finding X4): no seconds, one spelling. */}
            <p className="m-mailmeta-date" data-testid="mail-reader-date">
              {message.dateTs ? formatDateAndTime(message.dateTs, { language: i18n.language, date: { year: "numeric", month: "numeric", day: "numeric" } }) : ""}
            </p>
          </div>

          {/* The way out the SENDER declared (S23) — never one guessed from
              the body, and never performed silently. */}
          {unsubRoute && (
            <Button variant="ghost" onClick={() => void unsubscribeNow()} data-testid="mail-unsubscribe">
              <BellOff size={ICON.ui} /> {t("mail.unsubscribe")}
            </Button>
          )}

          {/* In the junk folder the hint names the REASON (M2): "always load"
              is on and still nothing loaded — without the reason that reads as
              a setting that does not work. Elsewhere the one button stays. */}
          {frame && !frame.unreadable && frame.blocked && !remoteImages.allow ? (
            remoteImages.blockedAsJunk ? (
              <Banner
                actions={
                  <Button data-testid="mail-show-images" onClick={() => setShowRemote(true)} size="sm" variant="ghost">
                    {t("mail.showImagesOnce")}
                  </Button>
                }
                kind="info"
                rounded
              >
                <span data-testid="mail-blocked-junk">{t("mail.remoteBlockedJunk", { n: frame.blocked })}</span>
              </Banner>
            ) : (
              <Button data-testid="mail-show-images" variant="ghost" onClick={() => setShowRemote(true)}>
                {t("mail.showImages")}
              </Button>
            )
          ) : null}

          {frame && !frame.unreadable ? (
            <iframe
              ref={frameRef}
              className="m-mailframe"
              /* allow-same-origin WITHOUT allow-scripts, exactly as the desktop
                 viewer does it: the mail HTML still cannot run a single line of
                 code (no scripts, no forms, no remote content under the frame's
                 own CSP), but the parent can reach the document to measure it.
                 Without that reach a newsletter built on a fixed 600px table
                 showed its left third and the rest was unreachable. */
              sandbox="allow-same-origin"
              onLoad={onFrameLoad}
              srcDoc={frame.doc}
              title={message.subject || "E-Mail"}
            />
          ) : (
            <MailPlainText
              className="m-mailtext"
              data-testid="mail-text"
              events={linkEvents}
              text={frame?.unreadable ? t("mail.bodyUnreadable") : (message.text ?? "")}
            />
          )}

          {message.attachments.length > 0 && (
            <ul className="m-maillist m-mailattach">
              {message.attachments.map((a) => (
                <li key={a.index}>
                  <button
                    type="button"
                    className="m-row"
                    disabled={busy}
                    onClick={() => void saveAttachment(a.index, a.name, a.mime)}
                  >
                    <Paperclip size={ICON.ui} />
                    <span className="m-linestack">
                      {a.name}
                      <small>{formatAttachmentSize(a.size, i18n.language)}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          <DockedToolbar aria-label={t("mail.messageActions")} className="m-mail-actions">
            <Button variant="tonal" onClick={() => onReply(replyDraft(replyFieldText(replyTarget(message))))}>
              <Reply size={ICON.ui} />
              {t("mail.reply")}
            </Button>
            {/* Reply-all and forward (S28). Both rules were already shared and
                already tested — the phone simply never called them, so a thread
                answered from the phone quietly dropped everyone but the sender
                and a message could not be passed on at all. */}
            <Button variant="tonal" onClick={() => onReply(replyDraft(replyAllRecipients(message, account?.user ?? "")))}>
              <ReplyAll size={ICON.ui} />
              {t("mail.replyAll")}
            </Button>
            <Button
              variant="tonal"
              onClick={() =>
                onReply({
                  accountId,
                  to: "",
                  subject: `Fwd: ${message.subject.trim().replace(/^(fwd|wg):\s*/i, "")}`.trim(),
                  body: buildForwardBody(message),
                  // The files of the original go along — by reference: the
                  // composer fetches them and says for each how far it is.
                  forward: forwardSource(accountId, mailbox, message),
                })
              }
            >
              <Forward size={ICON.ui} />
              {t("mail.forward")}
            </Button>
            <Button variant="primary" disabled={busy} onClick={() => void capture("note")}>
              <FileText size={ICON.ui} />
              {t("mail.captureNote")}
            </Button>
          </DockedToolbar>
        </>
      )}
    </div>
  );
}

/** IMAP has its own message where no socket exists (the web dev server). */
function describe(e: unknown, t: (k: string) => string): string {
  if (isImapUnavailable(e)) return t("mail.imapMobileUnavailable");
  // See MailListScreen: the core names what it can, once, for both shells.
  return mailErrorText(e, t);
}
