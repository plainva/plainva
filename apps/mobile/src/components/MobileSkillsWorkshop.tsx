import { Fragment, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, FlaskConical, Link2, Plus, RefreshCw } from "lucide-react";
import { LEARN_LOG_FILE, type InstructionEntry, type SkillImport } from "@plainva/core/ai";
import {
  AreaBoundary,
  Button,
  GroupCard,
  ICON,
  Row,
  RowList,
  SectionLabel,
  skillRowActions,
  Switch,
  toast,
  type SkillRowCaps,
} from "@plainva/ui";
import {
  observedFailures,
  openLearnSurface,
  serverSkillGroupNote,
  serverSkillRefreshText,
  serverSkillRowDescription,
  skillRestoreRefusalText,
  skillRowDescription,
  skillTestOverview,
  skillTestPlanFor,
  skillView,
  takeSharedUpkeepStep,
  useSkillTestPlan,
  useUpkeepRows,
  workshopSections,
  workshopTitle,
  workshopWaits,
  type AiServerSkills,
  type UpkeepRow,
  startAiSkill,
} from "@plainva/ui/ai";
import { MobileUpkeepGroup } from "./MobileUpkeepGroup";
import { RowActionSheet } from "./RowActionSheet";
import { NewSkillSheet } from "./NewSkillSheet";
import { ServerSkillAddSheet } from "./ServerSkillAddSheet";
import { ScriptFormSheet } from "./ScriptFormSheet";
import { ScriptRunSheet } from "./ScriptRunSheet";
import { SkillApprovalSheet } from "./SkillApprovalSheet";
import { SkillCompareSheet } from "./SkillCompareSheet";
import { SkillImportSheet } from "./SkillImportSheet";
import { SkillTestSheet } from "./SkillTestSheet";
import { getMobileAiSession } from "../services/ai/mobileAi";
import { pickSkillArchive } from "../services/ai/skillImport";
import { mActions, mConfirm } from "../services/mobileDialogs";
import { errorText } from "@plainva/ui";

/**
 * The skills workshop on the phone (plan KI-Harness P3-5, mockup chapter 12):
 * the segment "Skills" of the AI screen — the desktop's lists in the phone's
 * grammar of group cards, the approval as a sheet. The model is shared
 * (`workshopSections`, `approvalFacts`); nothing here decides on its own.
 *
 * The vault's scripts (plan P5.5, mockup chapter 21) stand in the same
 * workshop, in a group of their own: a tap on one opens what it can do —
 * run it, see its code, change it in a form, revoke or delete it.
 */
