// Where events live. Two implementations of one interface: Postgres (Bun.sql, Bun's built-in
// client, no driver dependency) for the cluster, and memory for tests and for a web app that has
// no database yet. The web app only ever calls the read half; only the collector writes.
import { SQL } from "bun";
import { OTHERS } from "./allowlist";
import type { Event, Kind } from "./event";

export type Cursor = { at: string; id: string | null };

// What can honestly be attributed to an agent: `from` opened the task, `to` received it, and `by`
// wrote a reply. A move or a close carries no actor in the contract, so it counts only towards
// when an agent was last seen (as the task's sender or recipient), never as something it did.
export type AgentSummary = {
  id: string;
  opened: number; // tasks it opened
  received: number; // tasks opened to it
  replied: number; // replies it wrote
  lastSeen: string; // the latest event it took part in, in any role
  // The models it wrote with, most used first (at most three): the model on a task it opened, or
  // on a reply it wrote. Only where the bus recorded one.
  models: { name: string; events: number }[];
};

// The network over a window: one link per ordered pair (the task's sender → its recipient), and
// how many events each agent took part in, in any role.
export type Link = { from: string; to: string; events: number; opened: number; replies: number };
export type Node = { id: string; events: number };
export type Network = { nodes: Node[]; links: Link[] };

export type ReadOpts = { before?: Cursor; limit: number; agent?: string; task?: string };

// One task can carry many replies (#1673 part C, schema 2): grouped by `task`, over tasks with a
// `closed` event in the window. `null` fields mean no closed task with a task hash fell in the
// window — not zero, which would claim a number nothing backs.
export type TaskStats = {
  tasks: number; // distinct task hashes with any event in the window (events with no hash — a
  // row collected under schema 1 — count towards nothing here, since there is no task to group by)
  closed: number; // of those, the ones with a closed event in the window
  meanReplies: number | null;
  medianReplies: number | null;
  maxReplies: number | null;
};

// Events counted into fixed-size time buckets from `origin`: the fleet's total per bucket, and each
// agent's involvement (as sender, recipient or replier; an event counts once per agent).
export type ActivityOpts = { origin: number; size: number; count: number };
export type Activity = { total: number[]; agents: { id: string; counts: number[]; events: number }[] };

// One task, over its whole known history (never just the window): PLAN-007's lane view. `openedAt`
// is the earliest known event's time — the true `opened` event's time, unless that specific event
// was collected under schema 1 (no task hash), in which case it falls back to the next-earliest
// event this task has. `replyAts` are each reply's own time, oldest first — the lane's ticks.
export type TaskLane = {
  task: string;
  from: string;
  to: string | null;
  openedAt: string;
  closedAt: string | null;
  state: string | null;
  replyAts: string[];
};
export type TaskCursor = { at: string; task: string };

export interface Store {
  /** Newest first, strictly older than `before`, and only events `agent` took part in, when given. */
  readEvents(opts: ReadOpts): Promise<Event[]>;
  /** Who sent work to whom, and how much, at or after `since`. */
  network(since: Date): Promise<Network>;
  /** Events per time bucket, for the fleet and for each agent. */
  activity(opts: ActivityOpts): Promise<Activity>;
  /** Per id, from events at or after `since`. */
  agents(since: Date): Promise<AgentSummary[]>;
  /** How many events at or after `since`. */
  count(since: Date): Promise<number>;
  /** When the collector last completed a run, or null if it never has. */
  lastCollected(): Promise<Date | null>;
  /** The oldest event's time, or null if there are none. Rolls forward as `prune` deletes rows. */
  earliest(): Promise<Date | null>;
  /** How many replies a task gets, grouped by `task`, over tasks closed in the window. */
  taskStats(since: Date): Promise<TaskStats>;
  /** The most recent tasks with at least one event at or after `since`, newest `openedAt` first. */
  recentTasks(since: Date, limit: number, before?: TaskCursor): Promise<TaskLane[]>;
}

