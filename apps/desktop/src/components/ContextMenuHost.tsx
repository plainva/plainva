import { useTranslation } from "react-i18next";
import { Scissors, Copy, ClipboardPaste, Download, FilePlus2, Sparkles, TextSelect, ExternalLink, Link2 } from "lucide-react";
import { ICON, MenuItem, MenuSeparator, MenuSurface } from "@plainva/ui";
import { useImageExplainer } from "@plainva/ui";
import { useContextMenu, closeContextMenu, type ImageContextTarget } from "../services/contextMenuStore";
import { copyFromEditable, copyOnClipboard, editableIsEditor, insertIntoEditable, deleteEditableSelection, selectAllInEditable, type ClipboardText, type EditableTarget } from "@plainva/ui";
import { toast } from "@plainva/ui";
import { loadPart } from "@plainva/ui/partLoad";
import { errorText } from "@plainva/ui";
import { readClipboardFormats, readClipboardTextForMenu } from "../services/clipboardRead";

/**
 * The app's own right-click menu (webview hardening, 2026-07-07). The native
 * WebView menu is suppressed; instead this offers Cut/Copy/Paste over an
 * editable field (input/textarea/CodeMirror) or just Copy over a plain text
 * selection. Mounted once at the app root next to DialogHost/ToastHost.
 */