export function MobileSkillsWorkshop({ onOpenNote, onRun, review }: { onOpenNote: (path: string) => void; onRun: () => void; review?: string | null }) {
  const { t, i18n } = useTranslation();
  const session = getMobileAiSession();
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const [open, setOpen] = useState<string | null>(review ?? null);
  const [creating, setCreating] = useState(false);
  /** The script form: a new one (`id` null) or an existing one to change. */
  const [scriptForm, setScriptForm] = useState<{ id: string | null } | null>(null);
  /** The script whose run sheet is open. */
  const [running, setRunning] = useState<string | null>(null);
  const [importing, setImporting] = useState<{ label: string; imported: SkillImport } | null>(null);
  const [sheet, setSheet] = useState<{ title: string; caps: SkillRowCaps } | null>(null);
  /** The regression run's sheet: for some skills, or (null) for all that bring scenarios. */
  const [testing, setTesting] = useState<{ ids: string[] | null } | null>(null);
  const plan = useSkillTestPlan(session, state);
  /** The two skills a hint asked to see side by side. */
  const [comparing, setComparing] = useState<{ a: string; b: string } | null>(null);
  /** The server whose skill is added by its address (plan P9-4b). */
  const [adding, setAdding] = useState<AiServerSkills | null>(null);
  // What this phone noticed by itself about the skills (plan P6-3): no model is asked for any of it.
  const upkeep = useUpkeepRows(session, state, "skills", plan);

  useEffect(() => {
    void session.refreshSkills();
  }, [session]);

  const sections = workshopSections(state.skills.entries);
  const titleOf = (entry: InstructionEntry) => workshopTitle(t, entry);
  const describe = (entry: InstructionEntry) => skillRowDescription(t, entry, state.skillTests.records, plan);
  const testable = (entry: InstructionEntry) => plan?.targets.some((target) => target.id === entry.source.id && target.scenarios > 0) === true;
  const overview = skillTestOverview(t, state.skillTests.records, plan, i18n.language);
  const mainPath = (entry: InstructionEntry) => (entry.source.kind === "agents" ? "AGENTS.md" : `${entry.source.root}/SKILL.md`);
  const remove = (entry: InstructionEntry, question: string) => {
    void mConfirm({ title: t(question, { title: titleOf(entry) }), message: t("ai.workshop.deleteBody"), danger: true, confirmLabel: t("ai.workshop.delete") }).then((ok) => {
      if (ok) void session.deleteInstruction(entry.source.id);
    });
  };
  /** Withdrawing an approval switches the entry off on every device that syncs it: asked first (plan KI-Oberflächen K12). */
  const revoke = (entry: InstructionEntry) => {
    void mConfirm({ title: t("ai.workshop.revokeConfirm", { title: titleOf(entry) }), message: t("ai.workshop.revokeBody"), danger: true, confirmLabel: t("ai.workshop.revoke") }).then((ok) => {
      if (ok) void session.revokeInstruction(entry.source.id);
    });
  };
  /** "New …" (plan K12): a skill, a script or an import, behind one button — the phone's sheet of choices. */
  const createNew = async () => {
    const pick = await mActions({
      title: t("ai.workshop.newMenu"),
      options: [
        { value: "skill", label: t("ai.workshop.newSkill") },
        ...(state.scripts.available ? [{ value: "script", label: t("ai.scripts.new") }] : []),
        { value: "import", label: t("ai.workshop.import") },
      ],
    });
    if (pick === "skill") setCreating(true);
    else if (pick === "script") setScriptForm({ id: null });
    else if (pick === "import") {
      void pickSkillArchive()
        .then((picked) => picked && setImporting(picked))
        .catch((error: unknown) => toast.error(t("ai.workshop.importDialog.failed", { message: errorText(error) })));
    }
  };
  const capsFor = (entry: InstructionEntry): SkillRowCaps => {
    // A server's skill (plan P9-4b): looked at and approved here, never edited, copied or started — its words are its server's.
    if (entry.source.origin === "server") {
      return { showInstructions: () => setOpen(entry.source.id), ...(entry.approval ? { revoke: () => revoke(entry) } : {}) };
    }
    if (entry.source.kind === "script") {
      const readable = Boolean(entry.source.script) && typeof entry.source.code === "string";
      return {
        ...(entry.status === "active" ? { run: () => setRunning(entry.source.id) } : {}),
        showInstructions: () => setOpen(entry.source.id),
        showLabel: t("ai.scripts.show"),
        ...(readable ? { edit: () => setScriptForm({ id: entry.source.id }) } : {}),
        ...(entry.approval ? { revoke: () => revoke(entry) } : {}),
        delete: () => remove(entry, "ai.scripts.deleteConfirm"),
      };
    }
    const vault = entry.source.origin === "vault";
    return {
      ...(entry.status === "active" && entry.source.kind === "skill"
        ? {
            run: () => {
              // Shown where it runs, or said why it cannot start now (Befunde 06.11., B6).
              startAiSkill(session, t, skillView(t, entry), onRun);
            },
          }
        : {}),
      ...(entry.status === "active" && entry.source.kind === "skill" && plan && testable(entry)
        ? { test: () => setTesting({ ids: [entry.source.id] }), testLabel: t("ai.workshop.test.run", { model: plan.choice.model }) }
        : {}),
      ...(!vault ? { showInstructions: () => setOpen(entry.source.id) } : {}),
      ...(vault ? { edit: () => onOpenNote(mainPath(entry)) } : {}),
      // What the vault's history keeps of a skill's file, and the way back (plan P6-2).
      ...(vault && entry.source.kind === "skill" ? { versions: () => openLearnSurface({ kind: "skill-versions", skillId: entry.source.id }) } : {}),
      ...(!vault && entry.source.kind === "skill"
        ? {
            copy: () => {
              void session.copyAppSkill(entry.source.id).then((result) => {
                if (result.ok) toast.success(t("ai.workshop.copied", { path: result.path }));
                else if (result.reason === "exists") toast.error(t("ai.workshop.importDialog.exists"));
              });
            },
          }
        : {}),
      ...(vault && entry.approval ? { revoke: () => revoke(entry) } : {}),
      ...(vault ? { delete: () => remove(entry, "ai.workshop.deleteConfirm") } : {}),
    };
  };
  // "Read again" (plan P9-4b): what came of it shows in the group's line; why nothing came of it, here.
  const readAgain = (serverId: string) => {
    void session.refreshServerSkills(serverId).then((check) => {
      const problem = serverSkillRefreshText(t, check);
      if (problem) toast.error(problem);
    });
  };
  // A version that came from a proposal and had a run that failed (plan P6-2): the way back is offered, never taken.
  const failures = observedFailures(t, state.skills.entries);
  const goBack = (id: string) => {
    void session.revertObservedSkill(id).then((outcome) => {
      if (outcome.ok) toast.success(t("ai.learn.watch.backDone"));
      else toast.error(skillRestoreRefusalText(t, outcome));
    });
  };
  // A hint's one step: what the user could do by hand in the lists below — a review asks first, in its own sheet.
  const takeStep = (row: UpkeepRow) => {
    const step = row.step?.what;
    if (!step) return;
    if (takeSharedUpkeepStep(session, step)) {
      if (step.do === "switch-off") toast.success(t("ai.upkeep.switchedOff", { name: step.name }));
      return;
    }
    if (step.do === "compare-skills") setComparing({ a: step.a, b: step.b });
    else if (step.do === "test") setTesting({ ids: [step.id] });
    else if (step.do === "open-skill") {
      const entry = state.skills.entries.find((candidate) => candidate.source.id === step.id);
      if (entry) onOpenNote(mainPath(entry));
    }
  };
  const switchRow = (entry: InstructionEntry, named?: { title: string; subtitle: string }) => (
    <Row
      key={entry.source.id}
      controls
      title={named?.title ?? titleOf(entry)}
      subtitle={named?.subtitle ?? describe(entry)}
      onClick={() => setSheet({ title: titleOf(entry), caps: capsFor(entry) })}
      data-testid="ai-skill-row"
      end={<Switch checked={entry.status === "active"} label={t("ai.workshop.switchLabel", { title: titleOf(entry) })} onChange={(on) => void session.switchInstruction(entry.source.id, on)} />}
    />
  );

  return (
    <div className="m-settings" data-testid="ai-skills-workshop">
      {/* What a skill is, said once (plan KI-Oberflächen K12, E2), and one way to make something new. */}
      <p className="m-hint">{t("ai.workshop.explain")}</p>
      <Button variant="tonal" icon={<Plus size={ICON.ui} />} onClick={() => void createNew()} data-testid="ai-skills-new-menu">
        {t("ai.workshop.newMenu")}
      </Button>
      {failures.length > 0 && (
        <>
          <SectionLabel>{t("ai.learn.watch.title")}</SectionLabel>
          {failures.map((failure) => (
            <div key={failure.id} className="m-skill-watch" data-testid="ai-skill-watch">
              <p className="m-hint">{failure.text}</p>
              <div className="m-skills-actions">
                <Button variant="ghost" onClick={() => void session.keepObservedSkill(failure.id)} data-testid="ai-skill-watch-keep">
                  {t("ai.learn.watch.keep")}
                </Button>
                <Button variant="tonal" onClick={() => goBack(failure.id)} data-testid="ai-skill-watch-back">
                  {t("ai.learn.watch.back")}
                </Button>
              </div>
            </div>
          ))}
          <p className="m-hint">{t("ai.learn.watch.hint")}</p>
        </>
      )}
      {sections.waiting.length > 0 && (
        <>
          <SectionLabel>{t("ai.workshop.waiting")}</SectionLabel>
          <GroupCard>
            <RowList>
              {sections.waiting.map((entry) => (
                <Row key={entry.source.id} title={titleOf(entry)} subtitle={describe(entry)} onClick={() => setOpen(entry.source.id)} end={<ChevronRight size={ICON.ui} />} data-testid="ai-skill-review" />
              ))}
            </RowList>
          </GroupCard>
        </>
      )}
      <MobileUpkeepGroup rows={upkeep} onStep={takeStep} onDismiss={(key) => void session.dismissUpkeepHint(key)} />
      <SectionLabel>{t("ai.workshop.app")}</SectionLabel>
      <GroupCard>
        <RowList>{sections.app.map((entry) => switchRow(entry))}</RowList>
      </GroupCard>
      {/* A group with nothing in it is a sentence on the page's edge, not a card: a card's edge belongs to its rows. */}
      <SectionLabel>{t("ai.workshop.own")}</SectionLabel>
      {sections.own.length === 0 ? (
        <p className="m-hint">{t("ai.workshop.noOwn")}</p>
      ) : (
        <GroupCard>
          <RowList>{sections.own.map((entry) => switchRow(entry))}</RowList>
        </GroupCard>
      )}
      <SectionLabel>{t("ai.scripts.group")}</SectionLabel>
      {!state.scripts.available && <p className="m-hint">{t("ai.scripts.unavailable")}</p>}
      {sections.scripts.length === 0 ? (
        <p className="m-hint">{t("ai.scripts.none")}</p>
      ) : (
        <GroupCard>
          <RowList>{sections.scripts.map((entry) => switchRow(entry))}</RowList>
        </GroupCard>
      )}
      {state.skills.servers.length > 0 && (
        <>
          <SectionLabel>{t("ai.workshop.server.group")}</SectionLabel>
          {state.skills.servers.map((group) => (
            <Fragment key={group.serverId}>
              <GroupCard>
                <RowList>
                  {group.entries.map((entry) =>
                    workshopWaits(entry) ? (
                      <Row key={entry.source.id} title={titleOf(entry)} subtitle={serverSkillRowDescription(t, entry, group)} onClick={() => setOpen(entry.source.id)} end={<ChevronRight size={ICON.ui} />} data-testid="ai-server-skill-review" />
                    ) : (
                      <Row
                        key={entry.source.id}
                        controls
                        title={titleOf(entry)}
                        subtitle={serverSkillRowDescription(t, entry, group)}
                        onClick={() => setSheet({ title: titleOf(entry), caps: capsFor(entry) })}
                        data-testid="ai-skill-row"
                        end={<Switch checked={entry.status === "active"} label={t("ai.workshop.switchLabel", { title: titleOf(entry) })} onChange={(on) => void session.switchInstruction(entry.source.id, on)} />}
                      />
                    ),
                  )}
                  <Row title={t("ai.workshop.server.refresh")} subtitle={`${group.label} · ${serverSkillGroupNote(t, group, i18n.language)}`} wrap onClick={() => readAgain(group.serverId)} end={<RefreshCw size={ICON.ui} />} data-testid="ai-server-skills-refresh" />
                  <Row title={t("ai.workshop.server.add")} onClick={() => setAdding(group)} end={<Link2 size={ICON.ui} />} data-testid="ai-server-skill-add" />
                </RowList>
              </GroupCard>
            </Fragment>
          ))}
          <p className="m-hint">{t("ai.workshop.server.note")}</p>
        </>
      )}
      {sections.agents && (
        <>
          <SectionLabel>{t("ai.workshop.vault")}</SectionLabel>
          <GroupCard>
            {/* The file's name as the second line, never as the title (plan K12). */}
            <RowList>{switchRow(sections.agents, { title: t("ai.workshop.vaultRow"), subtitle: `AGENTS.md · ${describe(sections.agents)}` })}</RowList>
          </GroupCard>
        </>
      )}
      <SectionLabel>{t("ai.workshop.test.title")}</SectionLabel>
      <GroupCard>
        <RowList>
          <Row
            title={plan ? t("ai.workshop.test.run", { model: plan.choice.model }) : t("ai.workshop.test.title")}
            subtitle={overview.summary}
            wrap
            disabled={!plan || plan.total === 0}
            onClick={() => setTesting({ ids: null })}
            end={<FlaskConical size={ICON.ui} />}
            data-testid="ai-skills-test"
          />
        </RowList>
      </GroupCard>
      {overview.hint && <p className="m-hint">{overview.hint}</p>}
      {state.learnLog && (
        <>
          <SectionLabel>{t("ai.learn.log.title")}</SectionLabel>
          <GroupCard>
            <RowList>
              <Row title={t("ai.memory.openFile")} subtitle={`${LEARN_LOG_FILE} · ${t("ai.learn.log.desc")}`} wrap onClick={() => onOpenNote(LEARN_LOG_FILE)} data-testid="ai-learn-log" />
            </RowList>
          </GroupCard>
        </>
      )}
      {testing && <AreaBoundary area="sheet:skillTest" size="dialog" exit={{ label: t("common.close"), onExit: () => setTesting(null) }}><SkillTestSheet ids={testing.ids} plan={skillTestPlanFor(plan, testing.ids)} onClose={() => setTesting(null)} /></AreaBoundary>}
      {open && <AreaBoundary area="sheet:skillApproval" size="dialog" exit={{ label: t("common.close"), onExit: () => setOpen(null) }}><SkillApprovalSheet id={open} onClose={() => setOpen(null)} /></AreaBoundary>}
      {comparing && <AreaBoundary area="sheet:skillCompare" size="dialog" exit={{ label: t("common.close"), onExit: () => setComparing(null) }}><SkillCompareSheet a={comparing.a} b={comparing.b} onClose={() => setComparing(null)} /></AreaBoundary>}
      {creating && <AreaBoundary area="sheet:newSkill" size="dialog" exit={{ label: t("common.close"), onExit: () => setCreating(false) }}><NewSkillSheet onClose={() => setCreating(false)} /></AreaBoundary>}
      {adding && <AreaBoundary area="sheet:serverSkillAdd" size="dialog" exit={{ label: t("common.close"), onExit: () => setAdding(null) }}><ServerSkillAddSheet serverId={adding.serverId} label={adding.label} onClose={() => setAdding(null)} /></AreaBoundary>}
      {scriptForm && <AreaBoundary area="sheet:scriptForm" size="dialog" exit={{ label: t("common.close"), onExit: () => setScriptForm(null) }}><ScriptFormSheet id={scriptForm.id} onClose={() => setScriptForm(null)} /></AreaBoundary>}
      {running && <AreaBoundary area="sheet:scriptRun" size="dialog" exit={{ label: t("common.close"), onExit: () => setRunning(null) }}><ScriptRunSheet id={running} onClose={() => setRunning(null)} onOpenNote={onOpenNote} /></AreaBoundary>}
      {importing && <AreaBoundary area="sheet:skillImport" size="dialog" exit={{ label: t("common.close"), onExit: () => setImporting(null) }}><SkillImportSheet label={importing.label} imported={importing.imported} onClose={() => setImporting(null)} /></AreaBoundary>}
      {sheet && (
        <AreaBoundary area="sheet:rowAction" size="dialog" exit={{ label: t("common.close"), onExit: () => setSheet(null) }}>
        <RowActionSheet
          title={sheet.title}
          // The sheet closes with the choice: what an action opens — a run, a review, a form — must not lie under it.
          actions={skillRowActions(t, sheet.caps).map((a) => ({
            icon: <a.icon size={ICON.head} />,
            label: a.label,
            danger: a.danger,
            testId: `ai-skill-action-${a.id}`,
            onClick: () => {
              setSheet(null);
              a.run();
            },
          }))}
          onClose={() => setSheet(null)}
        />
        </AreaBoundary>
      )}
    </div>
  );
}