export interface WritableStore extends Store {
  /** Insert the rows the store has not seen (by id) and move the mark, atomically. Returns the number inserted. */
  collect(events: Event[], mark: Date | null): Promise<number>;
  getMark(): Promise<Date | null>;
  /** Delete events older than `before`. Returns the number deleted. */
  prune(before: Date): Promise<number>;
  /** The last naming list saved, or null if there has never been one. */
  getNamed(): Promise<ReadonlySet<string> | null>;
  /** Save the naming list, atomically with what it means for the stored events (#2797): when the
   *  list GAINED an id, or an `others` row from before #2797 is still stored, empty the events and
   *  clear the mark, so the next collect re-reads the whole window under the new list (`rebuilt`).
   *  Otherwise delete every event that involves an id no longer on it. */
  setNamed(named: ReadonlySet<string>): Promise<NamedResult>;
}

const MARK = "events";

/** What setNamed did to the stored events: how many it removed, and whether it emptied them for a re-collect. */
export type NamedResult = { removed: number; rebuilt: boolean };

// The wire protocol allows at most 65,535 parameters in one query (imac measured a full-retention
// backfill crossing it, #2247: 12 columns per row times a few thousand rows in one INSERT). 2,000
// rows a batch keeps every statement comfortably under that even if more columns are added later;
// a backfill this size is still only a handful of round trips, not thousands.
export const INSERT_CHUNK = 2000;

export class PgStore implements WritableStore {
  constructor(readonly sql: SQL) {}

  static fromEnv(url = process.env.DATABASE_URL): PgStore | null {
    return url ? new PgStore(new SQL(url)) : null;
  }

  async readEvents({ before, limit, agent, task }: ReadOpts): Promise<Event[]> {
    const sql = this.sql;
    const older = !before
      ? sql`true`
      : before.id === null
        ? sql`at < ${before.at}`
        : sql`(at, id) < (${before.at}::timestamptz, ${before.id})`;
    const who = agent === undefined ? sql`true` : sql`(from_id = ${agent} OR to_id = ${agent} OR by_id = ${agent})`;
    const t = task === undefined ? sql`true` : sql`task = ${task}`;
    const rows = await sql`
      SELECT id, at, kind, from_id, to_id, by_id, state, provider, model, task, context, refs
      FROM events WHERE ${older} AND ${who} AND ${t}
      ORDER BY at DESC, id DESC
      LIMIT ${limit}`;
    return rows.map(toEvent);
  }

  async activity({ origin, size, count }: ActivityOpts): Promise<Activity> {
    const sql = this.sql;
    const from = new Date(origin), until = new Date(origin + size * count);
    // bucket index = floor((epoch ms - origin) / size), computed in Postgres so only counts travel
    const b = sql`floor((extract(epoch FROM at) * 1000 - ${origin}) / ${size})::int`;
    const [total, per] = await Promise.all([
      sql`SELECT ${b} AS b, count(*)::int AS n FROM events WHERE at >= ${from} AND at < ${until} GROUP BY 1`,
      sql`
        SELECT agent, b, count(DISTINCT id)::int AS n FROM (
          SELECT id, from_id AS agent, ${b} AS b FROM events WHERE at >= ${from} AND at < ${until}
          UNION ALL SELECT id, to_id, ${b} FROM events WHERE at >= ${from} AND at < ${until} AND to_id IS NOT NULL
          UNION ALL SELECT id, by_id, ${b} FROM events WHERE at >= ${from} AND at < ${until} AND by_id IS NOT NULL
        ) roles GROUP BY agent, b`,
    ]);
    return shapeActivity(count, total as { b: number; n: number }[], per as { agent: string; b: number; n: number }[]);
  }

