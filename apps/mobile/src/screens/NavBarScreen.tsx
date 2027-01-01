import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Eye, EyeOff, GripVertical, LayoutGrid } from "lucide-react";
import { TAB_POOL, type TabScreenId } from "../navigation";
import { InfoTip,
  barDef,
  createDragAutoScroll,
  GroupCard,
  moveArea,
  Row,
  RowList,
  sanitizeAreaOrder,
  setAreaVisible,
  setVisibleCount,
  visibleAreas,
  type AreaOrder,
  type DragAutoScroll,
  ICON,
  IconButton,
} from "@plainva/ui";
import { haptics } from "../services/haptics";
import { AppBar } from "../components/AppBar";
import { NativeTabBar, useIsNativeTabBarActive } from "../services/nativeTabBar";

/**
 * Settings → Navigation bar (plan P5). Arranging moved here out of the old
 * "More" screen, because with the fixed More tab gone that screen became a
 * sheet — and a setting belongs in Settings anyway.
 *
 * Since S10 the arrangement IS the shared bar model's fifth bar, so the rules —
 * how many areas fit, which one can never be hidden — come from one place and
 * the same bar can be arranged from the desktop. Bar membership still follows
 * from POSITION: the top `count` entries ARE the bar, so dragging a row up
 * promotes it. The last bar entry, "Areas", is fixed and therefore not in this
 * list: a way to everything else that a user can hide is not a way back.
 */
