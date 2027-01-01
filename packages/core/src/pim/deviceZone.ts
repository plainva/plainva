/**
 * The device's zone, as the name the engine resolves (anker-nach-zonenwechsel, 2026-12-30).
 *
 * A floating time, and a TZID the object carries no VTIMEZONE for, is read in the zone of the device that expands
 * it: its instants depend on that zone and on nothing else. Two readings in the same named zone give the same
 * instants, on either side of a summer-time change too (the name carries its rules), so the name is what a row
 * records and what a change of zone is judged by; the offset of the moment adds nothing and would change twice a
 * year. Limits, named: two names with the same rules (Europe/Berlin, Europe/Paris) count as different, which costs
 * one full refresh; a tzdata update that changes a zone's rules under the same name is not seen.
 *
 * Where the engine resolves no name, the offsets of a winter and a summer moment of this year stand for it.
 */
export function deviceZone(): string {
  const name = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (name) return name;
  const year = new Date().getFullYear();
  return `offsets:${new Date(year, 0, 1).getTimezoneOffset()}/${new Date(year, 6, 1).getTimezoneOffset()}`;
}
