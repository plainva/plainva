export declare const DIRS: string[];
export declare const SUN_ALLOWED: Record<string, string>;
export declare function readDayIcons(code: string, file: string, parseSync: never): { sunImport: boolean; places: Array<{ line: number; names: Set<string> }>; skippedImport: string | null };
export declare function dailyIconRight(names: Set<string>): boolean;
export declare function scanDayIcons(root: string, parseSync: never): { sunUnnamed: string[]; wrong: string[]; seen: string[]; staleAllowed: string[]; skippedImports: string[] };
export declare const PREFILTER: RegExp;
