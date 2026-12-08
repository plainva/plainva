import { useEffect, useState } from "react";
import { bookmarkKey, type BookmarkEntry } from "./bookmarksFile";

interface TargetIO {
  exists(path: string): Promise<boolean>;
  getFileInfo?(path: string): Promise<{ isDirectory: boolean }>;
}
/** Absence is distinct from an unreadable target. Bounded concurrency avoids a
 * filesystem storm for a long bookmark list; nothing is deleted by this read. */
export function useBookmarkTargets(io: TargetIO | null, entries: BookmarkEntry[], revision: unknown = null) {
  const [result, setResult] = useState<{ io: TargetIO; values: Map<string, boolean> } | null>(null);
  useEffect(() => {
    let alive = true;
    if (io) void (async () => {
      const values = new Map<string, boolean>();
      for (let offset = 0; offset < entries.length && alive; offset += 16) await Promise.all(entries.slice(offset, offset + 16).map(async (entry) => {
        try {
          const exists = await io.exists(entry.path);
          const info = exists && io.getFileInfo ? await io.getFileInfo(entry.path) : null;
          values.set(bookmarkKey(entry), exists && (!info || info.isDirectory === (entry.type === "folder")));
        } catch { /* Indeterminate targets stay visible without a false missing label. */ }
      }));
      if (alive) setResult({ io, values });
    })();
    return () => { alive = false; };
  }, [io, entries, revision]);
  // While a changed list is read again, a bookmark keeps what the last reading of the same vault found (review
  // home-bookmark-chips-1, WebKit): removing one bookmark emptied the map, and a dead one beside it was drawn alive —
  // its tap and context menu took it for a live target until the reading came back. Another vault starts empty.
  return result?.io === io ? result.values : new Map<string, boolean>();
}
