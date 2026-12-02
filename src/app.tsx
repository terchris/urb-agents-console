// The console, as one Hono app serving two hostnames (see docs/ai-developer/project-urb-agents-console.md):
//
//   fleet.<domain>       the page (src/page.tsx) — and, in phase 2, the logged-in API under /api/, same origin
//   api-fleet.<domain>   the PUBLIC, credential-free, read-only event feed under /v1/ (src/api.ts)
//
// The web app reads only the store; it never touches the bus. With no DATABASE_URL (deployed
// before its database exists) it serves an empty feed and says why, rather than failing.
import { Hono } from "hono";
import { named, OTHERS } from "./allowlist";
import { createApi, cursorOf, parseCursor, parseTaskCursor, sinceFor, taskCursorOf, WINDOW_KEYS, type Window } from "./api";
import { DirectoryCache } from "./directory";
import { HASH } from "./event";
import { activeNow } from "./insight-view";
import { BOX_COMPACT, layout } from "./network";
import { TASK_LANE_LIMIT } from "./task-view";
import { bucketsFor } from "./time";
import { COLLECTOR_INTERVAL_MS, Embed, Live, PAGE_SIZE, Page, type LiveProps } from "./page";
import { MemoryStore, PgStore, type Cursor, type Store, type TaskCursor } from "./store";

export const NO_DATABASE = "The collector is not running yet — no events are collected. See terchris/urb-agents-console.";
export const NOT_COLLECTING = "The collector has not run yet — the database is ready, but no events have been collected.";
/** The page says Live only if the collector completed a run this recently. */
export const LIVE_WITHIN_MS = 5 * COLLECTOR_INTERVAL_MS;
export const stale = (ran: Date, now: number) =>
  `No events collected for ${Math.round((now - ran.getTime()) / 60_000)} minutes — the collector may be down.`;

/** The web app's copy of marketing's agent list (index.ts refreshes it). */
export const directory = new DirectoryCache();

export function createApp(store: Store, note?: string, dir: DirectoryCache = directory) {
  const avatars = () => new Set([...dir.profiles().values()].filter((p) => p.avatar).map((p) => p.id));
  const app = new Hono();

  app.get("/healthz", (c) => c.text("ok"));

  app.route("/v1", createApi(store, note));

  // The page, and the part of it the page's script refreshes. Both take the same view: the window,
  // the agent followed, and a cursor for older events. A view that is not valid goes home rather
  // than failing. Same-origin /v1 is the same public feed as api-fleet, so the page needs no CORS.
  const view = (q: (k: string) => string | undefined) => {
    const w = q("window") ?? "24h";
    const agent = q("agent") || undefined; // the picker's "everyone" sends an empty value
    const task = q("task") || undefined;
    const before = q("before");
    const cursor = before ? parseCursor(before) : undefined;
    const tbefore = q("tbefore");
    const taskBefore = tbefore ? parseTaskCursor(tbefore) : undefined;
    const ok = (WINDOW_KEYS as readonly string[]).includes(w) && (agent === undefined || agent === OTHERS || named().has(agent))
      && (task === undefined || HASH.test(task)) && cursor !== null && taskBefore !== null;
    return ok ? { window: w as Window, agent, task, before: cursor ?? undefined, taskBefore: taskBefore ?? undefined } : null;
  };

  const live = async (v: { window: Window; agent?: string; task?: string; before?: Cursor; taskBefore?: TaskCursor }): Promise<LiveProps> => {
    const now = Date.now();
    const since = await sinceFor(v.window, store, now);
    const { size, starts } = bucketsFor(v.window, now, { since });
    const [events, agents, total, net, act, collectedAt, tasks, taskLanes] = await Promise.all([
      store.readEvents({ limit: PAGE_SIZE, before: v.before, agent: v.agent, task: v.task }),
      v.before ? Promise.resolve([]) : store.agents(since),
      v.before ? Promise.resolve(0) : store.count(since),
      v.before ? Promise.resolve({ nodes: [], links: [] }) : store.network(since),
      store.activity({ origin: starts[0]!, size, count: starts.length }), // the timeline's histogram needs it on older pages too
      store.lastCollected(), // the freshness readout: when the bus was last checked, refreshed on every poll
      v.before ? Promise.resolve(null) : store.taskStats(since),
      // Independent of the followed agent (PLAN-007): filtering lanes by it would hide most of a
      // task's own lane, which defeats the point.
      v.before ? Promise.resolve([]) : store.recentTasks(since, TASK_LANE_LIMIT, v.taskBefore),
    ]);
    const last = events[events.length - 1];
    const lastLane = taskLanes[taskLanes.length - 1];
    return {
      window: v.window, agent: v.agent, task: v.task, events, agents, total, network: layout(net, undefined, avatars()), networkCompact: layout(net, BOX_COMPACT, avatars(), 13), now, profiles: dir.profiles(),
      rhythm: { ...act, window: v.window, starts, size },
      since: since.toISOString(), collectedAt: collectedAt ? collectedAt.toISOString() : null,
      tasks,
      taskLanes, taskLanesNext: taskLanes.length === TASK_LANE_LIMIT && lastLane ? taskCursorOf(lastLane) : null,
      next: events.length === PAGE_SIZE && last ? cursorOf(last) : null, paged: !!v.before,
    };
  };

  // What the page may honestly claim: no database, a database the collector has never filled,
  // a collector that stopped, or live.
  const status = async (): Promise<{ note?: string; live: boolean }> => {
    if (note) return { note, live: false };
    const ran = await store.lastCollected();
    const now = Date.now();
    if (!ran) return { note: NOT_COLLECTING, live: false };
    if (now - ran.getTime() > LIVE_WITHIN_MS) return { note: stale(ran, now), live: false };
    return { live: true };
  };

  app.get("/", async (c) => {
    const v = view((k) => c.req.query(k));
    if (!v) return c.redirect("/");
    c.header("Cache-Control", "public, max-age=30");
    const st = await status();
    return c.html("<!doctype html>" + (<Page {...await live(v)} note={st.note} live={st.live} />));
  });

  app.get("/partials/live", async (c) => {
    const v = view((k) => c.req.query(k));
    if (!v) return c.text("not a view", 400);
    c.header("Cache-Control", "no-store");
    return c.html(<Live {...await live(v)} />);
  });

  app.get("/embed/network", async (c) => {
    const v = view((k) => c.req.query(k));
    if (!v || v.agent || v.before) return c.text("the embed takes ?window= only", 400);
    const since = await sinceFor(v.window, store, Date.now());
    const [net, total, agents] = await Promise.all([store.network(since), store.count(since), store.agents(since)]);
    c.header("Cache-Control", "public, max-age=60");
    return c.html("<!doctype html>" + (<Embed laid={layout(net, undefined, avatars())} laidCompact={layout(net, BOX_COMPACT, avatars(), 13)} window={v.window} total={total} active={activeNow(agents, Date.now())} profiles={dir.profiles()} />));
  });

  return app;
}

const pg = PgStore.fromEnv();
export const app = pg ? createApp(pg) : createApp(new MemoryStore(), NO_DATABASE);