export function ContextMenuHost() {
  const { t } = useTranslation();
  const state = useContextMenu();
  // The AI's door at a picture (plan KI-Harness P4-5): null while the AI is off.
  const explain = useImageExplainer();
  if (!state) return null;
  const { selection, editable, image, lineLink } = state;
  const hasSelection = selection.length > 0;
  const place = image?.place;

  // Over an editor the editor copies itself (issue #209): the Markdown comes back on a paste in Plainva, and never the
  // text the menu shows instead (follow-up 2, FP1). A note's editor gives the menu its way in as it is made, so this
  // runs inside the click (`provideEditorMenu`). Anything else writes the selected text at once, inside the click.
  const editorCopies = (target: EditableTarget | null | undefined = editable): boolean => !!target && editableIsEditor(target);
  const onCopy = () => {
    // A note read only copies through its editor too (review 3, F3): the keyboard's copy there is the editor's.
    const source = editable ?? state.copyFrom;
    if (source && editorCopies(source)) {
      copyFromEditable(source, false)
        .then((done) => (done ? undefined : writeClipboard(selection)))
        .catch(() => toast.error(t("contextMenu.copyFailed")));
      return;
    }
    writeClipboard(selection).catch(() => toast.error(t("contextMenu.copyFailed")));
  };
  const onCopyImage = () => {
    if (!image) return;
    copyImageToClipboard(image).catch(() => toast.error(t("contextMenu.copyImageFailed", { defaultValue: "Bild konnte nicht kopiert werden" })));
  };
  const onSaveImageAs = () => {
    if (!image) return;
    void saveImageToDisk(image).catch((e) => toast.error(errorText(e)));
  };
  const onCut = () => {
    if (!editable) return;
    // Delete only after the copy succeeds, so a clipboard failure never loses text.
    // An editor cuts itself (it deletes only once its copy went out).
    if (editorCopies(editable)) {
      copyFromEditable(editable, true)
        // An editor that left the page meanwhile (another note opened) keeps its text: only the copy goes out.
        .then((done) => (done ? undefined : writeClipboard(selection).then(() => (editable.el.isConnected ? deleteEditableSelection(editable) : undefined))))
        .catch(() => toast.error(t("contextMenu.copyFailed")));
      return;
    }
    // A field (or an editor) that left the page while the clipboard waited keeps its text: the delete would land in
    // whatever holds the focus now.
    writeClipboard(selection)
      .then(() => (editable.el.isConnected ? deleteEditableSelection(editable) : undefined))
      .catch(() => toast.error(t("contextMenu.copyFailed")));
  };
  const onPaste = () => {
    if (!editable) return;
    // An editor reads the clipboard's HTML too, and pastes with the decision of a paste from the keyboard: a copy
    // out of Plainva as its Markdown (issue #209). Every other field takes the text.
    const read: Promise<string | ClipboardText> = editableIsEditor(editable) ? readClipboardFormats() : readClipboardTextForMenu();
    read
      // The read can take until its deadline: a field that left the page by then (another
      // note opened) gets nothing, or the insert would land in whatever has the focus now.
      // A field that took nothing is said, as a refused read is.
      // A copy out of Plainva of an empty line has no text and still pastes (as its Markdown, review 3 of #209).
      .then((data) => ((typeof data === "string" ? data : data.plain || copyOnClipboard(data)) && editable.el.isConnected ? insertIntoEditable(editable, data) : undefined))
      .catch(() => toast.error(t("contextMenu.pasteFailed")));
  };

  return (
    <MenuSurface
      open
      onClose={closeContextMenu}
      at={{ x: state.x, y: state.y }}
      minWidth={160}
      ariaLabel={t("contextMenu.label")}
      // Over text that cannot be edited the menu is one entry, Copy, and the
      // selection is what it is about. WebKit clears such a selection when the
      // focus moves to a button: the menu leaves the focus where it is.
      autoFocus={!!image || !!editable}
    >
      {image ? (
        <>
          {image.open && <MenuItem icon={<ExternalLink size={ICON.ui} />} onSelect={image.open}>{t("contextMenu.openImage")}</MenuItem>}
          <MenuItem icon={<Copy size={ICON.ui} />} onSelect={onCopyImage}>
            {t("contextMenu.copyImage", { defaultValue: "Bild kopieren" })}
          </MenuItem>
          <MenuItem icon={<Download size={ICON.ui} />} onSelect={onSaveImageAs}>
            {t("contextMenu.saveImageAs", { defaultValue: "Bild speichern unter…" })}
          </MenuItem>
          {explain && place && (
            <MenuItem icon={<Sparkles size={ICON.ui} />} data-testid="image-explain-menu" onSelect={() => void explain(place)}>
              {t("ai.image.action")}
            </MenuItem>
          )}
          {explain && place && (
            <MenuItem icon={<FilePlus2 size={ICON.ui} />} data-testid="image-note-menu" onSelect={() => void explain(place, "note")}>
              {t("ai.image.noteAction")}
            </MenuItem>
          )}
        </>
      ) : editable ? (
        <>
          <MenuItem icon={<Scissors size={ICON.ui} />} onSelect={onCut} disabled={!hasSelection}>
            {t("contextMenu.cut")}
          </MenuItem>
          <MenuItem icon={<Copy size={ICON.ui} />} onSelect={onCopy} disabled={!hasSelection}>
            {t("contextMenu.copy")}
          </MenuItem>
          <MenuItem icon={<ClipboardPaste size={ICON.ui} />} onSelect={onPaste}>
            {t("contextMenu.paste")}
          </MenuItem>
          {/* The app's own "select all" (Build-91 feedback, P5): the phone
              offers it in the block menu, the desktop here. */}
          <MenuItem icon={<TextSelect size={ICON.ui} />} onSelect={() => selectAllInEditable(editable)}>
            {t("shortcuts.selectAll")}
          </MenuItem>
          {lineLink && (
            <>
              <MenuSeparator />
              <MenuItem icon={<Link2 size={ICON.ui} />} data-testid="context-copy-link" onSelect={() => lineLink.copy("url")}>
                {t("noteLink.copy")}
              </MenuItem>
              <MenuItem icon={<Link2 size={ICON.ui} />} data-testid="context-copy-block-link" onSelect={() => lineLink.copy("wiki")}>
                {t("noteLink.copyBlock")}
              </MenuItem>
            </>
          )}
        </>
      ) : (
        <MenuItem icon={<Copy size={ICON.ui} />} onSelect={onCopy}>
          {t("contextMenu.copy")}
        </MenuItem>
      )}
    </MenuSurface>
  );
}

async function writeClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // Fallback for webviews that reject the async clipboard API; copies the live selection.
  if (!document.execCommand("copy")) throw new Error("copy failed");
}

async function copyImageToClipboard(image: ImageContextTarget): Promise<void> {
  const bytes = await image.loadBytes();
  let blob = new Blob([new Uint8Array(bytes)], { type: image.mime });
  // ClipboardItem reliably accepts PNG across WebViews; re-encode other formats.
  if (image.mime !== "image/png") blob = await reencodeToPng(blob);
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

async function reencodeToPng(blob: Blob): Promise<Blob> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("image decode failed"));
      el.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.drawImage(img, 0, 0);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("png encode failed"))), "image/png"),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function saveImageToDisk(image: ImageContextTarget): Promise<void> {
  const { save } = await loadPart(() => import("@tauri-apps/plugin-dialog"));
  const ext = (image.filename.split(".").pop() || "png").toLowerCase();
  const target = await save({ defaultPath: image.filename, filters: [{ name: "Image", extensions: [ext] }] });
  if (!target) return;
  const { writeFile } = await loadPart(() => import("@tauri-apps/plugin-fs"));
  await writeFile(target, await image.loadBytes());
}
