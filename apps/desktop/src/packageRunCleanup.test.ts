import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Cleaning up after a package start never decides the result
// (package-run-cleanup.sh). The 0.9.1 rehearsal passed every check of the
// Linux packages and then failed: a process of the start still wrote under its
// HOME while the EXIT trap ran `rm -rf`, and the trap's error became the step's.
const scripts = fileURLToPath(new URL("../scripts/", import.meta.url));
const linux = process.platform === "linux";

// The processes whose environment carries a start marker under `prefix`.
function marked(prefix: string): number[] {
  const found: number[] = [];
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const env = readFileSync(`/proc/${entry}/environ`, "latin1").split("\0");
      if (env.some((line) => line.startsWith(`PLAINVA_START_RUN=${prefix}`))) found.push(Number(entry));
    } catch {
      // gone, or another user's
    }
  }
  return found;
}

// Gone, or a zombie waiting for its new parent to collect it.
function ended(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "latin1");
    return stat.slice(stat.lastIndexOf(")") + 2).startsWith("Z");
  } catch {
    return true;
  }
}

describe.skipIf(!linux)("check-package-entry.sh: the cleanup after the verdict", () => {
  const run = (env: Record<string, string>) => {
    // The physical path: the script resolves its scratch folder with `pwd -P`.
    const tmp = realpathSync(mkdtempSync(join(tmpdir(), "package-cleanup-")));
    try {
      const result = spawnSync("bash", [join(scripts, "check-package-entry.sh"), "selftest"], {
        env: { ...process.env, TMPDIR: tmp, PLAINVA_END_WAIT: "5", ...env },
        encoding: "utf8",
        timeout: 60_000,
      });
      const left = readdirSync(tmp);
      const running = marked(tmp);
      return { status: result.status, log: `${result.stdout}${result.stderr}`, left, running };
    } finally {
      for (const pid of marked(tmp)) {
        try { process.kill(pid, "SIGKILL"); } catch { /* gone */ }
      }
      spawnSync("chmod", ["-R", "u+w", tmp]);
      rmSync(tmp, { recursive: true, force: true });
    }
  };

  it("ends a process of the start that keeps writing under its HOME, removes the folder, and stays green", () => {
    const { status, log, left, running } = run({});
    expect(log).toContain("self-test: the checks passed");
    expect(log).not.toContain("::error::");
    expect(log).not.toContain("::warning::");
    expect(running).toEqual([]);
    expect(left).toEqual([]);
    expect(status).toBe(0);
  }, 60_000);

  it("keeps the status of the checks when a folder cannot be removed at all, and says so as a warning", () => {
    const { status, log, running } = run({ PLAINVA_SELFTEST_LOCKED: "1" });
    expect(log).toMatch(/::warning::could not remove .* \(the result stands\)/);
    expect(log).not.toContain("::error::");
    expect(running).toEqual([]);
    expect(status).toBe(0);
  }, 60_000);

  it("stays red when a check failed, whatever the cleanup meets", () => {
    const { status, log, running } = run({ PLAINVA_SELFTEST_STATUS: "1", PLAINVA_SELFTEST_LOCKED: "1" });
    expect(log).toContain("::error::self-test: a check failed, as asked");
    expect(log.match(/::error::/g)).toHaveLength(1);
    expect(running).toEqual([]);
    expect(status).toBe(1);
  }, 60_000);
});

describe.skipIf(!linux)("package-start-linux.sh: ending one start", () => {
  it("ends every descendant of the start, not only the processes named plainva-desktop, and keeps the verdict", () => {
    const dir = mkdtempSync(join(tmpdir(), "package-start-"));
    let grandchild = 0;
    try {
      // A stand-in for the app: a process named plainva-desktop whose parent
      // shell left a helper behind, as WebKitGTK's web and network processes
      // are. A script started through its own #! line (not env) runs under
      // its file name; a copy of sleep does not do on every runner (a
      // multi-call coreutils refuses an unknown name).
      writeFileSync(join(dir, "plainva-desktop"), "#!/bin/bash\nwhile :; do sleep 1; done\n");
      chmodSync(join(dir, "plainva-desktop"), 0o755);
      writeFileSync(join(dir, "start.sh"), `#!/usr/bin/env bash\nsleep 300 &\necho $! >"${dir}/grandchild"\nexec "${dir}/plainva-desktop"\n`);
      chmodSync(join(dir, "start.sh"), 0o755);
      const result = spawnSync("bash", [join(scripts, "package-start-linux.sh"), "stand-in", join(dir, "output.log"), join(dir, "start.sh")], {
        // No X server: there is never a window, so the start fails after the wait.
        env: { ...process.env, DISPLAY: "", PLAINVA_START_TIMEOUT: "2", PLAINVA_END_WAIT: "5" },
        encoding: "utf8",
        timeout: 60_000,
      });
      expect(existsSync(join(dir, "grandchild"))).toBe(true);
      grandchild = Number(readFileSync(join(dir, "grandchild"), "utf8"));
      expect(result.stdout).toContain("::error::stand-in: plainva-desktop runs");
      expect(result.stdout).toContain("but owns no mapped window after 2 s");
      expect(result.status).toBe(1);
      expect(ended(grandchild)).toBe(true);
    } finally {
      if (grandchild) {
        try { process.kill(grandchild, "SIGKILL"); } catch { /* gone */ }
      }
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

// The readers of /proc are sourced on macOS too, which has none: they return
// at once and without a word there, and stay silent when a process ends
// between listing and reading. $PLAINVA_PROC_ROOT stands in for /proc.
describe.skipIf(!linux)("package-run-cleanup.sh: reading the processes", () => {
  const read = (root: string, call: string) => {
    const result = spawnSync("bash", ["-c", `. "${join(scripts, "package-run-cleanup.sh")}"; ${call}`], {
      env: { ...process.env, PLAINVA_PROC_ROOT: root },
      encoding: "utf8",
    });
    return { status: result.status, out: result.stdout, err: result.stderr };
  };

  it("finds a marked process and a process tree in the folder it is given", () => {
    const root = mkdtempSync(join(tmpdir(), "proc-"));
    try {
      for (const [pid, parent] of [[10, 1], [11, 10], [12, 11], [20, 1]]) {
        mkdirSync(join(root, String(pid)));
        writeFileSync(join(root, String(pid), "stat"), `${pid} (a (b) c) S ${parent} 0 0\n`);
        writeFileSync(join(root, String(pid), "environ"), pid === 12 ? "HOME=/x\0PLAINVA_START_RUN=/work/run-1\0" : "HOME=/x\0");
      }
      expect(read(root, "run_marked_pids /work/")).toEqual({ status: 0, out: "12\n", err: "" });
      expect(read(root, "run_tree_pids 10").out.split("\n").filter(Boolean).sort()).toEqual(["10", "11", "12"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("returns at once and without a word where there is no /proc, or a process ends while it reads", () => {
    const root = mkdtempSync(join(tmpdir(), "proc-"));
    try {
      const missing = join(root, "none");
      expect(read(missing, "run_marked_pids /work/; run_tree_pids 10")).toEqual({ status: 0, out: "", err: "" });
      // Listed, then gone: the entries point at nothing.
      mkdirSync(join(root, "30"));
      symlinkSync(join(root, "gone-environ"), join(root, "30", "environ"));
      symlinkSync(join(root, "gone-stat"), join(root, "30", "stat"));
      expect(read(root, "run_marked_pids /work/; run_tree_pids 31")).toEqual({ status: 0, out: "", err: "" });
      expect(read(join(root, "empty"), "run_marked_pids /work/")).toEqual({ status: 0, out: "", err: "" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
