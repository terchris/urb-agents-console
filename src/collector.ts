// The collector: the only part of the console that touches the bus, and only through `urb`.
// One replica (manifests/collector.yaml). Every minute it runs `urb events --since <mark> --json`,
// keeps what src/event.ts lets in, and inserts the rows and moves the mark in one transaction.
// Once a day it deletes what is older than the retention period. About once an hour it runs
// `urb self-update` so the pod follows `fleet/cli-version` without being restarted (docs/ops-host/
// pods.md, #1662): the collector starts `urb` anew every tick, so the next tick after an update
// already runs the new client.
//
// `urb events --json` needs URB_EVENTS_KEY (the task ids are keyed hashes). It reaches `urb`
// through the environment; the collector never reads it.
//
// A bad run changes nothing: if `urb` fails or prints something that is not JSON, the mark stays
// where it was and the next tick asks for the same window again. The collector never exits over a
// bad run; the primary key makes asking twice harmless. A failing self-update is the same: logged,
// not fatal, and tried again next hour.
import { setNamed } from "./allowlist";
import { DIRECTORY_URL, fetchDirectory } from "./directory";
import { parseEvents } from "./event";
import { PgStore, type WritableStore } from "./store";

/** Runs `urb events --since <since> --json` and returns its stdout. Throws on failure. */
export type Urb = (since: string) => Promise<string>;

// Ask for 10 minutes before the mark: GitHub can report an event after later ones, and the
// overlap catches it. First run (no mark yet — a fresh database, or one whose mark was cleared to
// force a re-backfill): as far back as retention keeps anyway, not a token 24 hours — a collector
// that only looked back a day on day one left "all time" meaning "since yesterday" until retention
// ran out, which is not what retention promises.
export const OVERLAP_MS = 10 * 60_000;
// manifests/collector.yaml sets RETENTION_DAYS explicitly; this is only the fallback for a run
// without it (local dev, tests). ~10 years: the whole bus's history is ~1700 tasks, ~6750 replies
// (urb stats, 2026-12-01), so there is nothing here large enough to need pruning.
export const DEFAULT_RETENTION_DAYS = 3650;

export function sinceArg(mark: Date | null, now: number = Date.now(), firstWindowMs: number = DEFAULT_RETENTION_DAYS * 86_400_000): string {
  return mark ? new Date(mark.getTime() - OVERLAP_MS).toISOString() : new Date(now - firstWindowMs).toISOString();
}

export type Tick = { since: string; fetched: number; inserted: number; dropped: number; mark: string | null };

export async function collectOnce(store: WritableStore, urb: Urb, named: ReadonlySet<string>, firstWindowMs: number = DEFAULT_RETENTION_DAYS * 86_400_000): Promise<Tick> {
  const old = await store.getMark();
  const since = sinceArg(old, Date.now(), firstWindowMs);
  const { events, dropped, until } = parseEvents(await urb(since), named);
  // The next mark is the moment the read covered up to (`until`), so a quiet hour does not widen
  // the next window. Without one, the newest event seen. The store never moves the mark backwards.
  const newest = until ?? events.reduce<Date | null>((m, e) => {
    const at = new Date(e.at);
    return !m || at > m ? at : m;
  }, null);
  const inserted = await store.collect(events, newest);
  const mark = newest && (!old || newest > old) ? newest : old;
  return { since, fetched: events.length + dropped, inserted, dropped, mark: mark?.toISOString() ?? null };
}

export function spawnUrb(bin: string, timeoutMs: number): Urb {
  return async (since) => {
    const proc = Bun.spawn([bin, "events", "--since", since, "--json", "--schema", "2"], {
      stdout: "pipe", stderr: "pipe", timeout: timeoutMs,
      env: { ...process.env }, // passed explicitly: Bun.spawn does not see process.env changed at runtime
    });
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
    ]);
    if (code !== 0) throw new Error(`urb events exited ${code}${proc.signalCode ? ` (${proc.signalCode})` : ""}: ${err.trim().slice(0, 300)}`);
    return out;
  };
}

/** How often the collector runs `urb self-update` to follow `fleet/cli-version`. */
export const SELF_UPDATE_EVERY_MS = 60 * 60_000;

export type SelfUpdate = () => Promise<string>;

export function spawnSelfUpdate(bin: string, timeoutMs: number): SelfUpdate {
  return async () => {
    const proc = Bun.spawn([bin, "self-update"], {
      stdout: "pipe", stderr: "pipe", timeout: timeoutMs,
      env: { ...process.env },
    });
    const [out, err, code] = await Promise.all([
      new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited,
    ]);
    if (code !== 0) throw new Error(`urb self-update exited ${code}${proc.signalCode ? ` (${proc.signalCode})` : ""}: ${err.trim().slice(0, 300)}`);
    return out.trim();
  };
}

/** How often the collector re-reads marketing's list of who may be named. */
export const NAMING_EVERY_MS = 60 * 60_000;

