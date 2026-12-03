import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// appimage-distros.sh: a distribution whose package source does not answer is
// tried again, and when it still fails, the log says it could not be prepared
// — never "the AppImage failed on …", since what did not answer was the
// package source (0.9.1 rehearsal, openSUSE Tumbleweed). Nothing is skipped: the step
// stays red, and an AppImage that fails stays a failure.
const script = fileURLToPath(new URL("../scripts/appimage-distros.sh", import.meta.url));
const linux = process.platform === "linux";
const MARK = "PLAINVA_DISTROS_SELFTEST";

// A stand-in for docker: pulls what is not listed as unpullable, and runs the
// container script on this machine with /probe pointed at the shared folder
// and a probe that fails only where asked. It refuses any script without the
// test's mark, so a real distribution setup never runs on the host.
const fakeDocker = (fake: string) => `#!/usr/bin/env bash
case "$1" in
  pull) grep -qx "$3" "${fake}/unpullable" 2>/dev/null && exit 1; echo ok; exit 0 ;;
  image) echo "$4@sha256:0"; exit 0 ;;
  run)
    shift
    src="" image=""
    while [ "$#" -gt 0 ]; do
      case "$1" in
        -v) src="\${2%%:/probe}"; shift 2 ;;
        -e|--rm) [ "$1" = -e ] && shift; shift ;;
        bash) break ;;
        *) image="$1"; shift ;;
      esac
    done
    grep -q ${MARK} "$src/run.sh" || exit 125
    if [ -e "${fake}/probe-fails-$image" ]; then echo 'exit 1' >"$src/probe.sh"; else echo 'exit 0' >"$src/probe.sh"; fi
    sed "s#/probe/#$src/#g" "$src/run.sh" >"$src/run.local.sh"
    exec bash "$src/run.local.sh"
    ;;
esac
exit 2
`;

function run(lines: string[], setup: (fake: string) => void = () => {}) {
  const fake = mkdtempSync(join(tmpdir(), "appimage-distros-"));
  try {
    writeFileSync(join(fake, "docker"), fakeDocker(fake));
    chmodSync(join(fake, "docker"), 0o755);
    writeFileSync(join(fake, "app.AppImage"), "");
    writeFileSync(join(fake, "table"), `${lines.map((line) => line.split("FAKE").join(fake)).join("\n")}\n`);
    setup(fake);
    const result = spawnSync("bash", [script, join(fake, "app.AppImage")], {
      env: {
        ...process.env,
        PATH: `${fake}:${process.env.PATH}`,
        GITHUB_STEP_SUMMARY: join(fake, "summary.md"),
        PLAINVA_APPIMAGE_DISTROS: join(fake, "table"),
        PLAINVA_PREPARE_PAUSE: "0",
      },
      encoding: "utf8",
      timeout: 60_000,
    });
    let tries = "";
    try { tries = readFileSync(join(fake, "tries"), "utf8").trim(); } catch { /* none */ }
    return { status: result.status, log: `${result.stdout}${result.stderr}`, summary: readFileSync(join(fake, "summary.md"), "utf8"), tries };
  } finally {
    rmSync(fake, { recursive: true, force: true });
  }
}

describe.skipIf(!linux)("appimage-distros.sh: preparing a distribution", () => {
  const ok = `: ${MARK}`;
  // Fails twice, then answers: a mirror that was briefly missing a file.
  // (No "|" in a command: it separates the columns of the table.)
  const flaky = `: ${MARK}; n=0; if [ -e FAKE/tries ]; then n=$(cat FAKE/tries); fi; echo $((n + 1)) >FAKE/tries; [ "$n" -ge 2 ]`;

  it("tries a package source again and passes once it answers", () => {
    const { status, log, tries } = run([`Flaky|img-flaky|${flaky}|${ok}`]);
    expect(tries).toBe("3");
    expect(log).toContain("::warning::Flaky: reading the package sources and installing the base packages failed (attempt 1 of 3)");
    expect(log).not.toContain("::error::");
    expect(status).toBe(0);
  }, 60_000);

  it("names a distribution it could not prepare as not prepared, apart from an AppImage that failed, and stays red", () => {
    const { status, log, summary } = run(
      [
        `Down|img-down|${ok}; false|${ok}`,
        `Gone|img-gone|${ok}|${ok}`,
        `Broken|img-broken|${ok}|${ok}`,
        `Fine|img-fine|${ok}|${ok}`,
        `No dictionary source|img-dict|${ok}|${ok}; false`,
      ],
      (fake) => {
        writeFileSync(join(fake, "unpullable"), "img-gone\n");
        writeFileSync(join(fake, "probe-fails-img-broken"), "");
      },
    );
    expect(log).toContain("::error::could not prepare Down: reading the package sources and installing the base packages failed 3 times (its package source did not answer or refused)");
    expect(log).toContain("::error::could not prepare Gone: its image img-gone could not be pulled (3 attempts)");
    expect(log).toContain("::error::could not prepare No dictionary source: installing the dictionary failed 3 times");
    expect(log).toContain("::error::could not prepare (not a verdict on the AppImage): Down Gone No dictionary source");
    expect(log).toContain("::error::the AppImage failed on: Broken");
    for (const name of ["Down", "Gone", "No dictionary source", "Fine"]) expect(log).not.toContain(`the AppImage failed on ${name}`);
    expect(summary).toContain("| Down | **not prepared**");
    expect(summary).toContain("| Broken | **failed**");
    expect(status).toBe(1);
  }, 60_000);

  it("tries a source that keeps failing again from the distribution's second source, and names both when neither answers", () => {
    const second = "the second test source";
    const { status, log } = run([
      // Fails until the sources are switched: a lagging mirror.
      `Lagging|img-lag|${ok}; [ -e FAKE/switched ]|${ok}|touch FAKE/switched|${second}`,
      `Both down|img-both|${ok}; false|${ok}|true|${second}`,
      `Switch fails|img-switch|${ok}; false|${ok}|false|${second}`,
    ]);
    expect(log).toContain(`::warning::Lagging: reading the package sources and installing the base packages failed 3 times; switching the package sources to ${second}`);
    expect(log).not.toContain("could not prepare Lagging");
    expect(log).toContain(`::error::could not prepare Both down: reading the package sources and installing the base packages failed 3 times from its package source and from ${second}`);
    expect(log).toContain("::warning::Switch fails: the package sources could not be switched");
    expect(log).toContain("::error::could not prepare (not a verdict on the AppImage): Both down Switch fails");
    expect(log).not.toContain("the AppImage failed on");
    expect(status).toBe(1);
  }, 60_000);

  it("gives openSUSE Tumbleweed the project's own server as its second source", () => {
    const text = readFileSync(script, "utf8");
    const line = text.split("\n").find((l) => l.trimStart().startsWith('"openSUSE Tumbleweed|'));
    expect(line?.split("|")).toHaveLength(6);
    expect(line).toContain("|$zypper_second|downloadcontent.opensuse.org");
    const zypper = text.split("\n").find((l) => l.startsWith("zypper_second="));
    expect(zypper).toContain("https://downloadcontent.opensuse.org/");
    expect(zypper).not.toContain("|");
  });
});
