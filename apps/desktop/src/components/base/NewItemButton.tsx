import { trimChars } from "@plainva/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { errorText, ICON, useFixedPopover, useOutsidePress, Modal, Button, useDiscardGuard, folderListFailureText } from "@plainva/ui";
import { Plus, ChevronDown, ChevronRight, Check, Star, Database, FolderCog, FilePlus2, FolderOpen } from "lucide-react";
import { useVault } from "../../contexts/VaultContext";
import { groupTemplatesForBase, templateMatchesBase, type ScopedTemplateItem } from "../../services/newItemFlow";
import { listVaultFolders } from "../../services/vaultFolders";
import { SyncFolderPickerModal } from "../SyncFolderPickerModal";

type TFn = (key: string, opts?: any) => string;

/**
 * Header "Neu" split button of the BaseViewer (plan Base-Neu P3/P5, Notion
 * model): the main button creates a new item with the base's default template;
 * the chevron opens a dropdown with the vault templates ("use once" per row,
 * star = set as the base's default), "create template" and the storage-folder
 * setting. Since plan Vorlagen-Datenbank-Zuordnung (P2/D3) the list is grouped
 * by assignment: templates assigned to THIS base (plus its default template)
 * show by default, everything else sits behind "show all templates", and each
 * row carries a quick-assign toggle. All persistence goes through the host's
 * callbacks.
 *
 * The dropdown is a popover, not a menu: its list arrives after it has opened
 * and grows again behind "show all templates", so it has to be placed anew as
 * it changes (`useFixedPopover` does that, a menu is placed once), and its rows
 * carry switches that keep it open. How it is left is therefore its own: a
 * press beside it, heard wherever it lands, and Escape while the keyboard is in
 * it — which is where opening it puts the keyboard. Until 2026-10-11 an element
 * laid over the page caught the press, on a layer below the floating windows,
 * and there was no Escape.
 */
