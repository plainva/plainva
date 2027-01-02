import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AreaBoundary } from "@plainva/ui";
import { renderRoute, TAB_ROUTES, type RouteContext } from "../routes";
import { SplitPlaceholder } from "./SplitPlaceholder";
import { besideContext } from "../services/besideNav";
import { shownBarTabs } from "../services/mobileBar";
import type { NavEntry, NavState, TabScreenId } from "../navigation";
import { BackNavigation } from "./BackNavigation";
import { navMotion, type NavMotion } from "../lib/navMotion";

/**
 * How the shell arranges its surfaces for the window it is in (S13).
 *
 * No header here since S11: every surface carries its own app bar, so a
 * navigation step no longer swaps one header family for another.
 *
 * From the expanded window class the navigator stands beside the working
 * surface (M3 list-detail). It is the same component the notes tab renders — a
 * wide window does not get a second navigator, it gets the one it already had,
 * next to instead of in front of the work. Since 2026-08-23 it can also be
 * folded away, and then this renders exactly what a medium window renders:
 * one surface, using the whole width.
 */
export function AdaptiveLayout({
  activeTab,
  ctx,
  top,
  twoColumn,
  nav,
  suppressMotion = false,
}: {
  activeTab: TabScreenId;
  ctx: RouteContext;
  top: NavEntry | undefined;
  twoColumn: boolean;
  /** The whole navigation: how deep it stands gives a step its direction, and the ways back read it. */
  nav: NavState;
  suppressMotion?: boolean;
}): ReactNode {
  const depth = nav.overlay.length + nav.stacks[nav.activeTab].length;
  // Opening and going back slide the working column (F5, S6): in from the
  // right on a push, from the left on a pop. Two copies of each keyframe so a
  // second step in the same direction restarts the animation. Durations come
  // from the motion tokens, so "Animations off" and the system's reduced
  // motion turn it off.
  const key = top ? `${top.kind}:${top.path}` : `root:${activeTab}`;
  const [step, setStep] = useState({ key, depth, motion: "none" as NavMotion, seq: 0 });
  if (suppressMotion) {
    if (step.key !== key || step.depth !== depth || step.seq !== 0) {
      setStep({ key, depth, motion: "none", seq: 0 });
    }
  } else if (step.key !== key) {
    setStep({ key, depth, motion: navMotion(step.depth, depth), seq: step.seq + 1 });
  }
  // Keep visited tab roots mounted so switching between tabs (Today, Tasks,
  // Calendar, Notes, etc.) is instant without unmounting/re-fetching.
  const [visitedTabs, setVisitedTabs] = useState<TabScreenId[]>(() => [activeTab]);
  if (!visitedTabs.includes(activeTab)) {
    setVisitedTabs((prev) => (prev.includes(activeTab) ? prev : [...prev, activeTab]));
  }
  // Pre-mount the other bottom-bar tabs right after initial paint so even
  // the very first tap on Today / Tasks / Calendar is already loaded.
  useEffect(() => {
    const barTabs = shownBarTabs(ctx.barLayout, false);
    const timer = window.setTimeout(() => {
      setVisitedTabs((prev) => {
        const missing = barTabs.filter((id) => !prev.includes(id));
        return missing.length > 0 ? [...prev, ...missing] : prev;
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [ctx.barLayout]);
  // Suppress navigation animations only during startup hydration; afterwards
  // all built-in push/pop animations run normally.
  const motionClass = suppressMotion || step.seq === 0 || step.motion === "none"
    ? ""
    : ` is-nav-${step.motion}-${step.seq % 2}`;
  const { t } = useTranslation();
  return (
    <div className={`m-screen${twoColumn ? " m-screen--split" : ""}`}>
      {/* Beside the work, not on top of it: what the navigator opens takes the
          surface in the work column off the screen, so it asks first. */}
      {/* Every screen is an area of its own (stability plan R3): one that
          fails leaves the tab bar, the navigator and the screens below it,
          and a pushed one offers the way back. */}
      {twoColumn && <div className="m-col m-col--nav"><AreaBoundary area="screen:navigator">{() => TAB_ROUTES.notes(besideContext(ctx))}</AreaBoundary></div>}
      <div className={`${twoColumn ? "m-col m-col--work" : "m-col"}${motionClass}`}>
        {visitedTabs.map((tabId) => {
          const isVisibleRoot = !top && tabId === activeTab;
          if (twoColumn && tabId === "notes") {
            return isVisibleRoot ? <SplitPlaceholder key={tabId} onCreateNote={ctx.captureNote} /> : null;
          }
          return (
            <div
              key={tabId}
              style={{
                display: isVisibleRoot ? "flex" : "none",
                flexDirection: "column",
                flex: 1,
                minHeight: 0,
                minWidth: 0,
                height: "100%",
              }}
            >
              <AreaBoundary area={`screen:${tabId}`} resetKey={`root:${tabId}`} exit={null}>
                {() => <Suspense fallback={null}>{renderRoute(undefined, tabId, ctx)}</Suspense>}
              </AreaBoundary>
            </div>
          );
        })}
        {top && (
          <AreaBoundary area={`screen:${top.kind}`} resetKey={key} exit={{ label: t("common.back"), onExit: () => ctx.done(top) }}>
            {/* A screen loads when it is first opened (performance plan L5): the column waits empty for that moment. */}
            {() => <Suspense fallback={null}>{renderRoute(top, activeTab, ctx)}</Suspense>}
          </AreaBoundary>
        )}
      </div>
      <BackNavigation ctx={ctx} nav={nav} />
    </div>
  );
}
