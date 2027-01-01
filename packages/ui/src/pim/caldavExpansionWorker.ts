import { serveExpansionRequest, type ExpansionReply, type ExpansionRequest } from "@plainva/core";

/**
 * The expansion of CalDAV objects on a thread of its own (`caldavExpander.ts`,
 * `caldavExpansion.ts` in the core): each object of a bundle expanded as a
 * pull expands it on its own thread, and answered as soon as it is done, as
 * JSON text. It holds nothing between bundles but ical.js itself.
 */

const scope = self as unknown as { onmessage: ((event: { data: unknown }) => void) | null; postMessage(message: ExpansionReply): void };

scope.onmessage = (event) => serveExpansionRequest(event.data as ExpansionRequest, (reply) => scope.postMessage(reply));
scope.postMessage({ ready: true });
