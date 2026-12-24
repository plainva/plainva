import { browser, $, expect } from "@wdio/globals";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as mac from "./macos";

/**
 * What "Print / Save as PDF…" prints (issue #209), in the built app.
 *
 * The report: on macOS a long note printed as ONE page showing the app — the
 * sidebar and the tab bar —, not the note. The page shows the note to print
 * in a print-only host while the print runs (src/services/printView.ts), and
 * macOS draws the job's pages late, when the person saves or prints in the
 * panel. A print dialog cannot be driven from WebDriver, so a smoke build
 * (cargo feature `print-smoke`) lets the page name a PDF file: the same
 * print operation then runs without panels and saves there. On macOS it
 * waits first for a "dwell", the time a person spends in the panel.
 *
 *  P1  a long note prints whole: several pages, its first and its last line,
 *      nothing of the app around it (a note name that only the file tree
 *      shows) and nothing beside the app (a "toast" placed under <body>)
 *  P2  macOS: the same after 65 s before the job — longer than any fixed
 *      clean-up time the page ever had (60 s until 2026-12)
 *  P3  macOS: a print whose answer never comes (held back) is let go by the
 *      next print, which prints whole; the late answer changes nothing
 *  P4  macOS: with the real print panel open as a sheet, the native side
 *      says a print is in progress, a second print meanwhile is the same
 *      print and the note stays; when the sheet ends, the page cleans up.
 *      Ending the sheet from outside does not run the job (no PDF, the
 *      operation answers "not completed"), so whether the note prints whole
 *      after time in the real panel stays unproven here (P2 stands in)
 *  P5  macOS: a second print while the first job renders, after the panel
 *      (here: no print panel, the progress panel on as in a real print): the
 *      native side says the print is in progress, the second print is the
 *      same print — one operation, one host —, and the PDF is the whole note.
 *      The long note's job renders for about 2 s (P1's PDF is written about
 *      2 s after the print), the page asks every few milliseconds; no clock
 *      decides it, and a job that ended before the question makes P5 red
 *  P6  macOS: a note of 1000 sections (136 855 characters), opened in the
 *      live view and printed, prints whole and once after its read view is
 *      drawn; the report also says how long that view took (until 0.9.4 the
 *      print looked for it after two frames and silently printed nothing)
 *
 * The proof is the PDF file, read by this process through PDFKit (JavaScript
 * for Automation). macOS only: Windows (WebView2) has no way to print a
 * page's `window.print()` to a file without its dialog, and on the Linux
 * runner the page's `window.print()` returns at once without WebKitGTK ever
 * raising its print signal (seen in the native smoke on 2026-12-19), so
 * nothing there can be printed to a file either.
 */

const isMac = process.platform === "darwin";
const START = "print-first-line-7fd2";
const END = "print-last-line-9c41";
/** Only the file tree shows this name; the note to print never says it. */
const DECOY = "print-decoy-sidebar";
/** A "toast" beside the app, directly under <body>, as a portal puts it. */
const PORTAL_DECOY = "print-decoy-portal-3b8e";
const SECTIONS = 120;
/** P6's note (a probe, never a verdict): 1000 sections, its own title. */
const HUGE_SECTIONS = 1000;
const HUGE_TITLE = "Huge print smoke 5d1a";

function longNote(sections = SECTIONS, title = "Print smoke"): string {
  const lines = [`# ${title}`, "", START, ""];
  for (let i = 1; i <= sections; i += 1) {
    lines.push(`## Section ${i}`, "", `Paragraph ${i} of a long note. It is long enough to need many pages when it is printed, and every section says so again.`, "");
  }
  lines.push(END, "");
  return lines.join("\n");
}

type Pdf = { pages: number; text: string };

