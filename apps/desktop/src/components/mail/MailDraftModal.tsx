import { checkedContentPath } from "@plainva/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { askDiscard, Banner, Button, ChipField, FloatingWindow, ICON, IconButton, mailboxesSwitchedOn, Select, TextInput, templateBodyOf, toast } from "@plainva/ui";
import { CLOUD_ACCOUNTS_EVENT, loadCloudAccounts } from "../../services/cloudAccounts";
import { AlertTriangle, Ban, FileText, Paperclip, RefreshCw, RotateCw, SquareArrowOutUpRight, X } from "lucide-react";
import { useVault } from "../../contexts/VaultContext";
import { keepUnchangedAccounts, listMailAccounts, loadMailAccountAliases, mailSendRoute, onMailAccountsChanged, pickDefaultMailAccount, resolveMailAccountAlias, senderForAddress, type MailAccountConfig } from "@plainva/ui/mail";
import { loadDefaultMailAccount } from "../../services/mail/defaultMailAccount";
import { listMailboxesFor } from "@plainva/ui/mail";
import { resolveDraftsMailbox, bytesToBase64, guessAttachmentMime, mailFolderLabel, senderKey, senderOptions, splitSenderKey, withSignature, withoutSignature, type MailAttachment } from "@plainva/ui/mail";
import { ComposeEditor } from "./ComposeEditor";
import { TemplatePickerModal } from "../TemplatePickerModal";
import { applyTemplateInteractive } from "../../services/templateInteractive";
import { submitDraft, submitSend } from "../../services/mail/sendQueue";
import { createAttempt } from "../../services/attempt";
import type { ComposeSnapshot } from "../../services/mail/composeHandoff";
import { holdComposeDraft } from "../../services/mail/composeHost";
import { composeChanged, splitRecipients, type ComposeContent } from "@plainva/ui/mail";
import { attachedFileNote, carriedFailureText, carriedLimitText, carriedRowNote, leftBehindText, sendableAttachment, useCarriedFiles, type CarriedRow, type ForwardSource } from "@plainva/ui/mail";
import { appConfirm } from "../../services/appDialogs";
import { holdWindowClose } from "../../services/windowCloseGuard";
import "./mail.css";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * Compose window (mail-client E3, real reply/forward/new-message). A proper
 * mail composer as a FREE-FLOATING window: draggable by its header, resizable
 * from the bottom-right grip, non-modal (does not dim/block the app — work
 * beside it), remembers its position/size for the session, closable via X or
 * Escape. The message body is a Markdown editor with a formatting toolbar and a
 * `/` slash-command menu (see ComposeEditor). Two ways OUT: SEND directly by
 * the account's route (its SMTP submission host, or Graph for a Microsoft
 * mailbox), or append the message as a \Draft into the mailbox for the mail
 * program to send.
 */

interface MailDraftModalProps {
  /** Prefill: subject + the message body (Markdown). */
  subject: string;
  markdown: string;
  /** Optional file attachments (E5 note-as-attachment, E6 invite). */
  attachments?: MailAttachment[];
  /** Optional recipient prefill (reply / reply-all / invite attendees). */
  initialTo?: string;
  /**
   * Optional Cc/Bcc prefill (AI harness P5-6: a drafted mail the user opens
   * here names every recipient). With either set, the Cc row opens — a
   * recipient that is filled in is never out of sight.
   */
  initialCc?: string;
  initialBcc?: string;
  /**
   * The mailbox the draft is written from: the one a reply's message is in,
   * the one that is open in the mail view (finding 2026-10-09). The composer
   * starts with it and with its signature. Read once, when the composer
   * opens. Where nobody names one — a note sent by mail, an invitation — or
   * the named one is gone, it starts with the first mailbox that is stored.
   */
  initialAccountId?: string;
  /**
   * The address to send from, where the draft names one: a reply note's
   * `mailbox:` (decision E6). The mailbox that sends as it starts, with that
   * address, ahead of `initialAccountId`; where none does, that decides.
   */
  initialFromAddress?: string;
  /**
   * The message this composer forwards, by reference: its files are loaded
   * here, after the window is up, and each says what is with it
   * (`carriedFiles.ts`). A composer that changed windows brings them in
   * `restore` instead.
   */
  forward?: ForwardSource;
  /**
   * How this composer is framed (multi-window P3). `floating` is the default —
   * a movable window inside the app, unchanged from before. `window` means the
   * composer IS the window: the OS frame and the aux title bar are the chrome,
   * so it fills the height and Escape belongs to the window, not to a dialog.
   */
  variant?: "floating" | "window";
  /**
   * A composer that was popped out picks up exactly where the writer left off —
   * including which sender was chosen and whether the Cc row was open. When
   * this is set the fields are NOT initialised from the account list.
   */
  restore?: ComposeSnapshot;
  /** Offered as a pop-out button when set (floating variant only). */
  onPopOut?: (snapshot: ComposeSnapshot) => void;
  /**
   * Told once what the writer did with the mail (AI harness P5-6): the
   * transport took it (`sent` — after the undo window, so a send that is taken
   * back tells nothing), it was stored as a draft at the account (`saved`), or
   * it moved to a window of its own (`opened`). A composer that is just closed
   * tells nothing — whoever opened it keeps what it had.
   */
  onDone?: (how: "sent" | "saved" | "opened") => void;
  /**
   * The composer waits: it keeps everything written and draws nothing
   * (finding 2026-10-09). Set by the host while the vault under it is loaded
   * again and the shell is replaced by the loading screen — a composer one
   * could still send from, over a vault that is half taken apart, would be the
   * wrong thing to leave standing, and one that was gone afterwards worse.
   */
  suspended?: boolean;
  onClose: () => void;
}

