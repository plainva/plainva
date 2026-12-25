/** One gate shared by the editor and sync worker that use the same vault state. */
const scopes = new WeakMap<object, Map<string, Promise<unknown>>>();

function lockKeys(paths: readonly string[]): string[] {
  const keys = new Set<string>();
  for (const path of paths) {
    const parts = path.replace(/\\/g, "/").normalize("NFC").toLowerCase().split("/").filter(part => part && part !== ".");
    // Ancestors protect directory moves/deletes against writes below them.
    for (let i = 1; i <= parts.length; i++) keys.add(parts.slice(0, i).join("/"));
  }
  return [...keys].sort();
}

/** Keys whose action is running right now, in any scope (`isPathMutationRunning`). */
const running = new Map<string, number>();

/**
 * Whether a mutation holding `path` (or a folder above it) is running its
 * action right now. For the chain's own tests: a path change is told after the
 * move left its lock (issue #209), and this says so without timing.
 */
export function isPathMutationRunning(path: string): boolean {
  return lockKeys([path]).some((key) => (running.get(key) ?? 0) > 0);
}

/** Acquire the complete ordered set at once; never hold a gate over a download. */
export function withPathMutation<T>(scope: object, paths: readonly string[], action: () => Promise<T>): Promise<T> {
  let tails = scopes.get(scope);
  if (!tails) { tails = new Map(); scopes.set(scope, tails); }
  const keys = lockKeys(paths);
  const previous = [...new Set(keys.map(key => tails!.get(key)).filter((value): value is Promise<unknown> => !!value))];
  const held = async () => {
    for (const key of keys) running.set(key, (running.get(key) ?? 0) + 1);
    try {
      return await action();
    } finally {
      for (const key of keys) { const left = (running.get(key) ?? 1) - 1; if (left > 0) running.set(key, left); else running.delete(key); }
    }
  };
  const next = Promise.all(previous.map(promise => promise.catch(() => undefined))).then(held);
  for (const key of keys) tails.set(key, next);
  void next.catch(() => undefined).then(() => {
    for (const key of keys) if (tails!.get(key) === next) tails!.delete(key);
  });
  return next;
}
