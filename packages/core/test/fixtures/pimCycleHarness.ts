/**
 * Runs the real PimWorker over a real (in-memory SQLite) cache against a
 * target, one cycle at a time, and dumps what the cache holds afterwards —
 * the cost measurement and the "new against old" oracle of the calendar
 * fetch both stand on it.
 */
import { PimWorker } from "../../src/pim/PimWorker.ts";
import { PimCacheRepository } from "../../src/pim/PimCacheRepository.ts";
import type { IDatabaseAdapter } from "../../src/db/IDatabaseAdapter.ts";
import { initializeSchema } from "../../src/db/Schema.ts";
import type { IPimTarget, PimAuthProvider } from "../../src/pim/types.ts";

const { DatabaseSync } = (await import("node:sqlite")) as any;

class NodeSqliteAdapter implements IDatabaseAdapter {
  constructor(private db: any) {}
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = this.db.prepare(sql).all(...(params as never[])) as T[];
    return rows[0] ?? null;
  }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {
    this.db.close();
  }
}

export const fakeAuth = (): PimAuthProvider => ({ getAccessToken: async () => "tok" });

export interface CycleRig {
  worker: PimWorker;
  cache: PimCacheRepository;
  db: NodeSqliteAdapter;
  /** The worker's clock; move it to age cursors and slide the window. */
  clock: { now: number };
  cycle(): Promise<void>;
  dump(): Promise<string>;
  /** The last error text of every scope, sorted (calendars, lists, account). */
  errors(): Promise<string[]>;
}

export async function cycleRig(provider: "google" | "microsoft", target: () => IPimTarget, now: number): Promise<CycleRig> {
  const db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  await cache.upsertAccount({ id: "a1", provider, label: provider, config: {}, enabled: true });
  const clock = { now };
  const worker = new PimWorker({ cache, buildTarget: async () => target(), now: () => clock.now });
  return {
    worker,
    cache,
    db,
    clock,
    cycle: () => worker.triggerImmediate(),
    dump: async () => {
      const events = await db.query(
        "SELECT cal_id, uid, title, start_ts, end_ts, start_date, end_date, all_day, location, description, attendees, status, etag, series_master, recurrence, href, color, rsvps, block_of, blocks, reminders, busy, meeting_url, categories, status_kind, working_loc FROM pim_events ORDER BY cal_id, uid"
      );
      const tasks = await db.query("SELECT list_id, uid, title, notes, due, completed, etag, updated_ts, href, recurring FROM pim_tasks ORDER BY list_id, uid");
      const lists = await db.query("SELECT list_id, name, selected FROM pim_tasklists ORDER BY list_id");
      const cals = await db.query("SELECT * FROM pim_calendars ORDER BY 1, 2");
      return JSON.stringify({ events, tasks, lists, cals });
    },
    errors: async () => {
      const rows = await db.query<{ scope: string; last_error: string | null }>("SELECT scope, last_error FROM pim_state WHERE last_error IS NOT NULL ORDER BY scope");
      return rows.map((r) => `${r.scope}: ${r.last_error}`);
    },
  };
}
