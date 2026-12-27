export interface MustNotStartRule {
  family?: string;
  module?: string;
  expected: unknown;
  exempt?: Record<string, string>;
  shortlyAfter?: string;
  why?: string;
  until?: string;
}
export interface MeasuredLoad {
  families?: Record<string, number>;
  modules?: Record<string, number>;
  afterStart?: MeasuredLoad;
}
export function carriesRule(measured: MeasuredLoad, rule: MustNotStartRule): Array<[string, number]>;
export function ruleName(rule: MustNotStartRule): string;
export function ruleFormRefusal(rule: MustNotStartRule, shell: string, shells: string[]): string | null;
export function judgeMustNotStart(rules: MustNotStartRule[], shell: string, shells: string[], now: MeasuredLoad, kb?: (n: number) => string): { failures: string[]; lines: string[] };