/** The committed recipients plus a typed-but-not-yet-chipped one, comma-joined. */
function foldRecips(val: string, draft: string): string {
  return (draft.trim() ? [...splitRecipients(val), draft.trim()] : splitRecipients(val)).join(", ");
}

/**
 * A typed-but-not-yet-chipped recipient confirmed the way its field confirms
 * it (`ChipField`: Enter, a separator, leaving the field): parsed, and an
 * address that is already a chip is not added a second time.
 */
function confirmRecips(val: string, draft: string): string {
  return [...new Set([...splitRecipients(val), ...splitRecipients(draft)])].join(", ");
}

/**
 * A calendar file that arrived AS an invitation ("send event by mail"): its
 * type names the method. A calendar file that is merely on the draft — one
 * attached by hand, one that came with a forwarded mail — is a file.
 */
function isInvitation(file: MailAttachment): boolean {
  return /^text\/calendar\s*;.*\bmethod=/i.test(file.mime);
}

/** The glyph a file of the original carries: its state, never colour alone. */
function carriedIcon(row: CarriedRow) {
  if (row.state === "loading") return <RefreshCw size={ICON.meta} className="spin-animation" />;
  if (row.state === "failed") return <AlertTriangle size={ICON.meta} />;
  if (row.state === "left") return <Ban size={ICON.meta} />;
  return <Paperclip size={ICON.meta} />;
}

