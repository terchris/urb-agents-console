// One set of behaviours, run against both stores. The Postgres half runs only when
// TEST_DATABASE_URL names a database it may wipe (CI sets one; locally, any throwaway Postgres).
import { SQL } from "bun";
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import type { Event } from "./event";
import { INSERT_CHUNK, MemoryStore, PgStore, type WritableStore } from "./store";

// A default task hash derived from the event id: distinct ids get distinct tasks, so tests about
// something other than task grouping don't have to think about it; one that does overrides it.
const taskFor = (id: string) => Bun.hash(id).toString(16).padStart(24, "0").slice(0, 24);

const ev = (id: string, at: string, over: Partial<Event> = {}): Event => ({
  id, at, kind: "replied", from: "ops-dev", to: "marketing", by: null, state: "done",
  provider: "claude-code:cli", model: "claude-opus-5-5", task: taskFor(id), context: null, refs: [], ...over,
});

const url = process.env.TEST_DATABASE_URL;
const stores: [string, () => Promise<WritableStore>][] = [["memory", async () => new MemoryStore()]];
if (url) {
  // One client for the whole file: a new pool per test runs Postgres out of connections.
  const sql = new SQL(url);
  afterAll(() => sql.close());
  stores.push(["postgres", async () => {
    await sql.unsafe("DROP TABLE IF EXISTS events, collector_mark, naming");
    await sql.unsafe(await Bun.file(new URL("../config/init-database.sql", import.meta.url)).text());
    return new PgStore(sql);
  }]);
}

