import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Ban, CheckSquare, ChevronDown, Clock, Folder, FolderInput, Mail, MailOpen, MessagesSquare, Paperclip, PenLine, Search, Settings, SlidersHorizontal, Star, Trash2, X } from "lucide-react";
import { firstAngleValue } from "@plainva/core";
import { AreaBoundary, Banner, Button, EmptyState, Fab, formatDateTime, ICON, IconButton, mailRowActions, plainvaProducer, Row, RowList, SearchField, Switch, toast, useStableHandler, useWeekStartDay } from "@plainva/ui";
import { mailRowDate } from "./mail/mailRowDate";
import { addSnooze, filterSnoozedRows, onlySnoozedRows, parseSnoozeState, pruneSnoozes, removeSnooze, SNOOZE_PRESETS, snoozeEntryFor, snoozeUntil, undoSnoozes, type SnoozeEntry, type SnoozePreset, mailErrorText, listedHere, rereadRows, unseenRows, listBelow, totalAfterMore, takeListAnchor, restoreListAnchor, type ListAnchor } from "@plainva/ui/mail";
import { applyMailBulk, JunkMoveError, MailBulkReport, type MailBulkReportItem, type MailBulkAction } from "@plainva/ui/mail";
import { actionRef, mailRef, otherEpoch, pickOf, pickRows, pickedRow as rowPicked, unifiedId, type RowPick, type RowPicks } from "@plainva/ui/mail";
import { mailListView, shownSource } from "./mail/mailListView";
import { useFloatingSelectionSpace } from "../hooks/useFloatingSelectionSpace";
import { useIsNativeTabBarActive, useNativeFabOverride } from "../services/nativeTabBar";
import { mailStatus } from "./mail/mailStatus";
import { forgetMailSearch, keepMailSearch, keptMailSearch } from "../services/mail/mailSearchSession";
import { undoMoveToTrash } from "./mail/undoMove";
import { SwipeRow } from "../components/SwipeRow";
import { RowActionSheet, type RowAction } from "../components/RowActionSheet";
import { runJunkAction } from "./mail/junkAction";
import { SwipeHint } from "../components/SwipeHint";
import type { MailAccountConfig, MailEnvelope, MailboxInfo } from "@plainva/ui/mail";
import {
  cacheEnvelopes,
  forgetCachedMessages,
  cachedEnvelopes,
  cacheMessage,
  cachedMessage,
  deleteMessagePermanently,
  captureMailAsNote,
  fetchMessage,
  addressRows,
  groupByOrigin,
  inPlace,
  isTrashMailbox,
  pickTrashFolder,
  listEnvelopes,
  pickInboxFolder,
  mergeInboxes,
  readInboxesTogether,
  isJunkFolder,
  listMailRules,
  parseUnifiedId,
  pickJunkFolder,
  rowAddress,
  runRules,
  uidOf,
  listMailboxesFor,
  mailAccountKind,
  mailFolderLabel,
  moveMessage,
  pickSentFolder,
  searchEnvelopes,
  participantsOrUnknown,
  senderOrUnknown,
  setMessageFlagged,
  setMessageSeen,
  listFlaggedEnvelopes,
  sortMailFolders,
  threadRows,
} from "@plainva/ui/mail";
import { listActiveMobileMailAccounts, mailVaultId, MAIL_CHANGED_EVENT } from "../services/mail/mailRuntime";
import { mobileMailAccountAliases } from "../services/mail/mailAliases";
import { DeviceSignInCard } from "../components/DeviceSignInRow";
import { accountRowState, deviceSignInState, type DeviceSignInState } from "../services/deviceSignIn";
import { isImapUnavailable } from "../services/mail/mobileMailPlatform";
import { rememberedMailPlace, rememberedUnified, rememberMailPlace, rememberUnified, resolveMailAccount, resolveMailbox } from "../services/mail/mailPlace";
import { getMobileSettings, updateMobileSettings } from "../services/mobileSettings";
import { getMobileVault } from "../services/vaultService";
import { toggleSelected } from "./mail/mailBulk";
import { mActions, mConfirm, mTargets } from "../services/mobileDialogs";
import { useLongPress } from "../lib/useLongPress";
import { SheetGrip } from "../components/SheetGrip";
import { usePullToRefresh } from "../lib/usePullToRefresh";
import { MAIL_DUE_EVENT } from "../services/mail/mailDue";
import type { MobileVault } from "../services/vaultService";
import { AppBar } from "../components/AppBar";
import { ChoiceMark } from "../components/ChoiceMark";

const PAGE = 30;

/** A place in the mail, as one value: the account and the folder that are shown. */
const placeOf = (accountId: string | null, mailbox: string | null): string => JSON.stringify([accountId ?? "", mailbox ?? ""]);

/**
 * The mobile inbox (mail feinplan G1). Online-only by design in this stage:
 * every open asks the server, exactly like the desktop does — the offline
 * cache is its own stage and the plan keeps it separate on purpose.
 *
 * The account/folder line under the title carries the two things a phone
 * screen cannot show in a sidebar: which mailbox this is, and how many unread
 * messages it holds. Tapping it opens the folder sheet.
 */
/**
 * Warms the newest message's body into the local cache (findings round P7.3).
 * Only ever ONE message, only when it is not cached yet, and only over the
 * connection the list load just used — the point is a free ride on a pooled
 * session, not a second login for content nobody asked for.
 */
async function preloadNewestBody(
  vaultId: string,
  db: MobileVault["db"] | undefined,
  account: MailAccountConfig,
  mailbox: string,
  messages: MailEnvelope[],
): Promise<void> {
  const newest = messages[0];
  if (!newest) return;
  try {
    // Fresh rows name their epoch; one that does not is never fetched by itself.
    const ref = mailRef(account, newest.id, newest.uidValidity);
    if (!ref) return;
    if (await cachedMessage(db, account.id, mailbox, newest.id, newest.uidValidity)) return;
    const msg = await fetchMessage(vaultId, account, mailbox, ref);
    await cacheMessage(db, account.id, mailbox, msg);
  } catch {
    // Preloading is a courtesy — never an error the user has to see.
  }
}

