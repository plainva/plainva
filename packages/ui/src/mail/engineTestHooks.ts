/**
 * The engine pass's switches and counters for tests (review B7-8, H-6): not part of `@plainva/ui/mail` — the gate's
 * probe page and the unit tests import this module by its path; no code of the app does.
 */
export const engineTestHooks = {
  /** A budget instead of the one that grows with the mail: to have a mail past it without laying out megabytes. */
  limit: null as number | null,
  /** Every word asked of the engine point by point, as before the cheaper measurement — to compare both. */
  wordWise: false,
  /** How many texts each condition of the pass decided since `resetPassTrace`. */
  trace: {} as Record<string, number>,
  /** How many passes ran, and the steps of the latest. */
  passes: 0,
  /** How many measurements `checkedOnce` started (a kept answer starts none). */
  checks: 0,
  lastSteps: () => 0,
  /** Forgets the kept answers of the check (`checkedOnce`); set by the module that keeps them. */
  forgetChecked: () => {},
};

export function setEngineBudgetForTests(ms: number | null): void {
  engineTestHooks.limit = ms;
}
export function setWordWiseForTests(on: boolean): void {
  engineTestHooks.wordWise = on;
}
export function resetPassTrace(): void {
  for (const key of Object.keys(engineTestHooks.trace)) delete engineTestHooks.trace[key];
}
export function passTrace(): Record<string, number> {
  return { ...engineTestHooks.trace };
}
export function enginePasses(): number {
  return engineTestHooks.passes;
}
export function lastPassSteps(): number {
  return engineTestHooks.lastSteps();
}
export function forgetCheckedMail(): void {
  engineTestHooks.forgetChecked();
}