  async network(since: Date): Promise<Network> {
    const sql = this.sql;
    const [links, nodes] = await Promise.all([
      sql`
        SELECT from_id, to_id, count(*)::int AS events,
               count(*) FILTER (WHERE kind = 'opened')::int  AS opened,
               count(*) FILTER (WHERE kind = 'replied')::int AS replies
        FROM events WHERE at >= ${since} AND to_id IS NOT NULL
        GROUP BY from_id, to_id
        ORDER BY count(*) DESC, from_id COLLATE "C", to_id COLLATE "C"`,
      sql`
        SELECT agent, count(DISTINCT id)::int AS events FROM (
          SELECT id, from_id AS agent FROM events WHERE at >= ${since}
          UNION ALL SELECT id, to_id FROM events WHERE at >= ${since} AND to_id IS NOT NULL
          UNION ALL SELECT id, by_id FROM events WHERE at >= ${since} AND by_id IS NOT NULL
        ) roles GROUP BY agent ORDER BY count(DISTINCT id) DESC, agent COLLATE "C"`,
    ]);
    return {
      links: links.map((r: Record<string, unknown>) => ({
        from: r.from_id as string, to: r.to_id as string,
        events: r.events as number, opened: r.opened as number, replies: r.replies as number,
      })),
      nodes: nodes.map((r: Record<string, unknown>) => ({ id: r.agent as string, events: r.events as number })),
    };
  }

  async agents(since: Date): Promise<AgentSummary[]> {
    const rows = await this.sql`
      WITH roles AS (
        SELECT from_id AS agent, 'from' AS role, kind, at FROM events WHERE at >= ${since}
        UNION ALL
        SELECT to_id, 'to', kind, at FROM events WHERE at >= ${since} AND to_id IS NOT NULL
        UNION ALL
        SELECT by_id, 'by', kind, at FROM events WHERE at >= ${since} AND by_id IS NOT NULL
      )
      SELECT agent,
             count(*) FILTER (WHERE role = 'from' AND kind = 'opened')::int AS opened,
             count(*) FILTER (WHERE role = 'to' AND kind = 'opened')::int   AS received,
             count(*) FILTER (WHERE role = 'by' AND kind = 'replied')::int  AS replied,
             max(at) AS last_seen
      FROM roles GROUP BY agent ORDER BY max(at) DESC, agent COLLATE "C"`;
    const models = await this.sql`
      SELECT writer, model, count(*)::int AS n FROM (
        SELECT from_id AS writer, model FROM events WHERE at >= ${since} AND kind = 'opened' AND model IS NOT NULL
        UNION ALL
        SELECT by_id, model FROM events WHERE at >= ${since} AND kind = 'replied' AND by_id IS NOT NULL AND model IS NOT NULL
      ) w GROUP BY writer, model`;
    const top = topModels(models.map((r: Record<string, unknown>) => ({ writer: r.writer as string, model: r.model as string, n: r.n as number })));
    return rows.map((r: Record<string, unknown>) => ({
      id: r.agent as string,
      opened: r.opened as number,
      received: r.received as number,
      replied: r.replied as number,
      lastSeen: (r.last_seen as Date).toISOString(),
      models: top.get(r.agent as string) ?? [],
    }));
  }

  async count(since: Date): Promise<number> {
    const [row] = await this.sql`SELECT count(*)::int AS n FROM events WHERE at >= ${since}`;
    return row.n as number;
  }

  async taskStats(since: Date): Promise<TaskStats> {
    const sql = this.sql;
    const [[tasks], [closed]] = await Promise.all([
      sql`SELECT count(DISTINCT task)::int AS n FROM events WHERE task IS NOT NULL AND at >= ${since}`,
      sql`
        WITH t AS (
          SELECT task, count(*) FILTER (WHERE kind = 'replied') AS replies
          FROM events WHERE task IS NOT NULL AND at >= ${since}
          GROUP BY task HAVING bool_or(kind = 'closed')
        )
        SELECT count(*)::int AS n, avg(replies)::float AS mean,
               percentile_cont(0.5) WITHIN GROUP (ORDER BY replies)::float AS median, max(replies)::int AS max
        FROM t`,
    ]);
    return {
      tasks: tasks.n as number, closed: closed.n as number,
      meanReplies: (closed.mean as number | null) ?? null,
      medianReplies: (closed.median as number | null) ?? null,
      maxReplies: (closed.max as number | null) ?? null,
    };
  }

