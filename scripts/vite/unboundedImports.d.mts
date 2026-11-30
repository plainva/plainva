/** Types of `unboundedImports.mjs`: the dynamic imports of a source file that do not go through `loadPart`. */
export declare const BOUNDING_CALLS: Set<string>;
export declare function unboundedImports(
  code: string,
  file: string,
  parseSync: (file: string, code: string, options: object) => { program: object },
): { start: number; end: number; spec: string | null; parents: object[] }[];
