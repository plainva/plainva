// The oracle "with the worker against without" (`caldav-expansion-worker.test.ts`),
// run in a child process so that `TZ` decides the device's zone: every object of
// the measurement's corpus (`scripts/perf/caldavExpansionBench.ts`: the aimed
// shapes, random series, an ordinary calendar) through `workerExpander` with a
// real `worker_threads` thread, and through `inThreadExpander`. Prints one JSON
// line: how many, how many alike (rows key for key, cuts, kind of error), and
// the first that differ.
import { isDeepStrictEqual } from "node:util";
import { Worker } from "node:worker_threads";
import { fileURLToPath } from "node:url";
import { inThreadExpander, workerExpander, type CalDavExpandJob, type ExpansionWorker } from "../../src/pim/caldavExpansion.ts";
import { forms, ordinaryCalendar, randomObjects, RANGE_END, RANGE_START } from "../../scripts/perf/caldavExpansionBench.ts";

const threadFile = fileURLToPath(new URL("./caldav-expansion-thread.ts", import.meta.url));
const spawn = (): ExpansionWorker => {
  const thread = new Worker(threadFile, { execArgv: ["--import", "tsx"] });
  const worker: ExpansionWorker = {
    onmessage: null,
    onerror: null,
    postMessage: (request) => thread.postMessage(request),
    terminate: () => void thread.terminate(),
  };
  thread.on("message", (data) => worker.onmessage?.({ data }));
  thread.on("error", (error) => worker.onerror?.(error));
  return worker;
};

const objects = [...forms(), ...[1, 2, 3, 4].flatMap((seed) => randomObjects(seed, 25)), ...ordinaryCalendar(200, 7)];
const jobs: CalDavExpandJob[] = objects.map((o, i) => ({ ics: o.ics, calendarId: "cal", href: `/cal/${i}.ics`, etag: i % 3 === 0 ? undefined : `"${i}"`, rangeStartTs: RANGE_START, rangeEndTs: RANGE_END }));
// The deadline is not what is compared here: long enough for any shape on a slow runner.
const expander = workerExpander({ spawn, deadlineMs: 120_000 });
const viaWorker = await expander.expand(jobs);
const here = await inThreadExpander.expand(jobs);
const differ = jobs.map((_, i) => i).filter((i) => !isDeepStrictEqual(viaWorker[i], here[i]));
const rows = here.reduce((n, r) => n + ("rows" in r ? r.rows.length : 0), 0);
process.stdout.write(JSON.stringify({ tz: process.env.TZ, objects: jobs.length, rows, alike: jobs.length - differ.length, differ: differ.slice(0, 5).map((i) => objects[i]!.name) }));
process.exit(0);
