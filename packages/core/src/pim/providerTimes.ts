import type { PimProviderId } from "./types.js";

/**
 * Whether a provider's timed events are fixed instants, read the same in every zone (anker-nach-zonenwechsel,
 * review 2026-12-30, F9). CalDAV also has floating times and times in a zone without its definition, which a device
 * reads in its own zone; the others give instants (Google and Microsoft in UTC, the device calendar as epoch values).
 * Typed over every provider: a new one is a decision here, never "fixed" by default.
 *
 * Read by the entry reconcile (a row of such an account stored before the cache knew its zone holds in every zone)
 * and by the worker (only a provider with floating times keeps the zone of its last full refresh in the cursor).
 */
export const PIM_PROVIDER_FIXED_TIMES: Readonly<Record<PimProviderId, boolean>> = {
  "caldav": false,
  "google": true,
  "microsoft": true,
  "device": true,
};

/** Whether the provider is known and its times are fixed instants. An unknown provider is not. */
export function hasFixedTimes(provider: string | undefined): boolean {
  return provider !== undefined && Object.prototype.hasOwnProperty.call(PIM_PROVIDER_FIXED_TIMES, provider) && PIM_PROVIDER_FIXED_TIMES[provider as PimProviderId];
}
