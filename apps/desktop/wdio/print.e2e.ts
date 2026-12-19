import { browser, $ } from "@wdio/globals";
import { execFileSync } from "node:child_process";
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
 *      nothing of the app around it (a note name that only the file tree shows)
 *  P2  macOS: the same after 65 s in the panel — longer than any fixed
 *      clean-up time the page ever had (60 s until 2026-12)
 *
 * The proof is the PDF file, read by this process: on macOS through PDFKit
 * (JavaScript for Automation), on Linux with poppler's `pdfinfo` and
 * `pdftotext`. Windows is not here: WebView2 has no way to print to a file
 * from `window.print()` without its dialog.
 */

const isMac = process.platform === "darwin";
const isLinux = process.platform === "linux";
const START = "print-first-line-7fd2";
const END = "print-last-line-9c41";
/** Only the file tree shows this name; the note to print never says it. */
const DECOY = "print-decoy-sidebar";
const SECTIONS = 120;

function longNote(): string {
  const lines = [`# Print smoke`, "", START, ""];
  for (let i = 1; i <= SECTIONS; i += 1) {
    lines.push(`## Section ${i}`, "", `Paragraph ${i} of a long note. It is long enough to need many pages when it is printed, and every section says so again.`, "");
  }
  lines.push(END, "");
  return lines.join("\n");
}

type Pdf = { pages: number; text: string };

function readPdf(file: string): Pdf {
  if (isMac) {
    const script =
      `ObjC.import('PDFKit');` +
      `var doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(${JSON.stringify(file)}));` +
      `doc.isNil() ? 'null' : JSON.stringify({ pages: Number(doc.pageCount), text: ObjC.unwrap(doc.string) || '' });`;
    const out = mac.osa(script, "JavaScript");
    if (out === "null") throw new Error(`PDFKit cannot open ${file}`);
    return JSON.parse(out) as Pdf;
  }
  const info = execFileSync("pdfinfo", [file], { encoding: "utf8" });
  const pages = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1] ?? NaN);
  const text = execFileSync("pdftotext", ["-layout", file, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { pages, text };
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

describe("print / save as PDF", () => {
  let vault = "";
  let out = "";
  const report: Record<string, unknown> = {};

  before(async function () {
    if (!isMac && !isLinux) this.skip();
    vault = process.env.PLAINVA_SMOKE_VAULT ?? "";
    if (!vault) throw new Error("PLAINVA_SMOKE_VAULT is not set (wdio.conf onPrepare)");
    out = mkdtempSync(join(tmpdir(), "plainva-print-"));
    writeFileSync(join(vault, "print-long.md"), longNote(), "utf8");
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

  async function printTo(name: string, dwellMs: number): Promise<Pdf> {
    const file = join(out, `${name}.pdf`);
    await browser.execute(
      async (path: string, dwell: number) => {
        const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args?: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
        await internals.invoke("smoke_print_to_file", { path, dwellMs: dwell });
        // The command palette's way to "Print / Save as PDF…" (the editor menu takes the same handler).
        window.dispatchEvent(new CustomEvent("plainva-print-active"));
      },
      file,
      dwellMs,
    );
    const started = Date.now();
    const last = { size: -1 };
    try {
      await browser.waitUntil(() => finished(file, last), { timeout: dwellMs + 90_000, interval: 1000 });
    } catch {
      const seen = await trace().catch((e: unknown) => String(e));
      report[name] = { dwellMs, noPdf: true, seen };
      throw new Error(`no finished PDF at ${file}; the page saw ${JSON.stringify(seen)}`);
    }
    const pdf = readPdf(file);
    const seen = await trace();
    report[name] = {
      dwellMs,
      writtenAfterMs: Date.now() - started,
      pages: pdf.pages,
      hasFirstLine: pdf.text.includes(START),
      hasLastLine: pdf.text.includes(END),
      showsTheApp: pdf.text.includes(DECOY),
      textStart: pdf.text.slice(0, 300),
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
    if (problems.length) throw new Error(`${name}: ${problems.join("; ")} — text starts with ${JSON.stringify(pdf.text.slice(0, 200))}`);
  }

  it("P1 prints the whole note, and nothing of the app", async () => {
    expectTheNote("P1", await printTo("P1", 0));
  });

  it("P2 prints the note after 65 s in the panel (macOS)", async function () {
    if (!isMac) this.skip();
    this.timeout(240_000);
    expectTheNote("P2", await printTo("P2", 65_000));
  });
});
