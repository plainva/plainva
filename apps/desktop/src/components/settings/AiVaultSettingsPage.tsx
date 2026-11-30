import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import { parsePolicyFile, type AiWriteRule, type FolderPolicyRule } from "@plainva/core/ai";
import {
  Banner,
  Button,
  ICON,
  IconButton,
  Select,
  SettingCard,
  SettingCardActions,
  SettingCardBlock,
  SettingCardNote,
  SettingRow,
  Switch,
  TextInput,
  toast,
} from "@plainva/ui";
import {
  AI_POLICY_FILE,
  changeFolderRules,
  memorySummary,
  skillView,
  waitingCount,
  workshopSections,
  ruleOf,
  unruledFolders,
  withoutRule,
  withRuleValue,
  withWriteRule,
  type PolicyChoice,
} from "@plainva/ui/ai";
import { useVault } from "../../contexts/VaultContext";
import { currentAiPolicy, getDesktopAiSession, requestMemoryView, requestSkillsView } from "../../services/ai/desktopAi";
import { AreaHead } from "./AppPages";
import { ExternalToolsCard } from "./ExternalToolsCard";
import { RoutinesCard } from "./RoutinesCard";
import { errorText } from "@plainva/ui";

/**
 * Settings → AI & automation, VAULT world (plan KI-Harness §13.2): the privacy
 * rules that travel with this vault. A rule written here is a plain YAML file
 * in `.agent/policy.yml`, readable by people and other tools alike; a note
 * can still carry its own `plainva.ai` in its frontmatter.
 */
const NOOP = () => () => {};
const NONE = () => null;

/**
 * The skills of this vault in its settings (plan KI-Harness P3-5, mockup
 * chapter 7): a summary, what waits for an approval on this device, and the
 * way into the workshop in the AI tab — reviewing one entry right away.
 */
function SkillsCard({ onOpenSkills, onOpenMemory }: { onOpenSkills: (review?: string) => void; onOpenMemory: () => void }) {
  const { t } = useTranslation();
  const session = getDesktopAiSession();
  const state = useSyncExternalStore(session ? session.subscribe : NOOP, session ? session.getState : NONE, session ? session.getState : NONE);
  useEffect(() => {
    void session?.refreshSkills();
    void session?.refreshMemory();
  }, [session]);
  if (!session || !state) return null;
  const entries = state.skills.entries;
  const sections = workshopSections(entries);
  const app = sections.app.filter((e) => e.status === "active").length;
  return (
    <SettingCard label={t("ai.workshop.settingsTitle")} info={t("ai.workshop.settingsDesc")}>
      <SettingRow label={t("ai.workshop.title")} desc={t("ai.workshop.summary", { app, own: sections.own.length, waiting: waitingCount(entries) })}>
        <Button size="sm" variant="secondary" onClick={() => onOpenSkills()} data-testid="settings-ai-skills-open">
          {t("ai.workshop.open")}
        </Button>
      </SettingRow>
      {sections.waiting
        .filter((e) => e.status === "new" || e.status === "changed")
        .map((entry) => (
          <SettingRow key={entry.source.id} label={entry.source.kind === "agents" ? "AGENTS.md" : skillView(t, entry).title} desc={t(`ai.workshop.status.${entry.status}`)}>
            <Button size="sm" variant="tonal" onClick={() => onOpenSkills(entry.source.id)} data-testid="settings-ai-skill-review">
              {t("ai.workshop.review")}
            </Button>
          </SettingRow>
        ))}
      {/* The vault's memory (plan P6): how much it holds, and the way to it in the AI tab. */}
      <SettingRow label={t("ai.memory.segment")} desc={memorySummary(t, state.memory)}>
        <Button size="sm" variant="secondary" disabled={!state.memory.available} onClick={onOpenMemory} data-testid="settings-ai-memory-open">
          {t("ai.memory.open")}
        </Button>
      </SettingRow>
    </SettingCard>
  );
}

/**
 * The internet for this vault (plan KI-Harness P4): off until the user decides
 * — a setting of this device, kept in the app's data and never in the vault,
 * whose writers could otherwise switch it on —, and the sites whose pages
 * need no asking.
 */
