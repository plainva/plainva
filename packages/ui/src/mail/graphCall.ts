import { inGraphMailboxSlot } from "@plainva/core";

/**
 * One request to Microsoft Graph in a slot of the mailbox's gate
 * (`inGraphMailboxSlot`, `packages/core/src/pim/graphMailboxGate.ts`), with a
 * fresh token on 401 and the waits Graph asks for on 429. The request keeps
 * its slot from the first try to the last: a 429 is waited out in it, so a
 * throttled mailbox takes no more of its requests out while one is told to
 * wait (review of the mail fetch follow-up, round 1, H1: why this rule and
 * not another stands in the gate's comment). `read` runs in the slot too, so
 * a body still coming in counts as a request in the air.
 */

export interface GraphCallRuntime {
  /** The mailbox's key in the gate. It carries an address: never logged. */
  gateKey: string;
  getAccessToken(force?: boolean): Promise<string>;
}

export type GraphApi = (url: string, init: RequestInit) => Promise<Response>;

/** How long Graph asks us to wait, capped so a bad header cannot hang the UI; otherwise 1, 2, 4 s. */
export function graphRetryDelayMs(res: Response, attempt: number): number {
  const header = Number(res.headers.get("Retry-After"));
  const seconds = Number.isFinite(header) && header > 0 ? Math.min(header, 30) : 2 ** attempt;
  return seconds * 1000;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Three more tries after a 429; the last one's answer is read whatever it is. */
export async function graphCall<T>(
  api: GraphApi,
  rt: GraphCallRuntime,
  url: string,
  init: (token: string) => RequestInit,
  read: (res: Response) => Promise<T>
): Promise<T> {
  return inGraphMailboxSlot(rt.gateKey, async () => {
    let res = await api(url, init(await rt.getAccessToken()));
    if (res.status === 401) res = await api(url, init(await rt.getAccessToken(true)));
    for (let attempt = 0; res.status === 429 && attempt < 3; attempt++) {
      await sleep(graphRetryDelayMs(res, attempt));
      res = await api(url, init(await rt.getAccessToken()));
    }
    return read(res);
  });
}
