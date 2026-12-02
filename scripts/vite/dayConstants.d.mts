export declare const DAY: number;
export declare function constantsOf(code: string, file: string, parseSync: never): { local: Map<string, number>; exported: Map<string, number> };
export declare function dayConstants(code: string, file: string, parseSync: never, exportedEverywhere: Map<string, number>): { count: number; lines: number[] };