for (const [name, make] of stores) {
  describe(name, () => {
    let s: WritableStore;
    beforeEach(async () => {
      s = await make();
    });

    test("collect inserts new rows, ignores ones it has, and moves the mark", async () => {
      expect(await s.getMark()).toBeNull();
      expect(await s.collect([ev("a", "2026-09-28T07:00:00.000Z"), ev("b", "2026-09-28T07:01:00.000Z")], new Date("2026-09-28T07:01:00Z"))).toBe(2);
      expect(await s.collect([ev("b", "2026-09-28T07:01:00.000Z"), ev("c", "2026-09-28T07:02:00.000Z")], new Date("2026-09-28T07:02:00Z"))).toBe(1);
      expect((await s.getMark())?.toISOString()).toBe("2026-09-28T07:02:00.000Z");
      expect((await s.readEvents({ limit: 10 })).map((e) => e.id)).toEqual(["c", "b", "a"]);
    });

    test("collect chunks a batch larger than one INSERT can hold (#2247: 65,535 query parameters)", async () => {
      const n = INSERT_CHUNK + 5; // a full chunk plus a partial one, so the boundary is exercised
      const rows = Array.from({ length: n }, (_, i) => ev(`e${i}`, new Date(Date.parse("2026-09-28T07:00:00Z") + i * 1000).toISOString()));
      expect(await s.collect(rows, null)).toBe(n);
      expect(await s.collect(rows, null)).toBe(0); // the same rows again, across the same chunk boundaries: none are new
      expect(await s.count(new Date("2026-09-28T00:00:00Z"))).toBe(n);
    });

    test("the mark never moves backwards", async () => {
      await s.collect([], new Date("2026-09-28T08:00:00Z"));
      await s.collect([], new Date("2026-09-28T07:00:00Z"));
      expect((await s.getMark())?.toISOString()).toBe("2026-09-28T08:00:00.000Z");
    });

    test("rows come back exactly as they went in", async () => {
      const e = ev("x", "2026-09-28T07:22:47.000Z", { to: null, provider: null, model: null, kind: "moved" });
      const r = ev("y", "2026-09-28T07:22:48.000Z", { by: "marketing", model: "Opus 5.5 (1M context)" });
      await s.collect([r], null);
      expect(await s.readEvents({ limit: 1 })).toEqual([r]);
      await s.collect([e], null);
      expect(await s.readEvents({ limit: 2 })).toEqual([r, e]);
    });

    test("paging by cursor loses nothing when events share a timestamp", async () => {
      const same = "2026-09-28T07:00:00.000Z";
      await s.collect([ev("a", same), ev("b", same), ev("c", same), ev("d", "2026-09-28T06:00:00.000Z")], null);
      const p1 = await s.readEvents({ limit: 2 });
      const last = p1[p1.length - 1]!;
      const p2 = await s.readEvents({ limit: 2, before: { at: last.at, id: last.id } });
      expect([...p1, ...p2].map((e) => e.id)).toEqual(["c", "b", "a", "d"]);
      const byTime = await s.readEvents({ limit: 10, before: { at: same, id: null } });
      expect(byTime.map((e) => e.id)).toEqual(["d"]);
    });

    test("agents credits only what the contract attributes: opened, received, and replies by `by`", async () => {
      await s.collect([
        ev("1", "2026-09-28T07:00:00.000Z", { kind: "opened", from: "ops-dev", to: "marketing" }),
        ev("2", "2026-09-28T07:05:00.000Z", { kind: "replied", from: "ops-dev", to: "marketing", by: "marketing" }),
        ev("3", "2026-09-28T07:06:00.000Z", { kind: "moved", from: "ops-dev", to: "marketing", state: "done" }),
        ev("4", "2026-09-28T07:07:00.000Z", { kind: "replied", from: "atlas", to: "imac", by: null }),
        ev("0", "2026-09-27T07:00:00.000Z", { kind: "opened", from: "atlas", to: "ops-dev" }),
      ], null);
      const a = await s.agents(new Date("2026-09-28T00:00:00Z"));
      expect(a).toEqual([
        { id: "atlas", opened: 0, received: 0, replied: 0, lastSeen: "2026-09-28T07:07:00.000Z", models: [] },
        { id: "imac", opened: 0, received: 0, replied: 0, lastSeen: "2026-09-28T07:07:00.000Z", models: [] },
        { id: "marketing", opened: 0, received: 1, replied: 1, lastSeen: "2026-09-28T07:06:00.000Z", models: [{ name: "claude-opus-5-5", events: 1 }] },
        { id: "ops-dev", opened: 1, received: 0, replied: 0, lastSeen: "2026-09-28T07:06:00.000Z", models: [{ name: "claude-opus-5-5", events: 1 }] },
      ]);
      expect(await s.count(new Date("2026-09-28T00:00:00Z"))).toBe(4);
    });

    test("network counts each ordered pair and each agent's involvement", async () => {
      await s.collect([
        ev("1", "2026-09-28T07:00:00.000Z", { kind: "opened", from: "ops-dev", to: "imac" }),
        ev("2", "2026-09-28T07:01:00.000Z", { kind: "replied", from: "ops-dev", to: "imac", by: "imac" }),
        ev("3", "2026-09-28T07:02:00.000Z", { kind: "moved", from: "ops-dev", to: "imac" }),
        ev("4", "2026-09-28T07:03:00.000Z", { kind: "opened", from: "imac", to: "ops-dev" }),
        ev("5", "2026-09-28T07:04:00.000Z", { kind: "moved", from: "atlas", to: null }),
        ev("0", "2026-09-27T07:00:00.000Z", { kind: "opened", from: "tor-agent", to: "imac" }),
      ], null);
      expect(await s.network(new Date("2026-09-28T00:00:00Z"))).toEqual({
        links: [
          { from: "ops-dev", to: "imac", events: 3, opened: 1, replies: 1 },
          { from: "imac", to: "ops-dev", events: 1, opened: 1, replies: 0 },
        ],
        nodes: [{ id: "imac", events: 4 }, { id: "ops-dev", events: 4 }, { id: "atlas", events: 1 }],
      });
    });

    test("activity counts events into buckets: the fleet's total, and each agent once per event", async () => {
      const origin = Date.parse("2026-09-28T06:00:00Z"), size = 3_600_000;
      await s.collect([
        ev("1", "2026-09-28T06:10:00.000Z", { kind: "opened", from: "ops-dev", to: "imac", by: null }),
        ev("2", "2026-09-28T06:50:00.000Z", { kind: "replied", from: "ops-dev", to: "imac", by: "imac" }),
        ev("3", "2026-09-28T08:00:00.000Z", { kind: "moved", from: "ops-dev", to: "ops-dev", by: null }),
        ev("x", "2026-09-28T05:59:59.000Z", { from: "atlas" }), // before the first bucket
        ev("y", "2026-09-28T09:00:00.000Z", { from: "atlas" }), // after the last
      ], null);
      expect(await s.activity({ origin, size, count: 3 })).toEqual({
        total: [2, 0, 1],
        agents: [
          { id: "ops-dev", counts: [2, 0, 1], events: 3 },
          { id: "imac", counts: [2, 0, 0], events: 2 },
        ],
      });
    });

    test("readEvents can follow one agent in any role", async () => {
      await s.collect([
        ev("1", "2026-09-28T07:00:00.000Z", { from: "ops-dev", to: "imac", by: null }),
        ev("2", "2026-09-28T07:01:00.000Z", { from: "atlas", to: "tor-agent", by: "imac" }),
        ev("3", "2026-09-28T07:02:00.000Z", { from: "atlas", to: "tor-agent", by: null }),
      ], null);
      expect((await s.readEvents({ limit: 10, agent: "imac" })).map((e) => e.id)).toEqual(["2", "1"]);
    });

    test("setNamed saves the list and deletes the events of ids that left it, on every end", async () => {
      expect(await s.getNamed()).toBeNull();
      await s.collect([
        ev("1", "2026-09-28T07:00:00.000Z", { from: "ops-dev", to: "imac", by: null }),
        ev("2", "2026-09-28T07:01:00.000Z", { from: "atlas", to: "ops-dev", by: "imac" }),
        ev("3", "2026-09-28T07:02:00.000Z", { from: "atlas", to: "ops-dev", by: null }),
      ], new Date("2026-09-28T07:02:00.000Z"));
      expect(await s.setNamed(new Set(["ops-dev", "atlas", "imac"]))).toEqual({ removed: 0, rebuilt: false }); // the first list: nothing gained
      expect(await s.setNamed(new Set(["ops-dev", "atlas"]))).toEqual({ removed: 2, rebuilt: false }); // imac left the list
      expect([...(await s.getNamed())!].sort()).toEqual(["atlas", "ops-dev"]);
      expect((await s.readEvents({ limit: 10 })).map((e) => e.id)).toEqual(["3"]);
      expect(await s.getMark()).not.toBeNull();
      expect(await s.setNamed(new Set(["ops-dev", "atlas"]))).toEqual({ removed: 0, rebuilt: false });
    });

    test("setNamed empties the events and clears the mark when the list gains an id, or an others row is stored", async () => {
      await s.setNamed(new Set(["ops-dev"]));
      await s.collect([ev("1", "2026-09-28T07:00:00.000Z", { from: "ops-dev", to: null, by: null })], new Date("2026-09-28T07:00:00.000Z"));
      expect(await s.setNamed(new Set(["ops-dev", "imac"]))).toEqual({ removed: 1, rebuilt: true });
      expect(await s.readEvents({ limit: 10 })).toEqual([]);
      expect(await s.getMark()).toBeNull();
      await s.collect([ev("2", "2026-09-28T07:01:00.000Z", { from: "ops-dev", to: "others", by: null })], new Date("2026-09-28T07:01:00.000Z"));
      expect(await s.setNamed(new Set(["ops-dev", "imac"]))).toEqual({ removed: 1, rebuilt: true }); // a row from before #2797
      expect(await s.getMark()).toBeNull();
    });

    test("prune deletes only what is older than the cut", async () => {
      await s.collect([ev("old", "2026-06-01T00:00:00.000Z"), ev("new", "2026-09-28T00:00:00.000Z")], null);
      expect(await s.prune(new Date("2026-07-01T00:00:00Z"))).toBe(1);
      expect((await s.readEvents({ limit: 10 })).map((e) => e.id)).toEqual(["new"]);
    });

    test("taskStats: one task can carry many replies, grouped by task, only over tasks closed in the window", async () => {
      const taskA = "a".repeat(24), taskB = "b".repeat(24), taskC = "c".repeat(24);
      await s.collect([
        // task A: opened, two replies, closed — 2 replies before close
        ev("a1", "2026-09-28T07:00:00.000Z", { kind: "opened", task: taskA }),
        ev("a2", "2026-09-28T07:01:00.000Z", { kind: "replied", task: taskA }),
        ev("a3", "2026-09-28T07:02:00.000Z", { kind: "replied", task: taskA }),
        ev("a4", "2026-09-28T07:03:00.000Z", { kind: "closed", task: taskA }),
        // task B: opened, six replies, closed — the busiest
        ev("b1", "2026-09-28T07:00:00.000Z", { kind: "opened", task: taskB }),
        ...Array.from({ length: 6 }, (_, i) => ev(`b${i + 2}`, `2026-09-28T07:0${i + 1}:30.000Z`, { kind: "replied", task: taskB })),
        ev("b8", "2026-09-28T07:10:00.000Z", { kind: "closed", task: taskB }),
        // task C: opened and replied, never closed — counts towards tasks, not towards closed/replies
        ev("c1", "2026-09-28T07:00:00.000Z", { kind: "opened", task: taskC }),
        ev("c2", "2026-09-28T07:01:00.000Z", { kind: "replied", task: taskC }),
        // a row with no task at all (as if collected under schema 1) — counts towards nothing here
        ev("x1", "2026-09-28T07:00:00.000Z", { kind: "opened", task: null }),
      ], null);
      expect(await s.taskStats(new Date("2026-09-28T00:00:00Z"))).toEqual({
        tasks: 3, closed: 2, meanReplies: 4, medianReplies: 4, maxReplies: 6,
      });
    });

    test("taskStats: no closed task in the window answers with null, not a number nothing backs", async () => {
      await s.collect([ev("a1", "2026-09-28T07:00:00.000Z", { kind: "opened" })], null);
      expect(await s.taskStats(new Date("2026-09-28T00:00:00Z"))).toEqual({
        tasks: 1, closed: 0, meanReplies: null, medianReplies: null, maxReplies: null,
      });
    });

    test("readEvents can follow one task, and combines with an agent filter", async () => {
      const taskA = "a".repeat(24), taskB = "b".repeat(24);
      await s.collect([
        ev("1", "2026-09-28T07:00:00.000Z", { from: "ops-dev", to: "imac", task: taskA }),
        ev("2", "2026-09-28T07:01:00.000Z", { from: "atlas", to: "tor-agent", task: taskB }),
        ev("3", "2026-09-28T07:02:00.000Z", { from: "ops-dev", to: "imac", task: taskB }),
      ], null);
      expect((await s.readEvents({ limit: 10, task: taskA })).map((e) => e.id)).toEqual(["1"]);
      expect((await s.readEvents({ limit: 10, task: taskB, agent: "atlas" })).map((e) => e.id)).toEqual(["2"]);
    });

    test("recentTasks: one row per task, over its whole history, newest opened first", async () => {
      const taskA = "a".repeat(24), taskB = "b".repeat(24), taskC = "c".repeat(24);
      await s.collect([
        // task A: opened well before the window, replied inside it, still open
        ev("a1", "2026-09-01T00:00:00.000Z", { kind: "opened", task: taskA, from: "ops-dev", to: "imac", state: "submitted" }),
        ev("a2", "2026-09-28T07:05:00.000Z", { kind: "replied", task: taskA, from: "ops-dev", to: "imac", state: "working" }),
        // task B: opened and closed inside the window, two replies
        ev("b1", "2026-09-28T07:00:00.000Z", { kind: "opened", task: taskB, from: "atlas", to: "tor-agent", state: "submitted" }),
        ev("b2", "2026-09-28T07:01:00.000Z", { kind: "replied", task: taskB, from: "atlas", to: "tor-agent", state: "working" }),
        ev("b3", "2026-09-28T07:02:00.000Z", { kind: "replied", task: taskB, from: "atlas", to: "tor-agent", state: "working" }),
        ev("b4", "2026-09-28T07:03:00.000Z", { kind: "closed", task: taskB, from: "atlas", to: "tor-agent", state: "completed" }),
        // task C: entirely before the window — must not qualify at all
        ev("c1", "2026-08-01T00:00:00.000Z", { kind: "opened", task: taskC, from: "imac", to: "ops-dev", state: "submitted" }),
      ], null);
      const since = new Date("2026-09-28T00:00:00Z");
      const lanes = await s.recentTasks(since, 10);
      expect(lanes.map((l) => l.task)).toEqual([taskB, taskA]); // B opened later than A, even though A's own last event is newer
      expect(lanes[0]).toEqual({
        task: taskB, from: "atlas", to: "tor-agent", openedAt: "2026-09-28T07:00:00.000Z",
        closedAt: "2026-09-28T07:03:00.000Z", state: "completed",
        replyAts: ["2026-09-28T07:01:00.000Z", "2026-09-28T07:02:00.000Z"],
      });
      expect(lanes[1]).toEqual({
        task: taskA, from: "ops-dev", to: "imac", openedAt: "2026-09-01T00:00:00.000Z", // true opened time, before the window
        closedAt: null, state: "working", replyAts: ["2026-09-28T07:05:00.000Z"],
      });
    });

    test("recentTasks pages with a cursor, oldest-opened-first boundary respected", async () => {
      const tasks = Array.from({ length: 3 }, (_, i) => `${i}`.repeat(24));
      await s.collect(tasks.map((t, i) => ev(`o${i}`, `2026-09-28T07:0${i}:00.000Z`, { kind: "opened", task: t })), null);
      const since = new Date("2026-09-28T00:00:00Z");
      const p1 = await s.recentTasks(since, 2);
      expect(p1.map((l) => l.task)).toEqual([tasks[2], tasks[1]]);
      const p2 = await s.recentTasks(since, 2, { at: p1[1]!.openedAt, task: p1[1]!.task });
      expect(p2.map((l) => l.task)).toEqual([tasks[0]]);
    });

    test("earliest is the oldest event's time, null with none, and rolls forward after a prune", async () => {
      expect(await s.earliest()).toBeNull();
      await s.collect([ev("b", "2026-09-28T07:05:00.000Z"), ev("a", "2026-06-01T00:00:00.000Z")], null);
      expect((await s.earliest())?.toISOString()).toBe("2026-06-01T00:00:00.000Z");
      await s.prune(new Date("2026-07-01T00:00:00Z"));
      expect((await s.earliest())?.toISOString()).toBe("2026-09-28T07:05:00.000Z");
    });
  });
}
