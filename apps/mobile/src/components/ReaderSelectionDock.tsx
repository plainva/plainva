import type { HTMLAttributes, ReactNode } from "react";
import { DockedToolbar } from "@plainva/ui";

/**
 * The reader's selection actions, docked at the bottom while something is
 * selected (GitHub issue 118, Fassung A, confirmed 06.12.): over a selection
 * nothing of Plainva floats on the phone, because the system's own menu
 * stands there. Its own bar, not the editing toolbar: it serves every file
 * the reader shows, plain text files included, and the pencil steps aside
 * for it (`.m-read-dock` in mobile.css).
 */
export function ReaderSelectionDock({ children, ...props }: { children: ReactNode } & HTMLAttributes<HTMLDivElement>) {
  return (
    <DockedToolbar
      {...props}
      className="m-read-dock"
      data-testid="read-selection-bar"
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => e.preventDefault()}
    >
      {children}
    </DockedToolbar>
  );
}
