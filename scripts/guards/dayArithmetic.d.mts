export declare const DIRS: string[];
export declare const ALLOWED: Record<string, { count: number; why: string }>;
export declare const GRID_ALLOWED: Record<string, string>;
export declare const SITES: Array<[string, string[]]>;
export declare function scanDayArithmetic(root: string, opts?: { threads?: number }): Promise<{ found: Record<string, number>; unnamed: string[]; stale: string[]; grid: string[]; missing: string[]; files: number }>;
export declare function countIn(code: string, parseSync: never, opts?: { exported?: Map<string, number>; defaults?: Map<string, number>; file?: string }): { count: number; lines: number[]; grid: number[] };
export declare function parserPath(root: string): string;
export declare function loadParser(root: string): Promise<never>;
