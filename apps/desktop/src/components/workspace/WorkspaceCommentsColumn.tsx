import { commentAuthorKey, commentCreatedAt } from "@plainva/core";
import { PublicationFeedback, publicationFeedbackCounts, CommentLegacyLock } from "@plainva/ui";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AtSign, Bell, BellOff, Check, CornerDownRight, ListChecks, Lock, MessageSquare, Replace, Trash2, X } from "lucide-react";
import type { PublicationComment, WorkspaceCommentAnchorResolution, WorkspaceCommentRecord, WorkspacePropertyAnchorResolution } from "@plainva/core/workspace";
import { isLegacyTableQuote } from "@plainva/core/workspace";
import type { CommentThread } from "@plainva/ui";
import type { CommentThreadAi } from "@plainva/ui/ai";
import { CommentAiPending, CommentProvenance, CommentDeliveryState, CommentDecisionConflict, anchorDisplayLabel, authorInitials, Button, buildCommentThreads, CommentBody as SharedCommentBody, CommentCardHead, commentAuthorLabel, composerNames, askDiscard, EmptyState, groupSuggestionRounds, ICON, IconButton, isMachineAuthorId, isCommentThreadOpen, MentionTextArea, namesWithAi, PropertySuggestionDiff, Segmented, SuggestionDiff, toAnchorDisplayHint, toast, useDiscardGuard, type SuggestedProperty } from "@plainva/ui";
import { errorText } from "@plainva/ui";

/** A top-level comment with the replies hanging off it, in posting order. */

/**
 * A remark that came back from someone this note was published to (D7), plus
 * the name of the publication it arrived through.
 */
export type PublicationCommentEntry = PublicationComment & { publicationName: string };

