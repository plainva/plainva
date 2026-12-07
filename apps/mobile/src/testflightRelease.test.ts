import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
// @ts-expect-error -- a plain Node script without type declarations
import { answerExportCompliance, externalBlocked, releaseToExternalTesters } from "../scripts/testflight-what-to-test.mjs";

/**
 * Handing a TestFlight build to the testers outside the team.
 *
 * Release 0.8.4: the workflow put build 125 into the public group, but nobody
 * submitted it for Apple's beta review, so it sat at READY_FOR_BETA_SUBMISSION
 * and reached no one until it was submitted by hand. The flag now does both,
 * in the order Apple needs — and this is the only place that order can be
 * checked without a real upload.
 */

type Call = [method: string, path: string, body?: unknown];

function connect(state: string | null, groups = [{ id: "g1", attributes: { name: "Preview", publicLinkEnabled: false } }, { id: "g2", attributes: { name: "Public Preview", publicLinkEnabled: true } }]) {
  const calls: Call[] = [];
  const request = vi.fn(async (method: string, path: string, body?: unknown): Promise<unknown> => {
    calls.push(body === undefined ? [method, path] : [method, path, body]);
    if (method === "GET" && path.startsWith("/betaGroups")) return { data: groups };
    if (method === "GET" && path.endsWith("/buildBetaDetail")) return { data: { attributes: { externalBuildState: state } } };
    return null;
  });
  return { request, calls };
}

describe("the public group flag", () => {
  it("adds the build to every external group first, then submits it for beta review", async () => {
    const asc = connect("READY_FOR_BETA_SUBMISSION");
    const result = await releaseToExternalTesters(asc.request, "app1", "build1", "126", () => {});
    expect(asc.calls.map(([method, path]) => `${method} ${path}`)).toEqual([
      "GET /betaGroups?filter[app]=app1&filter[isInternalGroup]=false",
      "POST /betaGroups/g1/relationships/builds",
      "POST /betaGroups/g2/relationships/builds",
      "GET /builds/build1/buildBetaDetail",
      "POST /betaAppReviewSubmissions",
    ]);
    expect(asc.calls[asc.calls.length - 1][2]).toEqual({ data: { type: "betaAppReviewSubmissions", relationships: { build: { data: { type: "builds", id: "build1" } } } } });
    expect(result).toEqual({ groups: ["g1", "g2"], submitted: true, state: "READY_FOR_BETA_SUBMISSION" });
  });

  it.each(["WAITING_FOR_BETA_REVIEW", "IN_BETA_REVIEW", "BETA_APPROVED", "IN_BETA_TESTING", "PROCESSING", null])(
    "does not submit a build that is %s, and says so",
    async (state) => {
      const asc = connect(state);
      const said: string[] = [];
      const result = await releaseToExternalTesters(asc.request, "app1", "build1", "126", (line: string) => said.push(line));
      expect(asc.calls.some(([method, path]) => method === "POST" && path === "/betaAppReviewSubmissions")).toBe(false);
      expect(result.submitted).toBe(false);
      expect(said[said.length - 1]).toContain("not submitted for beta review");
    },
  );

  it("submits nothing when there is no external group to review the build for", async () => {
    const asc = connect("READY_FOR_BETA_SUBMISSION", []);
    const result = await releaseToExternalTesters(asc.request, "app1", "build1", "126", () => {});
    expect(asc.calls).toHaveLength(1);
    expect(result).toEqual({ groups: [], submitted: false, state: null });
  });

  it("lets a refusal by Apple fail the step instead of reporting a release that did not happen", async () => {
    const asc = connect("READY_FOR_BETA_SUBMISSION");
    asc.request.mockImplementation(async (method: string, path: string) => {
      if (method === "GET" && path.startsWith("/betaGroups")) return { data: [{ id: "g1", attributes: { name: "Preview" } }] };
      if (method === "GET") return { data: { attributes: { externalBuildState: "READY_FOR_BETA_SUBMISSION" } } };
      if (path === "/betaAppReviewSubmissions") throw new Error("POST /betaAppReviewSubmissions -> 409 ENTITY_ERROR");
      return null;
    });
    await expect(releaseToExternalTesters(asc.request, "app1", "build1", "126", () => {})).rejects.toThrow("409");
  });
});

