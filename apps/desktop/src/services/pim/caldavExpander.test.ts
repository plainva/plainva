// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { inThreadExpander } from "@plainva/core";
import { sharedCalDavExpander, spawnCalDavExpansionWorker } from "../../../../../packages/ui/src/pim/caldavExpander";
import { clearDiagnosticsForTests, getDiagnostics } from "../../../../../packages/ui/src/services/diagnosticsLog";

const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", "UID:a", "SUMMARY:Once", "DTSTART:20261210T090000Z", "DTEND:20261210T100000Z", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
const job = { ics, calendarId: "cal", href: "/cal/a.ics", etag: '"1"', rangeStartTs: Date.parse("2026-12-01T00:00:00Z"), rangeEndTs: Date.parse("2027-01-01T00:00:00Z") };

describe("the session's CalDAV expander", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    clearDiagnosticsForTests();
  });

  it("is one for the session, and where no worker can be had it expands on this thread as before and says so once", async () => {
    vi.stubGlobal("Worker", undefined);
    expect(spawnCalDavExpansionWorker()).toBeNull();
    const expander = sharedCalDavExpander();
    expect(sharedCalDavExpander()).toBe(expander);
    expect(await expander.expand([job])).toEqual(await inThreadExpander.expand([job]));
    await expander.expand([job]);
    expect(getDiagnostics().filter((d) => d.message.includes("caldav"))).toHaveLength(1);
  });

  it("starts its worker as a module worker of its own", () => {
    const made: Array<{ url: string; options: unknown }> = [];
    vi.stubGlobal("Worker", class {
      constructor(url: URL, options: unknown) {
        made.push({ url: String(url), options });
      }
    });
    expect(spawnCalDavExpansionWorker()).not.toBeNull();
    expect(made).toHaveLength(1);
    expect(made[0]!.url).toMatch(/\/pim\/caldavExpansionWorker\.ts(\?|$)/);
    expect(made[0]!.options).toEqual({ type: "module", name: "plainva-caldav-expansion" });
  });
});
