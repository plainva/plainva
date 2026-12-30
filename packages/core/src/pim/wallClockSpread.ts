/**
 * How far two readings of the same wall clock can lie apart: the earliest offset from UTC (-12:00) against the
 * latest (+14:00). An all-day or floating time is a wall clock, and Plainva and a provider may put it into
 * different zones: Google an all-day event into the calendar's zone (Plainva: midnight UTC), a CalDAV server a
 * DATE or a floating time into its own (RFC 4791 7.3 lets it choose; Plainva: the device's), Graph an all-day event
 * into the event's zone (Plainva: midnight UTC). Whatever the zones, the provider's instant of such a time lies
 * within this of Plainva's, so near the edges of the cache's window the provider may list an event Plainva places
 * outside, or leave out one Plainva places inside (review 2026-12-29, H1 and F-B).
 */
export const WALL_CLOCK_SPREAD_MS = 26 * 3_600_000;
