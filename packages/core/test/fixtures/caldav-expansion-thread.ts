// The expansion worker of the oracle (`caldav-expansion-oracle.ts`) on a
// `worker_threads` thread: what the shells' Web Worker does, with Node's port.
import { parentPort } from "node:worker_threads";
import { serveExpansionRequest, type ExpansionRequest } from "../../src/pim/caldavExpansion.ts";

const port = parentPort!;
port.on("message", (request: ExpansionRequest) => serveExpansionRequest(request, (reply) => port.postMessage(reply)));
port.postMessage({ ready: true });