export function MailListScreen({
  vault: vault_,
  bump,
  onBack,
  onMenu,
  onOpenMessage,
  onOpenAccounts,
  onCompose,
}: {
  vault: MobileVault;
  bump: number;
  onBack?: () => void;
  /** App settings in the leading slot of a root surface (N1.5). */
  onMenu?: () => void;
  /** `row` is the row it is opened from: its epoch, or what proves the message after a fresh read. */
  onOpenMessage: (accountId: string, mailbox: string, id: string, flagged: boolean, seen: boolean, row: MailEnvelope) => void;
  onOpenAccounts: () => void;
  onCompose: (accountId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  // "Next week" begins where the week-start setting says (snoozeUntil).
  const weekStart = useWeekStartDay();
  const vaultObj = vault_;
  const [accounts, setAccounts] = useState<MailAccountConfig[]>([]);
  // Seeded from the remembered pair (B1), so a rebuild after the reader closes
  // lands where the user was — not in the first account's inbox.
  const [accountId, setAccountId] = useState<string | null>(() => rememberedMailPlace().accountId);
  const [folders, setFolders] = useState<MailboxInfo[]>([]);
  /** WHOSE folders `folders` are — the rules wait for the folders of their account. */
  const [foldersFor, setFoldersFor] = useState<string | null>(null);
  const [mailbox, setMailbox] = useState<string | null>(() => rememberedMailPlace().mailbox);
  /**
   * "All inboxes" (P9.3b): every account's inbox in one list. Its own state, so
   * switching the active account while opening a message does not disturb it.
   * Not remembered across launches — it is a way of looking, not a place.
   */
  /**
   * The two filters (S29). They are deliberately NOT the same kind of thing:
   * unread narrows what is already loaded, flagged asks the server — a starred
   * message three hundred rows down would never show up in a client-side pass
   * over the page on screen.
   */
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [flaggedRows, setFlaggedRows] = useState<MailEnvelope[] | null>(null);
  const [flaggedBusy, setFlaggedBusy] = useState(false);
  // Kept while the app runs (open-items plan 3.110 no. 3): the list is built
  // anew when the reader closes, and came back as the first mailbox's inbox.
  const [unified, setUnified] = useState(() => rememberedUnified());
  useEffect(() => rememberUnified(unified), [unified]);
  const [unifiedRows, setUnifiedRows] = useState<MailEnvelope[]>([]);
  const [unifiedErrors, setUnifiedErrors] = useState<Array<{ label: string; message: string }>>([]);
  const [rows, setRows] = useState<MailEnvelope[]>([]);
  // What the list shows right now, for a read of the same folder (`load`).
  const rowsRef = useRef<MailEnvelope[]>([]);
  rowsRef.current = rows;
  /** The row the list stood at before it was read again (N4): put back once the new rows are drawn. */
  const listAnchor = useRef<ListAnchor | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (!listAnchor.current) return;
    restoreListAnchor(listRef.current, "data-anchor-id", listAnchor.current);
    listAnchor.current = null;
  }, [rows]);
  /** Messages put aside (S22), from the per-vault settings so both devices agree. */
  const [snoozed, setSnoozed] = useState<SnoozeEntry[]>(() => pruneSnoozes(parseSnoozeState(getMobileSettings().mailSnoozed), Date.now()));
  /**
   * The clock the snooze filter reads.
   *
   * A minute tick rather than `Date.now()` inside the memo: a due message has to
   * come BACK on its own, and reading the wall clock during render is impure —
   * the same value would be memoised forever.
   */
  const [snoozeNow, setSnoozeNow] = useState(() => Date.now());
  useEffect(() => {
    const h = setInterval(() => setSnoozeNow(Date.now()), 60_000);
    return () => clearInterval(h);
  }, []);
  // The Snoozed list (as on the desktop): shows exactly the messages put aside.
  const [snoozedPicked, setShowSnoozed] = useState(false);
  // With nothing put aside any more the list closes by itself.
  const showSnoozed = snoozedPicked && snoozed.length > 0;
  const persistSnoozed = async (next: SnoozeEntry[]) => {
    await updateMobileSettings({ mailSnoozed: next });
  };
  const [unseen, setUnseen] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  /** The merged list's own wait — it is not the folder's (`loading`). */
  const [unifiedLoading, setUnifiedLoading] = useState(() => rememberedUnified());
  /** How many mailboxes the last merged read reached (open-items plan 3.137 no. 3). */
  const [unifiedReached, setUnifiedReached] = useState(0);
  /** Only the newest merged read may answer (open-items plan 3.137 no. 4). */
  const unifiedSeq = useRef(0);
  /**
   * Which place's list has been answered — with its messages, a cached copy
   * or an error. Until the list of the place that is shown has come, the list
   * says nothing about it: a folder still being read, or an account whose
   * folders are still on their way, is not an empty folder.
   */
  const [listedFor, setListedFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  /**
   * The search (TestFlight 02.10.2026, "the search field does not seem to
   * work"). Its hits have their OWN list: they used to be written into `rows`,
   * the folder's list, and the next background reload of the folder — every
   * sync run and every index update bumps this screen — put the folder back
   * while the screen still believed it was showing a search. A search that is
   * showing is also kept across the rebuild after a message was opened
   * (`mailSearchSession.ts`): the first hit used to cost the whole search.
   */
  const [kept] = useState(() => {
    const place = rememberedMailPlace();
    return keptMailSearch(place.accountId, place.mailbox);
  });
  const [query, setQuery] = useState(() => kept?.query ?? "");
  const [searchOpen, setSearchOpen] = useState(() => kept !== null);
  /** A search brought back with its hits is not waiting for input: the
   *  keyboard would cover the list one came back to read. */
  const [focusSearch, setFocusSearch] = useState(() => kept === null);
  // Named by their address like every row (plan P1); a kept search may come
  // from before that, so its rows are named here as well.
  const [searchRows, setSearchRows] = useState<MailEnvelope[] | null>(() =>
    kept && kept.accountId && kept.mailbox ? addressRows(kept.rows, { accountId: kept.accountId, mailbox: kept.mailbox }) : null,
  );
  const [searchBusy, setSearchBusy] = useState(false);
  const searchSeq = useRef(0);
  /** The flagged list, like the search: only the newest question may answer. */
  const flaggedSeq = useRef(0);
  /**
   * And the folder's own list. A folder left while its list was on its way
   * got that list under the name of the next one — with numbers that name
   * other messages there, which a tap or a swipe then acted on.
   */
  const listSeq = useRef(0);
  const searching = searchRows !== null;
  const [stale, setStale] = useState(false);
  // A refresh running while a cached page is already on screen: the banner then
  // says "updating" instead of "offline" (F4a).
  const [refreshing, setRefreshing] = useState(false);
  /** null = not in selection mode (G3a); a set = mode on, possibly empty. */
  /**
   * Conversations (findings P9.3) — the same mode, the same shared row model and
   * the same default as the desktop: OFF is today's flat list, and the choice
   * lives in the vault-scoped settings (`mailThreads`), so a mailbox does not
   * look like two different things on two devices.
   */
  const [threadMode, setThreadMode] = useState(() => getMobileSettings().mailThreads === true);
  /** The "View" sheet: how the list is drawn, apart from what it filters (maintainer, 2026-12-08, form C). */
  const [viewSheet, setViewSheet] = useState(false);
  const [openThreads, setOpenThreads] = useState<Set<string>>(() => new Set());
  /** Sent read along while grouping: without it a thread shows only the other
   *  side of the exchange, as if you had never answered. */
  const [sentRows, setSentRows] = useState<MailEnvelope[]>([]);
  /** Asks for Sent again — after a message was taken back out of the trash. */
  const [sentBump, setSentBump] = useState(0);
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const useNativeBar = useIsNativeTabBarActive();
  const selectionBarRef = useFloatingSelectionSpace(!!selection);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkReport, setBulkReport] = useState<MailBulkReportItem[]>([]);
  const [attachmentsOnly, setAttachmentsOnly] = useState(false);
  const bulkAbort = useRef<AbortController | null>(null);
  const [bulkRunning, setBulkRunning] = useState(false);

  const account = useMemo(() => accounts.find((a) => a.id === accountId) ?? null, [accounts, accountId]);
  useNativeFabOverride(
    account && !selection
      ? { id: "mail-compose", label: t("mail.newMessage"), icon: "mail-compose", onPress: () => onCompose(account.id) }
      : null,
    Boolean(account && !selection),
  );
  const vault = mailVaultId();
  const bulkContext = useRef("");
  useLayoutEffect(() => {
    bulkContext.current = JSON.stringify([vault, accountId, mailbox]);
    return () => { bulkAbort.current?.abort(); };
  }, [vault, accountId, mailbox]);
  const vaultRef = vaultObj;

  /**
   * Is the failure a missing SIGN-IN rather than a broken server? The card this
   * feeds was written for exactly this case ("an empty calendar, an empty
   * mailbox") and the calendar has rendered it since P7 — mail kept showing the
   * raw message instead, so the one surface that could offer the fix did not.
   *
   * `accountRowState` is the shared rule, not a second reading of it: no slot
   * means "sign in", a slot the provider rejects means "expired", and anything
   * else keeps the provider's own message — an unreachable server must not be
   * relabelled as a sign-in problem.
   */
  const [signInState, setSignInState] = useState<DeviceSignInState>("active");
  useEffect(() => {
    if (!error || !account || !vault) {
      setSignInState("active");
      return;
    }
    let alive = true;
    void (async () => {
      const slot = await deviceSignInState("mail", vault, account.id);
      if (alive) setSignInState(accountRowState(slot, error));
    })();
    return () => {
      alive = false;
    };
  }, [error, account, vault]);

  // The effects below must not re-run just because i18n handed out a new `t`
  // (or the account array was rebuilt) — each re-run is another round of
  // requests at the mail provider. `useStableHandler` keeps one identity.
  const accountById = useStableHandler((id: string | null) => accounts.find((a) => a.id === id) ?? null);
  const describeError = useStableHandler((e: unknown) => describe(e, t));
  /**
   * WHICH accounts exist, as a value. `accountById` is deliberately identity-
   * stable, so neither the folder effect nor `load` noticed when the account
   * list finally arrived: on a rebuild the remembered id is already in state,
   * `resolveMailAccount` returns that same id, React bails out of the update —
   * and both effects had already given up on their first pass, when `accounts`
   * was still empty. The screen then sat there with no folders, no messages and
   * no error, for good (device report 2026-07-26, "second tap on E-Mail").
   * Keyed on the ids, not the array, so a refresh that changes nothing still
   * does not fire another round of requests at the provider.
   */
  const accountsKey = useMemo(() => accounts.map((a) => a.id).join(","), [accounts]);

  // Accounts first — everything else hangs off the chosen one. A remembered
  // account that no longer exists falls back to the first (resolveMailAccount).
  useEffect(() => {
    void listActiveMobileMailAccounts().then((rowsA) => {
      setAccounts(rowsA);
      // The remembered mailbox stays; without one, the vault's default (finding 2026-11-06, M1).
      setAccountId((cur) => resolveMailAccount(cur, rowsA, getMobileSettings().defaultMailAccount));
    });
  }, [bump]);

  useEffect(() => {
    const onChanged = () => {
      void listActiveMobileMailAccounts().then(setAccounts);
      // A fold of duplicate mailboxes moves messages put aside onto the kept one (finding 2026-11-06, M2).
      setSnoozed(pruneSnoozes(parseSnoozeState(getMobileSettings().mailSnoozed), Date.now()));
    };
    window.addEventListener(MAIL_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(MAIL_CHANGED_EVENT, onChanged);
  }, []);

  // Folders of the chosen account; the inbox is the natural landing folder.
  // Keyed on the account ID, not the account object: `listActiveMobileMailAccounts`
  // hands back a fresh array each time, so an object dependency re-ran this on
  // every refresh — and several folder/message requests at once is exactly
  // what makes Graph answer 429 (device report 2026-07-26).
  useEffect(() => {
    const acc = accountById(accountId);
    if (!vault || !acc) return;
    let cancelled = false;
    setError(null);
    void listMailboxesFor(vault, acc)
      .then((list) => {
        if (cancelled) return;
        setFolders(list);
        setFoldersFor(acc.id);
        const names = sortMailFolders(list.map((f) => f.name), list[0]?.delimiter);
        setMailbox((cur) => resolveMailbox(cur, names));
      })
      .catch((e) => !cancelled && setError(describeError(e)));
    return () => {
      cancelled = true;
    };
  }, [vault, accountId, accountsKey, accountById, describeError]);

  /**
   * Every account's inbox, merged. Tolerant per account: one mailbox whose
   * sign-in is gone must not empty the list of the others (report 2026-07-30) —
   * it is named instead. The row id becomes the message's ADDRESS, because a
   * uid is folder- AND account-local.
   */
  // One handle on its newest version, read when the merged list is turned on
  // or the accounts change — not when the app language hands out a new `t`
  // (open-items plan 3.110 no. 8).
  const loadUnified = useStableHandler(async () => {
    if (!vault || accounts.length === 0) return;
    const seq = ++unifiedSeq.current;
    setUnifiedLoading(true);
    // The mailboxes are asked together, their answers taken in the order of
    // the accounts (`readInboxesTogether`, plan `mail-abruf`).
    const answers = await readInboxesTogether(accounts, async (acct): Promise<{ page: MailEnvelope[] } | { failure: { label: string; message: string } }> => {
      try {
        const box = pickInboxFolder(await listMailboxesFor(vault, acct));
        if (!box) return { failure: { label: mailAccountLabel(acct.label), message: t("mail.noInbox") } };
        const page = await listEnvelopes(vault, acct, box, 0, PAGE);
        return { page: addressRows(page.messages, { accountId: acct.id, mailbox: box }) };
      } catch (e) {
        return { failure: { label: mailAccountLabel(acct.label), message: describeError(e) } };
      }
    });
    const pages = answers.flatMap((a) => ("page" in a ? [a.page] : []));
    const failures = answers.flatMap((a) => ("failure" in a ? [a.failure] : []));
    // A newer read took over; its answer is the one that counts.
    if (seq !== unifiedSeq.current) return;
    setUnifiedRows(mergeInboxes(pages, PAGE));
    setUnifiedErrors(failures);
    setUnifiedReached(pages.length);
    setUnifiedLoading(false);
  });

  useEffect(() => {
    if (unified) void loadUnified();
  }, [unified, accountsKey, vault, loadUnified]);

  /**
   * Local rules over the page that was just fetched (S14).
   *
   * On a phone "local" is narrower than on a desktop: the app only runs while
   * it is in the foreground, so a rule here acts on mail the moment it is
   * looked at, not the moment it arrives. The rules card names that difference
   * rather than letting it be discovered.
   *
   * Each message is handled at most once per session, so pulling to refresh
   * does not re-file mail that was moved by hand in between.
   */
  const seenByRules = useRef(new Set<string>());
  /**
   * A page that came before the folders of its account. The rules act with
   * those folders (where is the trash, the junk folder?), and the first run
   * did so with none and remembered the messages as handled: a rule that
   * deletes or reports did nothing on them, for good (open-items plan 3.110
   * no. 4). Such a page waits here until the folders are in.
   */
  const pendingRules = useRef<{ messages: readonly MailEnvelope[]; box: string; acct: MailAccountConfig } | null>(null);
  // One handle on its newest version: the rules act with the folder list of
  // the moment, and that list arriving is no reason to read the folder again.
  // It was: the loader hung on this function, so every folder opened first was
  // read twice — and since a list answers only for the newest question, its
  // first answer was thrown away and the second waited for.
  const applyLocalRules = useStableHandler(async (messages: readonly MailEnvelope[], box: string, acct: MailAccountConfig) => {
    if (!vault) return;
    if (foldersFor !== acct.id) {
      pendingRules.current = { messages, box, acct };
      return;
    }
    const rules = await listMailRules(vault).catch(() => []);
    if (rules.length === 0) return;
    // "Handled" is remembered at the message's ADDRESS (open-items plan 3.110
    // no. 5): the number 1 of one mailbox is not the number 1 of the next.
    const fresh = messages.filter((m) => inPlace(m.id, { accountId: acct.id, mailbox: box }) && !seenByRules.current.has(m.id));
    for (const m of fresh) seenByRules.current.add(m.id);
    if (fresh.length === 0) return;

    const trash = pickTrashFolder(folders);
    const junkBox = pickJunkFolder(folders);
    // Each rule acts at the epoch its row was just read under.
    const rowOf = new Map(fresh.map((m) => [m.id, m]));
    const refOf = (id: string) => actionRef(vault, acct, box, uidOf(id), rowOf.get(id));
    const result = await runRules(rules, fresh.map((m) => ({ id: m.id, from: m.from, subject: m.subject })), {
      moveTo: async (id, target) => moveMessage(vault, acct, box, await refOf(id), target),
      markRead: async (id) => setMessageSeen(vault, acct, box, await refOf(id), true),
      flag: async (id) => setMessageFlagged(vault, acct, box, await refOf(id), true),
      junk: async (id) => (junkBox ? moveMessage(vault, acct, box, await refOf(id), junkBox) : Promise.reject(new Error("no junk folder"))),
      trash: async (id) => (trash ? moveMessage(vault, acct, box, await refOf(id), trash) : Promise.reject(new Error("no trash folder"))),
      // Filing needs the BODY, which an envelope does not carry — so the
      // message is fetched, and only for the ones a rule actually matched.
      capture: async (id) => {
        const message = await fetchMessage(vault, acct, box, await refOf(id));
        const v = await getMobileVault();
        const filed = await captureMailAsNote({
          adapter: v.files,
          message,
          accountId: acct.id,
          mailbox: box,
          folder: getMobileSettings().mailFolder || "Mail",
          generatedBy: await plainvaProducer("mail-capture"),
          accountAliases: await mobileMailAccountAliases(),
        });
        // The index hears of the note now, not at the next full scan (finding 2026-10-12).
        void v.reindexPaths([filed.path]);
      },
    });
    if (result.removed.length > 0) {
      const gone = new Set(result.removed);
      patchRows((prev) => prev.filter((m) => !gone.has(m.id)));
    }
    if (result.acted.length > 0) toast.info(t("rules.appliedN", { n: result.acted.length }));
  });
  // The folders of the account a page waited for are in: its rules run now.
  const runPendingRules = useStableHandler(() => {
    const pending = pendingRules.current;
    if (!pending || foldersFor !== pending.acct.id) return;
    pendingRules.current = null;
    void applyLocalRules(pending.messages, pending.box, pending.acct);
  });
  useEffect(() => {
    if (foldersFor) runPendingRules();
  }, [foldersFor, runPendingRules]);

  /**
   * After the folder was read anew (plan `mail-einzelaktion-epoche`, review
   * round 2, F8; the desktop's `dropOtherEpoch`): search hits, starred rows,
   * picks and an open row sheet of that folder read under another epoch name
   * messages by numbers that now name others (`otherEpoch`). They leave the
   * screen and the selection, so "please reload" leads to the next search, or
   * the star filter switched on again. Without a renumbering nothing changes.
   */
  const dropOtherEpoch = useStableHandler((place: { accountId: string; mailbox: string }, fresh: readonly MailEnvelope[]) => {
    const stale = otherEpoch(place, fresh);
    if (!stale) return;
    const keep = (list: MailEnvelope[]) => (list.some((m) => stale(m.id, m.uidValidity)) ? list.filter((m) => !stale(m.id, m.uidValidity)) : list);
    setSearchRows((r) => (r ? keep(r) : r));
    setFlaggedRows((r) => (r ? keep(r) : r));
    const gone = [...picksRef.current].filter(([id, pick]) => pick && stale(id, pick.row.uidValidity)).map(([id]) => id);
    if (gone.length > 0) setSelection((prev) => { if (!prev) return prev; const left = [...prev].filter((id) => !gone.includes(id)); return left.length ? new Set(left) : null; });
    const sheet = sheetAt?.pick;
    setRowSheet((id) => (id && sheetAt?.id === id && sheet && stale(id, sheet.row.uidValidity) ? null : id));
  });

  const load = useCallback(async () => {
    // Reading the key here rather than only listing it as a dependency: the
    // closure otherwise reaches the account list solely through the
    // identity-stable `accountById`, which is invisible to both the linter and
    // to React. No accounts yet means there is nothing to ask for anyway.
    if (!accountsKey) return;
    const account = accountById(accountId);
    if (!vault || !account || !mailbox) return;
    const seq = ++listSeq.current;
    const current = () => seq === listSeq.current;
    const place = placeOf(accountId, mailbox);
    // Every row is named by its address (plan P1): what a tap, a swipe or a
    // selection acts on is where the message lies, never what is shown.
    const at = { accountId: account.id, mailbox };
    // The folder read again while its list is on screen (pulled down, the app
    // back in front): the list stays until the new one comes, which is as long
    // as the list shown (`rereadRows`), and the place in it stays at its row
    // (`takeListAnchor`). The rows of another folder never set the length:
    // their ids carry their folder (`addressRows`).
    const rereading = listedHere(rowsRef.current, at);
    const want = rereading ? rereadRows(rowsRef.current.length, PAGE) : PAGE;
    setLoading(true);
    setError(null);
    // Cache FIRST, network second (report 2026-07-29 F4a) — the phone had the
    // same weakness as the desktop: the cache was read only in the `catch`, so
    // opening a folder you had opened before still waited for the full
    // roundtrip. The banner keeps saying it is not confirmed.
    const warm = rereading ? [] : await cachedEnvelopes(vaultRef?.db, account.id, mailbox, PAGE);
    if (!current()) return;
    if (warm.length > 0) {
      setRows(addressRows(warm, at));
      setTotal(warm.length);
      setStale(true);
      setRefreshing(true);
      setLoading(false);
    }
    try {
      const page = await listEnvelopes(vault, account, mailbox, 0, want);
      if (!current()) return;
      setStale(false);
      const listed = addressRows(page.messages, at);
      if (rereading) listAnchor.current = takeListAnchor(listRef.current, "data-anchor-id");
      setRows(listed);
      setListedFor(place);
      dropOtherEpoch({ accountId: account.id, mailbox }, page.messages);
      setUnseen(page.unseen);
      setTotal(page.total);
      void cacheEnvelopes(vaultRef?.db, account.id, mailbox, page.messages);
      // Local rules over what was just fetched (S14). On the phone that means
      // "while the app was in the foreground" — the settings card says so.
      void applyLocalRules(listed, mailbox, account);
      // P7.3 preload: the newest message is the one that gets opened next in
      // almost every case, so warm its body into the cache while the connection
      // is still pooled. It rides the SAME IMAP session (no second login), and
      // the message screen then shows it without a roundtrip. Best-effort and
      // silent: a failure here must never colour the list.
      void preloadNewestBody(vault, vaultRef?.db, account, mailbox, page.messages);
    } catch (e) {
      // Offline or throttled: show what was last seen rather than an empty
      // screen. The banner still says the refresh failed — the cache is a
      // fallback, never a claim that this is current.
      // A list read again keeps what it showed: it is the last copy, and longer.
      const cached = rereading ? rowsRef.current : await cachedEnvelopes(vaultRef?.db, account.id, mailbox, PAGE);
      if (!current()) return;
      if (!rereading) {
        setRows(addressRows(cached, at));
        setTotal(cached.length);
      }
      setListedFor(place);
      setError(cached.length > 0 ? null : describeError(e));
      setStale(cached.length > 0);
    } finally {
      if (current()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [vault, accountId, accountsKey, mailbox, accountById, describeError, vaultRef, applyLocalRules, dropOtherEpoch]);

  useEffect(() => {
    void load();
  }, [load]);

  // Read again when the mail may be stale, not on every change of the vault
  // (`MAIL_DUE_EVENT`): a sync run or a saved note says nothing about the
  // mailbox, and each one cost a full read of it (plan `mail-abruf`).
  // Pulling the list down reads it on its own (`pullRefresh`).
  const readAgain = useStableHandler(() => void (unified ? loadUnified() : load()));
  useEffect(() => {
    const onDue = () => readAgain();
    window.addEventListener(MAIL_DUE_EVENT, onDue);
    return () => window.removeEventListener(MAIL_DUE_EVENT, onDue);
  }, [readAgain]);

  // Remember the pair once both are resolved (B1). Writing here rather than in
  // the pickers also records the fallback, so a vanished account does not leave
  // a stale id behind. rememberMailPlace is a no-op when nothing changed.
  useEffect(() => {
    if (!accountId || !mailbox) return;
    void rememberMailPlace({ accountId, mailbox });
  }, [accountId, mailbox]);

  const loadMore = async () => {
    if (!vault || !account || !mailbox || loading || rows.length >= total) return;
    // The next page belongs to the list on screen: a folder chosen, or the
    // list read anew, before it comes turns it away.
    const seq = listSeq.current;
    setLoading(true);
    try {
      // Below the last row shown, as the desktop asks (`listBelow`): an IMAP
      // page starts under its UID, a Graph page under its date, whatever
      // arrived or went since.
      const page = await listEnvelopes(vault, account, mailbox, rows.length, PAGE, listBelow(rows));
      if (seq !== listSeq.current) return;
      // A page below a date repeats the rows of that date already shown; they
      // are shown once. Nothing below the list (`end`) ends it.
      const listed = addressRows(page.messages, { accountId: account.id, mailbox });
      setRows([...rows, ...unseenRows(rows, listed)]);
      setTotal(totalAfterMore(page, rows.length + unseenRows(rows, listed).length));
    } catch (e) {
      if (seq === listSeq.current) toast.error(describeError(e));
    } finally {
      if (seq === listSeq.current) setLoading(false);
    }
  };

  /** Server-side search (G3): the phone holds one page, so filtering locally
   *  would only ever find what is already on screen. */
  const runSearch = async (termOverride?: string) => {
    const account = accountById(accountId);
    const term = (termOverride ?? query).trim();
    if (!vault || !account || !mailbox || !term) return;
    // Only the newest question may answer: a slow first search must not
    // overwrite the hits of the one typed after it.
    const seq = ++searchSeq.current;
    setSearchBusy(true);
    try {
      const hits = await searchEnvelopes(vault, account, mailbox, term);
      if (seq !== searchSeq.current) return;
      const listed = addressRows(hits, { accountId: account.id, mailbox });
      setSearchRows(listed);
      keepMailSearch({ accountId: account.id, mailbox, query: term, rows: listed });
    } catch (e) {
      // The folder stays on screen: a failed search is said, not shown as an
      // empty mailbox.
      if (seq === searchSeq.current) toast.error(describeError(e));
    } finally {
      if (seq === searchSeq.current) setSearchBusy(false);
    }
  };

  /** Ends the search. The folder's own list was never touched, so there is
   *  nothing to load again. */
  const clearSearch = () => {
    searchSeq.current++;
    setQuery("");
    setSearchRows(null);
    setSearchBusy(false);
    forgetMailSearch();
  };

  /** Leaving the folder or the account ends the search: it asked ONE folder. */
  const leaveSearch = () => {
    clearSearch();
    setSearchOpen(false);
  };

  // A search brought back after a message was opened shows its kept hits at
  // once — and asks again, because the message just read may have been
  // moved, deleted or marked in between. Once per mount, when the account is
  // there to ask.
  const refreshedKept = useRef(false);
  const refreshKeptSearch = useStableHandler(() => {
    if (!kept || searchRows === null) return;
    // The remembered folder may be gone (the list fell back to the inbox):
    // hits of another folder must not stand under this one's name.
    if (account?.id !== kept.accountId || mailbox !== kept.mailbox) {
      leaveSearch();
      return;
    }
    void runSearch(kept.query);
  });
  useEffect(() => {
    if (refreshedKept.current || !kept || !account || !mailbox) return;
    refreshedKept.current = true;
    refreshKeptSearch();
  }, [kept, account, mailbox, refreshKeptSearch]);

  /**
   * One change for every list a message can be in on this screen — the
   * folder, the search hits, the flagged messages, Sent read along and "All
   * inboxes". Patching only the folder left a deleted message standing under a
   * search. Every row is named by its address (plan P1), so a change found by
   * id reaches that message in every list and no other: a change that comes
   * back after the folder was switched no longer lands on a row of the next
   * folder with the same number (open-items plan 3.137 no. 2).
   */
  function patchRows(change: (rows: MailEnvelope[]) => MailEnvelope[]) {
    setRows(change);
    setSearchRows((prev) => (prev ? change(prev) : prev));
    setFlaggedRows((prev) => (prev ? change(prev) : prev));
    setSentRows(change);
    setUnifiedRows(change);
  }

  const folderNames = useMemo(
    () => sortMailFolders(folders.map((f) => f.name), folders[0]?.delimiter),
    [folders],
  );
  /**
   * Where a mail can move to, as target rows (E20): every folder, the inbox
   * with its own sign. One list for a single mail and for a selection; the
   * folder the mail lies in is passed as `here` and stays in it, unselectable.
   */
  const inboxBox = useMemo(() => pickInboxFolder(folders), [folders]);
  const moveTargets = useMemo(
    () =>
      folderNames.map((n) => ({
        value: n,
        label: mailFolderLabel(n, folders[0]?.delimiter),
        icon: n === inboxBox ? <Mail size={ICON.head} /> : <Folder size={ICON.head} />,
      })),
    [folderNames, folders, inboxBox],
  );

  // ---- Selection mode (G3a) ------------------------------------------------
  // Long-press opens it, tapping then selects further. The desktop does this
  // with Ctrl/Shift; a phone has one finger, so the mode is the modifier.
  /** The account's Sent folder — only consulted while grouping is on. */
  const sentBox = useMemo(() => pickSentFolder(folders), [folders]);

  /**
   * Holding a row opens its sheet (Design-Runde E1, 2026-09-04). It used to
   * SELECT — the one place on the phone where a hold meant something other
   * than "show me what this row can do". Now the sheet's first entry is
   * "select several", named, like everywhere else; selecting is the one action
   * that changes what the LIST does, so it comes first.
   */
  const [rowSheet, setRowSheet] = useState<string | null>(null);
  const press = useLongPress<string>((id) => setRowSheet(id));

  /**
   * Every message the list can act on, by its id — its ADDRESS (plan P1): the
   * rows ON SCREEN (`shownSource`, and in conversations the replies read along
   * from Sent), never a list behind them (plan `mail-einzelaktion-epoche`,
   * review round 2, H4: the starred list behind a search hit can hold another
   * message under the same number). The selection id used to be built here: an
   * address inside an address for a row of "All inboxes" (open-items plan
   * 3.110 no. 1).
   */
  const shownRows = useMemo(() => {
    const own = shownSource({ unified, unifiedRows, rows, searchRows, flaggedRows });
    // Sent stands on screen only where conversations are drawn: not over a
    // search, the starred list or the attachments filter (as on the desktop).
    return !unified && threadMode && !attachmentsOnly && searchRows === null && flaggedRows === null ? [...own, ...sentRows] : own;
  }, [unified, unifiedRows, rows, searchRows, flaggedRows, sentRows, threadMode, attachmentsOnly]);
  const shownRef = useRef(shownRows);
  shownRef.current = shownRows;
  const selectable = useMemo(() => {
    const out = new Map<string, MailEnvelope>();
    if (unified) for (const m of unifiedRows) out.set(m.id, m);
    else for (const m of shownRows) out.set(m.id, m);
    return out;
  }, [unified, unifiedRows, shownRows]);
  /**
   * The row a sheet was opened on, with its epoch then: the sheet acts at it.
   * Taken in the render that opens the sheet, from the rows it was held on.
   */
  const [sheetAt, setSheetAt] = useState<{ id: string; pick: RowPick<MailEnvelope> } | null>(null);
  if (rowSheet !== (sheetAt?.id ?? null)) setSheetAt(rowSheet ? { id: rowSheet, pick: pickOf(rowSheet, shownRows) } : null);
  const sheetPick: RowPick<MailEnvelope> = sheetAt && sheetAt.id === rowSheet ? sheetAt.pick : null;
  /** Where each selected address was picked: the epoch of its row when it was ticked. */
  const picksRef = useRef<RowPicks<MailEnvelope>>(new Map());
  useEffect(() => { picksRef.current = pickRows(picksRef.current, selection ?? [], shownRef.current); }, [selection]);
  /**
   * The row a picked address acts at (`pickedRow` in the shared mail code,
   * one rule with the desktop): the row on screen under the picked epoch, or
   * the picked row itself where the list on screen does not show it now — at
   * its own address and epoch. Two epochs at one address: no row, nothing acts.
   */
  const pickedRow = (id: string, pick: RowPick<MailEnvelope> | undefined): MailEnvelope | undefined =>
    rowPicked(id, shownRows, pick);
  const pickOfSelected = (id: string): RowPick<MailEnvelope> => (picksRef.current.has(id) ? picksRef.current.get(id)! : pickOf(id, shownRows));
  const chosen = selection ? [...selection].map((id) => pickedRow(id, pickOfSelected(id))).filter((m): m is MailEnvelope => !!m) : [];
  /** The picked addresses no row acts at (two epochs at one address), for the report: none is left out in silence. */
  const refusedPicks = (ids: Iterable<string>): MailBulkReportItem[] =>
    [...ids].filter((id) => !pickedRow(id, pickOfSelected(id))).map((id) => ({ id, status: "failed" as const, reason: "changed" as const, label: ((pickOfSelected(id)?.row ?? selectable.get(id))?.subject || t("mail.noSubject")) }));
  /**
   * Opens the message a row stands for, at ITS address — `rowAddress`, the
   * rule the desktop reads too. A row of "All inboxes" names its own account,
   * folder and uid, and so does a conversation row built from one: those were
   * opened in the account that is open, with the whole address handed on as
   * the uid, so nothing came (finding 2026-10-11).
   */
  const openRow = (m: MailEnvelope & { mailbox?: string }) => {
    const at = rowAddress(m, { accountId: account?.id ?? "", mailbox: mailbox ?? "" });
    if (at.accountId && at.mailbox) onOpenMessage(at.accountId, at.mailbox, at.uid, m.flagged, m.seen, m);
  };

  /** Whole conversation on or off in one go — what picking a thread means. */
  const toggleMany = useCallback((ids: string[]) => {
    setSelection((prev) => {
      const next = new Set(prev ?? []);
      const allOn = ids.every((id) => next.has(id));
      for (const id of ids) { if (allOn) next.delete(id); else next.add(id); }
      return next;
    });
  }, []);

  /**
   * Reads Sent alongside the open folder while conversations are on. Silent and
   * best-effort by design: this is context, not the list that was asked for, so
   * an account without a Sent folder just shows what the open folder holds
   * instead of putting an error where the mail should be.
   */
  useEffect(() => {
    let alive = true;
    if (!threadMode || !vault || !account || !sentBox || sentBox === mailbox) {
      setSentRows([]);
      return;
    }
    void listEnvelopes(vault, account, sentBox, 0, PAGE)
      .then((page) => {
        if (alive) setSentRows(addressRows(page.messages, { accountId: account.id, mailbox: sentBox }));
      })
      .catch(() => {
        if (alive) setSentRows([]);
      });
    return () => {
      alive = false;
    };
  }, [threadMode, vault, account, sentBox, mailbox, sentBump]);

  /**
   * Conversation rows, from the open folder plus Sent, every message carrying
   * the folder it came from (an IMAP uid is folder-local, so opening it needs
   * that). Search results stay flat: the question was about single messages, and
   * grouping the hits would hide the very mail that matched.
   */
  /**
   * What the list shows and what the surface may say about it. The empty state
   * used to ask `rows` while the merged list was on screen, so "all inboxes"
   * could claim the folder was empty with mail right there.
   */
  // In "all inboxes" the folder's error, its sign-in card and its offline
  // banner belong to the folder behind the merged list, not to it — as on the
  // desktop. A folder whose mailbox has lost its sign-in used to put that card
  // where the other mailboxes' mail was.
  const folderError = unified ? null : error;
  // And the other way round: which mailbox the merged list could not reach is
  // not a word about the folder shown after it.
  const status = mailStatus({ error: folderError, unifiedErrors: unified ? unifiedErrors : [], stale: !unified && stale, refreshing });

  const view = mailListView({
    unified,
    unifiedRows,
    rows,
    searchRows,
    flaggedRows,
    total,
    loading: (unified ? unifiedLoading : loading || listedFor !== placeOf(accountId, mailbox)) || searchBusy,
    // A merged list that reached no mailbox could not be read: "this folder is
    // empty" under the lines naming why would be a claim about it (open-items
    // plan 3.137 no. 3). The banner says what happened.
    error: unified ? (unifiedReached === 0 && unifiedErrors.length > 0 ? "unreachable" : null) : folderError,
    unreadOnly,
    isUnread: (m: MailEnvelope) => !m.seen,
    attachmentsOnly,
    hasAttachment: (m: MailEnvelope) => m.hasAttachments === true,
  });
  // Search hits and the flagged messages stay flat — grouping them would hide
  // the very mail that matched — and in the merged view neither is on screen.
  const answerShown = view.replaced;
  // Snoozed messages leave the list until their time (S22), in the folder they
  // lie in — each row names it (plan P1), in "All inboxes" as in its folder and
  // in a conversation. A search and the flagged list are not filtered, as on
  // the desktop: a snooze says "not in my way", not "gone".
  const unsnoozed = useCallback(
    (list: MailEnvelope[]) => (showSnoozed ? onlySnoozedRows(list, snoozed, snoozeNow) : filterSnoozedRows(list, snoozed, snoozeNow)),
    [showSnoozed, snoozed, snoozeNow]
  );
  const listRows = useMemo(() => (view.replaced ? view.listRows : unsnoozed(view.listRows)), [view.replaced, view.listRows, unsnoozed]);

  const threads = useMemo(
    () =>
      threadMode && !answerShown
        ? unified
          ? // Merged list: every row carries its origin, and Sent is not read
            // along (five accounts would mean five extra pages for a browse
            // surface). Grouping stays per account either way.
            threadRows(
              unsnoozed(unifiedRows).map((m) => {
                const origin = parseUnifiedId(m.id);
                return { ...m, mailbox: origin?.mailbox ?? "", account: origin?.accountId };
              }),
            )
          : threadRows(
              [
                ...unsnoozed(rows).map((m) => ({ ...m, mailbox: mailbox ?? "", account: account?.id })),
                ...unsnoozed(sentRows).map((m) => ({ ...m, mailbox: sentBox ?? "", account: account?.id })),
              ],
              // Anchored to the open folder: Sent completes threads, never adds rows.
              { anchorMailbox: mailbox ?? "" },
            )
        : [],
    [threadMode, answerShown, rows, sentRows, mailbox, sentBox, account, unified, unifiedRows, unsnoozed]
  );
  const showThreads = !attachmentsOnly && threadMode && !answerShown && threads.length > 0;

  /**
   * Ends the flagged list — and turns away its answer if it is still on its
   * way. A folder, an account or "all inboxes" chosen in the meantime used to
   * get it: the starred mail of the mailbox that was left, under the name of
   * the one that is shown (the S21 symptom, by the late road).
   */
  const leaveFlagged = () => {
    flaggedSeq.current++;
    setFlaggedRows(null);
    setFlaggedBusy(false);
  };

  /**
   * Leaves the folder that is shown: its list still on its way is turned
   * away, and what it said — its rows, its error, the offline banner — goes
   * with it.
   */
  const leaveList = () => {
    // Another folder or account: the pick goes, as on the desktop.
    setSelection(null);
    listSeq.current++;
    setRows([]);
    setListedFor(null);
    setTotal(0);
    setUnseen(0);
    setLoading(false);
    setRefreshing(false);
    setStale(false);
    setError(null);
  };

  /**
   * Flagged is a QUERY, not a filter: it replaces the list with everything the
   * server has marked in this mailbox, which is the only way a star further
   * down than the loaded page can be found. Switching it off restores the
   * folder rather than re-fetching it.
   *
   * It stays out of "all inboxes" for the same reason the desktop keeps it out:
   * the query names one mailbox, and there is no honest cross-account answer.
   */
  const toggleFlagged = async () => {
    if (flaggedRows !== null) {
      leaveFlagged();
      return;
    }
    if (!vault || !account || !mailbox) return;
    const seq = ++flaggedSeq.current;
    setFlaggedBusy(true);
    try {
      const starred = await listFlaggedEnvelopes(vault, account, mailbox);
      // Named by their address like every row (plan P1).
      if (seq === flaggedSeq.current) setFlaggedRows(addressRows(starred, { accountId: account.id, mailbox }));
    } catch (e) {
      if (seq === flaggedSeq.current) toast.error(describe(e, t));
    } finally {
      if (seq === flaggedSeq.current) setFlaggedBusy(false);
    }
  };

  /**
   * Conversations on or off, from the switch in the "View" sheet.
   *
   * The toggle used to report its result in a notice ("Conversations on · 2
   * conversations", or "every message is its own conversation"): a mailbox in
   * which every conversation is a single message looks the same either way,
   * and the old button in the mailbox line read as a switch that "cannot be
   * activated at all". Since the switch moved into the sheet (maintainer,
   * 2026-12-08, form C, variant A of 2026-12-10) the sheet's switch shows the
   * state where it was set, and the notice, which covered the sheet, is gone —
   * as on the desktop, which never had it.
   */
  const toggleThreadMode = () => {
    const next = !threadMode;
    setThreadMode(next);
    setOpenThreads(new Set());
    // As on the desktop: a pick made in one drawing of the list does not stay on,
    // out of sight, in the other.
    setSelection(null);
    void updateMobileSettings({ mailThreads: next });
  };


  /** Preserve account, mailbox and epoch for every selected UID. */
  const runOnSelection = async (action: MailBulkAction, after: (done: string[]) => void, only?: readonly string[]) => {
    if (!vault || !selection?.size || bulkBusy) return;
    const controller = new AbortController(); bulkAbort.current = controller;
    const context = bulkContext.current;
    setBulkBusy(true); setBulkRunning(true); setBulkReport([]);
    const report: MailBulkReportItem[] = [];
    try {
      // A picked address the list on screen holds under another epoch is
      // refused as "changed", never acted at another row's epoch; it is
      // named by the row it was picked as.
      const all = only ?? [...selection];
      const ids = all.filter(id => pickedRow(id, pickOfSelected(id)));
      report.push(...refusedPicks(all));
      // Per account and folder, read off each row's address — the same rule as
      // the desktop (`groupByOrigin`). The folder on screen was the fallback,
      // and a reply from Sent was acted on there under its number.
      for (const group of groupByOrigin(ids, accountById)) {
        const box = group.mailbox, owner = group.account;
        const rows = group.uids.map((uid) => {
          const selectionId = ids.find((id) => { const at = parseUnifiedId(id); return at?.accountId === owner.id && at.mailbox === box && at.uid === uid; })!;
          const row = pickedRow(selectionId, pickOfSelected(selectionId))!;
          return { id: uid, uidValidity: row.uidValidity, selectionId, label: (row.subject || t("mail.noSubject")) + " · " + box };
        });
        const result = await applyMailBulk(vault, owner, box, rows, action, controller.signal);
        if (context !== bulkContext.current) return;
        if (action.kind === "move" || action.kind === "delete") await forgetCachedMessages(vaultRef.db, owner.id, box, result.filter(r => r.status === "done").map(r => r.id)).catch(() => toast.error(t("mail.cacheUpdateFailed")));
        for (const item of result) {
          const row = rows.find(r => r.id === item.id)!;
          report.push({ ...item, id: row.selectionId, label: row.label });
        }
        setBulkReport([...report]);
        if (result.some(r => r.status === "uncertain")) controller.abort();
      }
      after(report.filter(r => r.status === "done").map(r => r.id));
      const remaining = report.filter(r => r.status !== "done").map(r => r.id);
      setSelection(remaining.length ? new Set(remaining) : null);
    } finally { setBulkBusy(false); setBulkRunning(false); }
  };

  const bulkSeen = () => {
    if (!vault) return;
    const target = chosen.some((m) => !m.seen);
    void runOnSelection(
      { kind: "seen", value: target },
      (done) => {
        const set = new Set(done);
        patchRows((prev) => prev.map((m) => (set.has(m.id) ? { ...m, seen: target } : m)));
        // The count is the shown folder's: only its own rows change it.
        const changed = rows.filter(m => set.has(m.id) && m.seen !== target).length;
        if (!unified) setUnseen(n => Math.max(0, n + (target ? -changed : changed)));
      },
    );
  };

  /**
   * Spam and not-spam (S12). One place decides what the button means: the
   * shared plan reads the open folder, so inside the junk folder every entry
   * — swipe, selection, ⋮ — turns into "not spam" together.
   *
   * The toast says which of the two things happened: a server that refuses the
   * `$Junk` keyword still gets the message moved, and saying "trained" then
   * would be a claim nobody can keep.
   */
  const junkLabel = useMemo(
    () => (mailbox && isJunkFolder(mailbox, folders) ? t("mail.notJunk") : t("mail.reportJunk")),
    [mailbox, folders, t],
  );

  /**
   * Reports or restores each message from the folder it LIES in (plan P1), one
   * folder at a time — the plan of each is its own: in a conversation, a reply
   * from Sent is reported, whatever folder the conversation stands in. Every
   * item was read off the row's address; the folder on screen stood in for a
   * plain number, where the same number names another message.
   */
  const reportJunk = async (messages: readonly MailEnvelope[], onDone: (ids: string[]) => void): Promise<string[]> => {
    const account = accountById(accountId);
    if (!vault || !account || messages.length === 0) return [];
    const groups = groupByOrigin(messages.map((m) => m.id), accountById);
    // The junk folder below is the open mailbox's: a row of another mailbox
    // (the merged list) is never reported into it.
    if (groups.length === 0 || groups.some((g) => g.account.id !== account.id)) return [];
    const done: string[] = [];
    const idsOf = (g: (typeof groups)[number]) => g.uids.map((uid) => unifiedId({ accountId: account.id, mailbox: g.mailbox, uid }));
    let at = 0;
    try {
      let asked = false;
      for (; at < groups.length; at++) {
        const g = groups[at]!;
        const out = await runJunkAction({
          vault,
          account,
          folders,
          items: g.uids.map((uid) => ({ mailbox: g.mailbox, uid })),
          refOf: (item) => actionRef(vault, account, item.mailbox, item.uid, messages.find((m) => m.id === unifiedId({ accountId: account.id, mailbox: item.mailbox, uid: item.uid }))),
          // Asked once, for the first folder that needs it.
          confirmCreate: asked ? undefined : () => { asked = true; return mConfirm({ title: t("mail.junkNoFolderTitle"), message: t("mail.junkNoFolderMsg") }); },
        });
        if (out.kind !== "done") {
          if (out.kind === "noTarget") toast.error(t("mail.junkNoFolder"));
          continue;
        }
        done.push(...idsOf(g));
        const folder = mailFolderLabel(out.folder, folders[0]?.delimiter);
        toast.success(
          out.direction === "notJunk"
            ? t("mail.junkCleared", { n: out.moved, folder })
            : out.flagged > 0
              ? t("mail.junkReported", { n: out.moved, folder })
              : t("mail.junkMovedOnly", { n: out.moved, folder }),
        );
      }
      if (done.length > 0) onDone(done);
      return [];
    } catch (e) {
      // A move failed partway (plan `mail-aktion-nach-fehler`, B3): what moved
      // before it — in this folder and the ones before — lies in the target
      // folder now and leaves the list, as on the desktop; what was not moved
      // stays, and is what the caller keeps picked.
      const moved = e instanceof JunkMoveError ? e.done.map((item) => unifiedId({ accountId: account.id, mailbox: item.mailbox, uid: item.uid })) : [];
      const gone = [...done, ...moved];
      if (gone.length > 0) onDone(gone);
      // The words the core gives a mail failure, a renumbered folder included —
      // never the raw code (`MAIL_MAILBOX_CHANGED`).
      toast.error(describeError(e instanceof JunkMoveError ? e.failure : e));
      return groups.slice(at).flatMap(idsOf).filter((id) => !moved.includes(id));
    }
  };

  const swipeJunk = (m: MailEnvelope) =>
    reportJunk([m], (ids) => patchRows((prev) => prev.filter((r) => !ids.includes(r.id))));

  /**
   * Where a row's message lives: its own folder in the conversation view, the
   * screen's otherwise — and its own MAILBOX where the row carries one (a row
   * of the merged list). Read and star act there; they went to the open
   * mailbox with the row's folder and number, where that number names another
   * message or none.
   */
  const originOf = (m: MailEnvelope) => {
    // Every row is named by its address (plan P1); one without names nothing,
    // and nothing is guessed for it from the screen.
    const own = parseUnifiedId(m.id);
    return {
      account: own ? accountById(own.accountId) : null,
      box: own?.mailbox ?? "",
      uid: own?.uid ?? "",
    };
  };

  /** Read/unread for ONE row — the sheet's entry; the bar's version works on the selection. */
  const setOneSeen = async (m: MailEnvelope, seen: boolean) => {
    const { account, box, uid } = originOf(m);
    if (!vault || !account || !box) return;
    try {
      await setMessageSeen(vault, account, box, await actionRef(vault, account, box, uid, m), seen);
      patchRows((prev) => prev.map((r) => (r.id === m.id ? { ...r, seen } : r)));
      // The count is the shown folder's: a row of the merged list or of Sent is not in it.
      if (m.seen !== seen && !unified && account.id === accountId && box === mailbox) setUnseen((n) => Math.max(0, seen ? n - 1 : n + 1));
    } catch (e) {
      toast.error(describeError(e));
    }
  };

  const setOneFlagged = async (m: MailEnvelope, flagged: boolean) => {
    const { account, box, uid } = originOf(m);
    if (!vault || !account || !box) return;
    try {
      await setMessageFlagged(vault, account, box, await actionRef(vault, account, box, uid, m), flagged);
      patchRows((prev) => prev.map((r) => (r.id === m.id ? { ...r, flagged } : r)));
    } catch (e) {
      toast.error(describeError(e));
    }
  };

  const moveOne = async (m: MailEnvelope) => {
    const account = accountById(accountId);
    const { account: own, box, uid } = originOf(m);
    // The targets are the open mailbox's folders: a row of another mailbox is
    // never moved into them.
    if (!vault || !account || own?.id !== account.id || !box) return;
    // Where the mail goes (E20): the targets of the move. Its own folder stays
    // in the list as "here", unselectable, so the list reads complete.
    const target = await mTargets({
      title: t("mail.moveTo"),
      options: moveTargets,
      here: box,
    });
    if (!target) return;
    try {
      await moveMessage(vault, account, box, await actionRef(vault, account, box, uid, m), target);
      patchRows((prev) => prev.filter((r) => r.id !== m.id));
    } catch (e) {
      toast.error(describeError(e));
    }
  };

  /**
   * What a mail row can do, from the ONE list both shells read (Design-Runde
   * E2). The sheet shows all of it; the swipe keeps the entries the list marks
   * as swipe-worthy, in the same order. The trash folder and the junk folder
   * change the words, not the entries.
   */
  const rowActionsFor = (m: MailEnvelope) => {
    const { account: own, box } = originOf(m);
    return mailRowActions(t, {
      markRead: m.seen ? undefined : () => void setOneSeen(m, true),
      markUnread: m.seen ? () => void setOneSeen(m, false) : undefined,
      flagged: m.flagged,
      flag: () => void setOneFlagged(m, true),
      unflag: () => void setOneFlagged(m, false),
      // In "all inboxes" a row offers no move, spam or delete, as on the
      // desktop: each needs a folder of the row's mailbox, and each mailbox has
      // its own — they wait for the message to be opened (the handbook says
      // so). Offered here, they acted in the OPEN mailbox, on the message with
      // the row's number there. (Read and the star take the row's mailbox,
      // `originOf`, and the sheet opens for a merged row: its selection holds
      // the row by its address.)
      move: unified ? undefined : () => void moveOne(m),
      snoozed: showSnoozed,
      snooze: () => void swipeSnooze(m),
      unsnooze: () => void unsnoozeOne(m),
      junkDirection: box && isJunkFolder(box, folders) ? "restore" : "report",
      junk: unified ? undefined : () => void swipeJunk(m),
      // The trash of the row's own folder, by the rule the desktop reads
      // (`isTrashMailbox`: the stated role first, then the name).
      inTrash: !!own && own.id === accountId && isTrashMailbox(box, folders),
      delete: unified ? undefined : () => void swipeDelete(m),
    });
  };
  const swipeFor = (m: MailEnvelope) =>
    rowActionsFor(m)
      .filter((a) => a.swipe)
      .map((a) => ({ icon: <a.icon size={ICON.ui} />, label: a.label, danger: a.danger, onClick: a.run }));

  /**
   * Putting a message aside (S22). The marker lives in the per-vault settings,
   * so a mail set aside here also rests on the desktop — a device-local one
   * would let the same message come back on one machine and stay hidden on the
   * other.
   */
  /**
   * The Undo of a snooze's notice (decision E17), as on the desktop: the
   * message stands as it stood before, read against the list as it is when
   * Undo is tapped.
   */
  const undoSnooze = useStableHandler((before: SnoozeEntry[], added: SnoozeEntry[]) => {
    const next = undoSnoozes(snoozed, before, added);
    setSnoozed(next);
    void persistSnoozed(next);
  });

  /** Brings a message back now: its marker goes (the desktop's "Bring back now"). */
  const unsnoozeOne = async (m: MailEnvelope) => {
    const at = parseUnifiedId(m.id);
    if (!at) return;
    const next = removeSnooze(snoozed, { account: at.accountId, folder: at.mailbox, id: at.uid });
    setSnoozed(next);
    await persistSnoozed(next);
  };

  const swipeSnooze = async (m: MailEnvelope) => {
    const chosenPreset = (await mActions({
      title: t("mail.snooze"),
      options: SNOOZE_PRESETS.map((p) => ({ value: p, label: t(`mail.snooze_${p}`) })),
    })) as SnoozePreset | null;
    if (!chosenPreset) return;
    const until = snoozeUntil(chosenPreset, new Date(), weekStart);
    // Put aside where the row LIES (plan P1): in "All inboxes" it was noted
    // under the open mailbox and the folder behind the list, and came back
    // early or never left its own folder (open-items plan 3.137 no. 5).
    const entry = snoozeEntryFor(m.id, until);
    if (!entry) return;
    const before = snoozed;
    const next = addSnooze(snoozed, entry);
    setSnoozed(next);
    await persistSnoozed(next);
    toast.info(
      t("mail.snoozedUntil", {
        when: formatDateTime(until, { language: i18n.language, date: "short" }),
      }),
      { label: t("common.undo"), run: () => undoSnooze(before, [entry]) }
    );
  };

  const bulkJunk = async () => {
    setBulkBusy(true);
    let notMoved: string[] = [];
    try {
      notMoved = await reportJunk(chosen, (ids) => {
        patchRows((prev) => prev.filter((m) => !ids.includes(m.id)));
      });
    } finally {
      setBulkBusy(false);
      // What no row acts at is reported and stays picked, as after any bulk
      // action; so does what a failed move left where it was.
      const refused = refusedPicks(selection ?? []);
      if (refused.length) setBulkReport(refused);
      const keep = new Set([...refused.map((r) => r.id), ...notMoved]);
      setSelection(keep.size ? keep : null);
    }
  };

  const bulkMove = async () => {
    const account = accountById(accountId);
    if (!vault || !account || !mailbox) return;
    const target = await mTargets({
      title: t("mail.moveTo"),
      options: moveTargets,
      here: mailbox,
    });
    if (!target) return;
    void runOnSelection(
      { kind: "move", target },
      (done) => patchRows((prev) => prev.filter((m) => !done.includes(m.id))),
    );
  };

  /** Trash, not shred — same rule as a single message: only what is already in
   *  the trash is deleted for good, and that asks first. */
  const bulkDelete = async () => {
    const account = accountById(accountId);
    if (!vault || !account || !mailbox) return;
    const trash = pickTrashFolder(folders);
    if (!trash) {
      toast.error(t("mail.noTrashFolder"));
      return;
    }
    // Asked of each message's own folder, not the one on screen (open-items
    // plan 3.137 no. 1): only a selection that lies in the trash entirely is
    // deleted for good; otherwise what is not in the trash moves there.
    const inTrash = chosen.length > 0 && chosen.every((m) => originOf(m).box === trash);
    if (inTrash && !(await mConfirm({ title: t("mail.deleteForeverConfirm"), message: t("mobile.selectedCount", { n: chosen.length }), danger: true }))) return;
    void runOnSelection(
      inTrash ? { kind: "delete" } : { kind: "move", target: trash },
      (done) => patchRows((prev) => prev.filter((m) => !done.includes(m.id))),
      // Everything picked goes in, so what no row acts at is reported, never left out.
      inTrash ? undefined : [...(selection ?? [])].filter((id) => { const m = pickedRow(id, pickOfSelected(id)); return !m || originOf(m).box !== trash; }),
    );
  };

  /**
   * Deleting one row by swiping it away (S30). The list already carried the
   * gesture contract for note rows — the same one, so a swipe means the same
   * thing wherever the user does it.
   *
   * A move to Trash offers an undo instead of a dialog; deleting FROM Trash
   * still asks, because only one of the two can be taken back. The row leaves
   * at once and comes back if the undo runs — waiting for the server first
   * makes the gesture feel broken.
   */
  const swipeDelete = async (m: MailEnvelope) => {
    const account = accountById(accountId);
    const own = parseUnifiedId(m.id);
    // Where the message LIES (plan P1): in a conversation a reply from Sent is
    // moved out of Sent, and only a message in the trash is deleted for good —
    // asked of its folder, not the one on screen (open-items plan 3.137 no. 1).
    // The trash below is the open mailbox's: a row of another mailbox (the
    // merged list) is never deleted with it.
    if (!vault || !account || !own || own.accountId !== account.id) return;
    const box = own.mailbox;
    const uid = own.uid;
    const trash = pickTrashFolder(folders);
    const inTrash = trash !== null && trash === box;
    if (!trash) {
      toast.error(t("mail.noTrashFolder"));
      return;
    }
    if (inTrash) {
      if (!(await mConfirm({ title: t("mail.deleteForeverConfirm"), message: m.subject, danger: true }))) return;
      try {
        await deleteMessagePermanently(vault, account, box, await actionRef(vault, account, box, uid, m));
        patchRows((prev) => prev.filter((r) => r.id !== m.id));
        toast.success(t("mail.deleted"));
      } catch (e) {
        toast.error(describeError(e));
      }
      return;
    }
    try {
      await moveMessage(vault, account, box, await actionRef(vault, account, box, uid, m), trash);
      patchRows((prev) => prev.filter((r) => r.id !== m.id));
      toast.success(t("mail.movedToTrash"), {
        label: t("common.undo"),
        run: () =>
          void (async () => {
            const out = await undoMoveToTrash(
              {
                listNewest: async (b, limit) => (await listEnvelopes(vault, account, b, 0, limit)).messages,
                moveMessage: async (from, found, to) => moveMessage(vault, account, from, await actionRef(vault, account, from, found.id, found), to),
              },
              { subject: m.subject, dateTs: m.dateTs, from: m.from },
              trash,
              box,
            ).catch(() => "notFound" as const);
            if (out === "ok") {
              // Back in its folder the message has a NEW number (IMAP gives one
              // on every move), so the old row is not put back: the list that
              // shows that folder is read again. It was put back into the list
              // on screen — after a switch, the next folder's, under a number
              // that names another message there (open-items plan 3.137 no. 2).
              showAgain({ accountId: account.id, mailbox: box });
              toast.success(t("mail.undone"));
            } else {
              toast.info(t("mail.undoNotFound"));
            }
          })(),
      });
    } catch (e) {
      toast.error(describeError(e));
    }
  };

  /**
   * Swiping a CONVERSATION means the whole conversation (E3b) — the same thing
   * picking one already means for the multi-select, so the two do not disagree.
   *
   * It reuses the single-message path per message rather than restating the
   * trash rules: one place decides what "delete" means for a mail, and it is
   * the one that already handles trash-vs-shred and the undo. What differs is
   * the report: a single message offers an undo, several get one honest count
   * — an undo that only takes back the last of five would be a lie.
   */
  /**
   * Reads again the list that shows a folder, if one still does — the folder
   * itself, Sent read along for conversations, or "All inboxes". Nothing else:
   * an answer that comes back after a switch is no news about the folder shown
   * now.
   */
  const showAgain = useStableHandler((place: { accountId: string; mailbox: string }) => {
    if (unified) {
      void loadUnified();
      return;
    }
    if (place.accountId !== accountId) return;
    if (place.mailbox === mailbox) void load();
    else if (threadMode && place.mailbox === sentBox) setSentBump((n) => n + 1);
  });

  const swipeDeleteThread = async (messages: Array<MailEnvelope & { mailbox?: string }>) => {
    if (messages.length === 0) return;
    if (messages.length === 1) {
      await swipeDelete(messages[0]);
      return;
    }
    const account = accountById(accountId);
    if (!vault || !account) return;
    const trash = pickTrashFolder(folders);
    if (!trash) {
      toast.error(t("mail.noTrashFolder"));
      return;
    }
    if (!(await mConfirm({ title: t("mail.deleteThreadConfirm", { n: messages.length }), message: messages[0].subject, danger: true }))) return;
    let done = 0;
    for (const m of messages) {
      const own = parseUnifiedId(m.id);
      // Into the open mailbox's trash only what lives in that mailbox.
      if (!own || own.accountId !== account.id) continue;
      const box = own.mailbox;
      const uid = own.uid;
      try {
        const ref = await actionRef(vault, account, box, uid, m);
        if (box === trash) await deleteMessagePermanently(vault, account, box, ref);
        else await moveMessage(vault, account, box, ref, trash);
        patchRows((prev) => prev.filter((r) => r.id !== m.id));
        done += 1;
      } catch (e) {
        toast.error(describeError(e));
        break;
      }
    }
    if (done > 0) toast.success(t("mail.threadMovedToTrash", { n: done }));
  };

  const onMailKeyDown = (event: React.KeyboardEvent<HTMLUListElement>) => {
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable=true]") || event.ctrlKey || event.metaKey || event.altKey) return;
    const list = event.currentTarget;
    const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>("button.m-mailrow, button.m-mailthread-head"));
    const current = target.closest("button") as HTMLButtonElement | null;
    const index = current ? buttons.indexOf(current) : -1;
    if (event.key === "Escape") { event.preventDefault(); if (bulkBusy) bulkAbort.current?.abort(); else setSelection(null); return; }
    if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && current?.hasAttribute("aria-expanded")) {
      event.preventDefault();
      if ((current.getAttribute("aria-expanded") === "true") !== (event.key === "ArrowRight")) current.click();
      return;
    }
    const delta = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    const next = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1 : delta ? Math.max(0, Math.min(buttons.length - 1, index + delta)) : -1;
    if (next >= 0 && buttons[next]) { event.preventDefault(); buttons[next].focus(); buttons[next].scrollIntoView({ block: "nearest" }); }
    // Enter/Space use the native button click, including the current selection
    // mode. Text inputs and other screens never enter this handler.
  };

  const ptrRef = useRef<HTMLDivElement>(null);
  /**
   * Ends the pull that is drawn. A pull belongs to the list it was pulled on:
   * when another one is shown, its circle goes, and a pull on the new list is
   * taken at once (open-items plan 3.137 no. 6) — it stood until the read of
   * the list that was left had ended, and refused every pull until then.
   */
  const endPull = useRef<(() => void) | null>(null);
  useEffect(() => {
    endPull.current?.();
    endPull.current = null;
  }, [unified, accountId, mailbox]);
  // Pulled in "all inboxes", it is the merged list that is read again (as the
  // desktop's refresh does), not the folder behind it.
  const pullRefresh = useCallback(
    () =>
      new Promise<void>((resolve) => {
        endPull.current = resolve;
        void (unified ? loadUnified() : load()).finally(() => {
          if (endPull.current === resolve) endPull.current = null;
          resolve();
        });
      }),
    [unified, loadUnified, load],
  );
  const ptrIndicator = usePullToRefresh(ptrRef, pullRefresh);

  // Every surface carries its own bar since S11 — large at a tab root, compact
  // when pushed. The shell owns no header any more.
  const backHeader = <AppBar large={!onBack} onBack={onBack} onMenu={onMenu} title={t("mail.title")} />;
  const listHeader = (
    <AppBar
      large={!onBack}
      onBack={onBack}
      onMenu={onMenu}
      title={t("mail.title")}
      actions={
        <IconButton label={t("mail.viewMenu")} aria-haspopup="dialog" aria-expanded={viewSheet} data-testid="mail-view-menu" onClick={() => setViewSheet(true)}>
          <SlidersHorizontal size={ICON.head} />
        </IconButton>
      }
    />
  );

  if (accounts.length === 0) {
    return (
      <div className="m-page">
        {backHeader}
        {/* The button belongs IN the empty state's action slot, like the
            calendar's — rendered as a sibling it sat left-aligned while the
            calendar's sat centred, for no reason a user could see. */}
        <EmptyState
          icon={<Mail size={ICON.head} />}
          action={
            <Button variant="primary" onClick={onOpenAccounts}>
              {t("mail.addAccount")}
            </Button>
          }
        >
          {t("mail.noAccounts")}
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="m-page m-page--mail-list" ref={ptrRef}>
      {listHeader}
      {ptrIndicator}

      {/* ONE line, ranked (S30). One unreachable account still names itself
          and its reason; several become a count, because five names and five
          reasons is a wall rather than a warning. */}
      {/* Not while the empty state below IS the error (N7): the banner warns
          about a state you cannot otherwise see, and when the whole surface is
          that state, saying it twice makes the offer harder to find, not the
          warning louder. */}
      <MailBulkReport items={bulkReport} busy={bulkRunning} onCancel={() => bulkAbort.current?.abort()} onDismiss={() => setBulkReport([])} />
      {attachmentsOnly && <Banner kind="info">{t("mail.attachmentsLoaded", { known: view.sourceRows.filter(m => m.hasAttachments !== undefined).length, loaded: view.sourceRows.length })}</Banner>}
      {status && !folderError && (
        <Banner kind={status.kind === "info" ? "info" : status.kind} rounded>
          {status.raw ?? t(status.key, status.values)}
        </Banner>
      )}

      {/* Which mailbox am I looking at, how much is unread, and search.
          A container with two buttons, not a button containing one: nested
          buttons are invalid HTML and the inner one never fires (the month-cell
          lesson from issue #34). The account shows its LOCAL PART here — the
          full address was truncated to nothing on a phone; it is in the sheet. */}
      <div className="m-mailbar">
        <button type="button" className="m-mboxline" onClick={() => setSheet(true)}>
          <span className="m-mboxline-name">
            {unified ? t("mail.allInboxes") : mailbox ? mailFolderLabel(mailbox, folders[0]?.delimiter) : "…"}
          </span>
          {!unified && unseen > 0 && <span className="m-mboxline-badge">{unseen}</span>}
          <span className="m-mboxline-acct"><span className="m-mboxline-acct-text">{mailAccountLabel(account?.label)}</span></span>
          <ChevronDown size={ICON.ui} />
        </button>
        <IconButton
          label={t("mail.filterUnread")}
          active={unreadOnly}
          data-testid="mail-filter-unread"
          onClick={() => setUnreadOnly((v) => !v)}
        >
          <Mail size={ICON.head} />
        </IconButton>
        <IconButton label={t("mail.filterAttachments")} active={attachmentsOnly} data-testid="mail-filter-attachments" onClick={() => setAttachmentsOnly(v => !v)}><Paperclip size={ICON.head} /></IconButton>
        {!unified && (
          <IconButton
            label={t("mail.filterFlagged")}
            active={flaggedRows !== null}
            data-testid="mail-filter-flagged"
            disabled={flaggedBusy}
            onClick={() => void toggleFlagged()}
          >
            <Star size={ICON.head} />
          </IconButton>
        )}
        {snoozed.length > 0 && (
          <IconButton
            label={t("mail.showSnoozed")}
            active={showSnoozed}
            data-testid="mail-filter-snoozed"
            onClick={() => setShowSnoozed(!showSnoozed)}
          >
            <Clock size={ICON.head} />
          </IconButton>
        )}
        {/* The search asks ONE folder on the server; in the merged list it
            would answer a question nobody asked — and its hits could not be
            shown there. Same rule, same place as the desktop (P9.3b). */}
        {!unified && (
          <IconButton
            label={t("mail.search")}
            active={searchOpen}
            data-testid="mail-search-toggle"
            onClick={() => {
              if (searchOpen) clearSearch();
              setFocusSearch(true);
              setSearchOpen((v) => !v);
            }}
          >
            <Search size={ICON.head} />
          </IconButton>
        )}
      </div>

      {/* Behind the magnifier on purpose: an always-visible field sat directly
          under the shell's vault-search pill — two search boxes doing different
          things, stacked (device report B3). */}
      {searchOpen && !unified && (
        <SearchField
          autoFocus={focusSearch}
          clearLabel={t("sidebar.clearSearch")}
          data-testid="mail-search"
          /* The key that starts the search says so ("Search" instead of a
             bare return) — the field has no button of its own. */
          enterKeyHint="search"
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            // The on-screen keyboard has done its job; the hits are below it.
            e.currentTarget.blur();
            void runSearch();
          }}
          /* Escape on an EMPTY field leaves the search — the field's own first
             Escape clears, which is the app-wide contract. Leaving the mail
             search open with nothing in it is a dead end. */
          onEscapeWhenEmpty={leaveSearch}
          /* Emptying the field ends the search (the clear button, or deleting
             the text): hits for a question that is no longer in the field
             would be a list nobody can account for. */
          onValueChange={(next) => {
            setQuery(next);
            if (!next.trim() && searching) clearSearch();
          }}
          placeholder={t("mail.search")}
          value={query}
        />
      )}

      {folderError ? (
        signInState !== "active" ? (
          /* "Try again" is the wrong offer for a mailbox that was never signed
             in here: repeating the request cannot produce a password. Same card
             the calendar shows for the same fact, so the two cannot drift. */
          <div className="m-scroll">
            <DeviceSignInCard
              accountLabel={account?.label ?? ""}
              providerLabel={account ? (account.kind === "gmail" ? "Gmail" : mailAccountKind(account) === "microsoft" ? "Microsoft" : account.host) : ""}
              oauth={account ? mailAccountKind(account) !== "imap" : false}
              state={signInState}
              reason={folderError}
              onSignIn={onOpenAccounts}
            />
          </div>
        ) : (
          /* A failed fetch is the one empty state whose action is obvious and was
             missing: try the same request again (N7). Leaving only the message
             made the surface a dead end that needed a tab change to escape. */
          <EmptyState
            action={
              <Button data-testid="mail-error-retry" onClick={() => void load()} variant="tonal">
                {t("sync.retryNow")}
              </Button>
            }
            icon={<Mail size={ICON.head} />}
          >
            {folderError}
          </EmptyState>
        )
      ) : view.isEmpty ? (
        /* "Nothing unread" and "nothing here" are different answers, and the
           first one must not read as the second: the folder is full, the
           filter is simply hiding it. Which is why only THAT one carries an
           action: the filter is the thing standing in the way (N7). */
        <EmptyState
          action={
            view.isEmptyByFilter ? (
              <Button data-testid="mail-empty-showall" onClick={() => { setUnreadOnly(false); setAttachmentsOnly(false); }} variant="tonal">
                {t("mail.showAll")}
              </Button>
            ) : undefined
          }
          icon={<Mail size={ICON.head} />}
        >
          {view.isEmptyByFilter ? t(attachmentsOnly ? "mail.noAttachmentMatches" : "mail.noUnread") : view.isEmptyBySearch ? t("mail.noSearchResults") : t("mail.folderEmpty")}
        </EmptyState>
      ) : (
        <>
        {/* Above the list, once per vault (R1.1). Not inside the <ul>: a hint
            is not a message. */}
        <SwipeHint />
        <ul className="m-maillist" ref={listRef} onKeyDown={onMailKeyDown}>
          {showThreads
            ? threads.map((row) => {
                const open = openThreads.has(row.thread.key);
                const latest = row.latest;
                // A one-message conversation IS a message: the same row, and no
                // affordance promising something to unfold.
                if (row.count === 1) {
                  const sid = latest.id;
                  return (
                    <li key={row.thread.key} data-anchor-id={row.thread.key}>
                      {/* A one-message conversation is a message, so it swipes
                          like one — the branch that had no SwipeRow at all
                          until round 3. Its own key: the row of a conversation
                          stands in the same place, and an "open" swiped there
                          must not carry over to the message left of it
                          (Fehlerliste 0.9.0 C5). */}
                      <SwipeRow key="message" actions={swipeFor(latest)}>
                        <button
                          type="button"
                          className={latest.seen ? "m-mailrow" : "m-mailrow is-unread"}
                          aria-selected={!!selection?.has(sid)}
                          onClick={() => {
                            if (!press.clicked()) return; // the long-press already acted
                            if (selection) { toggleMany([sid]); return; }
                            openRow(latest);
                          }}
                          onPointerCancel={press.clear}
                          onPointerDown={() => press.start(sid)}
                          onPointerLeave={press.clear}
                          onPointerUp={press.clear}
                        >
                          <span aria-hidden className="m-mailrow-dot" />
                          <span className="m-mailrow-lines">
                            <span className="m-mailrow-top">
                              <span className="m-mailrow-from">{senderOrUnknown(latest.from, t("mail.unknownSender"))}</span>
                              {unified && (
                                <span className="m-mailrow-box" data-testid="mail-row-account">
                                  {mailAccountLabel(accounts.find((a) => a.id === parseUnifiedId(latest.id)?.accountId)?.label)}
                                </span>
                              )}
                              <span className="m-mailrow-date">{mailRowDate(latest.dateTs, i18n.language)}</span>
                            </span>
                            <span className="m-mailrow-subject">
                              {row.flagged && <Star size={ICON.meta} className="m-mailrow-flag" />}
                              {latest.subject || t("mail.noSubject")}
                            </span>
                            {latest.preview && <span className="m-mailrow-preview">{latest.preview}</span>}
                          </span>
                          {selection && <ChoiceMark multiple on={selection.has(sid)} />}
                        </button>
                      </SwipeRow>
                    </li>
                  );
                }
                const threadIds = row.thread.messages.map((m) => m.id);
                const threadPicked = threadIds.length > 0 && threadIds.every((id) => !!selection?.has(id));
                return (
                  <li key={row.thread.key} data-anchor-id={row.thread.key} data-testid="mail-thread">
                    {/* A swipe here means the WHOLE conversation (E3b) — the
                        same thing a tap means while picking. */}
                    <SwipeRow
                      key="conversation"
                      actions={mailRowActions(t, { delete: unified ? undefined : () => void swipeDeleteThread(row.thread.messages) }).map((a) => ({
                        icon: <a.icon size={ICON.ui} />,
                        label: a.label,
                        danger: a.danger,
                        onClick: a.run,
                      }))}
                    >
                      <button
                        type="button"
                        className={row.unseen ? "m-mailrow is-unread" : "m-mailrow"}
                        aria-expanded={open}
                        aria-selected={threadPicked}
                        data-testid="mail-thread-row"
                        onClick={() => {
                          if (!press.clicked()) return; // the long-press already acted
                          // While picking, a tap picks the WHOLE conversation —
                          // that is what choosing a thread means; otherwise it
                          // unfolds, as before.
                          if (selection) { toggleMany(threadIds); return; }
                          setOpenThreads((prev) => {
                            const next = new Set(prev);
                            if (next.has(row.thread.key)) next.delete(row.thread.key);
                            else next.add(row.thread.key);
                            return next;
                          });
                        }}
                        onPointerCancel={press.clear}
                        onPointerDown={() => press.start(threadIds[0])}
                        onPointerLeave={press.clear}
                        onPointerUp={press.clear}
                      >
                        <span aria-hidden className="m-mailrow-dot" />
                        <span className="m-mailrow-lines">
                          <span className="m-mailrow-top">
                            <span className="m-mailrow-from">{participantsOrUnknown(row.participants, t("mail.unknownSender"))}</span>
                            {unified && (
                              <span className="m-mailrow-box" data-testid="mail-row-account">
                                {mailAccountLabel(accounts.find((a) => a.id === parseUnifiedId(latest.id)?.accountId)?.label)}
                              </span>
                            )}
                            <span className="m-mailrow-count" data-testid="mail-thread-count">{row.count}</span>
                            <span className="m-mailrow-date">{mailRowDate(row.thread.latestTs, i18n.language)}</span>
                          </span>
                          <span className="m-mailrow-subject">
                            {row.flagged && <Star size={ICON.meta} className="m-mailrow-flag" />}
                            {row.thread.subject || t("mail.noSubject")}
                          </span>
                        </span>
                      </button>
                    </SwipeRow>
                    {open &&
                      row.thread.messages.map((m) => {
                        const mid = m.id;
                        return (
                        <SwipeRow key={`${m.mailbox}|${m.id}`} actions={swipeFor(m)}>
                          <button
                            type="button"
                            className={`m-mailrow m-mailrow--in-thread${m.seen ? "" : " is-unread"}`}
                            aria-selected={!!selection?.has(mid)}
                            data-testid="mail-thread-message"
                            onClick={() => {
                              if (!press.clicked()) return; // the long-press already acted
                              if (selection) { toggleMany([mid]); return; }
                              openRow(m);
                            }}
                            onPointerCancel={press.clear}
                            onPointerDown={() => press.start(mid)}
                            onPointerLeave={press.clear}
                            onPointerUp={press.clear}
                          >
                            <span aria-hidden className="m-mailrow-dot" />
                            <span className="m-mailrow-lines">
                              <span className="m-mailrow-top">
                                <span className="m-mailrow-from">{senderOrUnknown(m.from, t("mail.unknownSender"))}</span>
                                {unified && (
                                  <span className="m-mailrow-box" data-testid="mail-row-account">
                                    {mailAccountLabel(accounts.find((a) => a.id === parseUnifiedId(m.id)?.accountId)?.label)}
                                  </span>
                                )}
                                {m.mailbox && m.mailbox !== mailbox && (
                                  <span className="m-mailrow-box" data-testid="mail-thread-folder">
                                    {mailFolderLabel(m.mailbox, folders[0]?.delimiter)}
                                  </span>
                                )}
                                <span className="m-mailrow-date">{mailRowDate(m.dateTs, i18n.language)}</span>
                              </span>
                              {m.preview && <span className="m-mailrow-preview">{m.preview}</span>}
                            </span>
                            {selection && <ChoiceMark multiple on={selection.has(mid)} />}
                          </button>
                        </SwipeRow>
                        );
                      })}
                  </li>
                );
              })
            : listRows.map((m) => (
            <li key={m.id} data-anchor-id={m.id}>
              {/* Same gesture contract as the note rows (S30): swipe acts on
                  the row, hold selects, tap opens. */}
              <SwipeRow actions={swipeFor(m)}>
                <button
                  type="button"
                  className={m.seen ? "m-mailrow" : "m-mailrow is-unread"}
                  onClick={() => {
                    if (!press.clicked()) return; // the long-press already acted
                    if (selection) {
                      setSelection(toggleSelected(selection, m.id));
                      return;
                    }
                    // In the merged list the id IS the address (P9.3b).
                    openRow(m);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    // In "All inboxes" too: a row is picked by its address, and
                    // the bar there offers what a selection across mailboxes
                    // can do — read and unread.
                    setSelection(new Set([m.id]));
                  }}
                  onPointerCancel={press.clear}
                  onPointerDown={() => press.start(m.id)}
                  onPointerLeave={press.clear}
                  onPointerUp={press.clear}
                >
                  {/* Unread is a dot AND weight: a phone in sunlight loses the
                      weight difference long before it loses the dot. */}
                  <span aria-hidden className="m-mailrow-dot" />
                  <span className="m-mailrow-lines">
                    <span className="m-mailrow-top">
                      <span className="m-mailrow-from">{senderOrUnknown(m.from, t("mail.unknownSender"))}</span>
                      {/* In the merged list a row says whose mailbox it is in —
                          as on the desktop and as the user guide says; the same
                          mail in two mailboxes read as two equal rows
                          (open-items plan 3.110 no. 2). */}
                      {unified && (
                        <span className="m-mailrow-box" data-testid="mail-row-account">
                          {mailAccountLabel(accounts.find((a) => a.id === parseUnifiedId(m.id)?.accountId)?.label)}
                        </span>
                      )}
                      <span className="m-mailrow-date">{mailRowDate(m.dateTs, i18n.language)}</span>
                    </span>
                    <span className="m-mailrow-subject">
                      {m.flagged && <Star size={ICON.meta} className="m-mailrow-flag" />}
                      {m.subject || t("mail.noSubject")}
                    </span>
                    {m.preview && <span className="m-mailrow-preview">{m.preview}</span>}
                  </span>
                  {selection && <ChoiceMark multiple on={selection.has(m.id)} />}
                </button>
              </SwipeRow>
            </li>
          ))}
        </ul>
        </>
      )}

      {view.showsLoadMore && (
        <Button variant="ghost" disabled={loading} onClick={() => void loadMore()}>
          {t("mail.loadMore")}
        </Button>
      )}

      {/* Selection mode owns the bottom of the screen; the compose FAB would
          sit on top of the bulk bar and offer an unrelated action. */}
      {account && !selection && !useNativeBar && (
        <Fab
          /* Above the tab bar, like every other root-level FAB: 26px sits
             INSIDE the bar (device report B2, 2026-07-26). */
          className="m-fab-float m-fab-float--above-tabs"
          aria-label={t("mail.newMessage")}
          icon={<PenLine size={ICON.touch} />}
          onClick={() => onCompose(account.id)}
        />
      )}

      {selection && (
        <div className="m-selectbar m-selectbar--mail" ref={selectionBarRef}>
          <span>{t("mobile.selectedCount", { n: selection.size })}</span>
          <span className="m-headactions">
            <IconButton
              label={chosen.some((m) => !m.seen) ? t("mail.markRead") : t("mail.markUnread")}
              disabled={bulkBusy || selection.size === 0}
              onClick={bulkSeen}
            >
              <MailOpen size={ICON.head} />
            </IconButton>
            {/* Move, spam and delete need a folder of ONE mailbox; in the
                merged list each row has its own, as on the desktop. */}
            {!unified && (
              <>
                <IconButton
                  label={t("mail.moveTo")}
                  disabled={bulkBusy || selection.size === 0}
                  onClick={() => void bulkMove()}
                >
                  <FolderInput size={ICON.head} />
                </IconButton>
                <IconButton
                  label={junkLabel}
                  disabled={bulkBusy || selection.size === 0}
                  onClick={() => void bulkJunk()}
                >
                  <Ban size={ICON.head} />
                </IconButton>
                <IconButton
                  label={t("common.delete")}
                  disabled={bulkBusy || selection.size === 0}
                  onClick={() => void bulkDelete()}
                >
                  <Trash2 size={ICON.head} />
                </IconButton>
              </>
            )}
            <IconButton label={t("common.cancel")} onClick={() => { if (bulkBusy) bulkAbort.current?.abort(); else setSelection(null); }}>
              <X size={ICON.head} />
            </IconButton>
          </span>
        </div>
      )}

      {rowSheet && (() => {
        const m = pickedRow(rowSheet, sheetPick);
        if (!m) return null;
        const actions: RowAction[] = [
          // In "All inboxes" too (S45 kept it out while a selection there held
          // ids the bar could not resolve): a row is picked by its address,
          // and the bar offers there what works across mailboxes.
          {
            icon: <CheckSquare size={ICON.head} />,
            label: t("mobile.selectMany", { defaultValue: "Mehrere auswählen" }),
            testId: "mail-sheet-select-many",
            onClick: () => {
              const id = rowSheet;
              setRowSheet(null);
              picksRef.current = new Map([[id, sheetPick]]);
              setSelection(new Set([id]));
            },
          },
          ...rowActionsFor(m).map((a) => ({
            icon: <a.icon size={ICON.head} />,
            label: a.label,
            danger: a.danger,
            testId: `mail-sheet-${a.id}`,
            onClick: () => {
              setRowSheet(null);
              a.run();
            },
          })),
        ];
        return <AreaBoundary area="sheet:rowAction" size="dialog" exit={{ label: t("common.close"), onExit: () => setRowSheet(null) }}><RowActionSheet actions={actions} onClose={() => setRowSheet(null)} title={m.subject || t("mail.noSubject")} /></AreaBoundary>;
      })()}

      {viewSheet && (
        <div className="m-sheet-backdrop" onClick={() => setViewSheet(false)}>
          <div className="pv-sheet m-sheet" role="dialog" aria-label={t("mail.viewMenu")} data-testid="mail-view-sheet" onClick={(e) => e.stopPropagation()}>
            <SheetGrip onClose={() => setViewSheet(false)} />
            <p className="m-sheet-title">{t("mail.viewMenu")}</p>
            {/* A choice that takes effect at once is a switch; the desktop's menu shows the same choice with a tick. */}
            <RowList>
              <Row
                icon={<MessagesSquare size={ICON.ui} />}
                title={t("mail.conversations")}
                end={<Switch checked={threadMode} label={t("mail.conversations")} onChange={() => toggleThreadMode()} testId="mail-view-threads" />}
              />
            </RowList>
          </div>
        </div>
      )}

      {sheet && (
        <div className="m-sheet-backdrop" onClick={() => setSheet(false)}>
          <div className="pv-sheet m-sheet m-sheet--folders" onClick={(e) => e.stopPropagation()}>
            {/* The shared grip, not the bare bar: every other sheet in the app
                follows the finger and closes on a downward swipe, and this one
                was the last that only looked like it did. */}
            <SheetGrip onClose={() => setSheet(false)} />
            {accounts.length > 1 && (
              <ul>
                <li>
                  <button
                    type="button"
                    className={unified ? "m-row is-active" : "m-row"}
                    data-testid="mail-all-inboxes"
                    onClick={() => {
                      setUnified(true);
                      leaveSearch();
                      setSelection(null);
                      // The filter names ONE mailbox, and this mode has no such
                      // thing — its own comment says so. It must not survive
                      // into a view where its answer cannot be true.
                      leaveFlagged();
                      // Turned on, the merged list is read — until then it is
                      // on its way, not empty. Chosen while it is on, it is
                      // read again.
                      if (unified) void loadUnified();
                      else setUnifiedLoading(true);
                      setSheet(false);
                    }}
                  >
                    {t("mail.allInboxes")}
                  </button>
                </li>
              </ul>
            )}
            <h2>{t("mail.folders")}</h2>
            <ul>
              {folderNames.map((name) => (
                <li key={name}>
                  <button
                    type="button"
                    className={name === mailbox ? "m-row is-active" : "m-row"}
                    onClick={() => {
                      setUnified(false);
                      // The folder that is shown, chosen again (out of "all
                      // inboxes", say): its list, its search and its filter
                      // stand as they are. Emptying the list here left it empty,
                      // for nothing reads the same folder again.
                      if (name !== mailbox) {
                        leaveSearch();
                        leaveList();
                        setMailbox(name);
                        // S21: the flagged filter is a SERVER answer about one
                        // mailbox. Left standing across a switch it showed the old
                        // folder's starred mail under the new folder's name.
                        leaveFlagged();
                      }
                      setSheet(false);
                    }}
                  >
                    {mailFolderLabel(name, folders[0]?.delimiter)}
                  </button>
                </li>
              ))}
            </ul>
            {accounts.length > 1 && (
              <>
                <h2>{t("mail.accounts")}</h2>
                <ul>
                  {accounts.map((a) => (
                    <li key={a.id}>
                      <button
                        type="button"
                        className={a.id === accountId ? "m-row is-active" : "m-row"}
                        onClick={() => {
                          setUnified(false);
                          // The account that is shown, chosen again: nothing to
                          // leave. Its folder used to be dropped, and nothing
                          // asked for the same account's folders again.
                          if (a.id !== accountId) {
                            leaveSearch();
                            leaveList();
                            setAccountId(a.id);
                            setMailbox(null);
                            leaveFlagged();
                          }
                          setSheet(false);
                        }}
                      >
                        {a.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <button type="button" className="m-row" onClick={onOpenAccounts}>
              <Settings size={ICON.ui} />
              <span>{t("mail.accounts")}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** IMAP has its own message on mobile — a generic failure would hide the fact
 * that this mailbox simply needs the desktop until the native plugin lands. */
function describe(e: unknown, t: (k: string) => string): string {
  if (isImapUnavailable(e)) return t("mail.imapMobileUnavailable");
  // Everything the CORE can name (a mailbox without a password on this device)
  // is translated there, once, for both shells.
  return mailErrorText(e, t);
}

/**
 * The account label for the mailbox bar, shortened without losing the part that
 * tells two accounts apart.
 *
 * This used to cut at the "@" — which made marco.kammradt@outlook.com and
 * marco.kammradt@gmail.com display identically, exactly the accounts a person is
 * most likely to hold at once. The domain is what distinguishes them, so the
 * domain is what we keep: the local part is elided instead, and only when the
 * whole address does not fit.
 */
/**
 * How many characters the account slot can carry in THIS window.
 *
 * 24 was measured on a 375 px phone and then applied to every device, so a
 * tablet showed the same stub as a phone next to three times the empty space
 * (finding 2026-08-21). The row's own ellipsis handles the last pixel; this
 * only decides how much is offered to it — and it stays a shortening with a
 * kept domain rather than a plain cut, because two accounts of the same person
 * differ in the domain, not in the local part.
 */
function labelRoomForWindow(): number {
  if (typeof window === "undefined") return 24;
  const width = window.innerWidth || 375;
  // One character per ~12 px of extra width, capped: past a full address there
  // is nothing left to reveal.
  return Math.max(18, Math.min(64, 24 + Math.round((width - 375) / 12)));
}

export function mailAccountLabel(label: string | undefined, max = labelRoomForWindow()): string {
  if (!label) return "";
  const bare = (firstAngleValue(label) ?? label).trim();
  if (bare.length <= max) return bare;
  const at = bare.lastIndexOf("@");
  if (at <= 0) return `${bare.slice(0, max - 1)}…`;
  const domain = bare.slice(at); // "@outlook.com"
  // Keep the domain whole; spend whatever is left on the local part. If even the
  // domain does not fit, showing it alone still beats showing the wrong half.
  const room = max - domain.length - 1;
  return room < 1 ? `…${domain}` : `${bare.slice(0, room)}…${domain}`;
}