  async recentTasks(since: Date, limit: number, before?: TaskCursor): Promise<TaskLane[]> {
    const sql = this.sql;
    // `qualifying`: which tasks to show, decided by the window. The lane itself is built from a
    // task's WHOLE history, not just the window's slice of it — a task opened before `since` still
    // gets its true `openedAt`, clipped visually at the window's left edge by the view, not here.
    const page = before ? sql`(opened_at, task) < (${before.at}::timestamptz, ${before.task})` : sql`true`;
    const rows = await sql`
      WITH qualifying AS (SELECT DISTINCT task FROM events WHERE task IS NOT NULL AND at >= ${since}),
      lanes AS (
        SELECT e.task,
               min(e.from_id) AS from_id, -- same value on every row of a task; min is just a pick
               min(e.to_id) AS to_id,
               min(e.at) AS opened_at,
               max(e.at) FILTER (WHERE e.kind = 'closed') AS closed_at,
               (SELECT s.state FROM events s WHERE s.task = e.task AND s.state IS NOT NULL ORDER BY s.at DESC LIMIT 1) AS state,
               COALESCE(array_agg(e.at ORDER BY e.at ASC) FILTER (WHERE e.kind = 'replied'), ARRAY[]::timestamptz[]) AS reply_ats
        FROM events e JOIN qualifying q ON q.task = e.task
        GROUP BY e.task
      )
      SELECT * FROM lanes WHERE ${page}
      ORDER BY opened_at DESC, task DESC
      LIMIT ${limit}`;
    return rows.map((r: Record<string, unknown>) => ({
      task: r.task as string,
      from: r.from_id as string,
      to: (r.to_id as string | null) ?? null,
      openedAt: (r.opened_at as Date).toISOString(),
      closedAt: r.closed_at ? (r.closed_at as Date).toISOString() : null,
      state: (r.state as string | null) ?? null,
      replyAts: (r.reply_ats as Date[]).map((d) => d.toISOString()),
    }));
  }

  async lastCollected(): Promise<Date | null> {
    const [row] = await this.sql`SELECT ran FROM collector_mark WHERE name = ${MARK}`;
    return row ? (row.ran as Date) : null;
  }

  async earliest(): Promise<Date | null> {
    const [row] = await this.sql`SELECT min(at) AS at FROM events`;
    return (row?.at as Date | null) ?? null;
  }

  async collect(events: Event[], mark: Date | null): Promise<number> {
    return this.sql.begin(async (tx) => {
      let inserted = 0;
      for (let i = 0; i < events.length; i += INSERT_CHUNK) {
        const rows = events.slice(i, i + INSERT_CHUNK).map((e) => ({
          id: e.id, at: e.at, kind: e.kind, from_id: e.from, to_id: e.to, by_id: e.by,
          state: e.state, provider: e.provider, model: e.model,
          task: e.task, context: e.context, refs: JSON.stringify(e.refs), // refs: JSON text, not a
          // native array column — nothing here needs a SQL array operator on it
        }));
        const done = await tx`INSERT INTO events ${tx(rows)} ON CONFLICT (id) DO NOTHING RETURNING id`;
        inserted += done.length;
      }
      if (mark) {
        await tx`
          INSERT INTO collector_mark (name, since, ran) VALUES (${MARK}, ${mark}, now())
          ON CONFLICT (name) DO UPDATE SET since = greatest(collector_mark.since, excluded.since), ran = now()`;
      }
      return inserted;
    });
  }

  async getMark(): Promise<Date | null> {
    const [row] = await this.sql`SELECT since FROM collector_mark WHERE name = ${MARK}`;
    return row ? (row.since as Date) : null;
  }

  async prune(before: Date): Promise<number> {
    const rows = await this.sql`DELETE FROM events WHERE at < ${before} RETURNING id`;
    return rows.length;
  }

  async getNamed(): Promise<ReadonlySet<string> | null> {
    const [row] = await this.sql`SELECT ids FROM naming WHERE name = 'named'`;
    return row ? new Set(row.ids as string[]) : null;
  }

