/** Types of `mobile-release-plan.mjs`: what a run of release-mobile.yml does with its tag. */
export declare const PACKAGE: string;
export declare const SIGNER_SHA256: string;
export declare function signerMismatch(printed: string, expected?: string): string | null;
export type MobileVersion = { version: string; base: string; kind: "release" | "interim" | "candidate"; rc: number | null };
export declare function resolveVersion(input: {
  refType: string | undefined;
  refName: string | undefined;
  requested: string | undefined;
  packageVersion: string;
}): MobileVersion;
export declare function candidateTag(base: string, rc: number): string;
export type CandidatePick =
  | { action: "build"; warning: string }
  | { action: "refuse"; reason: string }
  | { action: "candidate"; tag: string; rc: number };
export declare function pickCandidate(base: string, commit: string, tags: { tag: string; commit: string }[]): CandidatePick;
export type Asset = { id: number; name: string };
export type CandidateJudgement =
  | { ok: true; versionCode: number; aab: Asset; apk: Asset }
  | { ok: false; reason: string };
export declare function judgeCandidate(
  tag: string,
  commit: string,
  runs: { number: number; status: string; conclusion: string | null; headSha: string }[],
  releases: { tagName: string; draft: boolean; assets: Asset[] }[],
  options?: { allowPublished?: boolean },
): CandidateJudgement;
export declare function badgingMismatch(badging: string, versionName: string, versionCode: number | string): string | null;
