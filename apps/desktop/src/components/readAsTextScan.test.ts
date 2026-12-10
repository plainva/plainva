// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { NOTE_BUDGET, readAsTextParts, setNoteBudget, type BoundedRange } from "@plainva/core";
import { readAsText, readAsTextField, SCAN_PAUSE_MS } from "../../../../packages/ui/src/components/readAsText";
import { noteScanner, resetScanFallBackNotice, SCAN_DEADLINE_MS, scanHere, type ReadAsTextReply, type ReadAsTextRequest, type ReadAsTextState } from "../../../../packages/ui/src/components/readAsTextScan";
import { clearDiagnosticsForTests, getDiagnostics } from "../../../../packages/ui/src/services/diagnosticsLog";

// Every scan the editor's thread makes passes here: a count of the work on that thread, not of the time alone.
vi.mock("@plainva/core", async (importOriginal) => {
  const core = await importOriginal<typeof import("@plainva/core")>();
  return { ...core, readAsTextParts: vi.fn(core.readAsTextParts) };
});

/**
 * The editor's scan after a pause in typing runs on a thread of its own
 * (review of L14, round eight: it held the editor's thread for most of a
 * second at every pause at a journal of 300 KB with the phone's budget; `main`
 * has no such scan). Both shells build the editor from the one session, with
 * the one scanner. Its stretches move with what is typed while it runs; a
 * later scan replaces one that waited; a worker that fails hands the scan back
 * to the editor's thread.
 */

// A tenth of the phone's budget, and a note twice over it: the scanner's ways are the budget's at any size, and the
// file's scans of a note over the phone's own budget took a unit job past `main`'s longest (review of L14, round ten).
const BUDGET = NOTE_BUDGET / 10;

beforeEach(() => {
  vi.useFakeTimers();
  setNoteBudget(BUDGET);
  resetScanFallBackNotice();
  clearDiagnosticsForTests();
});
afterEach(() => {
  vi.useRealTimers();
  setNoteBudget(NOTE_BUDGET);
});

/** A note over the budget: a list of linked tasks. */
const note = `# Title\n\nBefore [[Kept]].\n\n${Array.from({ length: 4_000 }, (_, i) => `- [ ] item ${i} [[Note ${i}]]`).join("\n")}\n\nThe end.\n`;

/** A worker in this thread that answers when told: the scan as `scanHere` reads it, or an error. */
function heldWorker() {
  const asked: ReadAsTextRequest[] = [];
  const worker = {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    onerror: null as ((event: unknown) => void) | null,
    terminated: false,
    postMessage(request: ReadAsTextRequest) {
      asked.push(request);
    },
    terminate() {
      worker.terminated = true;
    },
  };
  const answer = (index = asked.length - 1) => {
    const request = asked[index];
    setNoteBudget(request.budget);
    const state = scanHere(request.text, request.previous);
    worker.onmessage?.({ data: { id: request.id, ...state } satisfies ReadAsTextReply });
  };
  const fail = (index = asked.length - 1) => worker.onmessage?.({ data: { id: asked[index].id, error: "a fault" } satisfies ReadAsTextReply });
  return { worker, asked, answer, fail };
}

