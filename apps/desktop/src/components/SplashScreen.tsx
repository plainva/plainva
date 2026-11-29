import React, { Suspense, useEffect, useState } from "react";
import { useVault } from "../contexts/VaultContext";
import { FolderOpen, Cloud, Folder, Laptop, Plus, X, FilePlus2, Database, Download, SquareArrowOutUpRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { open } from "@tauri-apps/plugin-dialog";
import { exists } from "@tauri-apps/plugin-fs";
import { AreaBoundary, Checkbox, ICON, Switch } from "@plainva/ui";
import { ScrollEdge } from "@plainva/ui";
import { Button } from "@plainva/ui";
import { Modal } from "@plainva/ui";
import { forgetVaultEverywhere } from "../services/vaultForget";
import { planVaultScaffold, writeNewVault } from "@plainva/ui";
import { newVaultFolderPorts } from "../services/newVaultFolderDisk";
import { useVaultLabels } from "../services/vaultNames";
// The welcome stays in the start: it is the first picture of a first start.
import { FirstRunModal, type TourProgress } from "./onboarding/FirstRunModal";
import { toast } from "@plainva/ui";
import { PlainvaLogo } from "@plainva/ui";
import { WindowChromeStrip } from "./WindowControls";
import { TauriVaultAdapter } from "../adapters/TauriVaultAdapter";
import { findTourFolder, plannedTourFolder, tauriTourFolderProbe, tourParentFolder } from "../services/tourVault";
import type { VaultTemplateDefinition } from "../services/vaultTemplates";
import { deferredPart } from "../lib/deferredParts";
import { loadPart } from "@plainva/ui/partLoad";
import { errorText } from "@plainva/ui";

// What the start screen opens on demand loads then (performance plan L5): the cloud's connect assistant, the import
// wizard, and the catalogue of vault templates in every language — the catalogue right after the first
// picture, so the list is there when "Create" is pressed.
const OnlineVaultSetup = deferredPart(() => import("./OnlineVaultSetup").then((m) => m.OnlineVaultSetup));
const ImportWizardModal = deferredPart(() => import("./import/ImportWizardModal").then((m) => m.ImportWizardModal));
type VaultTemplates = typeof import("../services/vaultTemplates");
const loadVaultTemplates = (): Promise<VaultTemplates> => loadPart(() => import("../services/vaultTemplates"));
function useVaultTemplates(): VaultTemplates | null {
  const [templates, setTemplates] = useState<VaultTemplates | null>(null);
  useEffect(() => {
    let live = true;
    void loadVaultTemplates().then((module) => live && setTemplates(module), () => undefined);
    return () => { live = false; };
  }, []);
  return templates;
}

// Loaded only when a vault's index database failed: the start's entry file carries none of it.
const SplashRebuildIndex = deferredPart(() => import("./SplashRebuildIndex").then((m) => m.SplashRebuildIndex));

/** Brand mark geometry (not an icon role - the logo scales freely). */
const SPLASH_LOGO_SIZE = 76;

interface SplashScreenProps {
  /**
   * Whether the first-run welcome is showing.
   *
   * It lives here rather than beside the other dialogs in App: its three
   * actions ARE the splash's actions, and routing them through events would
   * make a first-run decision travel further than a click. Whether to show it
   * is still decided in App, together with the what's-new dialog.
   */
  showFirstRun?: boolean;
  /** "Later" — closes the welcome and leaves the ordinary splash. */
  onFirstRunDismiss?: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({ showFirstRun, onFirstRunDismiss }) => {
  const { selectVault, openVault, recentVaults, error, removeRecentVault, autoOpenLastVault, setAutoOpenLastVault, indexDatabaseFailure } = useVault();
  const { t, i18n } = useTranslation();
  // The catalogue of vault templates, loaded right after the first picture (performance plan L5).
  const vaultTemplates = useVaultTemplates();
  // Two-button model (2026-07-13): the ACTION (new/open) comes first, the
  // PLACE (local/online) is the second step — order: place -> template ->
  // connection. The chooser flags below form a tiny wizard, exactly one is on.
  const [showCreateWhere, setShowCreateWhere] = useState(false);
  /** Import entry point without an open vault (E9). */
  const [showImport, setShowImport] = useState(false);
  const [showOpenWhere, setShowOpenWhere] = useState(false);
  const [showCreateChooser, setShowCreateChooser] = useState(false);
  const [showOnlineChooser, setShowOnlineChooser] = useState(false);
  const [createTarget, setCreateTarget] = useState<"local" | "online">("local");
  const [onlineMode, setOnlineMode] = useState<"open" | "create">("open");
  const [pendingTemplate, setPendingTemplate] = useState<VaultTemplateDefinition | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  // Remove-recent dialog (E1 2026-07-09): list-only removal vs. forgetting all
  // per-vault app data; ZIP backups only via the explicit opt-in checkbox.
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [forgetZips, setForgetZips] = useState(false);
  const [forgetting, setForgetting] = useState(false);

  const getBasename = (path: string) => path.split(/[/\\]/).pop() || path;
  // What each known vault is called in Plainva — its own name where it was
  // given one (the settings' vault page), else its folder's.
  const vaultLabel = useVaultLabels(recentVaults);

  /**
   * Opens a known vault in its own window, straight from the chooser (stage D).
   *
   * The splash is the one surface where somebody is deciding WHICH vault to
   * work in, so it is where "and keep the one I already have" belongs. This
   * window stays on the splash; the new one comes up on the vault.
   */
  const openVaultInNewWindow = async (path: string) => {
    try {
      const { openFullWindow } = await loadPart(() => import("../services/windowManager"));
      await openFullWindow({ vaultPath: path });
    } catch (e) {
      toast.error(String(e));
    }
  };

  const handleRemoveOnlyList = async () => {
    if (!removeTarget) return;
    const path = removeTarget;
    setRemoveTarget(null);
    await removeRecentVault(path);
  };

  const handleForgetAppData = async () => {
    if (!removeTarget) return;
    const path = removeTarget;
    setForgetting(true);
    try {
      const result = await forgetVaultEverywhere(path, { deleteZipBackups: forgetZips }, removeRecentVault);
      if (result.kept) {
        toast.warning(t("splash.removeForgetKept", { name: vaultLabel(path) }));
      } else if (result.ok) {
        toast.info(t("splash.removeForgotten", { name: vaultLabel(path) }));
      } else {
        toast.warning(t("splash.removeForgetPartial", { name: vaultLabel(path), what: result.errors.join(", ") }));
      }
    } finally {
      setForgetting(false);
      setRemoveTarget(null);
    }
  };

  /**
   * Template chooser result — the second step of "new vault" (place ->
   * template -> destination): local scaffolds right away, online carries the
   * template into the provider/connect assistant.
   */
  const handlePickTemplate = (template: VaultTemplateDefinition | null) => {
    if (createTarget === "local") {
      void handleCreateVault(template);
      return;
    }
    setPendingTemplate(template);
    setShowCreateChooser(false);
    setOnlineMode("create");
    setShowOnlineChooser(true);
  };

  /**
   * "Create New Vault" chooser result: pick/create a folder in the OS dialog,
   * scaffold the template (or just the bundle-root index.md), then open. The
   * scaffolder only accepts a new, empty folder.
   */
  const handleCreateVault = async (template: VaultTemplateDefinition | null) => {
    const selected = await open({ directory: true, multiple: false, title: t("splash.selectNewVaultFolderTitle") });
    if (!selected || typeof selected !== "string") return;
    await createVaultAt(selected, template);
  };

  /**
   * Scaffolds `template` into the new, empty folder `selected` and opens it;
   * throws what went wrong. What a failed attempt wrote is taken back — its
   * files, then the folders it made, never anything else — so a retry gets
   * the same name and an empty folder again (second and third review of O8).
   * `makeFolder`: the folder is to be made here (the tour); a folder picked
   * in the dialog is the person's and stays.
   */
  /** What scaffolding `template` into `folder` writes — the check of a folder before it is the same rule. */
  const planFor = (folder: string, template: VaultTemplateDefinition | null) =>
    planVaultScaffold({ template, vaultName: getBasename(folder), subfoldersHeading: t("indexMd.subfoldersHeading") });

  const scaffoldAndOpen = async (selected: string, template: VaultTemplateDefinition | null, options: { makeFolder?: boolean } = {}) => {
    // A folder the tour is about to make does not exist yet; one that
    // exists must be unknown and hold nothing but what a failed attempt of
    // this very structure left — the scaffolder never writes into anybody's
    // notes (fourth review of O8).
    const { applyVaultTemplateSettings, isVaultFolderFreeFor, scaffoldVaultTemplate } = await loadVaultTemplates();
    if ((await exists(selected)) && !(await isVaultFolderFreeFor(selected, planFor(selected, template)))) throw new Error(t("splash.folderNotEmptyConfirm", { name: getBasename(selected) }));
    await writeNewVault(
      selected,
      newVaultFolderPorts,
      async (track) => {
        const adapter = track(new TauriVaultAdapter(selected));
        await adapter.initialize();
        await scaffoldVaultTemplate({ isNewVault: true,
          adapter,
          template,
          vaultName: getBasename(selected),
          subfoldersHeading: t("indexMd.subfoldersHeading"),
        });
        await applyVaultTemplateSettings(selected, template);
      },
      options,
    );
    await openVault(selected);
  };

  /** `scaffoldAndOpen` for the splash's own flows: an error shows on the splash. */
  const createVaultAt = async (selected: string, template: VaultTemplateDefinition | null) => {
    setCreating(true);
    setCreateError(null);
    try {
      await scaffoldAndOpen(selected, template);
    } catch (e) {
      console.error("Vault scaffolding failed:", e);
      setCreateError(errorText(e));
    } finally {
      setCreating(false);
    }
  };

  /**
   * The welcome's main action (O8, mockup M8): the tour vault in one click.
   *
   * Before the click nothing is looked at: the card names the place from the
   * path alone, because looking into "Documents" is what makes macOS ask for
   * access (review of O8, 2026-11-17). The click searches, writes and opens,
   * with the welcome open and saying so; a place that is refused — or any
   * write that fails — comes back as words with "Choose another place".
   */
  const [tourFolder, setTourFolder] = useState<string | null>(null);
  const [tourProgress, setTourProgress] = useState<TourProgress>({ kind: "idle" });
  useEffect(() => {
    if (!showFirstRun) return;
    let live = true;
    void loadVaultTemplates().then(({ getTourTemplate }) => plannedTourFolder(getTourTemplate(i18n.language).name))
      .then((path) => { if (live) setTourFolder(path); })
      .catch(() => { if (live) setTourFolder(null); });
    return () => { live = false; };
  }, [showFirstRun, i18n.language]);

  const makeTour = async (parent?: string) => {
    if (tourProgress.kind === "busy") return;
    setTourProgress({ kind: "busy" });
    const tour = (await loadVaultTemplates()).getTourTemplate(i18n.language);
    let place = parent ?? tourFolder ?? "";
    try {
      place = parent ?? (await tourParentFolder());
      const folder = await findTourFolder(tour.name, tauriTourFolderProbe(recentVaults, (path) => planFor(path, tour)), parent);
      if (!folder) throw new Error("no free name for the tour");
      await scaffoldAndOpen(folder, tour, { makeFolder: true });
      setTourProgress({ kind: "idle" });
      onFirstRunDismiss?.();
      // The card named the planned folder; where the name was taken the tour
      // went beside it — said once, with the folder it really is in.
      toast.info(t("firstRun.tourMade", { path: folder }));
    } catch (e) {
      // The raw text is for the diagnostics; the welcome says it in words.
      console.error("The tour could not be made:", e);
      setTourProgress({ kind: "failed", place });
    }
  };

  const makeTourElsewhere = async () => {
    const parent = await open({ directory: true, multiple: false, title: t("firstRun.tourElsewhereTitle") });
    if (!parent || typeof parent !== "string") return;
    await makeTour(parent);
  };

  /** A chooser card is a teaser, not an inventory. The tour ships nine folders
   * and seven databases; unbounded, its chips wrapped over four rows and the
   * card alone filled half the scroll area. Both lists are capped and the rest
   * is folded into one "+N" chip that names what it hides. */
  const CHIP_CAP = { folders: 4, bases: 3 };
  const capChips = (all: string[], max: number) => ({
    shown: all.slice(0, max),
    hidden: all.slice(max),
  });

  const templateCardStyle: React.CSSProperties = {
    display: "flex",
    flexDirection: "column",
    gap: "4px",
    padding: "12px 14px",
    textAlign: "left",
    borderRadius: "var(--radius-lg)",
    color: "var(--text-main)",
    cursor: "pointer",
    width: "100%",
  };

  return (
    <div style={{ position: "relative", display: "flex", height: "100vh", width: "100vw", background: "var(--bg-primary)", color: "var(--text-main)", overflow: "hidden", alignItems: "center", justifyContent: "center", padding: "24px" }}>
      {/* No regular title bar here — keep the frameless window movable/closable. */}
      <WindowChromeStrip />
      <div style={{ width: "100%", maxWidth: "440px" }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ display: "flex", justifyContent: "center", marginBottom: "22px" }}>
            <PlainvaLogo size={SPLASH_LOGO_SIZE} glow />
          </div>
          <h1 style={{ fontSize: "var(--text-display)", fontWeight: 800, letterSpacing: "-0.02em", margin: "0 0 8px" }}>{t("splash.title")}</h1>
          <p style={{ color: "var(--text-muted)", fontSize: "var(--text-lg)", margin: "0 0 28px" }}>{t("splash.subtitle")}</p>
        </div>

        {(error || createError) && (
          <div style={{ padding: "1rem", background: "var(--error-bg)", color: "var(--error-text)", border: "1px solid var(--error-border)", borderRadius: "var(--radius-md)", marginBottom: "1.5rem", wordBreak: "break-all", display: "flex", gap: "0.5rem" }}>
            <strong>{t("dialogs.errorTitle")}:</strong> {error || createError}
          </div>
        )}
        {indexDatabaseFailure && !createError && (
          <AreaBoundary area="splash:rebuildIndex" size="section">
            <Suspense fallback={null}>
              <SplashRebuildIndex />
            </Suspense>
          </AreaBoundary>
        )}

        {showOnlineChooser ? (
          // "Vault in the cloud" is the connect assistant (settings plan
          // 2026-10-29, E7): its provider tiles, its sign-in step, then the
          // cloud folder and the local one.
          <AreaBoundary area="splash:onlineSetup" size="section">
            <Suspense fallback={null}>
              <OnlineVaultSetup
                mode={onlineMode}
                template={pendingTemplate}
                onBack={() => {
                  setShowOnlineChooser(false);
                  if (onlineMode === "create") setShowCreateChooser(true);
                  else setShowOpenWhere(true);
                }}
              />
            </Suspense>
          </AreaBoundary>
        ) : showCreateWhere ? (
          <>
            {/* Step 1 of "new vault": WHERE should it live? (place -> template -> destination) */}
            <h2 style={{ fontSize: "var(--text-headline)", marginBottom: "0.5rem" }}>{t("splash.newVault")}</h2>
            <p style={{ color: "var(--text-muted)", marginBottom: "1rem", fontSize: "var(--text-md)" }}>{t("splash.newVaultWhere")}</p>

            <div style={{ border: "1px solid var(--border-color-light)", borderRadius: "var(--radius-lg)", padding: "8px", marginBottom: "14px", display: "flex", flexDirection: "column", gap: "8px" }}>
              <button
                onClick={() => { setShowCreateWhere(false); setCreateTarget("local"); setShowCreateChooser(true); }}
                className="pv-cardhover"
                style={{ ...templateCardStyle, flexDirection: "row", alignItems: "center", gap: "11px" }}
              >
                <Laptop size={ICON.head} color="var(--accent-color)" style={{ flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: "var(--text-md)" }}>{t("splash.locationLocal")}</div>
                  <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>{t("splash.locationLocalDesc")}</div>
                </div>
              </button>
              <button
                onClick={() => { setShowCreateWhere(false); setCreateTarget("online"); setShowCreateChooser(true); }}
                className="pv-cardhover"
                style={{ ...templateCardStyle, flexDirection: "row", alignItems: "center", gap: "11px" }}
              >
                <Cloud size={ICON.head} color="var(--accent-color)" style={{ flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: "var(--text-md)" }}>{t("splash.locationOnline")}</div>
                  <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>{t("splash.locationOnlineDesc")}</div>
                </div>
              </button>
            </div>

            <button onClick={() => setShowCreateWhere(false)} className="pv-btn pv-btn--secondary" style={{ width: "100%" }}>
              {t("splash.back")}
            </button>
          </>
        ) : showOpenWhere ? (
          <>
            {/* Step 1 of "open vault": local folder goes straight to the OS dialog. */}
            <h2 style={{ fontSize: "var(--text-headline)", marginBottom: "0.5rem" }}>{t("splash.openVault")}</h2>
            <p style={{ color: "var(--text-muted)", marginBottom: "1rem", fontSize: "var(--text-md)" }}>{t("splash.openVaultWhere")}</p>

            <div style={{ border: "1px solid var(--border-color-light)", borderRadius: "var(--radius-lg)", padding: "8px", marginBottom: "14px", display: "flex", flexDirection: "column", gap: "8px" }}>
              <button
                onClick={selectVault}
                className="pv-cardhover"
                style={{ ...templateCardStyle, flexDirection: "row", alignItems: "center", gap: "11px" }}
              >
                <Laptop size={ICON.head} color="var(--accent-color)" style={{ flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: "var(--text-md)" }}>{t("splash.openLocalFolder")}</div>
                  <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>{t("splash.openLocalFolderDesc")}</div>
                </div>
              </button>
              <button
                onClick={() => { setShowOpenWhere(false); setOnlineMode("open"); setPendingTemplate(null); setShowOnlineChooser(true); }}
                className="pv-cardhover"
                style={{ ...templateCardStyle, flexDirection: "row", alignItems: "center", gap: "11px" }}
              >
                <Cloud size={ICON.head} color="var(--accent-color)" style={{ flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: "var(--text-md)" }}>{t("splash.openOnlineExisting")}</div>
                  <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>{t("splash.openOnlineExistingDesc")}</div>
                </div>
              </button>
            </div>

            <button onClick={() => setShowOpenWhere(false)} className="pv-btn pv-btn--secondary" style={{ width: "100%" }}>
              {t("splash.back")}
            </button>
          </>
        ) : showCreateChooser ? (
          <>
            <h2 style={{ fontSize: "var(--text-headline)", marginBottom: "0.5rem" }}>{t("splash.createVault")}</h2>
            <p style={{ color: "var(--text-muted)", marginBottom: "1rem", fontSize: "var(--text-md)" }}>{t("splash.createVaultDesc")}</p>

            <div style={{ border: "1px solid var(--border-color-light)", borderRadius: "var(--radius-lg)", padding: "8px 8px 4px", marginBottom: "14px" }}>
            <ScrollEdge className="custom-scrollbar" style={{ display: "flex", flexDirection: "column", gap: "8px", maxHeight: "320px", paddingRight: "10px" }}>
              <button
                onClick={() => handlePickTemplate(null)}
                disabled={creating}
                className="pv-cardhover"
                style={{ ...templateCardStyle, flexDirection: "row", alignItems: "center", gap: "11px", opacity: creating ? 0.6 : 1 }}
              >
                <FilePlus2 size={ICON.head} color="var(--accent-color)" style={{ flexShrink: 0 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: "var(--text-md)" }}>{t("splash.emptyVault")}</div>
                  <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>{t("splash.emptyVaultDesc")}</div>
                </div>
              </button>

              {(vaultTemplates?.getVaultTemplates(i18n.language) ?? []).map((def) => (
                <button
                  key={def.id}
                  onClick={() => handlePickTemplate(def)}
                  disabled={creating}
                  className="pv-cardhover"
                  style={{ ...templateCardStyle, opacity: creating ? 0.6 : 1 }}
                >
                  <div style={{ fontWeight: 600, fontSize: "var(--text-md)", display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
                    {def.name}
                    {/* The tour is the one template that shows what the app can
                        do; an empty vault shows nothing, so the badge belongs
                        here (plan "Vorlagen-Überarbeitung + Plainva-Tour", E1). */}
                    {def.id === "plainva" && (
                      <span style={{ fontSize: "var(--text-xs)", fontWeight: 600, padding: "1px 7px", borderRadius: "var(--radius-pill)", background: "var(--accent-color)", color: "var(--accent-on)" }}>
                        {t("splash.recommended")}
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>{def.description}</div>
                  {(() => {
                    const folders = capChips(vaultTemplates!.templatePreviewFolders(def), CHIP_CAP.folders);
                    const bases = capChips(vaultTemplates!.templatePreviewBases(def), CHIP_CAP.bases);
                    return (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "4px" }}>
                        {folders.shown.map((folder) => (
                          <span key={folder} style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "var(--text-sm)", color: "var(--text-faint)", border: "1px solid var(--border-color-light)", borderRadius: "var(--radius-sm)", padding: "1px 6px" }}>
                            <Folder size={ICON.meta} />{folder}
                          </span>
                        ))}
                        {folders.hidden.length > 0 && (
                          <span data-tip={folders.hidden.join(", ")} style={{ display: "inline-flex", alignItems: "center", fontSize: "var(--text-sm)", color: "var(--text-faint)", border: "1px solid var(--border-color-light)", borderRadius: "var(--radius-sm)", padding: "1px 6px" }}>
                            +{folders.hidden.length}
                          </span>
                        )}
                        {bases.shown.map((db) => (
                          <span key={db} data-tip={t("splash.includesDatabases")} style={{ display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "var(--text-sm)", color: "var(--accent-color)", border: "1px solid var(--accent-color)", borderRadius: "var(--radius-sm)", padding: "1px 6px" }}>
                            <Database size={ICON.meta} />{db}
                          </span>
                        ))}
                        {bases.hidden.length > 0 && (
                          <span data-tip={bases.hidden.join(", ")} style={{ display: "inline-flex", alignItems: "center", fontSize: "var(--text-sm)", color: "var(--accent-color)", border: "1px solid var(--accent-color)", borderRadius: "var(--radius-sm)", padding: "1px 6px" }}>
                            +{bases.hidden.length}
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </button>
              ))}
            </ScrollEdge>
            </div>

            <button
              onClick={() => { setShowCreateChooser(false); setShowCreateWhere(true); }}
              disabled={creating}
              className="pv-btn pv-btn--secondary"
              style={{ width: "100%" }}
            >
              {t("splash.back")}
            </button>
          </>
        ) : (
          <>
            {recentVaults.length > 0 && (
              <div style={{ border: "1px solid var(--border-color-light)", borderRadius: "var(--radius-lg)", padding: "10px 10px 6px", marginBottom: "20px" }}>
                <div style={{ fontSize: "var(--text-xs)", textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--text-faint)", margin: "2px 4px 8px" }}>{t("splash.recentVaults")}</div>
                <ScrollEdge className="custom-scrollbar" style={{ display: "flex", flexDirection: "column", gap: "8px", maxHeight: "190px", paddingRight: "10px" }}>
                  {recentVaults.map((path) => (
                    // One card per vault; the remove X sits INSIDE the card as the
                    // shared ghost icon button (pv-iconbtn) instead of a
                    // detached box next to the scrollbar.
                    <div
                      key={path}
                      className="pv-cardhover"
                      style={{ display: "flex", alignItems: "center", borderRadius: "var(--radius-lg)" }}
                    >
                      <button
                        onClick={() => openVault(path)}
                        style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: "11px", padding: "12px 14px", textAlign: "left", border: "none", borderRadius: "var(--radius-lg) 0 0 var(--radius-lg)", background: "transparent", color: "var(--text-main)", cursor: "pointer" }}
                      >
                        <Folder size={ICON.head} color="var(--accent-color)" style={{ flexShrink: 0 }} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: "var(--text-md)" }}>{vaultLabel(path)}</div>
                          <div style={{ fontSize: "var(--text-sm)", color: "var(--text-faint)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{path}</div>
                        </div>
                      </button>
                      <button
                        className="pv-iconbtn pv-iconbtn--sm"
                        aria-label={t("window.openVaultWindow")}
                        data-tip={t("window.openVaultWindow")}
                        onClick={() => { void openVaultInNewWindow(path); }}
                      >
                        <SquareArrowOutUpRight size={ICON.ui} />
                      </button>
                      <button
                        className="pv-iconbtn pv-iconbtn--sm"
                        aria-label={t("splash.removeFromList")}
                        data-tip={t("splash.removeFromListHint")}
                        onClick={() => { setForgetZips(false); setRemoveTarget(path); }}
                        style={{ marginRight: "8px" }}
                      >
                        <X size={ICON.ui} />
                      </button>
                    </div>
                  ))}
                </ScrollEdge>
              </div>
            )}

            <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
              {/* Two buttons (2026-07-13): action first, the local/online place
                  is the follow-up screen. "Open" keeps the primary slot the old
                  open-folder button had (E2). */}
              <button
                onClick={() => setShowOpenWhere(true)}
                className="pv-btn pv-btn--primary"
                style={{ width: "100%", height: 46, gap: 9 }}
              >
                <FolderOpen size={ICON.head} />{t("splash.openVault")}
              </button>

              <button
                onClick={() => { setCreateError(null); setShowCreateWhere(true); }}
                className="pv-btn pv-btn--tonal"
                style={{ width: "100%", height: 46, gap: 9 }}
              >
                <Plus size={ICON.ui} />{t("splash.newVault")}
              </button>

              {/* E9: for someone switching apps the import IS the first action.
                  Until now it lived in the palette and the tree context menu —
                  both of which need a vault that does not exist yet. */}
              <button
                onClick={() => setShowImport(true)}
                className="pv-btn pv-btn--ghost"
                style={{ width: "100%", height: 46, gap: 9 }}
                data-testid="splash-import"
              >
                <Download size={ICON.ui} />{t("splash.importVault")}
              </button>
            </div>

            <div style={{ marginTop: "16px", color: "var(--text-muted)" }}>
              {/* The same setting as in Startup & behavior, so the same control:
                  a switch, with its words beside it (finding 2026-10-30). */}
              <label className="pv-checkrow" data-testid="splash-auto-open">
                <Switch checked={autoOpenLastVault} onChange={setAutoOpenLastVault} label={t("splash.autoOpenLastVault")} />
                <span>{t("splash.autoOpenLastVault")}</span>
              </label>
            </div>
          </>
        )}
      </div>

      {/* No vault is open here, so the wizard starts on its "new vault" target. */}
      {showImport && <AreaBoundary area="dialog:import" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowImport(false) }}><Suspense fallback={null}><ImportWizardModal targetVaultPath="" onClose={() => setShowImport(false)} /></Suspense></AreaBoundary>}

      {/* Each action dismisses the welcome first, so the chosen flow is the
          only thing on screen afterwards. "Open a folder" and "new empty
          vault" go straight to the folder dialog: the welcome already said
          where (this computer); the cloud stays on the splash behind it. */}
      {showFirstRun && (
        <FirstRunModal
          onClose={() => onFirstRunDismiss?.()}
          onTour={() => { void makeTour(); }}
          onTourElsewhere={() => { void makeTourElsewhere(); }}
          onOpenFolder={() => { onFirstRunDismiss?.(); void selectVault(); }}
          onNewEmpty={() => { onFirstRunDismiss?.(); void handleCreateVault(null); }}
          onImport={() => { onFirstRunDismiss?.(); setShowImport(true); }}
          tourFolder={tourFolder}
          tour={tourProgress}
        />
      )}

      {removeTarget !== null && (
        <Modal
          title={t("splash.removeDialogTitle")}
          onClose={() => { if (!forgetting) setRemoveTarget(null); }}
          size="md"
          footer={
            <>
              <Button onClick={() => setRemoveTarget(null)} disabled={forgetting}>
                {t("common.cancel")}
              </Button>
              <Button onClick={() => { void handleRemoveOnlyList(); }} disabled={forgetting} data-testid="splash-remove-list-only">
                {t("splash.removeOnlyList")}
              </Button>
              <Button variant="danger" onClick={() => { void handleForgetAppData(); }} disabled={forgetting} data-testid="splash-remove-forget">
                {t("splash.removeForget")}
              </Button>
            </>
          }
        >
          <p style={{ margin: "0 0 12px", lineHeight: 1.5 }}>
            {t("splash.removeDialogBody", { name: vaultLabel(removeTarget) })}
          </p>
          <Checkbox checked={forgetZips} onChange={(e) => setForgetZips(e.target.checked)} disabled={forgetting}>
            {t("splash.removeForgetZips")}
          </Checkbox>
        </Modal>
      )}
    </div>
  );
};
