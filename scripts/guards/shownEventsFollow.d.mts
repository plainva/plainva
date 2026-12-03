export declare const DIRS: string[];
export declare const DEFINITIONS: Set<string>;
export declare function readFollow(code: string, file: string, parseSync: never): { calls: boolean; store: boolean; events: Set<string>; phoneTick: boolean };
export declare function follows(file: string, r: { calls: boolean; store: boolean; events: Set<string>; phoneTick: boolean }): boolean;
export declare function scanShownEvents(root: string, parseSync: never): { deaf: string[]; callers: number };
