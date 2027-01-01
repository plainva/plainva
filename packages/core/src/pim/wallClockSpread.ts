/**
 * How far two readings of the same wall clock can lie apart. An all-day or floating time is a wall clock, and
 * Plainva and a provider may put it into different zones: Google an all-day event into the calendar's zone
 * (Plainva: midnight UTC), a CalDAV server a DATE or a floating time into its own (RFC 4791 7.3 lets it choose;
 * Plainva: the device's), Graph an all-day event into the event's zone (Plainva: midnight UTC), and two devices, or
 * one before and after a flight, each into their own (review 2026-12-29, H2). Whatever the zones, the provider's
 * instant of such a time lies within this of Plainva's, so near the edges of the cache's window the provider may
 * list an event Plainva places outside, or leave out one Plainva places inside (review 2026-12-29, H1 and F-B).
 *
 * The zones in use today run from -12:00 to +14:00 (26 hours). A time with a TZID is read by the object's own
 * VTIMEZONE where it has one, which a server may ignore for its own zone data of that name; ical.js keeps any offset
 * from -12:59 to +14:00 (`UtcOffset` wraps others), so such a reading can lie 26 hours 59 minutes from the server's
 * (review 2026-12-29, F-1: a VTIMEZONE of -12:59 under the name Pacific/Kiritimati). Hence 27 hours.
 */
export const WALL_CLOCK_SPREAD_MS = 27 * 3_600_000;