function InternetCard() {
  const { t } = useTranslation();
  const session = getDesktopAiSession();
  const state = useSyncExternalStore(session ? session.subscribe : NOOP, session ? session.getState : NONE, session ? session.getState : NONE);
  const [site, setSite] = useState("");
  if (!session || !state) return null;
  const web = state.web;
  const add = () => {
    void session.allowWebHost(site).then((added) => {
      if (added) setSite("");
      else toast.error(t("ai.web.settings.siteInvalid"));
    });
  };
  return (
    <SettingCard label={t("ai.web.settings.title")} info={t("ai.web.settings.desc")}>
      {/* Fully local (plan P7): no conversation reads a page or searches, whatever this vault allows. */}
      {state.settings.localOnly && <SettingCardNote>{t("ai.mode.restsHere")}</SettingCardNote>}
      <SettingRow label={t("ai.web.settings.switch")} desc={t("ai.web.settings.switchLine")} info={t("ai.web.settings.switchDesc")}>
        <Switch checked={web.enabled} onChange={(enabled) => void session.setWebEnabled(enabled)} label={t("ai.web.settings.switch")} />
      </SettingRow>
      {web.enabled && (
        <SettingRow label={t("ai.web.settings.sites")} info={t("ai.web.settings.sitesDesc")}>
          <div className="pv-ai-rowactions">
            <TextInput
              value={site}
              placeholder={t("ai.web.settings.sitePlaceholder")}
              aria-label={t("ai.web.settings.addSite")}
              onChange={(event) => setSite(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && site.trim()) add();
              }}
              data-testid="settings-ai-web-site"
            />
            <Button size="sm" variant="secondary" disabled={!site.trim()} onClick={add} data-testid="settings-ai-web-add">
              {t("ai.web.settings.addSite")}
            </Button>
          </div>
        </SettingRow>
      )}
      {web.enabled && web.allow.length === 0 && <SettingCardNote>{t("ai.web.settings.sitesNone")}</SettingCardNote>}
      {web.enabled &&
        web.allow.map((host) => (
          <SettingRow key={host} label={host}>
            <IconButton label={t("ai.web.settings.removeSite", { host })} size="sm" onClick={() => void session.disallowWebHost(host)}>
              <Trash2 size={ICON.ui} />
            </IconButton>
          </SettingRow>
        ))}
    </SettingCard>
  );
}