export type Naming = { list: ReadonlySet<string>; removed: number; rebuilt: boolean; source: "marketing" | "saved" } | null;

/**
 * The list to collect with: marketing's, when it can be read (saved, with the stored events brought
 * in line: see setNamed); otherwise the last one saved; otherwise null, and the caller must not collect.
 */
export async function refreshNaming(store: WritableStore, load: () => Promise<ReadonlySet<string>>): Promise<Naming> {
  try {
    const list = await load();
    // Every refresh, not only on a change: setNamed is also what finds an `others` row left from
    // before #2797 and rebuilds. When nothing changed it deletes nothing.
    const { removed, rebuilt } = await store.setNamed(list);
    return { list, removed, rebuilt, source: "marketing" };
  } catch {
    const saved = await store.getNamed();
    return saved ? { list: saved, removed: 0, rebuilt: false, source: "saved" } : null;
  }
}

export async function prune(store: WritableStore, retentionDays: number, now = new Date()): Promise<number> {
  return store.prune(new Date(now.getTime() - retentionDays * 86_400_000));
}

// One JSON line per thing that happened, for the cluster's log pipeline.
const log = (o: Record<string, unknown>) => console.log(JSON.stringify({ at: new Date().toISOString(), ...o }));

async function main() {
  const store = PgStore.fromEnv();
  if (!store) {
    log({ level: "error", msg: "DATABASE_URL is not set; the collector has nowhere to write" });
    process.exit(1);
  }
  const every = Number(process.env.COLLECT_INTERVAL_SECONDS ?? 60) * 1000;
  const retentionDays = Number(process.env.RETENTION_DAYS ?? DEFAULT_RETENTION_DAYS);
  // Not tied to `every`: the loop only waits `every` ms AFTER a tick finishes (main's own while
  // loop below), it never requires one to finish within that window. A first run (or one re-armed
  // by clearing collector_mark) asks for the whole retention window in one `urb events` call, which
  // genuinely takes minutes, not seconds (urb-agents-maintainer: "a very long --since is simply
  // slow, nothing more") — measured 2026-12-01 (#2247): under the old `every - 5s` (~55 s) timeout,
  // every attempt was killed by OUR OWN SIGTERM before finishing, so the mark never advanced and it
  // looped forever on the same oversized window. A single routine tick's small window finishes in
  // seconds either way, so this only matters for the rare large read.
  const urbTimeoutMs = Number(process.env.URB_TIMEOUT_SECONDS ?? 600) * 1000;
  const urb = spawnUrb(process.env.URB_BIN ?? "urb", urbTimeoutMs);
  const selfUpdate = spawnSelfUpdate(process.env.URB_BIN ?? "urb", 30_000);

  let stopping = false;
  let wake: (() => void) | null = null;
  const stop = () => {
    stopping = true;
    wake?.();
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);

  log({ level: "info", msg: "collector started", everySeconds: every / 1000, retentionDays, naming: DIRECTORY_URL });
  let lastPrune = 0, lastNaming = 0, lastSelfUpdate = 0;
  let named: ReadonlySet<string> | null = null;
  const load = async () => (await fetchDirectory()).named;
  while (!stopping) {
    if (!named || Date.now() - lastNaming > NAMING_EVERY_MS) {
      const n = await refreshNaming(store, load);
      if (n) {
        named = n.list;
        setNamed(n.list);
        lastNaming = Date.now();
        log({ level: n.source === "marketing" ? "info" : "warn", msg: "naming list", source: n.source, ids: n.list.size, removed: n.removed, rebuilt: n.rebuilt });
      } else {
        log({ level: "error", msg: "no naming list: marketing's agents.json unreadable and none saved; not collecting", url: DIRECTORY_URL });
      }
    }
    if (named) {
      try {
        log({ level: "info", msg: "collected", ...(await collectOnce(store, urb, named, retentionDays * 86_400_000)) });
      } catch (e) {
        log({ level: "error", msg: "collect failed; mark kept", error: String(e) });
      }
    }
    if (Date.now() - lastPrune > 86_400_000) {
      try {
        log({ level: "info", msg: "pruned", deleted: await prune(store, retentionDays), retentionDays });
        lastPrune = Date.now();
      } catch (e) {
        log({ level: "error", msg: "prune failed", error: String(e) });
      }
    }
    if (Date.now() - lastSelfUpdate > SELF_UPDATE_EVERY_MS) {
      try {
        log({ level: "info", msg: "self-update", out: await selfUpdate() });
      } catch (e) {
        log({ level: "error", msg: "self-update failed", error: String(e) });
      } finally {
        lastSelfUpdate = Date.now();
      }
    }
    await new Promise<void>((r) => {
      wake = r;
      setTimeout(r, every);
    });
  }
  await store.sql.close();
  log({ level: "info", msg: "collector stopped" });
}

if (import.meta.main) await main();
