export declare const DAY: number;
export declare function readFile(code: string, file: string, parseSync: never): unknown;
export declare function exportedConstants(read: unknown[]): { everywhere: Map<string, number>; defaults: Map<string, number> };
export declare function dayConstants(read: unknown, exports: { everywhere: Map<string, number>; defaults: Map<string, number> }): { count: number; lines: number[]; grid: number[] };