export interface WorkspaceCommentsColumnProps {
  comments: readonly WorkspaceCommentRecord[];
  operationStatus?: ReactNode;
  /** memberId -> display name from the workspace policy. */
  memberNames: ReadonlyMap<string, string>;
  /**
   * Who this device is - the member id in a workspace, the device id in a plain
   * vault. Null while that is still being read, and then nothing counts as
   * addressed: claiming every mention is yours would be worse than claiming none.
   */
  selfMemberId: string | null;
  /** commentId -> where its anchor currently lands; absent means note-wide. */
  resolutions: ReadonlyMap<string, WorkspaceCommentAnchorResolution>;
  /**
   * commentId -> which frontmatter key a property comment (Stufe E, E2) points
   * at today. Deliberately a SECOND map: a property anchor has no range, and its
   * verdicts ("renamed", "orphan") mean something different from a text
   * anchor's - folding both into one map would force every reader to guess
   * which vocabulary a status belongs to.
   */
  propertyResolutions?: ReadonlyMap<string, WorkspacePropertyAnchorResolution>;
  /**
   * commentId -> the property a suggestion proposes a value for (plan
   * KI-Harness P5-3), with whether the proposal still fits the note. Absent
   * for a suggestion that proposes a passage. The editor works it out, since
   * it has the note; the card shows a property by its name and its values
   * instead of a line of YAML.
   */
  suggestedProperties?: ReadonlyMap<string, SuggestedProperty>;
  canComment: boolean;
  /**
   * Whether this member may write the note - which is what accepting a
   * suggestion does. A commenter without write access can propose and decline,
   * but the swap itself is a write and stays out of reach.
   */
  canWrite: boolean;
  /** The card whose range is emphasised in the text, or null. */
  activeCommentId: string | null;
  /** What a new comment would attach to, or null for the note as a whole. */
  selectionQuote: string | null;
  onSelect(commentId: string | null): void;
  /**
   * Posts a comment; `parentCommentId` null starts a new thread. A non-null
   * `suggestion` proposes a replacement for the current selection - it changes
   * nothing in the note, it only describes what could stand there instead.
   */
  onSubmit(body: string, parentCommentId: string | null, suggestion: { replacement: string } | null): Promise<void>;
  onResolve(commentId: string): void;
  /** A queued remark that failed to publish: try again now (K6). */
  onRetryPending?(outboxId: string): void;
  /** The head's close button (K3) - the toolbar button reopens the column. */
  onClose?(): void;
  /** Reports whether a remark or reply is typed and not sent: the editor asks before it takes the column away. */
  onDraftChange?(dirty: boolean): void;
  /**
   * The note this column belongs to. A comment being written is held for it:
   * closing its tab or showing another note in its pane asks first, not only
   * closing the window (data-safety D5).
   */
  notePath?: string;
  /** A `[[wiki link]]` in a remark - the reply "task created" carries one (K4). */
  onOpenNote?(target: string, kind?: "wiki" | "markdown"): void;
  onOpenUrl?(url: string): void;
  /** Deletes a remark (K7). Offered to its author, and to a moderator on everything. */
  onDelete?(comment: WorkspaceCommentRecord): void;
  /** True for a member who governs the workspace: may delete anybody's remark. */
  canModerate?: boolean;
  /** Whether open suggestions are drawn in the text (K5); the head carries the switch. */
  inlineSuggestions?: boolean;
  onToggleInlineSuggestions?(): void;
  /** A whole proposal round at once (V3): accept every open block in one write, or decline them all. */
  onApplyRound?(batchId: string): void;
  onDeclineRound?(batchId: string): void;
  /** ...or let it go. Only the person who wrote it decides that. */
  onDiscardPending?(outboxId: string): void;
  /** Writes the proposed text into the note and closes the thread. */
  onReviewDecision?(comment: WorkspaceCommentRecord): void;
  onApplySuggestion(comment: WorkspaceCommentRecord): void;
  /** Closes the thread without touching the note. */
  onDeclineSuggestion(comment: WorkspaceCommentRecord): void;
  /**
   * Turns the thread into a task in the default task database (D11).
   *
   * Gated on `canComment` rather than on write access: what it does HERE is
   * post the reply that links to the task - the task note itself lands in a
   * different note entirely, in the database's own folder.
   */
  onPromoteToTask(comment: WorkspaceCommentRecord): void;
  /**
   * What the recipients of this note's publications wrote back.
   *
   * Its own list rather than mixed into `comments`, because these differ in
   * three ways at once that a reader has to be able to see: they come from
   * outside this vault, their names come from the publication's policy and not
   * this one's. A proposal may be reviewed in the original; that durable
   * decision belongs to this vault, while recipient feedback stays remote.
   */
  publicationComments?: readonly PublicationCommentEntry[];
  /**
   * Whether this note is silenced, and how to change that (Stufe F, §3 rule 4).
   *
   * It sits in the column rather than in a settings page because silence is a
   * state of THIS note, and the moment somebody wants it is the moment they are
   * looking at the remarks. Absent when the shell does not offer notifications
   * at all, in which case the row does not appear.
   */
  muted?: boolean;
  onToggleMute?(): void;
  /**
   * The remarks are locked on this device (N3): the vault has a keyfile and
   * no unlocked key here, so the sealed bundle cannot be read and a plaintext
   * one must not be written. The column says so and offers the way out,
   * instead of an empty list that reads as "nobody wrote anything".
   */
  locked?: { onUnlock(): void; workspace?: boolean };
  legacyLocked?: { onUnlock(): void };
  /**
   * The assistant in the threads (plan KI-Harness P3-6): "@" offers it, and
   * the thread it is answering shows that it is. Absent where it cannot
   * answer - the AI is off on this device, or the remarks are sealed. A
   * mention written elsewhere is still drawn as one either way.
   */
  ai?: CommentThreadAi | null;
}

/**
 * The comment column beside the note.
 *
 * It replaces a collapsed list that showed the first eight characters of a
 * member id, carried no threads, and printed the literal English word
 * "Resolved" in every language. A name here is a CLAIM the workspace policy
 * carries, not a verified identity - the technical id stays reachable on the
 * card so nobody has to take the name on faith. A revoked member keeps the name
 * on old comments; anything else would falsify the record.
 */