export function MailDraftModal({ subject: initialSubject, markdown, attachments, initialTo, initialCc, initialBcc, initialAccountId, initialFromAddress, forward, variant = "floating", restore, onPopOut, onDone, suspended = false, onClose }: MailDraftModalProps) {
  const { t, i18n } = useTranslation();
  const { vaultPath, vaultAdapter } = useVault();
  const [accounts, setAccounts] = useState<MailAccountConfig[]>([]);
  /** False until the mailboxes were read once: an empty list is not "none yet". */
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [accountId, setAccountId] = useState(restore?.accountId ?? "");
  /** Chosen sender address within that account (an alias, or its own). */
  const [fromAddress, setFromAddress] = useState(restore?.fromAddress ?? "");
  const [mailboxes, setMailboxes] = useState<string[]>([]);
  const [folderDelimiter, setFolderDelimiter] = useState<string | undefined>(undefined);
  const [mailbox, setMailbox] = useState(restore?.mailbox ?? "");
  const [to, setTo] = useState(restore?.to ?? initialTo ?? "");
  // Recipients render as chips (like the event attendee field); each stays a
  // comma-joined string for the SMTP/IMAP layer. `*Draft` is the text in flight.
  const [toDraft, setToDraft] = useState("");
  const [cc, setCc] = useState(restore?.cc ?? initialCc ?? "");
  const [ccDraft, setCcDraft] = useState("");
  const [bcc, setBcc] = useState(restore?.bcc ?? initialBcc ?? "");
  const [bccDraft, setBccDraft] = useState("");
  const [showCc, setShowCc] = useState(restore?.showCc ?? Boolean(initialCc?.trim() || initialBcc?.trim()));
  const [subject, setSubject] = useState(restore?.subject ?? initialSubject);
  const [body, setBody] = useState(restore?.body ?? markdown);
  const [attach, setAttach] = useState<MailAttachment[]>(restore?.attachments ?? attachments ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * The files of a forwarded original. A forward used to carry the text of the
   * original and none of its files; they are fetched here, after the window is
   * up, and each chip says whether its file is on its way, here, did not come
   * or stays behind. The bound a file is held against is the SENDING
   * mailbox's, so choosing another sender can change what goes — for a file of
   * the original and for one attached by hand alike.
   */
  const sender = accounts.find((a) => a.id === accountId) ?? null;
  const carried = useCarriedFiles({
    vaultPath,
    source: forward,
    restore: restore?.carried,
    accounts: accountsLoaded ? accounts : null,
    sender,
    others: attach,
  });
  const { snapshot: carriedSnapshot } = carried;
  /** Send and Save draft wait while a file of the original is on its way. */
  const waiting = carried.loading;
  /**
   * What the composer opened with — the state the leave question measures
   * against (finding 2026-10-09). Taken from what the fields FIRST held, so
   * whatever a field is prefilled from is part of it by construction. Two
   * things move it afterwards: the composer's own changes to the body (the
   * signature it puts in, and swaps when the sender changes) are made to this
   * body too, so the two differ exactly when a person changed something; and a
   * composer that was popped out brings the state its first window opened
   * with, because a draft does not become untouched by changing windows.
   */
  const [opened, setOpened] = useState<ComposeContent>(
    () => restore?.opened ?? { to, cc, bcc, subject, body, attachments: attach },
  );
  // The shared rule, the same one the phone asks its leave guard with. A typed
  // but not yet confirmed recipient counts: it is something someone wrote. The
  // files of a forwarded original are named, not held: whether one has arrived
  // yet is not a change, taking one off is.
  const changed = composeChanged(
    { ...opened, carried: carried.openedIndexes },
    {
      to: foldRecips(to, toDraft),
      cc: foldRecips(cc, ccDraft),
      bcc: foldRecips(bcc, bccDraft),
      subject,
      body,
      attachments: attach,
      carried: carried.indexes,
    },
  );

  /**
   * "Discard your input?" — asked before a changed draft is thrown away. The
   * question every dialog with typed input asks (`askDiscard`, shared since
   * 2026-11-02), one at a time: a second way out taken while it stands
   * (Escape, then the window's own close button) joins the open question.
   */
  const confirmDiscard = useCallback((): Promise<boolean> => askDiscard(t("mobile.leaveCompose")), [t]);

  /**
   * The way out that discards: Escape, the close button, "Cancel". It asks when
   * the draft was changed and only then (finding 2026-10-09) — until then all
   * three dropped whatever stood in the composer without a word, while the
   * phone asked. Sending, filing as a draft and popping out do not come past
   * here: nothing is lost on those, so they call `onClose` themselves.
   */
  const requestClose = useCallback(() => {
    if (!changed) {
      onClose();
      return;
    }
    void confirmDiscard().then((discard) => {
      if (discard) onClose();
    });
  }, [changed, confirmDiscard, onClose]);

  // The fourth way out is not the composer's own: the window around it is
  // closed, or stops showing this vault — and with the vault goes everything
  // that stands on it. Neither is decided here, so the changed draft is
  // declared to the window: a second window is then asked by the central one
  // before it is destroyed, a vault switch or close waits for the answer in
  // whichever window it happens, and both put this same question. The central
  // window's own close asks nobody (windowCloseGuard.ts says why).
  useEffect(() => {
    if (!changed) return;
    return holdWindowClose(confirmDiscard);
  }, [changed, confirmDiscard]);

  // And a fifth way to lose a draft is another message being asked for while
  // this one is open — "Reply" in the mail view beside it, a note sent by mail.
  // That is its host's to decide (services/mail/composeHost.ts), so the host
  // is told what stands here. A changed draft: it puts this same question
  // before the new draft takes this composer's place, and replaces an
  // untouched one without it.
  useEffect(() => {
    if (!changed || busy) return;
    return holdComposeDraft(confirmDiscard);
  }, [changed, busy, confirmDiscard]);

  // A message that is being sent or filed this moment is neither. What becomes
  // of it is not known yet, and "discard?" is the wrong question about a
  // message on its way, so the request waits for the outcome. Sent or filed,
  // this composer has closed by then and the new draft may come. Failed, it is
  // still here with its error and everything in it — and stays, whether or
  // not anyone wrote in it: the error is for the person, not for nobody.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  useEffect(() => {
    if (!busy) return;
    let landed!: () => void;
    const outcome = new Promise<void>((resolve) => (landed = resolve));
    const release = holdComposeDraft(async () => {
      await outcome;
      return !here.current;
    });
    return () => {
      landed();
      release();
    };
  }, [busy]);

  /**
   * The From picker offers ADDRESSES, not accounts: an account contributes its
   * own address plus its configured aliases (shared `senderKey` so both shells
   * encode the choice the same way).
   */
  const fromOptions = useMemo(
    () =>
      accounts.flatMap((a) =>
        senderOptions(a).map((address) => ({
          value: senderKey(a.id, address),
          label: accounts.length > 1 ? `${address} · ${a.label}` : address,
        }))
      ),
    [accounts]
  );

  /** Switching sender swaps the signature: the previous account's block goes,
   * the new one's comes in — otherwise two signatures stack up in one mail. */
  const selectFrom = useCallback(
    (value: string) => {
      const { accountId: nextId, address } = splitSenderKey(value);
      const previous = accounts.find((a) => a.id === accountId) ?? null;
      const next = accounts.find((a) => a.id === nextId) ?? null;
      setAccountId(nextId);
      setFromAddress(address);
      // Findings round P8.2: a signature belongs to an ADDRESS now, so the swap
      // has to run when only the address changes too. The old guard compared
      // account ids, which meant switching between two aliases of one account
      // silently kept the first one's signature.
      if (previous?.id !== next?.id || address !== fromAddress) {
        const resign = (b: string) => withSignature(withoutSignature(b, previous, fromAddress), next, address);
        setBody(resign);
        // The untouched body is re-signed with it: a swapped signature is the
        // composer's doing, not something the writer typed.
        setOpened((o) => ({ ...o, body: resign(o.body) }));
      }
    },
    [accounts, accountId, fromAddress]
  );

  // The signature of the initially selected account lands in the body once the
  // accounts are loaded (the modal opens before that resolves).
  const signedFor = useRef<string | null>(restore ? senderKey(restore.accountId, restore.fromAddress) : null);
  useEffect(() => {
    const account = accounts.find((a) => a.id === accountId);
    if (!account) return;
    const key = senderKey(account.id, fromAddress);
    if (signedFor.current === key) return;
    signedFor.current = key;
    const sign = (b: string) => withSignature(b, account, fromAddress);
    setBody(sign);
    // Signed along, so the signature alone never counts as unsaved work.
    setOpened((o) => ({ ...o, body: sign(o.body) }));
  }, [accounts, accountId, fromAddress]);

  // The mailbox the draft was asked for from, as it was when the composer
  // opened — like every other prefill. A composer does not change its sender
  // because its host rendered again.
  const askedAccount = useRef(initialAccountId);
  const askedAddress = useRef(initialFromAddress);
  /**
   * The list is read again whenever a mailbox is connected, changed or removed
   * — in this window or another one — and when mail is switched on or off for
   * an account (Sammelplan § 3.47 (d)). It was read once: a composer opened
   * before the first mailbox was connected said "No mail account connected
   * yet." until it was closed, the mailbox connected beside it changed nothing.
   */
  const [accountsRead, setAccountsRead] = useState(0);
  useEffect(() => {
    if (!vaultPath) return;
    const again = () => setAccountsRead((n) => n + 1);
    const stop = onMailAccountsChanged(vaultPath, again);
    window.addEventListener(CLOUD_ACCOUNTS_EVENT, again);
    return () => {
      stop();
      window.removeEventListener(CLOUD_ACCOUNTS_EVENT, again);
    };
  }, [vaultPath]);
  /** The sender as it stands, for a re-read that has to keep it. */
  const chosen = useRef({ accountId, fromAddress, accounts });
  useEffect(() => {
    chosen.current = { accountId, fromAddress, accounts };
  }, [accountId, fromAddress, accounts]);
  useEffect(() => {
    let alive = true;
    void (async () => {
      if (!vaultPath) return;
      // A mailbox whose account has mail switched off for the vault sends nothing (E3).
      const [stored, cards, defaultId, aliases] = await Promise.all([listMailAccounts(vaultPath), loadCloudAccounts(vaultPath).catch(() => []), loadDefaultMailAccount(vaultPath).catch(() => ""), loadMailAccountAliases(vaultPath).catch(() => ({}))]);
      const list = mailboxesSwitchedOn(stored, cards);
      if (!alive) return;
      setAccounts((prev) => keepUnchangedAccounts(prev, list));
      setAccountsLoaded(true);
      // A sender that is there stays: a re-read never switches it (and its
      // signature), and a restored composer already knows its sender. Only a
      // composer without one — the list was empty, or it changed windows
      // before the list had arrived (§ 3.58 Nr. 6) — or whose mailbox is gone
      // picks one below.
      const { accountId: current, fromAddress: address, accounts: before } = chosen.current;
      if (list.some((a) => a.id === current)) return;
      const gone = before.find((a) => a.id === current);
      if (gone) {
        // The removed mailbox's signature goes with it; the next one signs below.
        const unsign = (b: string) => withoutSignature(b, gone, address);
        setBody(unsign);
        setOpened((o) => ({ ...o, body: unsign(o.body) }));
      }
      // A reply leaves from the mailbox its message is in, a new message from
      // the one that is open (finding 2026-10-09): this took the first account
      // of the list whatever the draft came from. The first one is what is
      // left where nobody named a mailbox, or the named one is gone.
      // A draft that names its address (a reply note, E6) starts from the
      // mailbox that sends as it, with that address.
      const named = senderForAddress(list, askedAddress.current);
      // Where nothing names a mailbox, the vault's default one (finding 2026-11-06, M1).
      // A draft of a mailbox entry folded into another one starts from the one kept (finding 2026-11-06, M2).
      const asked = askedAccount.current && !list.some((a) => a.id === askedAccount.current) ? resolveMailAccountAlias(aliases, askedAccount.current) : askedAccount.current;
      const start = pickDefaultMailAccount(list, defaultId, named?.accountId ?? asked);
      setAccountId(start?.id ?? "");
      setFromAddress(named && named.accountId === start?.id ? named.address : start ? senderOptions(start)[0] ?? "" : "");
    })();
    return () => { alive = false; };
  }, [vaultPath, restore, accountsRead]);

  // The drafts folder the writer had chosen survives the pop-out too; the
  // lookup below re-guesses it otherwise.
  const restoredMailbox = useRef(!!restore?.mailbox);
  // The sending mailbox as one object: a re-read that leaves it unchanged
  // (`keepUnchangedAccounts`) does not guess the drafts folder over again.
  const sendingAccount = useMemo(() => accounts.find((a) => a.id === accountId), [accounts, accountId]);
  useEffect(() => {
    let alive = true;
    const account = sendingAccount;
    if (!vaultPath || !account) return;
    setMailboxes([]);
    void (async () => {
      try {
        const boxes = await listMailboxesFor(vaultPath, account);
        if (!alive) return;
        const names = boxes.map((m) => m.name);
        const delim = boxes.find((b) => b.delimiter)?.delimiter;
        setMailboxes(names);
        setFolderDelimiter(delim);
        // Backend-stated role first (Graph localizes "Entwürfe"), name guess
        // second — shared with the phone since S29, so both shells file a
        // draft into the same folder.
        if (!restoredMailbox.current) setMailbox(resolveDraftsMailbox(boxes) ?? "");
        restoredMailbox.current = false;
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => { alive = false; };
  }, [vaultPath, sendingAccount]);

  const [templatePicker, setTemplatePicker] = useState(false);
  const insertTemplate = useCallback(() => setTemplatePicker(true), []);

  /**
   * Puts a template into the message body.
   *
   * The template's OWN frontmatter stays out — a mail body has none, and
   * pasting one in would send YAML to the recipient — and its text is read as
   * an editor holds it: no byte order mark in the message. The text runs through
   * the pipeline with questions ONCE, so a template's questions are asked in
   * the collected dialog. It was filled once before that without them: every
   * question became nothing, its default too, and the clipboard and the week
   * start never reached it (Sammelplan § 3.97).
   */
  const applyTemplate = useCallback(
    async (templatePath: string) => {
      setTemplatePicker(false);
      if (!vaultAdapter) return;
      try {
        const raw = await vaultAdapter.readTextFile(await checkedContentPath(templatePath, (f) => vaultAdapter.listDir(f, false)));
        const title = subject || (templatePath.split(/[/\\]/).pop() ?? "").replace(/\.md$/i, "");
        const out = await applyTemplateInteractive(
          templateBodyOf(raw),
          { title, now: new Date(), folder: "", vaultPath: vaultPath ?? null },
          t("mail.insertTemplate")
        );
        if (!out) return; // cancelled → nothing is written
        setBody((prev) => (prev ? `${prev}\n\n${out.text}` : out.text));
      } catch {
        toast.error(t("mail.templateFailed"));
      }
    },
    [vaultAdapter, vaultPath, subject, t]
  );

  const pickFile = useCallback(async () => {
    try {
      const { open } = await loadPart(() => import("@tauri-apps/plugin-dialog"));
      const picked = await open({ multiple: false, title: t("mail.attachFile", { defaultValue: "Datei anhängen" }) });
      if (typeof picked !== "string") return;
      const { readFile } = await loadPart(() => import("@tauri-apps/plugin-fs"));
      const bytes = await readFile(picked);
      const name = picked.split(/[\\/]/).pop() ?? "attachment";
      setAttach((prev) => [...prev, { name, mime: guessAttachmentMime(name), contentBase64: bytesToBase64(bytes) }]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [t]);

  /**
   * Asked once before a message leaves without a file it is shown with — one
   * that did not come, or one the sending mailbox does not take. Whoever took
   * the file off by hand has answered already and is not asked.
   */
  const leaveBehind = useCallback(
    (way: "send" | "draft"): Promise<boolean> => {
      if (carried.left.length === 0) return Promise.resolve(true);
      return appConfirm({
        title: t(way === "send" ? "mail.sendWithoutTitle" : "mail.draftWithoutTitle"),
        message: leftBehindText(carried.left, t),
        confirmLabel: t(way === "send" ? "mail.sendWithout" : "mail.draftWithout"),
      });
    },
    [carried.left, t],
  );

  /** The files a draft arrived with or a person attached, minus what the
   *  sending mailbox does not take. */
  const ownFiles = useMemo(() => attach.filter((_, i) => carried.othersGo[i] !== false), [attach, carried.othersGo]);

  // A second press after "may still land" is the same send, not another one (A15).
  const sendAttempt = useRef(createAttempt());
  const draftAttempt = useRef(createAttempt());

  const submit = useCallback(async () => {
    const account = accounts.find((a) => a.id === accountId);
    if (!vaultPath || !account || busy || waiting) return;
    // Fold a typed-but-not-yet-chipped recipient into each list.
    const recips = foldRecips(to, toDraft);
    if (!recips || !subject.trim() || !mailbox) {
      setError(t("pim.fillAllFields", { defaultValue: "Bitte alle Felder ausfüllen." }));
      return;
    }
    if (!(await leaveBehind("draft"))) return;
    setBusy(true);
    setError(null);
    try {
      await submitDraft({
        vaultPath,
        accountId: account.id,
        mailbox,
        to: recips,
        subject: subject.trim(),
        body,
        // An invitation is filed as the calendar file it is (`sendableAttachment`).
        attachments: [...carried.attachments, ...ownFiles.map(sendableAttachment)],
        cc: foldRecips(cc, ccDraft),
        bcc: foldRecips(bcc, bccDraft),
      }, draftAttempt.current);
      toast.info(t("mail.draftSaved", { defaultValue: "Entwurf im Postfach abgelegt — zum Senden im Mail-Programm öffnen." }));
      onDone?.("saved");
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }, [vaultPath, accounts, accountId, busy, waiting, to, toDraft, cc, ccDraft, bcc, bccDraft, subject, mailbox, body, carried.attachments, ownFiles, leaveBehind, onClose, onDone, t]);

  const send = useCallback(async () => {
    const account = accounts.find((a) => a.id === accountId);
    if (!vaultPath || !account || busy || waiting) return;
    const recips = foldRecips(to, toDraft);
    if (!recips || !subject.trim()) {
      setError(t("pim.fillAllFields", { defaultValue: "Bitte alle Felder ausfüllen." }));
      return;
    }
    if (!(await leaveBehind("send"))) return;
    setBusy(true);
    setError(null);
    try {
      // A text/calendar; method=… attachment (from "Termin per Mail versenden")
      // is sent as an INLINE iMIP invitation so Gmail renders it as an event.
      // Only a file that ARRIVED as an invitation is lifted: until 2026-10 the
      // first calendar file of any kind was, so a forwarded mail carrying
      // `termin.ics` — or one attached by hand — would have invited the
      // recipient in the forwarder's name.
      const invite = ownFiles.find(isInvitation);
      let calendar: { ics: string; method?: string } | undefined;
      let files = ownFiles;
      if (invite) {
        try {
          const bytes = Uint8Array.from(atob(invite.contentBase64.trim()), (c) => c.charCodeAt(0));
          calendar = { ics: new TextDecoder("utf-8").decode(bytes), method: /method=([A-Za-z-]+)/i.exec(invite.mime)?.[1]?.toUpperCase() };
          files = ownFiles.filter((a) => a !== invite);
        } catch { /* fall back to a normal attachment */ }
      }
      // "Undo send" (S23) is a DELAY, not a recall: once SMTP has the message
      // there is no taking it back. The composer closes right away — the message
      // is on its way as far as the writer is concerned — and the toast holds
      // the one chance to stop it. The timer and that toast belong to the
      // CENTRAL window (multi-window §12.4): a compose window is the one most
      // likely to be closed while the timer runs, and closing a window must
      // never be what decides between sending and losing.
      await submitSend({
        vaultPath,
        accountId: account.id,
        to: recips,
        subject: subject.trim(),
        body,
        attachments: [...carried.attachments, ...files.map(sendableAttachment)],
        calendar,
        cc: foldRecips(cc, ccDraft),
        bcc: foldRecips(bcc, bccDraft),
        fromAddress,
        // Whoever opened this composer for the mail hears "sent" once the transport took it: a send that is undone
        // in its few seconds, or that the server refuses, tells nothing — and the draft is still theirs to offer.
      }, onDone ? () => onDone("sent") : undefined, sendAttempt.current);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }, [vaultPath, accounts, accountId, fromAddress, busy, waiting, to, toDraft, cc, ccDraft, bcc, bccDraft, subject, body, carried.attachments, ownFiles, leaveBehind, onClose, onDone, t]);

  /**
   * Everything the writer has entered, ready to travel to another window.
   *
   * Recipients are FOLDED first: a typed-but-not-yet-chipped address is part of
   * what someone wrote, and "loses nothing" has to mean nothing.
   */
  const snapshot = useCallback(
    (): ComposeSnapshot => ({
      accountId,
      fromAddress,
      to: foldRecips(to, toDraft),
      cc: foldRecips(cc, ccDraft),
      bcc: foldRecips(bcc, bccDraft),
      showCc,
      subject,
      body,
      attachments: attach,
      mailbox,
      opened,
      // The files of a forwarded original: the reference, and the bytes that
      // are here already. One still on its way is asked for again over there.
      carried: carriedSnapshot(),
    }),
    [accountId, fromAddress, to, toDraft, cc, ccDraft, bcc, bccDraft, showCc, subject, body, attach, mailbox, opened, carriedSnapshot],
  );

  const popOut = useCallback(() => {
    onPopOut?.(snapshot());
    // The mail lives on in a window of its own, out of sight of whoever opened this composer.
    onDone?.("opened");
    onClose();
  }, [onPopOut, snapshot, onClose, onDone]);

  // A composer that waits (`suspended`) draws no fields, and a recipient field
  // comes back empty. What was typed into one and not yet confirmed is
  // confirmed first, as leaving the field would have done: "loses nothing" has
  // to mean nothing, and a recipient the field no longer shows must not be
  // sent to.
  // And it comes back without reaching for the keyboard: what it waited for
  // was started somewhere else — in the settings, which are open again in the
  // same moment — and that is where the person is typing.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!suspended) return;
    setWaited(true);
    if (toDraft.trim()) {
      setTo((list) => confirmRecips(list, toDraft));
      setToDraft("");
    }
    if (ccDraft.trim()) {
      setCc((list) => confirmRecips(list, ccDraft));
      setCcDraft("");
    }
    if (bccDraft.trim()) {
      setBcc((list) => confirmRecips(list, bccDraft));
      setBccDraft("");
    }
  }, [suspended, toDraft, ccDraft, bccDraft]);

  // Recipient lists are stored as one comma-joined string (that is what the
  // send path takes); the field itself works on the split list.
  const renderChips = (
    value: string,
    setValue: (v: string) => void,
    setDraft: (v: string) => void,
    testid: string,
    placeholder: string,
    autoFocus = false
  ) => (
    <ChipField
      values={splitRecipients(value)}
      onChange={(next) => setValue(next.join(", "))}
      onDraftChange={setDraft}
      parse={splitRecipients}
      removeLabel={(r) => t("mail.recipientRemove", { defaultValue: "Empfänger entfernen: {{email}}", email: r })}
      placeholder={placeholder}
      testId={testid}
      autoFocus={autoFocus}
    />
  );

  // Whether — and how — the chosen account sends is the shared decision the
  // transport itself reads, not a look at the SMTP host: a Microsoft mailbox
  // has none and sends through Graph (finding 2026-10-08).
  const sendRoute = mailSendRoute(accounts.find((a) => a.id === accountId));
  const canSend = sendRoute !== null;
  const title = t("mail.composeTitle", { defaultValue: "Nachricht verfassen" });
  const failureText = carriedFailureText(carried.rows, t);
  const limitText = carriedLimitText(carried.rows, carried.othersGo, carried.limits, t, i18n.language);

  const panel = (
    <>
      <div className="pv-mail-winbody">
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)", height: "100%" }} data-testid="draft-form">
          {accounts.length === 0 ? (
            <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>
              {t("mail.noAccounts", { defaultValue: "Noch kein E-Mail-Konto verbunden." })}
            </p>
          ) : (
            <>
              <div className="pv-mail-addr">
                <span className="k">{t("mail.from", { defaultValue: "Von" })}</span>
                {fromOptions.length > 1 ? (
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Select
                      ariaLabel={t("mail.from", { defaultValue: "Von" })}
                      /* The SAME key the options are built with. Joining by hand
                         (this was a newline) matched no option, so Select fell
                         back to printing the raw value: the field read
                         "a1 me@example.org" instead of the sender's label
                         (report 2026-07-29, screenshot). */
                      value={senderKey(accountId, fromAddress)}
                      onChange={selectFrom}
                      data-testid="draft-from-select"
                      options={fromOptions}
                    />
                  </div>
                ) : (
                  <input className="pv-field" value={fromOptions[0]?.label ?? accounts[0]?.label ?? ""} readOnly data-testid="draft-from" />
                )}
              </div>
              <div className="pv-mail-addr">
                <span className="k">{t("mail.draftTo", { defaultValue: "An" })}</span>
                {renderChips(to, setTo, setToDraft, "draft-to", "name@example.org", !waited)}
                {!showCc && (
                  <button type="button" className="pv-mail-cctoggle" onClick={() => setShowCc(true)} data-testid="draft-cc-toggle">
                    {t("mail.ccBcc", { defaultValue: "Cc/Bcc" })}
                  </button>
                )}
              </div>
              {showCc && (
                <>
                  <div className="pv-mail-addr">
                    <span className="k">{t("mail.cc", { defaultValue: "Cc" })}</span>
                    {renderChips(cc, setCc, setCcDraft, "draft-cc", "")}
                  </div>
                  <div className="pv-mail-addr">
                    <span className="k">{t("mail.bcc", { defaultValue: "Bcc" })}</span>
                    {renderChips(bcc, setBcc, setBccDraft, "draft-bcc", "")}
                  </div>
                </>
              )}
              <div className="pv-mail-addr">
                <span className="k">{t("mail.draftSubject", { defaultValue: "Betreff" })}</span>
                <TextInput value={subject} onChange={(e) => setSubject(e.target.value)} data-testid="draft-subject" purpose="prose" />
              </div>
              <ComposeEditor
                value={body}
                onChange={setBody}
                placeholder={t("mail.bodyPlaceholder", { defaultValue: "Nachricht schreiben… (Markdown, „/“ für Befehle)" })}
                data-testid="draft-body"
              />
              <div className="pv-mail-cmpattach">
                {/* The files of a forwarded original, in the reader's order: one
                    chip each, saying what is with it. A file that stays behind
                    keeps its chip and its name — nothing is dropped without a
                    word. */}
                {carried.rows.map((row) => (
                  <span key={`carried-${row.file.index}`} className={`pv-mail-attach-chip pv-mail-attach-chip--${row.state}`} data-testid="draft-carried" data-state={row.state}>
                    {carriedIcon(row)}
                    <span className="pv-mail-attach-name">{row.file.name}</span>
                    <span className="pv-mail-attach-note">{carriedRowNote(row, t, i18n.language)}</span>
                    {row.state === "failed" && (
                      <IconButton size="sm" label={t("mail.fileRetry")} onClick={() => carried.retry(row.file.index)} data-testid="draft-carried-retry">
                        <RotateCw size={ICON.meta} />
                      </IconButton>
                    )}
                    <IconButton size="sm" label={t("mail.removeAttachment", { defaultValue: "Anhang entfernen" })} onClick={() => carried.remove(row.file.index)} data-testid="draft-carried-remove">
                      <X size={ICON.meta} />
                    </IconButton>
                  </span>
                ))}
                {attach.map((a, i) => {
                  // A file the sending mailbox does not take keeps its chip and
                  // says so: it is asked about before the message leaves.
                  const stays = carried.othersGo[i] === false;
                  const look = stays ? "pv-mail-attach-chip pv-mail-attach-chip--left" : /^text\/calendar/i.test(a.mime) ? "pv-mail-attach-chip pv-mail-attach-chip--ics" : "pv-mail-attach-chip";
                  return (
                    <span key={`${a.name}-${i}`} className={look} data-testid="draft-attachments" data-state={stays ? "left" : "ready"}>
                      {stays ? <Ban size={ICON.meta} /> : <Paperclip size={ICON.meta} />}
                      <span className="pv-mail-attach-name">{a.name}</span>
                      <span className="pv-mail-attach-note">{attachedFileNote(a, stays, t, i18n.language)}</span>
                      <button type="button" className="pv-mail-attach-remove" onClick={() => setAttach((prev) => prev.filter((_, j) => j !== i))} aria-label={t("mail.removeAttachment", { defaultValue: "Anhang entfernen" })} data-testid="draft-attach-remove">
                        <X size={ICON.meta} />
                      </button>
                    </span>
                  );
                })}
                <Button variant="ghost" size="sm" icon={<Paperclip size={ICON.ui} />} onClick={() => void pickFile()} data-testid="draft-attach-file">
                  {t("mail.attachFile", { defaultValue: "Datei anhängen" })}
                </Button>
                {/* Templates in the composer (S22). The engine already exists —
                    what was missing was the way in. It runs INTERACTIVE, so a
                    template with questions asks them in the one collected dialog
                    rather than dropping `{{prompt:…}}` into the message. */}
                <Button variant="ghost" size="sm" icon={<FileText size={ICON.ui} />} onClick={() => void insertTemplate()} data-testid="draft-insert-template">
                  {t("mail.insertTemplate")}
                </Button>
              </div>
              {/* What the chips above cannot say in a word: that the buttons
                  below wait, why a file did not come and how to ask again, and
                  the bound a file was held against. */}
              {waiting && (
                <p className="pv-mail-filehint" data-testid="draft-files-loading">
                  {t("mail.filesLoading", { count: carried.rows.filter((row) => row.state === "loading").length })} {t("mail.filesWaiting")}
                </p>
              )}
              {failureText && (
                <Banner
                  kind="warning"
                  rounded
                  actions={
                    <Button variant="ghost" size="sm" onClick={() => carried.retry()} data-testid="draft-carried-retry-all">
                      {t("mail.fileRetry")}
                    </Button>
                  }
                >
                  <span data-testid="draft-files-failed">{failureText}</span>
                </Banner>
              )}
              {limitText && (
                <p className="pv-mail-filehint" data-testid="draft-files-limit">
                  {limitText}
                </p>
              )}
              {mailboxes.length > 0 && (
                <div>
                  <label style={{ display: "block", fontSize: "var(--text-sm)", marginBottom: 2 }}>{t("mail.draftMailbox", { defaultValue: "Entwurfsordner" })}</label>
                  <Select ariaLabel={t("mail.draftMailbox", { defaultValue: "Entwurfsordner" })} value={mailbox} onChange={setMailbox} options={mailboxes.map((m) => ({ value: m, label: mailFolderLabel(m, folderDelimiter) }))} />
                </div>
              )}
              <p style={{ margin: "var(--space-1) 0 var(--space-2)", fontSize: "var(--text-xs)", color: "var(--text-muted)" }} data-testid="draft-send-hint">
                {sendRoute === "graph" && t("mail.composeHintMicrosoft")}
                {sendRoute === "smtp" && t("mail.composeHint", { defaultValue: "„Senden“ verschickt direkt über SMTP; „Als Entwurf“ legt die Nachricht ins Postfach." })}
                {!canSend && t("mail.noSmtpHint", { defaultValue: "Für den Direktversand einen SMTP-Host im Konto hinterlegen." })}
              </p>
            </>
          )}
          {templatePicker && (
      <TemplatePickerModal
        isOpen
        onClose={() => setTemplatePicker(false)}
        onPick={(p) => void applyTemplate(p)}
        title={t("mail.insertTemplate")}
      />
    )}
    {error && (
            <p style={{ color: "var(--error-text)", fontSize: "var(--text-sm)", margin: 0 }} data-testid="draft-error">{error}</p>
          )}
        </div>
      </div>

      <div className="pv-mail-winfoot">
        <Button variant="ghost" onClick={requestClose} data-testid="draft-cancel">{t("common.cancel", { defaultValue: "Abbrechen" })}</Button>
        <span style={{ flex: 1 }} />
        <Button variant="secondary" data-testid="draft-save" disabled={busy || accounts.length === 0 || waiting} onClick={() => void submit()}>
          {t("mail.draftAction")}
        </Button>
        <Button
          variant="primary"
          data-testid="draft-send"
          disabled={busy || accounts.length === 0 || !canSend || waiting}
          onClick={() => void send()}
          data-tip={!canSend ? t("mail.noSmtpHint", { defaultValue: "Für den Direktversand einen SMTP-Host im Konto hinterlegen." }) : undefined}
        >
          {busy ? t("pim.connecting", { defaultValue: "Verbinde…" }) : t("mail.send", { defaultValue: "Senden" })}
        </Button>
      </div>
    </>
  );

  const floating = (
    <FloatingWindow
      persistKey="compose"
      defaultWidth={660}
      defaultHeight={600}
      minHeight={360}
      ariaLabel={title}
      // Escape is the content's first: the command menu and the sender list
      // close on it themselves, and a key pressed in the note beside the
      // composer is not about the message. The template picker closes on
      // Escape without marking the key as used, so the window stands back
      // for as long as it is open.
      escapeScope="content"
      onEscape={templatePicker ? undefined : requestClose}
      className="pv-mail-window"
      head={
        <>
          <span className="pv-peek-title">{title}</span>
          <div className="pv-peek-actions">
            {onPopOut && (
              <button
                type="button"
                className="pv-peek-btn"
                onClick={popOut}
                aria-label={t("window.popOutCompose")}
                data-tip={t("window.popOutCompose")}
                data-testid="draft-popout"
              >
                <SquareArrowOutUpRight size={ICON.ui} />
              </button>
            )}
            <button type="button" className="pv-peek-btn" onClick={requestClose} aria-label={t("common.close", { defaultValue: "Schließen" })} data-tip={t("common.close", { defaultValue: "Schließen" })} data-testid="draft-close">
              <X size={ICON.ui} />
            </button>
          </div>
        </>
      }
    >
      {panel}
    </FloatingWindow>
  );

  // Waiting for its vault to come back: the draft lives in this component's
  // state, so it only has to stay mounted — and the question it holds for the
  // window stays armed, which is what the loading screen's "cancel" meets.
  // Nothing is drawn, so nothing can be typed, sent or closed meanwhile.
  if (suspended) return null;

  // As its own OS window the composer drops the floating chrome: the window
  // frame and the aux title bar above it are the chrome, and Escape belongs
  // to the window rather than to a dialog inside it.
  return variant === "window" ? <div className="pv-mail-winpane">{panel}</div> : floating;
}