function readPdf(file: string): Pdf {
  const script =
    `ObjC.import('PDFKit');` +
    `var doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(${JSON.stringify(file)}));` +
    `doc.isNil() ? 'null' : JSON.stringify({ pages: Number(doc.pageCount), text: ObjC.unwrap(doc.string) || '' });`;
  const out = mac.osa(script, "JavaScript");
  if (out === "null") throw new Error(`PDFKit cannot open ${file}`);
  return JSON.parse(out) as Pdf;
}

/** A PDF that is there and written to its end (`%%EOF`), the same size twice in a row. */
function finished(file: string, last: { size: number }): boolean {
  if (!existsSync(file)) return false;
  const size = statSync(file).size;
  const tail = readFileSync(file).subarray(Math.max(0, size - 1024)).toString("latin1");
  const steady = size > 0 && size === last.size && tail.includes("%%EOF");
  last.size = size;
  return steady;
}

type Trace = { events: string[]; hosts: number; printing: boolean; native: string[] | string };

/** What the page saw of the print: before/after print events, and whether the print host is still there. */
async function trace(): Promise<Trace> {
  return browser.execute(async () => {
    const w = window as unknown as {
      __printTrace?: string[];
      __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
    };
    // What the native side saw (smoke_print_log, src-tauri/src/print_native.rs).
    const native = await w.__TAURI_INTERNALS__.invoke("smoke_print_log").then(
      (lines) => lines as string[],
      (error: unknown) => `smoke_print_log failed: ${String(error)}`,
    );
    return {
      events: w.__printTrace ?? [],
      hosts: document.querySelectorAll(".pv-print-host").length,
      printing: document.body.hasAttribute("data-printing"),
      native,
    };
  });
}

async function nativeCall<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  return browser.execute(
    async (c: string, a: Record<string, unknown>) => {
      const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
      return internals.invoke(c, a);
    },
    cmd,
    args,
  ) as Promise<T>;
}

async function nativeLog(): Promise<string[]> {
  return nativeCall<string[]>("smoke_print_log");
}

/** The note's host text the page holds now ("" without a host). */
async function hostText(): Promise<{ hosts: number; text: string }> {
  return browser.execute(() => {
    const all = document.querySelectorAll(".pv-print-host");
    return { hosts: all.length, text: all[0]?.textContent ?? "" };
  });
}