export function WorkspaceCommentsColumn({
  comments, memberNames, selfMemberId, resolutions, propertyResolutions, suggestedProperties, canComment, canWrite, activeCommentId, selectionQuote,
  operationStatus, onSelect, onSubmit, onResolve, onReviewDecision, onApplySuggestion, onDeclineSuggestion, onPromoteToTask, onRetryPending, onDiscardPending, onClose, onDraftChange, notePath, onOpenNote, onOpenUrl, onDelete, canModerate, inlineSuggestions, onToggleInlineSuggestions, onApplyRound, onDeclineRound,
  publicationComments = [], muted, onToggleMute, locked, legacyLocked, ai = null,
}: WorkspaceCommentsColumnProps) {
  const { t, i18n } = useTranslation();
  const aiLabel = t("ai.title");
  const aiOffered = ai !== null;
  /** What a card reads mentions against: the members, and the assistant in every spelling. */
  const cardNames = useMemo(() => namesWithAi(memberNames, aiLabel), [memberNames, aiLabel]);
  /** What a field offers after an "@": the people, and the assistant where it can answer. */
  const fieldNames = useMemo(() => composerNames(memberNames, aiLabel, aiOffered), [memberNames, aiLabel, aiOffered]);
  /** "Open" hides what is settled; "all" brings resolved threads back (K3). */
  const [filter, setFilter] = useState<"open" | "all">("open");
  /** Comments or proposals (V4): two tools, two lists, one head. */
  const [kind, setKind] = useState<"comments" | "suggestions">("comments");
  const kindTouched = useRef(false);
  const [draft, setDraft] = useState("");
  // The replacement starts as the selected text: a suggestion is almost always
  // an edit of the passage, not a blank page.

  const [replyTo, setReplyTo] = useState<string | null>(null);
  /** The remark whose deletion is being confirmed, in its own card (K7). */
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  // What the assistant, an app or an agent wrote from this device is this device's to delete: the store judges a retraction by the writer.
  const mayDelete = (record: WorkspaceCommentRecord) => !!onDelete && !record.pending && !record.legacyPending
    && ((!record.legacyOrigin && (record.authorMemberId === selfMemberId || (isMachineAuthorId(record.authorMemberId) && record.authorDeviceId === selfMemberId))) || canModerate === true);
  const deleteControl = (record: WorkspaceCommentRecord) => mayDelete(record) ? (
    <IconButton
      size="sm"
      label={t("comments.commentDelete")}
      onClick={(event) => { event.stopPropagation(); setConfirmDelete(confirmDelete === record.commentId ? null : record.commentId); }}
      data-testid={`comment-delete-${record.commentId}`}
    >
      <Trash2 size={ICON.meta} />
    </IconButton>
  ) : null;
  const confirmBox = (record: WorkspaceCommentRecord, replyCount: number) => confirmDelete === record.commentId ? (
    <div className="pv-comment-card__confirm" role="alertdialog" onClick={(event) => event.stopPropagation()}>
      <span>{replyCount > 0 ? t("comments.commentDeleteConfirmThread") : t("comments.commentDeleteConfirm")}</span>
      <div className="pv-comment-card__actions">
        <Button variant="danger" size="sm" onClick={() => { setConfirmDelete(null); onDelete?.(record); }} data-testid="comment-delete-confirm">
          {t("comments.commentDelete")}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(null)}>{t("common.cancel")}</Button>
      </div>
    </div>
  ) : null;
  const [replyDraft, setReplyDraft] = useState("");
  const [busy, setBusy] = useState(false);
  // A remark or reply being written is asked about before the reply box goes
  // away (the column's own toggle asks in the editor).
  const dirty = draft.trim() !== "" || replyDraft.trim() !== "";
  // The window is told (closing it or switching the vault asks); the editor is
  // told too, and asks itself when the column is toggled away.
  const noteName = (notePath ?? "").split("/").pop()?.replace(/\.md$/i, "") ?? "";
  const wording = useMemo(() => ({ title: t("comments.commentDiscardTitle"), keepLabel: t("comments.commentDiscardKeep") }), [t]);
  useDiscardGuard(dirty, () => {}, t("comments.commentDiscardMessage", { note: noteName }), { path: notePath, wording });
  useEffect(() => {
    onDraftChange?.(dirty);
    return () => onDraftChange?.(false);
  }, [dirty, onDraftChange]);
  const openReply = (id: string) => {
    const next = replyTo === id ? null : id;
    if (replyDraft.trim() === "") { setReplyTo(next); setReplyDraft(""); return; }
    void askDiscard().then((discard) => { if (discard) { setReplyTo(next); setReplyDraft(""); } });
  };

  const threads = useMemo(
    () => buildCommentThreads(comments, selfMemberId, memberNames),
    [comments, memberNames, selfMemberId],
  );
  const openCount = useMemo(() => threads.filter((thread) => isCommentThreadOpen(thread.root)).length, [threads]);
  const shownThreads = useMemo(
    () => (filter === "open" ? threads.filter((thread) => isCommentThreadOpen(thread.root) || thread.root.pending) : threads),
    [threads, filter],
  );
  // Rounds (V3) are grouped out of the shown threads: what a "send" produced
  // stays together, with its sentence and one decision for all of it.
  const grouped = useMemo(() => groupSuggestionRounds(shownThreads), [shownThreads]);
  const openByKind = useMemo(() => {
    const all = groupSuggestionRounds(threads);
    const incoming = publicationFeedbackCounts(publicationComments);
    return {
      comments: all.threads.filter((thread) => isCommentThreadOpen(thread.root)).length + incoming.comments,
      suggestions: all.rounds.reduce((n, round) => n + round.open, 0) + incoming.suggestions,
    };
  }, [threads, publicationComments]);
  // A note that carries proposals and no remarks opens on the proposals -
  // until the reader picks a tab by hand.
  useEffect(() => {
    if (kindTouched.current) return;
    if (openByKind.comments === 0 && (grouped.rounds.length > 0 || publicationComments.some(entry => entry.comment.suggestion))) setKind("suggestions");
  }, [openByKind, grouped, publicationComments]);
  // A card picked from the text shows on ITS tab (finding 2026-09-03): a click
  // on a proposal's struck passage set the id, but the column stayed on
  // "Comments" and nothing visibly answered. The pick is explicit intent and
  // wins over the tab the reader chose - and over the "open" filter when the
  // thread is settled. Then the card scrolls into view, for a remark as much
  // as for a proposal: the column never did that for either.
  const activeCardRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!activeCommentId) return;
    const thread = threads.find((entry) => entry.root.commentId === activeCommentId || entry.replies.some((reply) => reply.commentId === activeCommentId));
    if (!thread) return;
    setKind(thread.root.suggestion ? "suggestions" : "comments");
    if (!isCommentThreadOpen(thread.root) && !thread.root.pending) setFilter("all");
  }, [activeCommentId, threads]);
  useEffect(() => {
    const card = activeCardRef.current;
    if (!activeCommentId || !card || typeof card.scrollIntoView !== "function") return;
    card.scrollIntoView({ block: "nearest" });
  }, [activeCommentId, kind, filter]);

  const authorOf = (comment: WorkspaceCommentRecord): string => commentAuthorLabel(comment, memberNames, selfMemberId, t);
  /** A round is named by its first block: the record knows which store it came from. */
  const roundAuthor = (round: { authorMemberId: string; blocks: Array<{ root: WorkspaceCommentRecord }> }): string =>
    commentAuthorLabel(round.blocks[0].root, memberNames, selfMemberId, t);

  const post = async (body: string, parent: string | null, suggestion: { replacement: string } | null = null) => {
    setBusy(true);
    try {
      await onSubmit(body, parent, suggestion);
      if (parent === null) setDraft("");
      else { setReplyDraft(""); setReplyTo(null); }
    } catch (error) {
      // A refused post used to be an unhandled rejection: the draft stayed and
      // nothing said why (finding 2026-09-03, K6). The draft still stays - it
      // is the person's text - but the reason is now on screen.
      toast.error(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  /** The sending / not-sent line of a queued remark (K6); null once it has landed. */
  const pendingState = (record: WorkspaceCommentRecord, own: boolean) => <CommentDeliveryState comment={record} own={own} onRetry={onRetryPending} onDiscard={onDiscardPending} />;

  /** The property a suggestion proposes a value for (plan KI-Harness P5-3), or null where it proposes a passage. */
  const proposedProperty = (comment: WorkspaceCommentRecord) => (comment.suggestion ? (suggestedProperties?.get(comment.commentId) ?? null) : null);

  const anchorNote = (comment: WorkspaceCommentRecord) => {
    if (!comment.anchor) return null;
    // A proposed value of a property says everything in its own block (`PropertySuggestionDiff`): which property, that
    // it is new, that it no longer fits. A decided one says what became of it in the suggestion's state line.
    if (proposedProperty(comment)) return null;
    // A property comment first: it never reaches `resolutions`, and its own
    // verdict decides whether the card names the original key, the key it was
    // renamed to, or admits the property is gone.
    const property = propertyResolutions?.get(comment.commentId);
    if (property) {
      if (property.status === "orphan") {
        // The property is gone, so the card carries the whole record: the key
        // it was written against, and the value it held at the time. Without
        // the value an orphan is a name with nothing behind it.
        return (
          <span className="pv-comment-card__state">
            {t("comments.commentPropertyOrphan", {
              key: comment.anchor.display?.kind === "property" ? comment.anchor.display.key : "",
            })}
            {comment.anchor.quote
              ? ` ${t("comments.commentPropertyOrphanValue", { value: comment.anchor.quote })}`
              : ""}
          </span>
        );
      }
      // The record itself is sealed, so the renamed key is composed here for
      // display only - nothing writes it back into the anchor.
      const hint = toAnchorDisplayHint(
        comment.anchor.display,
        property.status === "renamed" ? property.key : undefined,
      ) ?? { kind: "property" as const, key: property.key };
      const label = anchorDisplayLabel(hint);
      return (
        <span className="pv-comment-card__state">
          {t(label.key, label.params)}
          {label.caveat && ` · ${t(label.caveat)}`}
        </span>
      );
    }
    const resolution = resolutions.get(comment.commentId);
    const status = resolution?.status;
    // A cell is named by where it is TODAY (V7): the row and the column's
    // header, with a caveat only when it moved or says something else.
    const place = resolution && resolution.status !== "orphan" && resolution.cell ? { ...resolution.cell, moved: resolution.status === "moved" } : null;
    if (status === "orphan") return <span className="pv-comment-card__state">{t("comments.commentAnchorOrphan")}</span>;
    if (status === "moved" && !place) return <span className="pv-comment-card__state">{t("comments.commentAnchorMoved")}</span>;
    // Stufe E (E1): a widget covers the range, so there is no quote to show.
    // The card names the thing instead - "on the image" beats an empty card.
    const displayHint = toAnchorDisplayHint(comment.anchor.display, undefined, place);
    if (displayHint) {
      const label = anchorDisplayLabel(displayHint);
      return (
        <span className="pv-comment-card__state">
          {t(label.key, label.params)}
          {label.caveat && ` · ${t(label.caveat)}`}
        </span>
      );
    }
    return null;
  };

  /**
   * What became of a suggestion. Accepting and declining both resolve the
   * thread, so the plain "resolved" word would say the same in both cases -
   * and hide the one thing a reader wants to know.
   */
  const suggestionState = (comment: WorkspaceCommentRecord) => {
    if (!comment.suggestion) return null;
    if (comment.suggestion.appliedAt) return <span className="pv-comment-card__state"><Check size={ICON.meta} /> {t("comments.suggestionApplied")}</span>;
    if (comment.suggestion.declinedAt) return <span className="pv-comment-card__state"><X size={ICON.meta} /> {t("comments.suggestionDeclined")}</span>;
    // Resolved without an outcome: a device that predates suggestions closed
    // the thread. Saying "resolved" is the honest answer, not a guess.
    if (comment.resolvedAt) return <span className="pv-comment-card__state"><Check size={ICON.meta} /> {t("workspaceSecurity.resolved")}</span>;
    return null;
  };

  /** A suggestion's before and after: a property by its name and values, a passage by its words. */
  const suggestionDiff = (root: WorkspaceCommentRecord) => {
    const property = proposedProperty(root);
    return property
      ? <PropertySuggestionDiff view={property} open={!root.resolvedAt} />
      : <SuggestionDiff quote={root.anchor?.quote ?? ""} replacement={root.suggestion?.replacement ?? ""} deletesLabel={t("comments.suggestionDeletes")} />;
  };

  /** One thread as a card - the same card inside a round and on its own. */
  const renderThread = ({ root, replies, addressed }: CommentThread) => (
        <div
          key={root.commentId}
          ref={activeCommentId === root.commentId ? activeCardRef : undefined}
          className={`pv-comment-card${root.resolvedAt ? " is-resolved" : ""}${activeCommentId === root.commentId ? " is-active" : ""}${root.pending ? " is-pending" : ""}`}
          onClick={() => onSelect(activeCommentId === root.commentId ? null : root.commentId)}
        >
          {root.suggestion
            ? suggestionDiff(root)
            : root.anchor && !isLegacyTableQuote(root.anchor) && <blockquote className="pv-comment-card__quote">{root.anchor.quote}</blockquote>}
          {addressed && (
            <span className="pv-comment-card__state">
              <AtSign size={ICON.meta} /> {t("comments.commentMentionsYou")}
            </span>
          )}
          {root.suggestionDecision?.status === "conflict" && <CommentDecisionConflict onReview={canComment && !root.legacyPending && !root.pending && onReviewDecision ? () => onReviewDecision(root) : undefined} />}
          {anchorNote(root)}
          <CommentBody comment={root} author={authorOf(root)} names={cardNames} locale={i18n.language} onOpenNote={onOpenNote} onOpenUrl={onOpenUrl} />
          {replies.map((reply) => (
            <div key={reply.commentId} className="pv-comment-card__reply">
              <CommentBody comment={reply} author={authorOf(reply)} names={cardNames} locale={i18n.language} onOpenNote={onOpenNote} onOpenUrl={onOpenUrl} />
              {reply.pending && <div className="pv-comment-card__actions">{pendingState(reply, reply.authorMemberId === selfMemberId)}</div>}
              {mayDelete(reply) && <div className="pv-comment-card__actions pv-comment-card__actions--quiet">{deleteControl(reply)}</div>}
              {confirmBox(reply, 0)}
            </div>
          ))}
          {ai?.replyingTo === root.commentId && <CommentAiPending label={ai.label} onStop={ai.stop} />}
          {root.pending || root.legacyPending ? (
            // Still on its way (or stuck): no reply, resolve or task yet - each
            // of those would queue behind a remark that may never land.
            <div className="pv-comment-card__actions">{pendingState(root, root.authorMemberId === selfMemberId)}</div>
          ) : (
          <>
          {root.suggestion && !root.resolvedAt && root.suggestionDecision?.status !== "conflict" && (canWrite || canComment) && (
            // The decision on a proposal is its own row (finding 2026-09-03):
            // accept and decline side by side, always visible - the reply and
            // task row below stays quiet until the card is hovered.
            <div className="pv-comment-card__decision">
              {/* Accepting is an ordinary write, so it needs write access;
                  declining only closes the thread. */}
              {canWrite && (
                <Button variant="ghost" size="sm" onClick={(event) => { event.stopPropagation(); onApplySuggestion(root); }}>
                  <Check size={ICON.meta} /> {t("comments.suggestionApply")}
                </Button>
              )}
              {canComment && (
                <Button variant="ghost" size="sm" onClick={(event) => { event.stopPropagation(); onDeclineSuggestion(root); }}>
                  <X size={ICON.meta} /> {t("comments.suggestionDecline")}
                </Button>
              )}
            </div>
          )}
          <div className="pv-comment-card__actions pv-comment-card__actions--quiet">
            {canComment && !root.resolvedAt && (
              <Button
                variant="ghost"
                size="sm"
                onClick={(event) => { event.stopPropagation(); openReply(root.commentId); }}
              >
                <CornerDownRight size={ICON.meta} /> {t("comments.commentReply")}
              </Button>
            )}
            {suggestionState(root)}
            {/* Available on a plain remark and on a proposal alike: both can
                turn out to be work, and which one it was does not change that. */}
            {canComment && !root.resolvedAt && (
              <Button variant="ghost" size="sm" onClick={(event) => { event.stopPropagation(); onPromoteToTask(root); }}>
                <ListChecks size={ICON.meta} /> {t("comments.commentToTask")}
              </Button>
            )}
            {root.resolvedAt
              ? !root.suggestion && <span className="pv-comment-card__state"><Check size={ICON.meta} /> {t("workspaceSecurity.resolved")}</span>
              : !root.suggestion && canComment && (
                  <Button variant="ghost" size="sm" onClick={(event) => { event.stopPropagation(); onResolve(root.commentId); }}>
                    {t("workspaceSecurity.resolve")}
                  </Button>
                )}
            {deleteControl(root)}
          </div>
          </>
          )}
          {confirmBox(root, replies.length)}
          {replyTo === root.commentId && (
            <div className="pv-comment-compose" onClick={(event) => event.stopPropagation()}>
              <MentionTextArea
                value={replyDraft}
                rows={2}
                names={fieldNames}
                aiHint={t("ai.thread.mentionHint")}
                pickerLabel={t("comments.commentMentionPicker")}
                placeholder={t("comments.commentReplyPlaceholder")}
                onChange={setReplyDraft}
              />
              <Button size="sm" disabled={busy || !replyDraft.trim()} onClick={() => void post(replyDraft.trim(), root.commentId)}>
                {t("workspaceSecurity.send")}
              </Button>
            </div>
          )}
        </div>
  );

  return (
    <aside className="pv-comment-column" aria-label={t("comments.comments")}>
      <div className="pv-comment-column__head">
        <Segmented
          size="sm"
          ariaLabel={t("comments.comments")}
          value={kind}
          onChange={(next) => { kindTouched.current = true; setKind(next); }}
          options={[
            { value: "comments", label: `${t("comments.comments")} · ${openByKind.comments}`, testId: "comment-kind-comments" },
            { value: "suggestions", label: `${t("comments.suggestions")} · ${openByKind.suggestions}`, testId: "comment-kind-suggestions" },
          ]}
        />
        <span className="pv-comment-column__count" data-testid="comment-open-count" hidden>{t("comments.commentOpenCount", { n: openCount })}</span>
        <span className="pv-comment-column__spacer" />
        {threads.length > 0 && (
          <Segmented
            size="sm"
            ariaLabel={t("comments.comments")}
            value={filter}
            onChange={setFilter}
            options={[
              { value: "open", label: t("comments.commentFilterOpen"), testId: "comment-filter-open" },
              { value: "all", label: t("comments.commentOverviewAll"), testId: "comment-filter-all" },
            ]}
          />
        )}
        {onToggleInlineSuggestions && (
          <IconButton
            label={t("comments.suggestionInline")}
            active={inlineSuggestions === true}
            onClick={onToggleInlineSuggestions}
            data-testid="comment-inline-toggle"
          >
            <Replace size={ICON.ui} />
          </IconButton>
        )}
        {muted && <span className="pv-comment-column__muted">{t("commentNotify.muted")}</span>}
        {onToggleMute && (
          <IconButton
            label={muted ? t("commentNotify.unmute") : t("commentNotify.mute")}
            active={muted}
            onClick={onToggleMute}
            data-testid="comment-mute"
          >
            {muted ? <BellOff size={ICON.ui} /> : <Bell size={ICON.ui} />}
          </IconButton>
        )}
        {onClose && (
          <IconButton label={t("comments.commentColumnHide")} onClick={onClose} data-testid="comment-column-close">
            <X size={ICON.ui} />
          </IconButton>
        )}
      </div>
      <div className="pv-comment-column__body">
        {operationStatus}
      {legacyLocked && <CommentLegacyLock onUnlock={legacyLocked.onUnlock} />}
      {locked && (
        <EmptyState icon={<Lock size={ICON.empty} />} action={<Button size="sm" onClick={locked.onUnlock} data-testid="comments-unlock">{t("comments.commentsUnlock")}</Button>} >
          {t(locked.workspace ? "comments.workspaceLocked" : "comments.commentsLocked")}
        </EmptyState>
      )}
      {!locked && kind === "comments" && grouped.threads.length === 0 && !publicationComments.some(entry => !entry.comment.suggestion) && <p className="pv-comment-column__empty">{t("comments.commentsNone")}</p>}
      {!locked && kind === "suggestions" && grouped.rounds.length === 0 && !publicationComments.some(entry => entry.comment.suggestion) && <p className="pv-comment-column__empty">{t("comments.suggestionsNone")}</p>}
      {kind === "suggestions" && grouped.rounds.map((round) => {
        const open = round.blocks.filter((block) => isCommentThreadOpen(block.root));
        return (
          <section key={round.batchId} className="pv-comment-round" aria-label={t("comments.suggestRound", { name: roundAuthor(round) })}>
            {!round.batchId.startsWith("single:") && (
            <div className="pv-comment-round__head">
              <CommentCardHead name={roundAuthor(round)} initials={authorInitials(memberNames.get(commentAuthorKey(round.blocks[0].root)) ?? roundAuthor(round))} memberId={commentAuthorKey(round.blocks[0].root)} createdAt={round.createdAt} locale={i18n.language} />
              <p className="pv-comment-round__meta">
                {round.note ? <em>„{round.note}“ · </em> : null}
                {t("comments.suggestRoundCount", { count: round.blocks.length })}
              </p>
              {open.length > 1 && !round.blocks.some((block) => block.root.suggestionDecision?.status === "conflict" || block.root.legacyPending || block.root.pending) && (
                <div className="pv-comment-card__actions">
                  {canWrite && onApplyRound && (
                    <Button variant="ghost" size="sm" onClick={() => onApplyRound(round.batchId)} data-testid={`round-apply-${round.batchId}`}>
                      <Check size={ICON.meta} /> {t("comments.suggestApplyAll")}
                    </Button>
                  )}
                  {canComment && onDeclineRound && (
                    <Button variant="ghost" size="sm" onClick={() => onDeclineRound(round.batchId)}>
                      <X size={ICON.meta} /> {t("comments.suggestDeclineAll")}
                    </Button>
                  )}
                </div>
              )}
            </div>
            )}
            <div className="pv-comment-round__blocks">{round.blocks.map(renderThread)}</div>
          </section>
        );
      })}
      {kind === "comments" && grouped.threads.map(renderThread)}
      {!locked && <PublicationFeedback entries={publicationComments} kind={kind} canWrite={canWrite} canComment={canComment}
        onApplySuggestion={onApplySuggestion} onDeclineSuggestion={onDeclineSuggestion} onReviewDecision={onReviewDecision}
        onOpenNote={onOpenNote} onOpenUrl={onOpenUrl} />}
      </div>
      {canComment && !locked && (
        <div className="pv-comment-column__foot">
        <div className="pv-comment-compose pv-comment-compose--new">
          <p className="pv-comment-compose__target">
            {selectionQuote
              ? t("comments.commentOnSelection", { quote: selectionQuote })
              : t("comments.commentOnNote")}
          </p>
          {/* Proposing left this box with the suggestion mode (V4, decision F6):
              a remark is written here, a change is proposed in the text. */}
          <MentionTextArea
            value={draft}
            rows={3}
            names={fieldNames}
            aiHint={t("ai.thread.mentionHint")}
            pickerLabel={t("comments.commentMentionPicker")}
            placeholder={aiOffered ? t("ai.thread.composer") : t("workspaceSecurity.addComment")}
            onChange={setDraft}
          />
          <div className="pv-comment-compose__actions">
            <Button size="sm" disabled={busy || !draft.trim()} onClick={() => void post(draft.trim(), null)}>
              <MessageSquare size={ICON.meta} /> {t("workspaceSecurity.send")}
            </Button>
          </div>
        </div>
        </div>
      )}
    </aside>
  );
}

/**
 * One comment, with `@Name` lifted out of the text.
 *
 * The mentions are DERIVED here, never stored: the body is the single truth, so
 * a renamed member changes what this shows and nothing has to be migrated.
 */
function CommentBody({
  comment,
  author,
  names,
  locale,
  onOpenNote,
  onOpenUrl,
}: {
  comment: WorkspaceCommentRecord;
  author: string;
  names: ReadonlyMap<string, string>;
  locale: string;
  onOpenNote?: (target: string, kind?: "wiki" | "markdown") => void;
  onOpenUrl?: (url: string) => void;
}) {
  return (
    <>
      <CommentCardHead name={author} initials={authorInitials(names.get(commentAuthorKey(comment)) ?? author)} memberId={commentAuthorKey(comment)} createdAt={commentCreatedAt(comment)} locale={locale} />
      <CommentProvenance comment={comment} />
      <SharedCommentBody body={comment.body} names={names} onOpenNote={onOpenNote} onOpenUrl={onOpenUrl} />
    </>
  );
}