describe("the editor's scan after a pause in typing", () => {
  it("leaves the editor's thread at the pause and takes the worker's stretches, moved with what was typed meanwhile", async () => {
    expect.hasAssertions();
    const held = heldWorker();
    const seen: ReadAsTextState[] = [];
    // Opened as it is where no worker can be had: scanned as it opens (the test after the next covers the other way).
    const view = new EditorView({ state: EditorState.create({ doc: note, extensions: [readAsText((state) => seen.push(state), () => noteScanner(() => held.worker), false)] }) });
    const opened = view.state.field(readAsTextField).ranges;
    expect(opened.length).toBeGreaterThan(0);
    // An edit in front of the list, then the pause: the scan is asked of the worker, and the editor reads nothing itself.
    view.dispatch({ changes: { from: 0, insert: "AB " } });
    await vi.advanceTimersByTimeAsync(SCAN_PAUSE_MS);
    expect(held.asked).toHaveLength(1);
    expect(held.asked[0].text).toBe(view.state.doc.toString());
    expect(held.asked[0].budget).toBe(BUDGET);
    // Until the worker answers, the stretches are those of the opened note, moved with the edit.
    expect(view.state.field(readAsTextField).ranges[0].from).toBe(opened[0].from + 3);
    // Typed while it runs: the worker's stretches arrive for the text it was given, and move with these edits.
    view.dispatch({ changes: { from: 0, insert: "1234567" } });
    held.answer();
    await vi.advanceTimersByTimeAsync(0);
    const expected = readAsTextParts(view.state.doc.toString(), undefined, view.state.field(readAsTextField).ranges);
    expect(view.state.field(readAsTextField).ranges.map((range) => range.from)).toEqual(expected.ranges.map((range) => range.from));
    expect(view.state.field(readAsTextField).ranges[0].from).toBe(opened[0].from + 10);
    view.destroy();
    expect(held.worker.terminated).toBe(true);
  });

  it("opens a note without a scan on the editor's thread where a worker can be had, and asks the worker at once", async () => {
    expect.hasAssertions();
    // The scan of the opened note held the editor's thread as long as one at a pause (review of L14, round nine:
    // 1.8 s at a journal of 300 KB, Chromium at a quarter of the speed): with a worker it runs there too.
    const held = heldWorker();
    const seen: ReadAsTextState[] = [];
    const view = new EditorView({ state: EditorState.create({ doc: note, extensions: [readAsText((state) => seen.push(state), () => noteScanner(() => held.worker), true)] }) });
    // Opened with no stretches yet — drawn as `main` draws it — and nothing scanned here.
    expect(view.state.field(readAsTextField).ranges).toEqual([]);
    expect(seen.map((state) => state.ranges.length)).toEqual([0]);
    await vi.advanceTimersByTimeAsync(0);
    expect(held.asked).toHaveLength(1);
    expect(held.asked[0].previous).toBeUndefined();
    // Typed before the answer: its stretches move with the edit.
    view.dispatch({ changes: { from: 0, insert: "12345" } });
    held.answer(0);
    await vi.advanceTimersByTimeAsync(0);
    const opened = scanHere(note);
    expect(opened.ranges.length).toBeGreaterThan(0);
    expect(view.state.field(readAsTextField).ranges.map((range) => range.from)).toEqual(opened.ranges.map((range) => range.from + 5));
    expect(seen[seen.length - 1]?.ranges.length).toBe(opened.ranges.length);
    view.destroy();
  });

  it("scans the opened note as it opens where no worker can be had", () => {
    expect.hasAssertions();
    const view = new EditorView({ state: EditorState.create({ doc: note, extensions: [readAsText(undefined, () => noteScanner(() => null), false)] }) });
    expect(view.state.field(readAsTextField).ranges).toEqual(scanHere(note).ranges);
    view.destroy();
  });

  it("drops a scan a later one replaced, and runs only the newest of those that waited", async () => {
    expect.hasAssertions();
    const held = heldWorker();
    const scanner = noteScanner(() => held.worker);
    const [a, b, c] = [`${note}a`, `${note}b`, `${note}c`];
    const first = scanner.scan(a, []);
    const second = scanner.scan(b, []);
    const third = scanner.scan(c, []);
    expect(held.asked.map((request) => request.text)).toEqual([a]);
    await expect(second).resolves.toBeNull();
    held.answer(0);
    await expect(first).resolves.toEqual(scanHere(a));
    expect(held.asked.map((request) => request.text)).toEqual([a, c]);
    held.answer(1);
    await expect(third).resolves.toEqual(scanHere(c));
  });

  it("scans on the editor's thread where the worker fails, the scan it failed included", async () => {
    expect.hasAssertions();
    const held = heldWorker();
    const scanner = noteScanner(() => held.worker);
    const failed = scanner.scan(note, []);
    held.fail();
    await expect(failed).resolves.toEqual(scanHere(note));
    expect(held.worker.terminated).toBe(true);
    // From then on, at once.
    expect(scanner.scan(`${note}x`, [])).toEqual(scanHere(`${note}x`));
    // And where no worker can be had at all.
    expect(noteScanner(() => null).scan(`${note}y`, [])).toEqual(scanHere(`${note}y`));
    // Said once in the diagnostics, without the note's text — once a session: another worker that then does not
    // answer adds no second line.
    const said = () => getDiagnostics().filter((entry) => entry.source === "read-as-text").map((entry) => entry.message);
    expect(said()).toEqual(["the editor's scan runs on its own thread from now on: the worker threw"]);
    const second = heldWorker();
    void noteScanner(() => second.worker).scan(`${note}w`, []);
    await vi.advanceTimersByTimeAsync(SCAN_DEADLINE_MS);
    expect(said()[0]).toBe("the editor's scan runs on its own thread from now on: the worker threw");
    expect(said().filter((message) => message.startsWith("the editor's scan runs on its own thread"))).toHaveLength(1);
  });

  it("runs only the newest scan on the editor's thread where the worker fails, once", async () => {
    expect.hasAssertions();
    const held = heldWorker();
    const scanner = noteScanner(() => held.worker);
    const running = scanner.scan(`${note}a`, []);
    const newest = scanner.scan(`${note}b`, []);
    vi.mocked(readAsTextParts).mockClear();
    held.fail(0);
    await expect(running).resolves.toBeNull();
    await expect(newest).resolves.toEqual(scanHere(`${note}b`));
    // `scanHere` reads twice; the answer above two more: the failure itself scanned the newest note once.
    expect(vi.mocked(readAsTextParts)).toHaveBeenCalledTimes(4);
  });

  it("stops a worker that does not answer within its deadline, scans nothing on the editor's thread, and starts another", async () => {
    expect.hasAssertions();
    // Review of L14, round nine, F-2: a worker that hung kept every later scan waiting, with no word. Round ten, F-2:
    // the editor's thread then scanned what the worker had not finished — the notes a scan takes longest, on the phone
    // until the system says the app does not respond — and the editor never had a worker again.
    const workers: ReturnType<typeof heldWorker>[] = [];
    const scanner = noteScanner(() => {
      workers.push(heldWorker());
      return workers[workers.length - 1].worker;
    });
    const kept: BoundedRange[] = [{ from: 10, to: 20, block: true }];
    const hung = scanner.scan(note, kept);
    await vi.advanceTimersByTimeAsync(SCAN_DEADLINE_MS - 1);
    expect(workers[0].worker.terminated).toBe(false);
    vi.mocked(readAsTextParts).mockClear();
    await vi.advanceTimersByTimeAsync(1);
    // No scan on this thread: the stretches so far stay, and the whole note is reported unread.
    expect(vi.mocked(readAsTextParts)).not.toHaveBeenCalled();
    await expect(hung).resolves.toEqual({ ranges: kept, unread: [{ from: 0, to: note.length }] });
    expect(workers[0].worker.terminated).toBe(true);
    expect(getDiagnostics().filter((entry) => entry.source === "read-as-text").map((entry) => entry.message)).toEqual([`the editor's scan worker did not answer in ${SCAN_DEADLINE_MS / 1000} s; it is started anew, and the note is reported as not read for its links until a scan answers`]);
    // The next scan runs on a new worker, which answers it.
    const next = scanner.scan(`${note}x`, []);
    expect(workers).toHaveLength(2);
    expect(workers[1].asked.map((request) => request.text)).toEqual([`${note}x`]);
    workers[1].answer();
    await expect(next).resolves.toEqual(scanHere(`${note}x`));
    expect(workers[1].worker.terminated).toBe(false);
  });

  it("hands a scan that waited behind one the worker missed to the new worker, with twice the deadline", async () => {
    expect.hasAssertions();
    const workers: ReturnType<typeof heldWorker>[] = [];
    const scanner = noteScanner(() => {
      workers.push(heldWorker());
      return workers[workers.length - 1].worker;
    });
    const hung = scanner.scan(note, []);
    const waited = scanner.scan(`${note}z`, []);
    vi.mocked(readAsTextParts).mockClear();
    await vi.advanceTimersByTimeAsync(SCAN_DEADLINE_MS);
    expect(vi.mocked(readAsTextParts)).not.toHaveBeenCalled();
    await expect(hung).resolves.toBeNull();
    expect(workers).toHaveLength(2);
    expect(workers[1].asked.map((request) => request.text)).toEqual([`${note}z`]);
    // The new worker has twice the time: not stopped at the first deadline, stopped at the second.
    await vi.advanceTimersByTimeAsync(2 * SCAN_DEADLINE_MS - 1);
    expect(workers[1].worker.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(workers[1].worker.terminated).toBe(true);
    expect(vi.mocked(readAsTextParts)).not.toHaveBeenCalled();
    await expect(waited).resolves.toEqual({ ranges: [], unread: [{ from: 0, to: note.length + 1 }] });
    // A worker that answers in time is not stopped.
    const next = heldWorker();
    const answered = noteScanner(() => next.worker).scan(note, []);
    await vi.advanceTimersByTimeAsync(SCAN_DEADLINE_MS / 2);
    next.answer();
    await expect(answered).resolves.toEqual(scanHere(note));
    await vi.advanceTimersByTimeAsync(2 * SCAN_DEADLINE_MS);
    expect(next.worker.terminated).toBe(false);
  });

  it("scans nothing on the editor's thread once a worker missed a deadline: no worker to be had, or a new one that fails", async () => {
    expect.hasAssertions();
    // Review of L14, round ten, F-2: after a miss the waiting scan, a later one with no worker, and one whose new
    // worker failed were scanned on the editor's thread — the very note the worker had not finished.
    const workers: Array<ReturnType<typeof heldWorker> | null> = [];
    let give: Array<"worker" | "none"> = [];
    const scanner = noteScanner(() => {
      const held = give.shift() === "none" ? null : heldWorker();
      workers.push(held);
      return held?.worker ?? null;
    });
    give = ["worker", "none"];
    const hung = scanner.scan(note, []);
    const waited = scanner.scan(`${note}a`, []);
    vi.mocked(readAsTextParts).mockClear();
    await vi.advanceTimersByTimeAsync(SCAN_DEADLINE_MS);
    // 1. The waiting scan, with no worker to be had: not scanned here.
    await expect(hung).resolves.toBeNull();
    await expect(waited).resolves.toEqual({ ranges: [], unread: [{ from: 0, to: note.length + 1 }] });
    // 2. A later scan, again with no worker: not scanned here either, at once.
    give = ["none"];
    expect(scanner.scan(`${note}b`, [])).toEqual({ ranges: [], unread: [{ from: 0, to: note.length + 1 }] });
    // 3. The next one gets a worker again; that worker fails: not scanned here, and the next scan asks for a worker.
    give = ["worker"];
    const failing = scanner.scan(`${note}c`, []);
    const fresh = workers[workers.length - 1]!;
    expect(fresh.asked.map((request) => request.text)).toEqual([`${note}c`]);
    fresh.fail();
    await expect(failing).resolves.toEqual({ ranges: [], unread: [{ from: 0, to: note.length + 1 }] });
    expect(fresh.worker.terminated).toBe(true);
    // A worker that fails to load, after the miss: the same.
    give = ["worker"];
    const loading = scanner.scan(`${note}d`, []);
    workers[workers.length - 1]!.worker.onerror?.({});
    await expect(loading).resolves.toEqual({ ranges: [], unread: [{ from: 0, to: note.length + 1 }] });
    expect(vi.mocked(readAsTextParts)).not.toHaveBeenCalled();
    // And a worker that answers is taken again.
    give = ["worker"];
    const answered = scanner.scan(`${note}e`, []);
    workers[workers.length - 1]!.answer();
    await expect(answered).resolves.toEqual(scanHere(`${note}e`));
    // No line says the scans run on the editor's thread.
    expect(getDiagnostics().filter((entry) => entry.source === "read-as-text").map((entry) => entry.message)).toEqual([`the editor's scan worker did not answer in ${SCAN_DEADLINE_MS / 1000} s; it is started anew, and the note is reported as not read for its links until a scan answers`]);
  });

  it("starts no worker for a note its budget can never reach", () => {
    expect.hasAssertions();
    // Review of L14, round nine, F-3: a worker, and a copy of the text at every scan, for every note opened.
    let started = 0;
    const scanner = noteScanner(() => {
      started++;
      return heldWorker().worker;
    });
    const small = "# A note\n\nA few lines [[Link]] and a #tag.\n";
    expect(scanner.scan(small, [])).toEqual(scanHere(small));
    expect(started).toBe(0);
    void scanner.scan(note, []);
    expect(started).toBe(1);
  });
});