describe("print / save as PDF", () => {
  let vault = "";
  let out = "";
  const report: Record<string, unknown> = {};

  before(async function () {
    if (!isMac) this.skip();
    vault = process.env.PLAINVA_SMOKE_VAULT ?? "";
    if (!vault) throw new Error("PLAINVA_SMOKE_VAULT is not set (wdio.conf onPrepare)");
    out = mkdtempSync(join(tmpdir(), "plainva-print-"));
    writeFileSync(join(vault, "print-long.md"), longNote(), "utf8");
    writeFileSync(join(vault, "print-huge.md"), longNote(HUGE_SECTIONS, HUGE_TITLE), "utf8");
    writeFileSync(join(vault, `${DECOY}.md`), "A note only the file tree names.\n", "utf8");
  });

  after(() => {
    mkdirSync("wdio-logs", { recursive: true });
    writeFileSync(join("wdio-logs", "print.json"), JSON.stringify(report, null, 2), "utf8");
    console.log(`[print] ${JSON.stringify(report)}`);
  });

  it("P0 opens the long note", async () => {
    // The app may still run from the spec before (its tray keeps it, S4c),
    // with that spec's windows open: print from the main window, the one
    // with the ribbon.
    await browser.waitUntil(
      async () => {
        for (const handle of await browser.getWindowHandles()) {
          await browser.switchToWindow(handle);
          if (await $('[data-testid="ribbon-tasks"]').isExisting()) return true;
        }
        return false;
      },
      { timeout: 60_000, interval: 1000, timeoutMsg: "no window with the ribbon" },
    );
    if (isMac) mac.activatePlainva();
    for (let round = 0; round < 3 && (await $('[role="dialog"]').isExisting()); round += 1) {
      await browser.keys("Escape");
      await browser.pause(400);
    }
    const row = $('[data-tree-path="print-long.md"]');
    await row.waitForExist({ timeout: 60_000 });
    await $(`[data-tree-path="${DECOY}.md"]`).waitForExist({ timeout: 60_000 });
    await row.click();
    await browser.waitUntil(async () => browser.execute((start: string) => document.body.innerText.includes(start), START), {
      timeout: 30_000,
      interval: 500,
      timeoutMsg: "the long note did not open",
    });
    // Every before/after print event the page fires, with the time, and
    // when the page called window.print() and when that came back. Sent as
    // a string: the spec's transpiler wraps named functions in a helper
    // (`__name`) that does not exist in the page.
    await browser.execute(`
      const w = window;
      w.__printTrace = [];
      const t0 = performance.now();
      const at = () => Math.round(performance.now() - t0) + "ms";
      for (const type of ["beforeprint", "afterprint"]) {
        window.addEventListener(type, () => w.__printTrace.push(type + "@" + at()));
      }
      const toast = document.createElement("div");
      toast.textContent = ${JSON.stringify(PORTAL_DECOY)};
      toast.style.cssText = "position:fixed;right:8px;bottom:8px;z-index:9999;padding:8px;background:#fff;color:#000";
      document.body.appendChild(toast);
      const print = window.print.bind(window);
      window.print = () => {
        w.__printTrace.push("print()@" + at());
        try {
          print();
        } finally {
          w.__printTrace.push("print() returned@" + at());
        }
      };
    `);
  });

  type PrintOptions = {
    /** Show the print panel; the native side confirms it after the dwell. */
    panel?: boolean;
    /** Show the progress panel while the job renders, as a real print does. */
    progress?: boolean;
    /** Runs once the print has been asked for, before the PDF is awaited. */
    during?: () => Promise<Record<string, unknown>>;
  };

  async function printTo(name: string, dwellMs: number, options: PrintOptions = {}): Promise<Pdf> {
    const file = join(out, `${name}.pdf`);
    await browser.execute(
      async (path: string, dwell: number, panel: boolean, progress: boolean) => {
        const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
        await internals.invoke("smoke_print_to_file", { path, dwellMs: dwell, panel, progress });
        // The command palette's way to "Print / Save as PDF…" (the editor menu takes the same handler).
        window.dispatchEvent(new CustomEvent("plainva-print-active"));
      },
      file,
      dwellMs,
      options.panel ?? false,
      options.progress ?? false,
    );
    const started = Date.now();
    const meanwhile = options.during ? await options.during() : undefined;
    const last = { size: -1 };
    try {
      await browser.waitUntil(() => finished(file, last), { timeout: dwellMs + 90_000, interval: 1000 });
    } catch {
      const seen = await trace().catch((e: unknown) => String(e));
      report[name] = { dwellMs, noPdf: true, meanwhile, seen };
      throw new Error(`no finished PDF at ${file}; the page saw ${JSON.stringify(seen)}`);
    }
    const pdf = readPdf(file);
    // The page's print ends just after the job: give its host a moment to go.
    await browser.waitUntil(async () => (await trace()).hosts === 0, { timeout: 10_000, interval: 250 }).catch(() => undefined);
    const seen = await trace();
    report[name] = {
      dwellMs,
      writtenAfterMs: Date.now() - started,
      pages: pdf.pages,
      hasFirstLine: pdf.text.includes(START),
      hasLastLine: pdf.text.includes(END),
      showsTheApp: pdf.text.includes(DECOY),
      showsThePortal: pdf.text.includes(PORTAL_DECOY),
      textStart: pdf.text.slice(0, 300),
      meanwhile,
      pageEvents: seen.events,
      hostsLeft: seen.hosts,
      native: seen.native,
    };
    console.log(`[print] ${name}: ${JSON.stringify(report[name])}`);
    return pdf;
  }

  function expectTheNote(name: string, pdf: Pdf): void {
    const problems: string[] = [];
    if (!(pdf.pages >= 3)) problems.push(`${pdf.pages} page(s), the note needs several`);
    if (!pdf.text.includes(START)) problems.push("the note's first line is missing");
    if (!pdf.text.includes(END)) problems.push("the note's last line is missing");
    if (pdf.text.includes(DECOY)) problems.push("the app's file tree is printed");
    if (pdf.text.includes(PORTAL_DECOY)) problems.push("a toast beside the app is printed");
    if (problems.length) throw new Error(`${name}: ${problems.join("; ")} — text starts with ${JSON.stringify(pdf.text.slice(0, 200))}`);
  }

  it("P1 prints the whole note, and nothing of the app", async () => {
    expectTheNote("P1", await printTo("P1", 0));
    expect((await trace()).hosts).toBe(0);
  });

  it("P2 prints the note after 65 s before the job (macOS)", async function () {
    this.timeout(240_000);
    expectTheNote("P2", await printTo("P2", 65_000));
  });

  it("P3 lets a print go that never answered: the next print prints whole, the late answer changes nothing (macOS)", async function () {
    this.timeout(240_000);
    await nativeCall("smoke_print_options", { holdAnswer: true });
    expectTheNote("P3a", await printTo("P3a", 0));
    // The job ran, but its answer is held back: the page's print still runs.
    await browser.waitUntil(async () => (await nativeLog()).includes("mac: answer held back"), { timeout: 30_000, interval: 250 });
    expect(await hostText()).toMatchObject({ hosts: 1 });

    const p3b = join(out, "P3b.pdf");
    expectTheNote(
      "P3b",
      await printTo("P3b", 20_000, {
        during: async () => {
          // The next print asked whether the first still runs, and started.
          await browser.waitUntil(async () => (await nativeLog()).some((l) => l.startsWith(`mac: print to ${p3b}`)), {
            timeout: 30_000,
            interval: 250,
            timeoutMsg: "the next print did not start",
          });
          const asked = (await nativeLog()).filter((l) => l.startsWith("mac: in progress"));
          const whileRunning = await hostText();
          // Now the late answer of the first print: it ends without an answer.
          const released = await nativeCall<number>("smoke_print_release_held");
          await browser.waitUntil(async () => (await nativeLog()).some((l) => l.startsWith("mac: answered Err")), { timeout: 30_000, interval: 250 });
          await browser.pause(1000);
          const afterLate = await hostText();
          expect(asked).toEqual(["mac: in progress Ok(false)"]);
          expect(whileRunning.hosts).toBe(1);
          expect(released).toBe(1);
          // The second print keeps its host.
          expect(afterLate.hosts).toBe(1);
          expect(afterLate.text).toContain(START);
          return { asked, whileRunning: whileRunning.hosts, released, afterLate: afterLate.hosts };
        },
      }),
    );
    const seen = await trace();
    expect(seen.hosts).toBe(0);
    // No window.print() fallback on macOS, late answer or not.
    expect(seen.events.filter((e) => e.startsWith("print()"))).toEqual([]);
  });

  it("P4 is one print while the panel is open, and cleans up when the sheet ends (macOS)", async function () {
    this.timeout(240_000);
    const before = (await nativeLog()).length;
    let failure: string | undefined;
    try {
      await printTo("P4", 30_000, {
        panel: true,
        during: async () => {
          await browser.waitUntil(async () => (await nativeLog()).slice(before).some((l) => l.startsWith("mac: operation to")), { timeout: 30_000, interval: 250 });
          await browser.pause(3000);
          const open = await nativeCall<boolean>("print_in_progress").catch((e: unknown) => String(e));
          // A second print while the panel is open.
          await browser.execute(() => window.dispatchEvent(new CustomEvent("plainva-print-active")));
          await browser.pause(2000);
          const operations = (await nativeLog()).slice(before).filter((l) => l.startsWith("mac: operation to")).length;
          return { open, operations, hosts: (await hostText()).hosts };
        },
      });
    } catch (e) {
      // Expected: the sheet ended from outside runs no job, so there is no PDF.
      failure = String(e);
    }
    const log = (await nativeLog()).slice(before);
    const p4 = report.P4 as { meanwhile?: { open: unknown; operations: number; hosts: number } } | undefined;
    report.P4 = { ...(p4 as Record<string, unknown> | undefined), failure, log };
    console.log(`[print] P4: ${JSON.stringify(report.P4)}`);
    expect(p4?.meanwhile).toEqual({ open: true, operations: 1, hosts: 1 });
    expect(log.filter((l) => l.startsWith("mac: answered"))).toHaveLength(1);
    await browser.waitUntil(async () => (await hostText()).hosts === 0, { timeout: 20_000, interval: 250 });
  });

  it("P5 is one print when a second print comes while the job renders (macOS)", async function () {
    this.timeout(300_000);
    const before = (await nativeLog()).length;
    const pdf = await printTo("P5", 0, {
      progress: true,
      during: async () => {
        // From the moment the print is asked for: ask the native side over
        // and over; the first time it says "in progress", print again. No print
        // panel, the progress panel on (as in a real print while the job renders).
        const asked = await browser.execute(async (from: number) => {
          const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
          const answers: string[] = [];
          const t0 = performance.now();
          while (performance.now() - t0 < 30_000) {
            const open = await internals.invoke("print_in_progress").then(
              (v) => v === true,
              () => false,
            );
            answers.push(String(open));
            if (open) {
              window.dispatchEvent(new CustomEvent("plainva-print-active"));
              return { answers, secondAfterMs: Math.round(performance.now() - t0) };
            }
            // Only this print's lines: the specs before answered long ago.
            const log = ((await internals.invoke("smoke_print_log")) as string[]).slice(from);
            if (log.some((l) => l.startsWith("mac: answered"))) return { answers, secondAfterMs: -1 };
            await new Promise((r) => setTimeout(r, 20));
          }
          return { answers, secondAfterMs: -1 };
        }, before);
        await browser.pause(2000);
        const log = (await nativeLog()).slice(before);
        return {
          ...asked,
          answers: asked.answers.length,
          // The read view the print clones; without it nothing prints.
          reader: await browser.execute(() => document.querySelector(".markdown-reader") !== null),
          started: log.some((l) => l.startsWith("mac: operation to")),
          sawRunning: asked.secondAfterMs >= 0,
          operations: log.filter((l) => l.startsWith("mac: operation to")).length,
          // Whether the progress panel hangs at the window as a sheet while the job renders.
          sheets: log.filter((l) => l.startsWith("mac: sheet at window")),
          // "In progress" before the first job's answer: the spec's question, then the second print's own.
          runningAnswersBeforeAnswer: (() => {
            const answered = log.findIndex((l) => l.startsWith("mac: answered"));
            return (answered < 0 ? log : log.slice(0, answered)).filter((l) => l === "mac: in progress Ok(true)").length;
          })(),
        };
      },
    });
    const log = (await nativeLog()).slice(before);
    const p5 = report.P5 as { meanwhile?: { sawRunning: boolean; operations: number; runningAnswersBeforeAnswer: number } } | undefined;
    report.P5 = { ...(p5 as Record<string, unknown> | undefined), log };
    console.log(`[print] P5: ${JSON.stringify(report.P5)}`);
    // A job that ended before the first question proves nothing: red, not green.
    expect(p5?.meanwhile?.sawRunning).toBe(true);
    expect(p5?.meanwhile?.runningAnswersBeforeAnswer).toBeGreaterThanOrEqual(2);
    expect(log.filter((l) => l.startsWith("mac: operation to"))).toHaveLength(1);
    expect(log.filter((l) => l.startsWith("mac: answered"))).toHaveLength(1);
    expectTheNote("P5", pdf);
    expect((await trace()).hosts).toBe(0);
  });

  it("P6 prints a note of 1000 sections from the live view whole, once, after its read view is drawn (macOS)", async function () {
    this.timeout(240_000);
    const probe: Record<string, unknown> = {};
    const t0 = Date.now();
    const since = () => Date.now() - t0;
    try {
      const before = (await nativeLog()).length;
      await $('[data-tree-path="print-huge.md"]').click();
      probe.opened = await browser
        .waitUntil(async () => browser.execute((title: string) => document.body.innerText.includes(title), HUGE_TITLE), { timeout: 60_000, interval: 500 })
        .then(() => since(), () => false);
      probe.readerBefore = await browser.execute(() => document.querySelector(".markdown-reader") !== null);
      const file = join(out, "P6.pdf");
      await browser.execute(
        async (path: string) => {
          const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
          await internals.invoke("smoke_print_to_file", { path, dwellMs: 0, panel: false, progress: false });
          // How long the read view takes to be drawn: the number behind the print's deadline (READER_WAIT_MS).
          const w = window as unknown as { __p6?: { readerMs?: number } };
          const t = performance.now();
          w.__p6 = {};
          const seen = () => {
            const reader = document.querySelector(".markdown-reader");
            if (reader && !reader.matches("[data-reader-pending]") && !reader.querySelector("[data-reader-pending]")) {
              w.__p6!.readerMs = Math.round(performance.now() - t);
              return true;
            }
            return false;
          };
          if (!seen()) {
            const watch = new MutationObserver(() => { if (seen()) watch.disconnect(); });
            watch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-reader-pending"] });
          }
          window.dispatchEvent(new CustomEvent("plainva-print-active"));
        },
        file,
      );
      const asked = since();
      probe.printStartedAfterMs = await browser
        .waitUntil(async () => (await nativeLog()).slice(before).some((l) => l.startsWith(`mac: print to ${file}`)), { timeout: 60_000, interval: 250 })
        .then(() => since() - asked, () => false);
      probe.readerAfter = await browser.execute(() => document.querySelector(".markdown-reader") !== null);
      probe.hosts = (await hostText()).hosts;
      const last = { size: -1 };
      probe.pdfAfterMs = await browser
        .waitUntil(() => finished(file, last), { timeout: 90_000, interval: 1000 })
        .then(() => since() - asked, () => false);
      if (probe.pdfAfterMs !== false) {
        const pdf = readPdf(file);
        probe.pages = pdf.pages;
        probe.hasLastParagraph = pdf.text.includes(`Paragraph ${HUGE_SECTIONS} of a long note`);
      }
      probe.native = (await nativeLog()).slice(before);
      probe.readerDrawnMs = await browser.execute(() => (window as unknown as { __p6?: { readerMs?: number } }).__p6?.readerMs ?? null);
      // Let a print still running end, so nothing after this spec meets it.
      await browser.waitUntil(async () => (await hostText()).hosts === 0, { timeout: 60_000, interval: 500 }).catch(() => undefined);
    } catch (e) {
      probe.error = String(e);
    }
    report.P6 = probe;
    console.log(`[print] P6 probe: ${JSON.stringify(probe)}`);
    // Until 0.9.4 this note silently printed nothing: the print looked for the
    // read view after two frames, and it came later.
    expect(probe.error).toBeUndefined();
    expect(probe.readerBefore).toBe(false);
    expect(typeof probe.printStartedAfterMs).toBe("number");
    expect(typeof probe.pdfAfterMs).toBe("number");
    expect(probe.hasLastParagraph).toBe(true);
    expect((probe.native as string[]).filter((l) => l.startsWith("mac: print to")).length).toBe(1);
    expect((await hostText()).hosts).toBe(0);
  });
});