export function AiVaultSettingsPage({ isActiveVault, onClose, onOpenAiSettings }: { isActiveVault: boolean; onClose?: () => void; /** The page "AI" of this device, where the AI is switched on (mockup M5). */ onOpenAiSettings: () => void }) {
  const { t } = useTranslation();
  const openSkills = (review?: string) => {
    requestSkillsView(review ?? null);
    onClose?.();
  };
  const openMemory = () => {
    requestMemoryView();
    onClose?.();
  };
  const { vaultAdapter, queryService, workspaceSecurityStatus } = useVault();
  const session = getDesktopAiSession();
  const aiState = useSyncExternalStore(session ? session.subscribe : NOOP, session ? session.getState : NONE, session ? session.getState : NONE);
  const [rules, setRules] = useState<FolderPolicyRule[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [folders, setFolders] = useState<string[]>([]);
  const [adding, setAdding] = useState("");
  // The rule table measures its own width (no size container: its selects open popovers, interactionGrammar): narrower
  // than its four columns need, each folder stacks its answers under their column names.
  const [narrowGrid, setNarrowGrid] = useState(false);
  // A callback ref: the table appears only once the rules are read, and one observer follows it while it is there.
  const gridSizes = useRef<ResizeObserver | null>(null);
  const gridRef = useCallback((grid: HTMLDivElement | null) => {
    gridSizes.current?.disconnect();
    gridSizes.current = null;
    if (!grid || typeof ResizeObserver === "undefined") return;
    const sizes = new ResizeObserver(() => setNarrowGrid(grid.getBoundingClientRect().width < NARROW_RULE_GRID));
    sizes.observe(grid);
    gridSizes.current = sizes;
  }, []);

  const load = useCallback(async () => {
    if (!vaultAdapter) return;
    let text: string | null;
    try {
      text = (await vaultAdapter.exists(AI_POLICY_FILE)) ? await vaultAdapter.readTextFile(AI_POLICY_FILE) : null;
    } catch {
      text = null;
    }
    const parsed = text === null ? { rules: [], problems: [] } : parsePolicyFile(text);
    setRules(parsed.rules);
    setProblems(parsed.problems);
    setFolders(queryService ? await queryService.getAllFolders().catch(() => []) : []);
  }, [vaultAdapter, queryService]);

  useEffect(() => {
    void load();
  }, [load]);

  // The rules live in the vault's own files: another vault's settings cannot
  // show or change them until it is the open one (as calendars and mail).
  if (!isActiveVault) {
    return (
      <div className="pv-setpage" data-testid="settings-ai-vault">
        <AreaHead areaId="aiVault" />
        <SettingCard>
          <SettingCardNote>{t("pim.openVaultFirst")}</SettingCardNote>
        </SettingCard>
      </div>
    );
  }
  if (!vaultAdapter || rules === null) return null;

  // The user's step, applied to the rules as they lie in the file at that moment (`changeFolderRules`).
  const save = async (step: (current: FolderPolicyRule[]) => FolderPolicyRule[]) => {
    try {
      setRules(await changeFolderRules(vaultAdapter, step));
      currentAiPolicy()?.invalidate();
      toast.success(t("ai.policy.saved"));
    } catch (error) {
      toast.error(errorText(error));
      void load();
    }
  };
  const options = (withInherit: boolean) => [
    ...(withInherit ? [{ value: "inherit" as const, label: t("ai.policy.inherit") }] : []),
    { value: "allow" as const, label: t("ai.policy.allow") },
    { value: "deny" as const, label: t("ai.policy.deny") },
  ];
  // "Change without asking" (plan "KI direkt schreiben", W3): allowed or not, in the words of the other two columns.
  const writeOptions = (withInherit: boolean) => [
    ...(withInherit ? [{ value: "inherit" as const, label: t("ai.policy.inherit") }] : []),
    { value: "direct" as const, label: t("ai.policy.allow") },
    { value: "ask" as const, label: t("ai.policy.deny") },
  ];
  const vaultRule = ruleOf(rules, "");
  const webOn = Boolean(aiState?.web.enabled);
  const folderRules = rules.filter((r) => r.folder !== "");
  const free = unruledFolders(rules, folders);

  // The two questions of a rule as named columns (plan KI-Oberflächen K6): to a provider, onto the internet. The rules
  // travel with the vault, the internet switch is this device's: the column stays editable, and its head says when
  // the internet is off here.
  const controls = (folder: string, rule: FolderPolicyRule | undefined, withInherit: boolean) => (
    <>
      <span className="pv-rulegrid-cell" data-col={t("ai.policy.cloud")}>
      <Select<PolicyChoice>
        ariaLabel={`${t("ai.policy.cloud")} · ${folder || t("ai.policy.vaultDefault")}`}
        value={rule?.cloud ?? (withInherit ? "inherit" : "allow")}
        options={options(withInherit)}
        onChange={(choice) => void save((current) => withRuleValue(current, folder, "cloud", choice))}
      />
      </span>
      <span className="pv-rulegrid-cell" data-col={t("ai.policy.web")}>
      <Select<PolicyChoice>
        ariaLabel={`${t("ai.policy.web")} · ${folder || t("ai.policy.vaultDefault")}`}
        value={rule?.web ?? (withInherit ? "inherit" : "allow")}
        options={options(withInherit)}
        onChange={(choice) => void save((current) => withRuleValue(current, folder, "web", choice))}
      />
      </span>
      <span className="pv-rulegrid-cell" data-col={t("ai.policy.write")}>
      <Select<AiWriteRule | "inherit">
        ariaLabel={`${t("ai.policy.write")} · ${folder || t("ai.policy.vaultDefault")}`}
        value={rule?.write ?? (withInherit ? "inherit" : "ask")}
        options={writeOptions(withInherit)}
        onChange={(choice) => void save((current) => withWriteRule(current, folder, choice))}
      />
      </span>
    </>
  );

  return (
    <div className="pv-setpage" data-testid="settings-ai-vault">
      <AreaHead areaId="aiVault" />
      {/* The rules here hold once the AI is on (plan KI-Oberflächen K6): said where it is off on this device. */}
      {/* With the way there (mockup M5): the AI's switch stands on the page "AI" of this device. */}
      {aiState && !aiState.settings.enabled && (
        <SettingCard>
          <SettingCardNote>
            <span data-testid="settings-ai-vault-off">{t("ai.settings.vaultOff")}</span>
          </SettingCardNote>
          <SettingCardActions>
            <Button size="sm" variant="secondary" onClick={onOpenAiSettings} data-testid="settings-ai-vault-open-ai">
              {t("ai.error.openSetup")}
            </Button>
          </SettingCardActions>
        </SettingCard>
      )}
      <InternetCard />
      <SettingCard label={t("ai.policy.title")} info={t("ai.policy.desc")}>
        {problems.length > 0 && (
          <SettingCardNote>
            <Banner kind="warning" rounded>{t("ai.policy.problems", { lines: problems.join("; ") })}</Banner>
          </SettingCardNote>
        )}
        {/* The rules as named columns (mockup M5): one head, one row per folder, every answer under its column. */}
        <SettingCardBlock>
          <div ref={gridRef} className={narrowGrid ? "pv-rulegrid is-narrow" : "pv-rulegrid"} data-testid="ai-policy-grid">
            <div className="pv-rulegrid-table">
              <div className="pv-rulegrid-head" aria-hidden="true">
                <span>{t("ai.policy.columns")}</span>
                <RuleColumn label={t("ai.policy.cloud")} />
                <RuleColumn label={t("ai.policy.web")} note={webOn ? undefined : t("ai.policy.webOff")} />
                <RuleColumn label={t("ai.policy.write")} />
                <span />
              </div>
              <div className="pv-rulegrid-row" data-testid="ai-policy-row">
                <span className="pv-rulegrid-name">{t("ai.policy.vaultDefault")}</span>
                {controls("", vaultRule, false)}
                <span className="pv-rulegrid-edge" />
              </div>
              {folderRules.map((rule) => (
                <div key={rule.folder} className="pv-rulegrid-row" data-testid="ai-policy-row">
                  <span className="pv-rulegrid-name">{rule.folder}</span>
                  {controls(rule.folder, rule, true)}
                  <span className="pv-rulegrid-edge">
                    <IconButton label={t("ai.policy.removeRule")} size="sm" onClick={() => void save((current) => withoutRule(current, rule.folder))}>
                      <Trash2 size={ICON.ui} />
                    </IconButton>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </SettingCardBlock>
        {free.length > 0 && (
          <SettingRow label={t("ai.policy.addFolder")}>
            <div className="pv-ai-rowactions">
              <Select
                ariaLabel={t("ai.policy.folder")}
                value={adding}
                placeholder={t("ai.policy.folder")}
                options={free.map((f) => ({ value: f, label: f }))}
                onChange={setAdding}
              />
              <Button size="sm" variant="secondary" disabled={!adding} onClick={() => { void save((current) => withRuleValue(current, adding, "cloud", "deny")); setAdding(""); }}>
                {t("ai.policy.addRule")}
              </Button>
            </div>
          </SettingRow>
        )}
        <SettingCardNote>{t("ai.policy.localAllowed")}</SettingCardNote>
        <SettingCardNote>{t("ai.policy.writeNote")}</SettingCardNote>
        {workspaceSecurityStatus !== null && <SettingCardNote>{t("ai.policy.encrypted")}</SettingCardNote>}
      </SettingCard>
      <ExternalToolsCard />
      {/* Routines (plan KI-Harness P8): a skill at a time its user set; or a folder's log (P8-2). */}
      <RoutinesCard folders={folders} />
      <SkillsCard onOpenSkills={openSkills} onOpenMemory={openMemory} />
    </div>
  );
}

/** Below this width (px) the rule table stacks each folder's answers (Design_Language "Rules as named columns"). */
const NARROW_RULE_GRID = 544;

/** The head of one column of the rule table: the question it asks (Design_Language "Rules as named columns"). */
function RuleColumn({ label, note }: { label: string; note?: string }) {
  return (
    <span>
      {label}
      {note && <span className="pv-rulegrid-headnote">{note}</span>}
    </span>
  );
}