describe("the export compliance answer", () => {
  type Side = { internal: string | null; external?: string | null };
  function asc(sides: Side[], uses: boolean | null = true) {
    const calls: Call[] = [];
    let i = 0;
    const request = vi.fn(async (method: string, path: string, body?: unknown): Promise<unknown> => {
      calls.push(body === undefined ? [method, path] : [method, path, body]);
      if (method === "GET" && path.endsWith("/buildBetaDetail")) {
        const side = sides[Math.min(i++, sides.length - 1)];
        return { data: { attributes: { internalBuildState: side.internal, externalBuildState: side.external ?? null } } };
      }
      if (method === "GET" && path.startsWith("/builds/build1?")) return { data: { attributes: { usesNonExemptEncryption: uses }, relationships: { appEncryptionDeclaration: { data: null } } } };
      return null;
    });
    return { request, calls };
  }
  const quick = { tries: 3, pause: async () => {} };

  it("answers a build that waits for it, with the flag Info.plist declares, and only that", async () => {
    const a = asc([{ internal: "MISSING_EXPORT_COMPLIANCE", external: "MISSING_EXPORT_COMPLIANCE" }, { internal: "READY_FOR_BETA_TESTING", external: "READY_FOR_BETA_SUBMISSION" }]);
    const said: string[] = [];
    const result = await answerExportCompliance(a.request, "build1", "250", (line: string) => said.push(line), quick);
    expect(a.calls.filter(([method]) => method !== "GET")).toEqual([
      ["PATCH", "/builds/build1", { data: { type: "builds", id: "build1", attributes: { usesNonExemptEncryption: true } } }],
    ]);
    expect(result.answered).toBe(true);
    expect(result.after).toEqual({ internal: "READY_FOR_BETA_TESTING", external: "READY_FOR_BETA_SUBMISSION", usesNonExemptEncryption: true, declaration: "none" });
    // The log says what was sent and what both sides read, nothing more.
    expect(said.join("\n")).toContain("sent usesNonExemptEncryption=true");
    expect(said.join("\n")).not.toMatch(/French|standard algorithms/);
    expect(said.filter((l) => l.includes("internal=") && l.includes("external=") && l.includes("declaration="))).toHaveLength(2);
  });

  it.each(["READY_FOR_BETA_TESTING", "IN_BETA_TESTING", "PROCESSING", null])("leaves a build that is %s alone", async (state) => {
    const a = asc([{ internal: state }]);
    const result = await answerExportCompliance(a.request, "build1", "250", () => {}, quick);
    expect(a.calls.some(([method]) => method === "PATCH")).toBe(false);
    expect(result.answered).toBe(false);
  });

  it("fails loudly when the build still waits after the answer", async () => {
    const a = asc([{ internal: "MISSING_EXPORT_COMPLIANCE" }]);
    await expect(answerExportCompliance(a.request, "build1", "250", () => {}, quick)).rejects.toThrow(/still MISSING_EXPORT_COMPLIANCE/);
  });

  it("keeps a build from the external groups while its external side still waits", () => {
    expect(externalBlocked({ after: { external: "MISSING_EXPORT_COMPLIANCE" } }, [])).toMatch(/external side is still MISSING_EXPORT_COMPLIANCE/);
    expect(externalBlocked(null, ["export compliance: build 250 is still MISSING_EXPORT_COMPLIANCE"])).toMatch(/unresolved/);
    expect(externalBlocked({ after: { external: "READY_FOR_BETA_SUBMISSION" } }, [])).toBeNull();
  });
});

describe("the order of the TestFlight step", () => {
  const source = readFileSync(new URL("../scripts/testflight-what-to-test.mjs", import.meta.url), "utf8");
  const main = source.slice(source.indexOf("async function main()"), source.indexOf("/**\n * Answers App Store Connect"));

  it("writes the notes even when export compliance fails, and fails the job after", () => {
    const answer = main.indexOf("answerExportCompliance(");
    const notes = main.indexOf("betaBuildLocalizations");
    const thrown = main.indexOf("if (failures.length) throw");
    expect(answer).toBeGreaterThan(-1);
    // The answer is caught into `failures`, the notes come after it, the throw comes last.
    expect(main.slice(main.lastIndexOf("try {", answer), answer)).toContain("try {");
    expect(notes).toBeGreaterThan(answer);
    expect(thrown).toBeGreaterThan(notes);
  });

  it("asks externalBlocked before handing a build to the external groups", () => {
    expect(main.indexOf("externalBlocked(")).toBeGreaterThan(-1);
    expect(main.indexOf("externalBlocked(")).toBeLessThan(main.indexOf("releaseToExternalTesters("));
  });
});

describe("the export compliance key in Info.plist", () => {
  const plist = readFileSync(new URL("../ios/App/App/Info.plist", import.meta.url), "utf8");

  it("never claims exempt encryption, and claims non-exempt only together with a compliance code", () => {
    // The app encrypts with its own standard algorithms: NO would be untrue.
    // YES without a code is refused at upload (Labs run, 2026-12-07); until a
    // code exists the key stays out and the TestFlight step answers per build.
    const key = plist.match(/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<(true|false)\/>/)?.[1] ?? null;
    expect(key).not.toBe("false");
    if (key === "true") expect(plist).toMatch(/<key>ITSEncryptionExportComplianceCode<\/key>\s*<string>[^<]+<\/string>/);
  });
});