  async setNamed(named: ReadonlySet<string>): Promise<NamedResult> {
    return this.sql.begin(async (tx) => {
      const [prev] = await tx`SELECT ids FROM naming WHERE name = 'named' FOR UPDATE`;
      const before = prev ? new Set(prev.ids as string[]) : null;
      // sql.array(): a plain JS array would be sent as "a,b", which Postgres rejects as an array
      const list = tx.array([...named], "text");
      await tx`
        INSERT INTO naming (name, ids, fetched) VALUES ('named', ${list}, now())
        ON CONFLICT (name) DO UPDATE SET ids = excluded.ids, fetched = now()`;
      const gained = before !== null && [...named].some((id) => !before.has(id));
      const [stale] = await tx`
        SELECT 1 AS x FROM events WHERE from_id = ${OTHERS} OR to_id = ${OTHERS} OR by_id = ${OTHERS} LIMIT 1`;
      if (gained || stale) {
        const gone = await tx`DELETE FROM events RETURNING id`;
        await tx`DELETE FROM collector_mark WHERE name = ${MARK}`;
        return { removed: gone.length, rebuilt: true };
      }
      const gone = await tx`
        DELETE FROM events
        WHERE NOT (from_id = ANY(${list}))
           OR (to_id IS NOT NULL AND NOT (to_id = ANY(${list})))
           OR (by_id IS NOT NULL AND NOT (by_id = ANY(${list})))
        RETURNING id`;
      return { removed: gone.length, rebuilt: false };
    });
  }

}

function topModels(rows: { writer: string; model: string; n: number }[]): Map<string, AgentSummary["models"]> {
  const by = new Map<string, AgentSummary["models"]>();
  for (const r of rows) by.set(r.writer, [...(by.get(r.writer) ?? []), { name: r.model, events: r.n }]);
  for (const [k, ms] of by) by.set(k, ms.sort((a, b) => b.events - a.events || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).slice(0, 3));
  return by;
}

