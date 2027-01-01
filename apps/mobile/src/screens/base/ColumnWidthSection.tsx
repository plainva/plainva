import { useTranslation } from "react-i18next";
import { SheetGrip } from "../../components/SheetGrip";
import { Chip, COLUMN_WIDTH_STEPS, columnWidthChoice, columnWidthPickChanges, type ColumnWidthStep } from "@plainva/ui";

const STEP_LABEL: Record<ColumnWidthStep, string> = {
  narrow: "properties.widthNarrow",
  medium: "properties.widthMedium",
  wide: "properties.widthWide",
};

/**
 * "Width in this view" (maintainer 2026-12-29, after the mockup
 * Spaltenbreite_Telefon_setzen_2026-12-29): the phone's way to set the width
 * the desktop sets by pulling a column's edge. A step writes its width into
 * the view, "automatic" removes it, and a width that is none of the steps
 * (pulled on the desktop, or written into the file) shows as its own marked
 * chip until a step replaces it. A pick that changes nothing writes nothing.
 * Shown in the property's sheet and, for the name column, in a sheet of its own.
 */
export function ColumnWidthSection({
  column,
  widths,
  onPick,
}: {
  column: string;
  /** The widths the active view keeps (`view.widths`). */
  widths: unknown;
  /** Writes the width (`null` removes it); only called when the pick changes the file. */
  onPick: (width: number | null) => void;
}) {
  const { t } = useTranslation();
  const choice = columnWidthChoice(widths, column);
  const pick = (width: number | null) => {
    if (columnWidthPickChanges(widths, column, width)) onPick(width);
  };
  return (
    <>
      <p className="m-sectionlabel m-sectionlabel--inset">{t("properties.widthTitle")}</p>
      <div className="m-turninto" data-testid="column-width-steps">
        <Chip selected={choice.kind === "auto"} onClick={() => pick(null)}>
          {t("properties.widthAuto")}
        </Chip>
        {COLUMN_WIDTH_STEPS.map((s) => (
          <Chip key={s.step} selected={choice.kind === "step" && choice.step === s.step} onClick={() => pick(s.width)}>
            {t(STEP_LABEL[s.step], { width: s.width })}
          </Chip>
        ))}
        {choice.kind === "custom" && (
          // What the view holds, not a choice: a label (a chip without onClick is a span), marked as the current width.
          <Chip selected testId="column-width-custom">
            {t("properties.widthCustom", { width: choice.width })}
          </Chip>
        )}
      </div>
      <p className="m-hint">{t(choice.kind === "custom" ? "properties.widthCustomHint" : "properties.widthHint")}</p>
    </>
  );
}

/**
 * The sheet of a column that has no property sheet, the name column: only its
 * width ("Column: Name"; maintainer 2026-12-29, way A), so no column's width
 * is one the desktop alone can set.
 */
export function ColumnWidthSheet({
  column,
  label,
  widths,
  onPick,
  onClose,
}: {
  column: string;
  /** The column as the table names it. */
  label: string;
  widths: unknown;
  onPick: (width: number | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="m-sheet-backdrop" onClick={onClose}>
      <div className="pv-sheet m-sheet" role="dialog" aria-modal="true" aria-label={t("properties.columnSheet", { column: label })} onClick={(e) => e.stopPropagation()}>
        <SheetGrip onClose={onClose} />
        <p className="m-sheet-title">{t("properties.columnSheet", { column: label })}</p>
        <ColumnWidthSection column={column} widths={widths} onPick={onPick} />
      </div>
    </div>
  );
}
