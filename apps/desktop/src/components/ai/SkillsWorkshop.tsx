import { Fragment, useEffect, useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { CodeXml, Download, FlaskConical, Link2, MoreHorizontal, Plus, RefreshCw } from "lucide-react";
import { LEARN_LOG_FILE, type InstructionEntry, type SkillImport } from "@plainva/core/ai";
import {
  Button,
  ICON,
  IconButton,
  MenuItem,
  MenuSurface,
  RowActionList,
  SettingCard,
  SettingCardNote,
  SettingRow,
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
  workshopWaits,
  skillRestoreRefusalText,
  skillRowDescription,
  skillTestOverview,
  skillTestPlanFor,
  skillView,
  takeSharedUpkeepStep,
  useAiSession,
  useAiState,
  useSkillTestPlan,
  useUpkeepRows,
  workshopSections,
  workshopTitle,
  type AiServerSkills,
  type UpkeepRow,
  startAiSkill,
} from "@plainva/ui/ai";
import { appConfirm } from "../../services/appDialogs";
import { pickSkillArchive } from "../../services/ai/skillImport";
import { NewSkillModal } from "./NewSkillModal";
import { ServerSkillAddModal } from "./ServerSkillAddModal";
import { ScriptFormModal } from "./ScriptFormModal";
import { ScriptRunModal } from "./ScriptRunModal";
import { SkillApprovalModal } from "./SkillApprovalModal";
import { SkillCompareModal } from "./SkillCompareModal";
import { SkillImportModal } from "./SkillImportModal";
import { SkillTestModal } from "./SkillTestModal";
import { UpkeepCard } from "./UpkeepCard";
import { errorText } from "@plainva/ui";

/**
 * The skills workshop in the AI tab (plan KI-Harness P3-5, mockup chapter
 * 12): what waits for an approval on this device first, then the vault's own
 * skills, its AGENTS.md and the skills that come with the app — switched,
 * run, reviewed, created, copied, imported and deleted here. Nothing that
 * arrives runs before it is approved here; the model (`workshopSections`,
 * `approvalFacts`) is the phone's as well.
 *
 * The vault's scripts (plan P5.5, mockup chapter 21) stand in the same
 * workshop: what waits, above with the skills; the approved ones in a group
 * of their own, each with its switch and — while it is active — a way to run
 * it here. A script is written and changed in a form, not in the editor: its
 * two files belong together, and saving approves exactly what was written.
 */
export function SkillsWorkshop({ onOpenFile, onRun, review, onReviewOpened }: { onOpenFile: (path: string) => void; onRun: () => void; review?: string | null; onReviewOpened?: () => void }) {
  const { t, i18n } = useTranslation();
  const session = useAiSession();
  const state = useAiState();
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // "New …" (plan KI-Oberflächen K12): a skill, a script or an import, behind one button.
  const [newOpen, setNewOpen] = useState(false);
  const newAnchor = useRef<HTMLSpanElement>(null);
  /** The script form: a new one (`id` null) or an existing one to change. */
  const [scriptForm, setScriptForm] = useState<{ id: string | null } | null>(null);
  /** The script whose run dialog is open. */
  const [running, setRunning] = useState<string | null>(null);
  const [importing, setImporting] = useState<{ label: string; imported: SkillImport } | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; caps: SkillRowCaps } | null>(null);
  /** The regression run's dialog: for some skills, or (null) for all that bring scenarios. */
  const [testing, setTesting] = useState<{ ids: string[] | null } | null>(null);
  const plan = useSkillTestPlan(session, state);
  /** The two skills a hint asked to see side by side. */
  const [comparing, setComparing] = useState<{ a: string; b: string } | null>(null);
  /** The server whose skill is added by its address (plan P9-4b). */
  const [adding, setAdding] = useState<AiServerSkills | null>(null);
  // What this device noticed by itself about the skills (plan P6-3): no model is asked for any of it.
  const upkeep = useUpkeepRows(session, state, "skills", plan);

  useEffect(() => {
    void session?.refreshSkills();
  }, [session]);
  // A settings row may ask for one entry's review on arrival.
  useEffect(() => {
    if (!review) return;
    setOpen(review);
    onReviewOpened?.();
  }, [review, onReviewOpened]);

  if (!session || !state) return null;
  const sections = workshopSections(state.skills.entries);
  const titleOf = (entry: InstructionEntry) => workshopTitle(t, entry);
  const describe = (entry: InstructionEntry) => skillRowDescription(t, entry, state.skillTests.records, plan);
  const testable = (entry: InstructionEntry) => plan?.targets.some((target) => target.id === entry.source.id && target.scenarios > 0) === true;
  const overview = skillTestOverview(t, state.skillTests.records, plan, i18n.language);
  const mainPath = (entry: InstructionEntry) => (entry.source.kind === "agents" ? "AGENTS.md" : `${entry.source.root}/SKILL.md`);

  const remove = (entry: InstructionEntry, question: string) => {
    void appConfirm({ title: t(question, { title: titleOf(entry) }), message: t("ai.workshop.deleteBody"), confirmLabel: t("ai.workshop.delete") }).then((ok) => {
      if (ok) void session.deleteInstruction(entry.source.id);
    });
  };
  /** Withdrawing an approval switches the entry off on every device that syncs it: asked first (plan KI-Oberflächen K12). */
  const revoke = (entry: InstructionEntry) => {
    void appConfirm({ title: t("ai.workshop.revokeConfirm", { title: titleOf(entry) }), message: t("ai.workshop.revokeBody"), confirmLabel: t("ai.workshop.revoke") }).then((ok) => {
      if (ok) void session.revokeInstruction(entry.source.id);
    });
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
    const startable = entry.status === "active" && entry.source.kind === "skill";
    return {
      ...(startable
        ? {
            run: () => {
              // Shown where it runs, or said why it cannot start now (Befunde 06.11., B6).
              startAiSkill(session, t, skillView(t, entry), onRun);
            },
          }
        : {}),
      ...(startable && plan && testable(entry) ? { test: () => setTesting({ ids: [entry.source.id] }), testLabel: t("ai.workshop.test.run", { model: plan.choice.model }) } : {}),
      ...(!vault ? { showInstructions: () => setOpen(entry.source.id) } : {}),
      ...(vault ? { edit: () => onOpenFile(mainPath(entry)) } : {}),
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
  // A hint's one step: what the user could do by hand in the lists below — a review asks first, in its own dialog.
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
      if (entry) onOpenFile(mainPath(entry));
    }
  };
  const openMenu = (event: MouseEvent, entry: InstructionEntry) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ at: { x: event.clientX, y: event.clientY }, caps: capsFor(entry) });
  };
  const switchable = (entry: InstructionEntry) => (
    <div className="pv-ai-rowactions">
      {entry.source.kind === "script" && entry.status === "active" && (
        <Button size="sm" variant="ghost" onClick={() => setRunning(entry.source.id)} data-testid="ai-script-open-run">
          {t("ai.workshop.run")}
        </Button>
      )}
      <Switch checked={entry.status === "active"} label={t("ai.workshop.switchLabel", { title: titleOf(entry) })} onChange={(on) => void session.switchInstruction(entry.source.id, on)} />
      <IconButton label={t("common.moreActions")} size="sm" onClick={(event) => openMenu(event, entry)} data-testid="ai-skill-more">
        <MoreHorizontal size={ICON.ui} />
      </IconButton>
    </div>
  );

  return (
    <div className="pv-skills" data-testid="ai-skills-workshop">
      {/* What a skill is, said once (plan KI-Oberflächen K12, E2), and one way to make something new. */}
      <p className="pv-ai-tilehint">{t("ai.workshop.explain")}</p>
      <div className="pv-skills-actions">
        <span ref={newAnchor}>
          <Button size="sm" variant="tonal" icon={<Plus size={ICON.ui} />} onClick={() => setNewOpen(true)} aria-haspopup="menu" data-testid="ai-skills-new-menu">
            {t("ai.workshop.newMenu")}
          </Button>
        </span>
        <MenuSurface open={newOpen} onClose={() => setNewOpen(false)} anchorRef={newAnchor} ariaLabel={t("ai.workshop.newMenu")}>
          <MenuItem icon={<Plus size={ICON.ui} />} onSelect={() => { setNewOpen(false); setCreating(true); }} data-testid="ai-skills-new">
            {t("ai.workshop.newSkill")}
          </MenuItem>
          <MenuItem icon={<CodeXml size={ICON.ui} />} disabled={!state.scripts.available} onSelect={() => { setNewOpen(false); setScriptForm({ id: null }); }} data-testid="ai-scripts-new">
            {t("ai.scripts.new")}
          </MenuItem>
          <MenuItem
            icon={<Download size={ICON.ui} />}
            onSelect={() => {
              setNewOpen(false);
              void pickSkillArchive()
                .then((picked) => picked && setImporting(picked))
                .catch((error: unknown) => toast.error(t("ai.workshop.importDialog.failed", { message: errorText(error) })));
            }}
            data-testid="ai-skills-import"
          >
            {t("ai.workshop.import")}
          </MenuItem>
        </MenuSurface>
      </div>
      {failures.length > 0 && (
        <SettingCard label={t("ai.learn.watch.title")}>
          {failures.map((failure) => (
            <SettingRow key={failure.id} label={failure.text} desc={t("ai.learn.watch.hint")}>
              <div className="pv-ai-rowactions" data-testid="ai-skill-watch">
                <Button size="sm" variant="ghost" onClick={() => void session.keepObservedSkill(failure.id)} data-testid="ai-skill-watch-keep">
                  {t("ai.learn.watch.keep")}
                </Button>
                <Button size="sm" variant="tonal" onClick={() => goBack(failure.id)} data-testid="ai-skill-watch-back">
                  {t("ai.learn.watch.back")}
                </Button>
              </div>
            </SettingRow>
          ))}
        </SettingCard>
      )}
      {sections.waiting.length > 0 && (
        <SettingCard label={t("ai.workshop.waiting")}>
          {sections.waiting.map((entry) => (
            <SettingRow key={entry.source.id} label={titleOf(entry)} desc={describe(entry)}>
              <Button size="sm" variant="tonal" onClick={() => setOpen(entry.source.id)} data-testid="ai-skill-review">
                {entry.status === "new" || entry.status === "changed" ? t("ai.workshop.review") : entry.source.kind === "script" ? t("ai.scripts.show") : t("ai.workshop.showInstructions")}
              </Button>
            </SettingRow>
          ))}
        </SettingCard>
      )}
      <UpkeepCard rows={upkeep} onStep={takeStep} onDismiss={(key) => void session.dismissUpkeepHint(key)} testId="ai-upkeep-skills" />
      <SettingCard label={t("ai.workshop.app")}>
        {sections.app.map((entry) => (
          <SettingRow key={entry.source.id} label={titleOf(entry)} desc={describe(entry)}>
            {switchable(entry)}
          </SettingRow>
        ))}
      </SettingCard>
      <SettingCard label={t("ai.workshop.own")}>
        {sections.own.length === 0 ? (
          <SettingCardNote>{t("ai.workshop.noOwn")}</SettingCardNote>
        ) : (
          sections.own.map((entry) => (
            <SettingRow key={entry.source.id} label={titleOf(entry)} desc={describe(entry)}>
              {switchable(entry)}
            </SettingRow>
          ))
        )}
      </SettingCard>
      <SettingCard label={t("ai.scripts.group")}>
        {!state.scripts.available && <SettingCardNote>{t("ai.scripts.unavailable")}</SettingCardNote>}
        {sections.scripts.length === 0 ? (
          <SettingCardNote>{t("ai.scripts.none")}</SettingCardNote>
        ) : (
          sections.scripts.map((entry) => (
            <SettingRow key={entry.source.id} label={titleOf(entry)} desc={describe(entry)}>
              {switchable(entry)}
            </SettingRow>
          ))
        )}
      </SettingCard>
      {state.skills.servers.length > 0 && (
        <SettingCard label={t("ai.workshop.server.group")}>
          {state.skills.servers.map((group) => (
            <Fragment key={group.serverId}>
              {group.entries.map((entry) => (
                <SettingRow key={entry.source.id} label={titleOf(entry)} desc={serverSkillRowDescription(t, entry, group)}>
                  {workshopWaits(entry) ? (
                    <Button size="sm" variant="tonal" onClick={() => setOpen(entry.source.id)} data-testid="ai-server-skill-review">
                      {entry.status === "new" || entry.status === "changed" ? t("ai.workshop.review") : t("ai.workshop.showInstructions")}
                    </Button>
                  ) : (
                    switchable(entry)
                  )}
                </SettingRow>
              ))}
              <SettingRow label={group.label} desc={serverSkillGroupNote(t, group, i18n.language)}>
                <div className="pv-ai-rowactions">
                  <Button size="sm" variant="ghost" icon={<RefreshCw size={ICON.ui} />} onClick={() => readAgain(group.serverId)} data-testid="ai-server-skills-refresh">
                    {t("ai.workshop.server.refresh")}
                  </Button>
                  <Button size="sm" variant="ghost" icon={<Link2 size={ICON.ui} />} onClick={() => setAdding(group)} data-testid="ai-server-skill-add">
                    {t("ai.workshop.server.add")}
                  </Button>
                </div>
              </SettingRow>
            </Fragment>
          ))}
          <SettingCardNote>{t("ai.workshop.server.note")}</SettingCardNote>
        </SettingCard>
      )}
      {sections.agents && (
        <SettingCard label={t("ai.workshop.vault")}>
          {/* The file's name as the second line, never as the title (plan K12). */}
          <SettingRow label={t("ai.workshop.vaultRow")} desc={`AGENTS.md · ${describe(sections.agents)}`}>
            {switchable(sections.agents)}
          </SettingRow>
        </SettingCard>
      )}
      <SettingCard label={t("ai.workshop.test.title")}>
        <SettingRow label={plan ? t("ai.workshop.test.run", { model: plan.choice.model }) : t("ai.workshop.test.title")} desc={overview.summary}>
          <Button size="sm" variant="tonal" icon={<FlaskConical size={ICON.ui} />} disabled={!plan || plan.total === 0} onClick={() => setTesting({ ids: null })} data-testid="ai-skills-test">
            {t("ai.workshop.test.open")}
          </Button>
        </SettingRow>
        {overview.hint && <SettingCardNote>{overview.hint}</SettingCardNote>}
      </SettingCard>
      {state.learnLog && (
        <SettingCard label={t("ai.learn.log.title")}>
          <SettingRow label={LEARN_LOG_FILE} desc={t("ai.learn.log.desc")}>
            <Button size="sm" variant="ghost" onClick={() => onOpenFile(LEARN_LOG_FILE)} data-testid="ai-learn-log">
              {t("ai.memory.openFile")}
            </Button>
          </SettingRow>
        </SettingCard>
      )}
      {testing && <SkillTestModal ids={testing.ids} plan={skillTestPlanFor(plan, testing.ids)} onClose={() => setTesting(null)} />}
      {open && <SkillApprovalModal id={open} onClose={() => setOpen(null)} />}
      {comparing && <SkillCompareModal a={comparing.a} b={comparing.b} onClose={() => setComparing(null)} />}
      {creating && <NewSkillModal onClose={() => setCreating(false)} />}
      {adding && <ServerSkillAddModal serverId={adding.serverId} label={adding.label} onClose={() => setAdding(null)} />}
      {scriptForm && <ScriptFormModal id={scriptForm.id} onClose={() => setScriptForm(null)} />}
      {running && <ScriptRunModal id={running} onClose={() => setRunning(null)} onOpenNote={onOpenFile} />}
      {importing && <SkillImportModal label={importing.label} imported={importing.imported} onClose={() => setImporting(null)} />}
      {menu && (
        <MenuSurface open onClose={() => setMenu(null)} at={menu.at} ariaLabel={t("common.moreActions")}>
          <RowActionList build={(tt) => skillRowActions(tt, menu.caps)}>
            {(a) => (
              <MenuItem key={a.id} icon={<a.icon size={ICON.ui} />} danger={a.danger} data-testid={`ai-skill-action-${a.id}`} onSelect={a.run}>
                {a.label}
              </MenuItem>
            )}
          </RowActionList>
        </MenuSurface>
      )}
    </div>
  );
}