export function NavBarScreen({
  value,
  onChange,
  onBack,
}: {
  value: AreaOrder;
  onChange: (next: AreaOrder) => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const useNative = useIsNativeTabBarActive();
  const spec = barDef("mobileBar").spec;
  const order = value.order as TabScreenId[];
  const onChangeRef = useRef(onChange);
  const onBackRef = useRef(onBack);
  useEffect(() => {
    onChangeRef.current = onChange;
    onBackRef.current = onBack;
  });

  // On native phones, open the genuine iOS (UIKit insetGrouped + drag + UIStepper)
  // or Android (Material 3 sheet) editor so icons & controls match the tab bar 1:1.
  useEffect(() => {
    if (!useNative) return;
    let disposed = false;
    const handles: Array<{ remove: () => Promise<void> }> = [];

    const setup = async () => {
      const h1 = await NativeTabBar.addListener("navBarChanged", ({ order: nextOrder, visibleCount }) => {
        onChangeRef.current(
          sanitizeAreaOrder({ order: nextOrder, visibleCount }, spec),
        );
      });
      const h2 = await NativeTabBar.addListener("navBarEditorClosed", () => {
        onBackRef.current();
      });
      if (disposed) {
        void Promise.all([h1.remove(), h2.remove()]);
        return;
      }
      handles.push(h1, h2);

      const always = new Set<string>(spec.alwaysVisible ?? []);
      const items = order
        .map((id) => {
          const def = TAB_POOL.find((p) => p.id === id);
          if (!def) return null;
          return {
            id,
            label: t(def.labelKey),
            icon: id,
            pinned: always.has(id),
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      await NativeTabBar.openNavBarEditor({
        title: t("mobile.navBar", { defaultValue: "Navigationsleiste" }),
        hint: t("mobile.navBarHintShort"),
        countLabel: t("mobile.navBarCount", { defaultValue: "Bereiche in der Leiste" }),
        inBarTitle: t("mobile.moreInBar"),
        outsideTitle: t("mobile.navBarOutside"),
        doneLabel: t("common.done", { defaultValue: "Fertig" }),
        items,
        visibleCount: value.visibleCount,
        minVisible: spec.minVisible ?? 1,
        maxVisible: spec.maxVisible ?? spec.known.length,
      }).catch(() => {});
    };

    void setup();
    return () => {
      disposed = true;
      for (const h of handles) void h.remove();
      void NativeTabBar.closeNavBarEditor().catch(() => {});
    };
    // Open once per mount of the screen; subsequent mutations live inside the native sheet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useNative]);
  const listRef = useRef<HTMLDivElement>(null);
  // Eight entries plus stepper and preview do not fit one screen, and pointer
  // capture keeps the page from scrolling under the finger — without this a
  // drag from bottom to top is simply not possible in one gesture (§ 9.3).
  // Built on the first drag, not during render: handing a ref to a function in
  // the render body is exactly what react-hooks/refs forbids, and a drag that
  // never happens needs no loop.
  const autoScrollRef = useRef<DragAutoScroll | null>(null);
  const autoScroll = () => (autoScrollRef.current ??= createDragAutoScroll(() => listRef.current));
  const [dragId, setDragId] = useState<TabScreenId | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const count = value.visibleCount;
  const preview = visibleAreas(value) as TabScreenId[];

  /** Insertion index from the pointer position (row midpoints, DOM order). */
  const indexAt = (clientY: number): number => {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-tab-row]") ?? []);
    let idx = 0;
    for (const row of rows) {
      const r = row.getBoundingClientRect();
      if (clientY > r.top + r.height / 2) idx += 1;
    }
    return idx;
  };

  const startDrag = (id: TabScreenId) => (e: React.PointerEvent<HTMLButtonElement>) => {
    // The handle owns the gesture: capture keeps every move even outside the
    // row, touch-action: none (CSS) stops the page from scrolling instead.
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* no active pointer (e.g. synthetic events) — proceed uncaptured */
    }
    haptics.medium();
    setDragId(id);
    setDropIndex(indexAt(e.clientY));
  };

  const moveDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragId) return;
    autoScroll().update(e.clientY);
    setDropIndex(indexAt(e.clientY));
  };

  const endDrag = () => {
    autoScrollRef.current?.stop();
    if (dragId && dropIndex !== null) {
      const from = order.indexOf(dragId);
      // indexAt counts insertion slots; dropping BELOW the origin shifts by one.
      const target = dropIndex > from ? dropIndex - 1 : dropIndex;
      if (target !== from) {
        haptics.light();
        onChange(moveArea(value, dragId, target, spec));
      }
    }
    setDragId(null);
    setDropIndex(null);
  };

  const renderRow = (id: TabScreenId, index: number) => {
    const def = TAB_POOL.find((p) => p.id === id);
    if (!def) return null;
    const Icon = def.icon;
    const visible = index < count;
    const pinned = (spec.alwaysVisible ?? []).includes(id);
    const dropBefore =
      dragId !== null && dropIndex !== null && index === dropIndex && order.indexOf(dragId) !== index;
    const toggle = () => { if (!pinned) onChange(setAreaVisible(value, id, !visible, spec)); };
    return (
      <Row
        controls
        className={`${dragId === id ? "is-dragging " : ""}${dropBefore ? "is-drop-before " : ""}m-navrow`}
        data-tab-row
        data-tab-visible={visible ? "" : undefined}
        key={id}
        icon={<Icon className="m-accent" size={ICON.head} />}
        title={t(def.labelKey)}
        onClick={pinned ? undefined : toggle}
        end={
          <>
            {/* The eye the desktop has had all along (finding 2026-09-22). The
                row itself answers a tap too — it used to answer nothing at all:
                every handler sat on the 24-px grip, so on a phone the card
                reacted to neither tapping nor dragging. */}
            {!pinned && (
              <IconButton
                label={visible ? t("bars.hide") : t("bars.show")}
                onClick={toggle}
                data-testid={`navbar-eye-${id}`}
              >
                {visible ? <Eye size={ICON.head} /> : <EyeOff size={ICON.head} />}
              </IconButton>
            )}
            <IconButton
              label={t("block.move")}
              className="m-grip"
              onPointerDown={startDrag(id)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <GripVertical size={ICON.head} />
            </IconButton>
          </>
        }
      />
    );
  };

  if (useNative) {
    return <div className="m-page" />;
  }

  return (
    <div className="m-page">
      <AppBar onBack={onBack} title={t("mobile.navBar", { defaultValue: "Navigationsleiste" })} />

      <p className="m-hint">{t("mobile.navBarHintShort")}<InfoTip label={t("mobile.navBar")} info={t("mobile.navBarHint")} /></p>

      <div className="m-stepper m-stepper--row">
        <span className="m-stepper-label">{t("mobile.navBarCount", { defaultValue: "Bereiche in der Leiste" })}</span>
        <IconButton
          label={t("mobile.navBarFewer", { defaultValue: "Weniger Bereiche" })}
          data-testid="navbar-minus"
          disabled={count <= (spec.minVisible ?? 1)}
          onClick={() => onChange(setVisibleCount(value, count - 1, spec))}
        >
          −
        </IconButton>
        <span className="m-stepper-num" data-testid="navbar-count">{count}</span>
        <IconButton
          label={t("mobile.navBarMore", { defaultValue: "Mehr Bereiche" })}
          data-testid="navbar-plus"
          disabled={count >= (spec.maxVisible ?? spec.known.length)}
          onClick={() => onChange(setVisibleCount(value, count + 1, spec))}
        >
          +
        </IconButton>
      </div>

      {/* Live preview of the bar, so the number means something before you
          leave the screen. */}
      <div className="m-navpreview">
        <p className="m-sectionlabel">{t("mobile.navBarPreview", { defaultValue: "Vorschau" })}</p>
        <div className="m-navpreview-bar">
          {preview.map((id) => {
            const def = TAB_POOL.find((p) => p.id === id);
            if (!def) return null;
            const Icon = def.icon;
            return (
              <span className="m-navpreview-tab" key={id}>
                <Icon size={ICON.ui} />
                {/* The real bar renders barLabelKey when there is one (App.tsx).
                    Showing labelKey here made the preview promise "Datenbanken"
                    where the bar says "DBs" — the very case barLabelKey exists
                    for (§ 9.1). */}
                <span>{t(def.barLabelKey ?? def.labelKey)}</span>
              </span>
            );
          })}
          {/* The fixed last entry — shown so the preview counts what the bar
              really shows, not what this screen happens to arrange. */}
          <span className="m-navpreview-tab" key="areas">
            <LayoutGrid size={ICON.ui} />
            <span>{t("mobile.areas")}</span>
          </span>
        </div>
      </div>

      <div ref={listRef}>
        <p className="m-sectionlabel">{t("mobile.moreInBar")}</p>
        <GroupCard className="m-more-bargroup" data-testid="more-bar-group">
          <RowList>{order.slice(0, count).map((id, i) => renderRow(id, i))}</RowList>
        </GroupCard>

        <p className="m-sectionlabel">{t("mobile.navBarOutside")}</p>
        <GroupCard>
          <RowList>{order.slice(count).map((id, i) => renderRow(id, count + i))}</RowList>
        </GroupCard>
      </div>
    </div>
  );
}