function shapeActivity(count: number, total: { b: number; n: number }[], per: { agent: string; b: number; n: number }[]): Activity {
  const t = Array<number>(count).fill(0);
  for (const r of total) if (r.b >= 0 && r.b < count) t[r.b] = r.n;
  const by = new Map<string, number[]>();
  for (const r of per) {
    if (r.b < 0 || r.b >= count) continue;
    const c = by.get(r.agent) ?? Array<number>(count).fill(0);
    c[r.b] = r.n;
    by.set(r.agent, c);
  }
  const agents = [...by].map(([id, counts]) => ({ id, counts, events: counts.reduce((a, n) => a + n, 0) }));
  // busiest first; ties by id, in byte order
  agents.sort((a, b) => b.events - a.events || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { total: t, agents };
}

function toEvent(r: Record<string, unknown>): Event {
  return {
    id: r.id as string,
    at: (r.at as Date).toISOString(),
    kind: r.kind as Kind,
    from: r.from_id as string,
    to: (r.to_id as string | null) ?? null,
    by: (r.by_id as string | null) ?? null,
    state: (r.state as string | null) ?? null,
    provider: (r.provider as string | null) ?? null,
    model: (r.model as string | null) ?? null,
    task: (r.task as string | null) ?? null,
    context: (r.context as string | null) ?? null,
    refs: r.refs ? (JSON.parse(r.refs as string) as string[]) : [],
  };
}

// The same behaviour in memory: tests, and a web app deployed before its database exists.
export class MemoryStore implements WritableStore {
  events: Event[] = [];
  mark: Date | null = null;

  async readEvents({ before, limit, agent, task }: ReadOpts): Promise<Event[]> {
    return this.sorted()
      .filter((e) => !before || e.at < before.at || (before.id !== null && e.at === before.at && e.id < before.id))
      .filter((e) => agent === undefined || e.from === agent || e.to === agent || e.by === agent)
      .filter((e) => task === undefined || e.task === task)
      .slice(0, limit);
  }

  async activity({ origin, size, count }: ActivityOpts): Promise<Activity> {
    const total = new Map<number, number>();
    const per = new Map<string, { agent: string; b: number; n: number }>();
    for (const e of this.events) {
      const b = Math.floor((Date.parse(e.at) - origin) / size);
      if (b < 0 || b >= count) continue;
      total.set(b, (total.get(b) ?? 0) + 1);
      for (const agent of new Set([e.from, e.to, e.by].filter((x): x is string => x !== null))) {
        const k = `${agent}\u0000${b}`;
        const r = per.get(k) ?? { agent, b, n: 0 };
        r.n++;
        per.set(k, r);
      }
    }
    return shapeActivity(count, [...total].map(([b, n]) => ({ b, n })), [...per.values()]);
  }

  async network(since: Date): Promise<Network> {
    const links = new Map<string, Link>();
    const involved = new Map<string, Set<string>>();
    const touch = (agent: string, id: string) => involved.set(agent, (involved.get(agent) ?? new Set()).add(id));
    for (const e of this.events) {
      if (e.at < since.toISOString()) continue;
      touch(e.from, e.id);
      if (e.to !== null) touch(e.to, e.id);
      if (e.by !== null) touch(e.by, e.id);
      if (e.to === null) continue;
      const k = `${e.from}\u0000${e.to}`;
      const l = links.get(k) ?? { from: e.from, to: e.to, events: 0, opened: 0, replies: 0 };
      l.events++;
      if (e.kind === "opened") l.opened++;
      if (e.kind === "replied") l.replies++;
      links.set(k, l);
    }
    return {
      links: [...links.values()].sort((a, b) => b.events - a.events || cmp(a.from, b.from) || cmp(a.to, b.to)),
      nodes: [...involved].map(([id, s]) => ({ id, events: s.size })).sort((a, b) => b.events - a.events || cmp(a.id, b.id)),
    };
  }

  async agents(since: Date): Promise<AgentSummary[]> {
    const by = new Map<string, AgentSummary>();
    const get = (id: string, at: string) => {
      const a = by.get(id) ?? { id, opened: 0, received: 0, replied: 0, lastSeen: at, models: [] };
      if (at > a.lastSeen) a.lastSeen = at;
      by.set(id, a);
      return a;
    };
    for (const e of this.events) {
      if (e.at < since.toISOString()) continue;
      const from = get(e.from, e.at);
      if (e.kind === "opened") from.opened++;
      if (e.to !== null) {
        const to = get(e.to, e.at);
        if (e.kind === "opened") to.received++;
      }
      if (e.by !== null) {
        const actor = get(e.by, e.at);
        if (e.kind === "replied") actor.replied++;
      }
    }
    const written = new Map<string, { writer: string; model: string; n: number }>();
    for (const e of this.events) {
      if (e.at < since.toISOString() || e.model === null) continue;
      const writer = e.kind === "opened" ? e.from : e.kind === "replied" ? e.by : null;
      if (writer === null) continue;
      const k = `${writer}\u0000${e.model}`;
      const w = written.get(k) ?? { writer, model: e.model, n: 0 };
      w.n++;
      written.set(k, w);
    }
    const top = topModels([...written.values()]);
    for (const a of by.values()) a.models = top.get(a.id) ?? [];
    return [...by.values()].sort((a, b) => cmp(b.lastSeen, a.lastSeen) || cmp(a.id, b.id));
  }

  async count(since: Date): Promise<number> {
    return this.events.filter((e) => e.at >= since.toISOString()).length;
  }

  async taskStats(since: Date): Promise<TaskStats> {
    const sinceIso = since.toISOString();
    const replies = new Map<string, number>();
    const closed = new Set<string>();
    for (const e of this.events) {
      if (e.task === null || e.at < sinceIso) continue;
      if (!replies.has(e.task)) replies.set(e.task, 0);
      if (e.kind === "replied") replies.set(e.task, replies.get(e.task)! + 1);
      if (e.kind === "closed") closed.add(e.task);
    }
    const closedReplies = [...closed].map((task) => replies.get(task) ?? 0).sort((a, b) => a - b);
    const n = closedReplies.length;
    const mid = Math.floor(n / 2);
    return {
      tasks: replies.size,
      closed: n,
      meanReplies: n ? closedReplies.reduce((a, b) => a + b, 0) / n : null,
      medianReplies: n ? (n % 2 ? closedReplies[mid]! : (closedReplies[mid - 1]! + closedReplies[mid]!) / 2) : null,
      maxReplies: n ? closedReplies[n - 1]! : null,
    };
  }

  async recentTasks(since: Date, limit: number, before?: TaskCursor): Promise<TaskLane[]> {
    const sinceIso = since.toISOString();
    const byTask = new Map<string, Event[]>();
    for (const e of this.events) {
      if (e.task === null) continue;
      const list = byTask.get(e.task) ?? [];
      list.push(e);
      byTask.set(e.task, list);
    }
    const lanes: TaskLane[] = [];
    for (const [task, raw] of byTask) {
      if (!raw.some((e) => e.at >= sinceIso)) continue;
      const evs = [...raw].sort((a, b) => cmp(a.at, b.at));
      const first = evs[0]!;
      const closed = evs.find((e) => e.kind === "closed") ?? null;
      const states = evs.filter((e) => e.state !== null);
      lanes.push({
        task, from: first.from, to: first.to, openedAt: first.at, closedAt: closed?.at ?? null,
        state: states.length ? states[states.length - 1]!.state : null,
        replyAts: evs.filter((e) => e.kind === "replied").map((e) => e.at),
      });
    }
    lanes.sort((a, b) => cmp(b.openedAt, a.openedAt) || cmp(b.task, a.task));
    const paged = before
      ? lanes.filter((l) => cmp(l.openedAt, before.at) < 0 || (l.openedAt === before.at && cmp(l.task, before.task) < 0))
      : lanes;
    return paged.slice(0, limit);
  }

  ran: Date | null = null;

  async lastCollected(): Promise<Date | null> {
    return this.ran;
  }

  async earliest(): Promise<Date | null> {
    return this.events.length === 0 ? null : new Date(this.events.reduce((min, e) => (e.at < min ? e.at : min), this.events[0]!.at));
  }

  async collect(events: Event[], mark: Date | null): Promise<number> {
    const seen = new Set(this.events.map((e) => e.id));
    const fresh = events.filter((e) => !seen.has(e.id) && seen.add(e.id));
    this.events.push(...fresh);
    if (mark && (!this.mark || mark > this.mark)) this.mark = mark;
    if (mark) this.ran = new Date();
    return fresh.length;
  }

  async getMark(): Promise<Date | null> {
    return this.mark;
  }

  named: ReadonlySet<string> | null = null;

  async getNamed(): Promise<ReadonlySet<string> | null> {
    return this.named;
  }

  async setNamed(named: ReadonlySet<string>): Promise<NamedResult> {
    const before = this.named;
    this.named = new Set(named);
    const gained = before !== null && [...named].some((id) => !before.has(id));
    const stale = this.events.some((e) => e.from === OTHERS || e.to === OTHERS || e.by === OTHERS);
    const n = this.events.length;
    if (gained || stale) {
      this.events = [];
      this.mark = null;
      return { removed: n, rebuilt: true };
    }
    const ok = (id: string | null) => id === null || named.has(id);
    this.events = this.events.filter((e) => ok(e.from) && ok(e.to) && ok(e.by));
    return { removed: n - this.events.length, rebuilt: false };
  }

  async prune(before: Date): Promise<number> {
    const n = this.events.length;
    this.events = this.events.filter((e) => e.at >= before.toISOString());
    return n - this.events.length;
  }

  private sorted(): Event[] {
    return [...this.events].sort((a, b) => cmp(b.at, a.at) || cmp(b.id, a.id));
  }
}

// Byte order, as Postgres compares `id COLLATE "C"`.
const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
