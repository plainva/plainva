export declare const FIELDS: string[];
export declare const GUARDS: string[];
export declare const SHELL_DIRS: string[];
export declare function componentsOf(code: string, file: string, parseSync: never): { name: string; draws: Set<string>; calls: Set<string>; guarded: boolean }[];
export declare function captureGuardFindings(
  root: string,
  parseSync: never,
  opts?: { delegates?: Record<string, string>; exempt?: Record<string, string> },
): { found: string[]; unguarded: string[]; delegatesDrawn: string[] };
export declare const CAPTURE_DELEGATES: Record<string, string>;
export declare const CAPTURE_EXEMPT: Record<string, string>;
