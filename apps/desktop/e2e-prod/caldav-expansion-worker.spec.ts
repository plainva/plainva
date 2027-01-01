import { readdirSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { test, expect } from '../e2e/fixtures/clockedTest';
import { decodeExpandResult, inThreadExpander, type CalDavExpandJob } from '../../../packages/core/src/pim/caldavExpansion';

/**
 * The CalDAV expansion worker of the production bundle loads in the browser and expands a pull's objects as the main
 * thread does (2026-12-28; `packages/ui/src/pim/caldavExpansionWorker.ts`, `workerExpander` in the core). After a
 * deadline is missed nothing falls back to the main thread, so a worker that does not load would leave a calendar's
 * series unread: this talks to the built file alone. It must say it is ready, answer every object of the bundle in
 * order, and each answer must read back as the main thread's result, key for key — the rows of a series with a zone,
 * an exception and a moved occurrence, of an all-day event, of a monthly rule from 1995, and the error of an object
 * ical.js cannot read. An error, no load or no answer fails the test.
 */
const ASSETS = fileURLToPath(new URL('../dist/assets/', import.meta.url));

const calendar = (uid: string, body: string[]) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//t//EN', ...body.map((l) => l.replace('@UID', uid)), 'END:VCALENDAR', ''].join('\r\n');
const BERLIN = ['BEGIN:VTIMEZONE', 'TZID:Europe/Berlin', 'BEGIN:STANDARD', 'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'END:STANDARD', 'BEGIN:DAYLIGHT', 'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'END:DAYLIGHT', 'END:VTIMEZONE'];
const OBJECTS = [
  calendar('weekly', [...BERLIN, 'BEGIN:VEVENT', 'UID:@UID', 'SUMMARY:Jour fixe', 'DTSTART;TZID=Europe/Berlin:20261103T090000', 'DTEND;TZID=Europe/Berlin:20261103T100000', 'RRULE:FREQ=WEEKLY;COUNT=20', 'EXDATE;TZID=Europe/Berlin:20261117T090000', 'END:VEVENT', 'BEGIN:VEVENT', 'UID:@UID', 'RECURRENCE-ID;TZID=Europe/Berlin:20261124T090000', 'SUMMARY:Moved', 'DTSTART;TZID=Europe/Berlin:20261124T140000', 'DTEND;TZID=Europe/Berlin:20261124T150000', 'END:VEVENT']),
  calendar('allday', ['BEGIN:VEVENT', 'UID:@UID', 'SUMMARY:Feiertag', 'DTSTART;VALUE=DATE:20261225', 'DTEND;VALUE=DATE:20261226', 'END:VEVENT']),
  calendar('monthly', ['BEGIN:VEVENT', 'UID:@UID', 'SUMMARY:Monthly', 'DTSTART:19950105T090000Z', 'DURATION:PT30M', 'RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', 'END:VEVENT']),
  'BEGIN:VCALENDAR\r\nnot ics',
];
const JOBS: CalDavExpandJob[] = OBJECTS.map((ics, i) => ({ ics, calendarId: 'https://cloud.example.org/cal/', href: `https://cloud.example.org/cal/${i}.ics`, etag: `"${i}"`, rangeStartTs: Date.parse('2026-10-01T00:00:00Z'), rangeEndTs: Date.parse('2027-12-01T00:00:00Z') }));

test('the CalDAV expansion worker of the production bundle loads and expands as the main thread does', async ({ page }) => {
  test.setTimeout(120_000);
  const workers = readdirSync(ASSETS).filter((file) => /^caldavExpansionWorker.*\.js$/.test(file));
  expect(workers, 'one worker file in the bundle').toHaveLength(1);
  await page.route('**/__worker_probe', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/__worker_probe');
  const answers = await page.evaluate(
    async ({ url, jobs }) =>
      await new Promise<unknown[]>((resolve) => {
        const got: unknown[] = [];
        const worker = new Worker(url, { type: 'module' });
        const timer = setTimeout(() => resolve([...got, { failed: 'no answer in 60 s' }]), 60_000);
        worker.onerror = (event) => {
          clearTimeout(timer);
          resolve([...got, { failed: String((event as ErrorEvent).message || 'error') }]);
        };
        worker.onmessage = (event) => {
          got.push(event.data);
          if ((event.data as { ready?: boolean }).ready) worker.postMessage({ bundle: 4, jobs });
          else if (got.length > jobs.length) {
            clearTimeout(timer);
            worker.terminate();
            resolve(got);
          }
        };
      }),
    { url: `/assets/${workers[0]}`, jobs: JOBS },
  );
  expect(answers[0]).toEqual({ ready: true });
  const replies = answers.slice(1) as Array<{ bundle: number; index: number; text: string }>;
  expect(replies.map((r) => [r.bundle, r.index])).toEqual(JOBS.map((_, i) => [4, i]));
  const here = await inThreadExpander.expand(JOBS);
  expect(here.filter((r) => 'rows' in r && r.rows.length > 0)).toHaveLength(3);
  expect(here.filter((r) => 'error' in r)).toHaveLength(1);
  replies.forEach((r, i) => expect(isDeepStrictEqual(decodeExpandResult(r.text), here[i]), `object ${i}`).toBe(true));
});