export function NewItemButton({
  t,
  disabled,
  busy,
  basePath,
  currentFolder,
  defaultTemplate,
  loadTemplates,
  onCreate,
  onSetDefaultTemplate,
  onToggleAssign,
  onCreateTemplate,
  onChangeFolder,
  onOpenTemplatesFolder,
}: {
  t: TFn;
  disabled?: boolean;
  busy?: boolean;
  /** Vault-relative path of the `.base` this menu belongs to (grouping anchor). */
  basePath: string;
  /** Resolved storage folder (shown in the menu), or null when not decided yet. */
  currentFolder: string | null;
  /** Vault-relative path of the base's default template, or null. */
  defaultTemplate: string | null;
  loadTemplates: () => Promise<{ folder: string; items: ScopedTemplateItem[] }>;
  onCreate: (templatePath: string | null) => void;
  onSetDefaultTemplate: (path: string | null) => void;
  /** Quick-assign toggle (plan D3): writes/removes the templateFor link for THIS base. */
  onToggleAssign?: (templatePath: string, assign: boolean) => void | Promise<void>;
  onCreateTemplate: () => void;
  onChangeFolder: () => void;
  /** Reveal the template folder in the file tree (manage: edit/rename/delete there). */
  onOpenTemplatesFolder?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const splitRef = useRef<HTMLDivElement>(null);
  const popRef = useFixedPopover(open, splitRef, { minWidth: 240 });
  // What opens the popover; a press on it is its own, not one beside the popover.
  const chevronRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useOutsidePress(open, close, popRef, chevronRef);
  // The keyboard goes where the popover is, once it has been placed (before
  // that it is hidden and takes no focus). Escape then is the popover's, also
  // while a floating window beside it would take the key otherwise. The PANEL
  // takes it, as a dialog's does, not its first row: a row would open lit and
  // show its tip unasked.
  useEffect(() => {
    if (open) popRef.current?.focus({ preventScroll: true });
  }, [open, popRef]);
  // …and it comes back to the panel when what held it has left the page — a
  // row that changed its group, the "show all" line once it has been used —
  // and it would stand nowhere: Escape would no longer be the popover's.
  useEffect(() => {
    if (open && document.activeElement === document.body) popRef.current?.focus({ preventScroll: true });
  });
  const [templates, setTemplates] = useState<ScopedTemplateItem[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [templateFolder, setTemplateFolder] = useState<string>("");
  // "Show all templates" expander; collapses again whenever the menu closes.
  const [showAll, setShowAll] = useState(false);
  // Bumped after a quick-assign write so the open menu re-reads the scopes.
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    if (!open) {
      setShowAll(false);
      return;
    }
    let alive = true;
    loadTemplates()
      .then(({ folder, items }) => {
        if (!alive) return;
        setTemplateFolder(folder);
        setTemplates(items);
        setLoadError(null);
      })
      // S18: this read "no templates in <folder>" when the folder could not be
      // read at all — an invitation to write templates that already exist.
      .catch((err) => { if (alive) { setTemplates([]); setLoadError(errorText(err)); } });
    return () => { alive = false; };
  }, [open, loadTemplates, reloadTick]);

  // One row per template choice (null = without template). The check marks the
  // base's current default; the star sets/clears it without creating anything;
  // the database toggle assigns/unassigns the template to THIS base (plan D3 —
  // it writes plainva.templateFor in the template file, then the open menu
  // re-reads so the row moves between the groups).
  const templateRow = (tpl: ScopedTemplateItem | null, title: string) => {
    const path = tpl?.path ?? null;
    const isDefault = defaultTemplate === path;
    const isAssigned = tpl ? templateMatchesBase(tpl.templateFor, basePath) : false;
    const assignLabel = isAssigned
      ? t("database.unassignTemplate", { defaultValue: "Zuordnung zu dieser Datenbank entfernen" })
      : t("database.assignTemplate", { defaultValue: "Dieser Datenbank zuordnen" });
    return (
      <div key={path ?? "__none__"} style={{ display: "flex", alignItems: "center" }}>
        <button type="button" className="pv-menu-item" style={{ flex: 1, minWidth: 0 }}
          onClick={() => { setOpen(false); onCreate(path); }}
          data-tip={t("database.createWithTemplate", { title, defaultValue: "Neues Element mit „{{title}}“ anlegen" })}
        >
          <span style={{ width: 14, display: "inline-flex", flexShrink: 0 }}>{isDefault && <Check size={ICON.ui} aria-hidden="true" />}</span>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</span>
        </button>
        {tpl && onToggleAssign && (
          <button
            type="button"
            className="pv-iconbtn"
            aria-label={assignLabel}
            data-tip={assignLabel}
            aria-pressed={isAssigned}
            style={{ flexShrink: 0, color: isAssigned ? "var(--accent-color)" : "var(--text-muted)" }}
            onClick={() => {
              void (async () => {
                await onToggleAssign(tpl.path, !isAssigned);
                setReloadTick((n) => n + 1);
              })();
            }}
          >
            <Database size={ICON.ui} fill={isAssigned ? "currentColor" : "none"} />
          </button>
        )}
        <button
          type="button"
          className="pv-iconbtn"
          aria-label={isDefault
            ? t("database.isDefaultTemplate", { defaultValue: "Standard-Vorlage" })
            : t("database.setDefaultTemplate", { defaultValue: "Als Standard setzen" })}
          data-tip={isDefault
            ? t("database.isDefaultTemplate", { defaultValue: "Standard-Vorlage" })
            : t("database.setDefaultTemplate", { defaultValue: "Als Standard setzen" })}
          style={{ flexShrink: 0, color: isDefault ? "var(--accent-color)" : "var(--text-muted)" }}
          onClick={() => onSetDefaultTemplate(path)}
        >
          <Star size={ICON.ui} fill={isDefault ? "currentColor" : "none"} />
        </button>
      </div>
    );
  };

  // Menu model (decisions E2 + D1): assigned templates plus the base's default
  // template show by default; everything else sits behind "show all".
  const groups = groupTemplatesForBase(templates, basePath, defaultTemplate);

  return (
    <div ref={splitRef} className="pv-splitbtn" style={{ position: "relative" }}>
      <button
        type="button"
        className="pv-btn pv-btn--primary pv-btn--sm"
        data-testid="base-new-entry"
        onClick={() => onCreate(defaultTemplate)}
        disabled={disabled || busy}
        aria-label={t("database.newItem", { defaultValue: "Eintrag" })}
        data-tip={t("database.newItemTip", { defaultValue: "Neues Element anlegen" })}
      >
        <Plus size={ICON.ui} /><span className="base-toolbar-label">{t("database.newItem", { defaultValue: "Eintrag" })}</span>
      </button>
      <button
        ref={chevronRef}
        type="button"
        className="pv-btn pv-btn--primary pv-btn--sm"
        onClick={() => setOpen((s) => !s)}
        disabled={disabled}
        aria-label={t("database.newItemMenu", { defaultValue: "Vorlagen und Ablage-Ordner" })}
        data-tip={t("database.newItemMenu", { defaultValue: "Vorlagen und Ablage-Ordner" })}
        aria-expanded={open}
      >
        <ChevronDown size={ICON.ui} />
      </button>
      {open && (
        <>
          <div
            ref={popRef}
            tabIndex={-1}
            className="pv-popover pv-popover--fixed"
            style={{ padding: "0.25rem", maxWidth: 320 }}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              // Used here: it closes the popover and nothing behind it, and
              // the keyboard goes back to what opened it.
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
              chevronRef.current?.focus();
            }}
          >
            <div className="pv-popover-label">
              {t("database.templatesSection", { defaultValue: "Vorlagen" })}
            </div>
            {templateRow(null, t("database.noTemplate", { defaultValue: "Ohne Vorlage" }))}
            {groups.forBase.map((tpl) => templateRow(tpl, tpl.title))}
            {templates.length > 0 && groups.forBase.length === 0 && (
              <div style={{ padding: "0.3rem 0.5rem", fontSize: "var(--text-ui)", color: "var(--text-faint)" }}>
                {t("database.noAssignedTemplates", { defaultValue: "Noch keine Vorlage dieser Datenbank zugeordnet" })}
              </div>
            )}
            {loadError && (
              <div data-testid="templates-error" style={{ padding: "0.3rem 0.5rem", fontSize: "var(--text-ui)", color: "var(--error-text)" }}>
                {t("common.loadFailed", { message: loadError })}
              </div>
            )}
            {!loadError && templates.length === 0 && (
              <div style={{ padding: "0.3rem 0.5rem", fontSize: "var(--text-ui)", color: "var(--text-faint)" }}>
                {t("database.noTemplatesFound", { folder: templateFolder, defaultValue: "Keine Vorlagen in „{{folder}}“" })}
              </div>
            )}
            {groups.others.length > 0 && !showAll && (
              <button type="button" className="pv-menu-item" aria-expanded={false} onClick={() => setShowAll(true)}>
                <ChevronRight size={ICON.ui} style={{ flexShrink: 0 }} />
                {t("database.showAllTemplates", { n: groups.others.length, defaultValue: "Alle Vorlagen anzeigen ({{n}})" })}
              </button>
            )}
            {groups.others.length > 0 && showAll && (
              <>
                <div className="pv-popover-label">
                  {t("database.allTemplatesSection", { defaultValue: "Weitere Vorlagen" })}
                </div>
                {groups.others.map((tpl) => templateRow(tpl, tpl.title))}
              </>
            )}
            <div className="pv-menu-sep" role="separator" />
            <button type="button" className="pv-menu-item" onClick={() => { setOpen(false); onCreateTemplate(); }}>
              <FilePlus2 size={ICON.ui} style={{ flexShrink: 0 }} />
              {t("database.createTemplate", { defaultValue: "Neue Vorlage erstellen" })}
            </button>
            {onOpenTemplatesFolder && (
              <button type="button" className="pv-menu-item"
                onClick={() => { setOpen(false); onOpenTemplatesFolder(); }}
                data-tip={t("database.openTemplatesFolder", { defaultValue: "Vorlagen-Ordner im Dateibaum öffnen (bearbeiten, umbenennen, löschen)" })}
              >
                <FolderOpen size={ICON.ui} style={{ flexShrink: 0 }} />
                {t("database.openTemplatesFolder", { defaultValue: "Vorlagen-Ordner im Dateibaum öffnen (bearbeiten, umbenennen, löschen)" })}
              </button>
            )}
            <div className="pv-menu-sep" role="separator" />
            <button type="button" className="pv-menu-item" style={{ flexDirection: "column", alignItems: "flex-start", gap: 2 }} onClick={() => { setOpen(false); onChangeFolder(); }}>
              <span style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <FolderCog size={ICON.ui} style={{ flexShrink: 0 }} />
                {t("database.changeNewItemFolder", { defaultValue: "Ablage-Ordner ändern…" })}
              </span>
              <span style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)", paddingLeft: 22, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>
                {t("database.currentStorageFolder", {
                  folder: currentFolder ?? t("database.storageFolderUnset", { defaultValue: "nicht festgelegt" }),
                  defaultValue: "Aktuell: {{folder}}",
                })}
              </span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Storage-folder dialog of the new-item flow (plan Base-Neu P4). Two modes:
 * "setup" (no folder source yet — free entry with vault-folder suggestions;
 * the folder is created and, unless the base is tag-sourced, added as a
 * source) and "choice" (several folder sources — pick one). The choice is
 * persisted in the .base (`newItemFolder`) and can be changed anytime.
 */
export function NewItemFolderDialog({
  t,
  mode,
  folderSources,
  current,
  hasTagSources,
  onConfirm,
  onCancel,
}: {
  t: TFn;
  mode: "setup" | "choice";
  folderSources: string[];
  current: string | null;
  hasTagSources: boolean;
  onConfirm: (folder: string) => void;
  onCancel: () => void;
}) {
  const { vaultAdapter, vaultPath } = useVault();
  const [value, setValue] = useState<string>(current ?? folderSources[0] ?? "");
  // A folder typed in place of the one offered is asked about (finding 2026-10-22).
  const [offered] = useState(value);
  const cancel = useDiscardGuard(value !== offered, onCancel);
  const [pickerOpen, setPickerOpen] = useState(false);

  const clean = trimChars(value, "/").trim();

  return (
    <Modal
      onClose={cancel}
      title={t("database.newItemFolderTitle", { defaultValue: "Ablage-Ordner für neue Elemente" })}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={cancel}>{t("common.cancel", { defaultValue: "Abbrechen" })}</Button>
          <Button variant="primary" disabled={!clean} onClick={() => { if (clean) onConfirm(clean); }}>
            {t("database.chooseFolder", { defaultValue: "Festlegen" })}
          </Button>
        </>
      }
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
        <div className="pv-modal-hint">
          {mode === "setup"
            ? hasTagSources
              ? t("database.newItemFolderSetupTagHint", { defaultValue: "Neue Elemente erhalten automatisch die Tag-Quelle dieser Datenbank. Lege fest, in welchem Ordner sie gespeichert werden." })
              : t("database.newItemFolderSetupHint", { defaultValue: "Diese Datenbank hat noch keinen Ordner als Quelle. Lege fest, wo neue Elemente gespeichert werden – der Ordner wird angelegt und als Quelle eingetragen." })
            : t("database.newItemFolderChoiceHint", { defaultValue: "Diese Datenbank hat mehrere Ordner-Quellen. Wähle, wo neue Elemente gespeichert werden. Die Wahl wird in der Datenbank gespeichert und ist jederzeit änderbar." })}
        </div>
        {mode === "choice" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
            {folderSources.map((f) => (
              <label key={f} className="pv-modal-check" style={{ cursor: "pointer" }}>
                <input
                  type="radio"
                  name="pv-newitem-folder"
                  checked={value === f}
                  onChange={() => setValue(f)}
                />
                <span style={{ overflowWrap: "anywhere" }}>{f}</span>
              </label>
            ))}
          </div>
        ) : (
          <div className="pv-modal-row" style={{ gap: "6px" }}>
            <input
              autoFocus
              className="pv-field"
              style={{ flex: 1, boxSizing: "border-box" }}
              placeholder={t("database.newItemFolderPlaceholder", { defaultValue: "Ordner (z. B. Projekte/Aktiv)" })}
              value={value}
              aria-label={t("database.newItemFolderTitle", { defaultValue: "Ablage-Ordner für neue Elemente" })}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && clean) onConfirm(clean); }}
            />
            {/* Browsable picker over the live file system (2026-07-17): also
                lists folders the index does not know yet (empty ones). */}
            {vaultAdapter && (
              <Button variant="secondary" onClick={() => setPickerOpen(true)}>
                {t("settings.browseFolders", { defaultValue: "Ordner auswählen…" })}
              </Button>
            )}
          </div>
        )}
        {pickerOpen && vaultAdapter && (
          <SyncFolderPickerModal
            listErrorText={folderListFailureText}
            listFolders={(p) => listVaultFolders(vaultAdapter, p)}
            sourceKey={vaultPath ?? ""}
            rootLabel="/"
            createFolder={async (p) => { await vaultAdapter.createDir(p); }}
            onSelect={(path) => { setPickerOpen(false); if (path) setValue(path); }}
            onCancel={() => setPickerOpen(false)}
          />
        )}
      </div>
    </Modal>
  );
}
