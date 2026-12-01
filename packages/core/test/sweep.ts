import { it } from "vitest";

/**
 * A sweep: a test that takes half a minute or more alone — a corpus, every
 * form of a calibration, a note at the desktop's sizes. The commit and push
 * hooks set `PLAINVA_TEST_SCOPE=hook` and leave sweeps to CI, which runs every
 * test on every push and alone decides what reaches `main`; in the hooks every
 * rule keeps a test of seconds it dies on. A sweep of one note that a hunt
 * found stays a sweep: the hook keeps the rule's small form of it.
 */
export const sweep: typeof it = process.env.PLAINVA_TEST_SCOPE === "hook" ? (it.skip as typeof it) : it;
