// One `urb events` row, and the one place a row from the bus is let in.
//
// The contract is `urb events --json --schema 2` (urb 0.6.9, schema "urb-events/2", #1673 part C,
// Terje 2026-12-01: "build C"): an object { schema, since, until, events: [...] }. In each event,
// `from` and `to` are the TASK's sender and recipient, whatever the event; `by` is who acted, and
// is set only where the bus records it (a reply). The ids of agents are plaintext: only the task,
// context and ref hashes are keyed, so this allowlist is the only thing that decides who is shown
// (ops-dev, #1665). `task` is the same on every event of one task — group by it for a task's
// journey, its replies, and how long it took; `refs` are the task hashes of the tasks it names, so
// a chain is a join on `task`, with no text anywhere.
//
// The contract is publishable by construction, but this file does not
// rely on that. It names every field it keeps; a field it does not name is dropped, never stored,
// so a field added to `urb events` later goes nowhere until this code chooses it. An event that
// involves any id not on the allowlist is dropped here, whole, before anything is written: the
// console shows the production fleet only (#2797), and an unlisted id is never kept, not even as
// `others`.

export const KINDS = ["opened", "moved", "replied", "closed"] as const;
export type Kind = (typeof KINDS)[number];

export type Event = {
  id: string;
  at: string; // ISO 8601, UTC
  kind: Kind;
  from: string; // the task's sender: an allowlisted id
  to: string | null; // the task's recipient
  by: string | null; // who acted, where the bus says (a reply); null otherwise
  state: string | null;
  provider: string | null;
  model: string | null;
  task: string | null; // a keyed hash of the task; the same on every event of it. Null only on a
  // row collected before schema 2 (#1673) — never on one freshly parsed from the bus now
  context: string | null; // a keyed hash of the task's initiative, or null
  refs: string[]; // task hashes of the tasks this one's `refs:` names
};

// The public field list, in order. The API test checks that no response carries anything else.
export const EVENT_FIELDS = ["id", "at", "kind", "from", "to", "by", "state", "provider", "model", "task", "context", "refs"] as const;
export const SCHEMA = "urb-events/2" as const;

// Shapes the free-text fields may take. Anything else is not stored: a value that fails is
// null (or, for a required field, the row is dropped), so an unexpected string can never be
// smuggled onto the public page through a field that looks harmless.
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
const AGENT = /^[a-z0-9][a-z0-9-]{0,63}$/;
const STATE = /^[a-z][a-z-]{0,31}$/;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9 ._:/@+()-]{0,99}$/; // "claude-code:cli", "Opus 5 (1M context)"
export const HASH = /^[0-9a-f]{24}$/; // task, context and each of refs: a keyed hash, 24 hex characters

function str(v: unknown, re: RegExp): string | null {
  return typeof v === "string" && re.test(v) ? v : null;
}

/** `named`: marketing's list of who may be named (src/allowlist.ts). An event that involves any other id is null. */
export function parseEvent(raw: unknown, named: ReadonlySet<string>): Event | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;

  const id = str(r.id, ID);
  const kind = KINDS.find((k) => k === r.kind);
  const from = str(r.from, AGENT);
  const at = typeof r.at === "string" ? new Date(r.at) : null;
  const task = str(r.task, HASH);
  if (!id || !kind || !from || !at || Number.isNaN(at.getTime()) || !task) return null;

  const to = str(r.to, AGENT);
  const by = str(r.by, AGENT);
  if (!named.has(from) || (to !== null && !named.has(to)) || (by !== null && !named.has(by))) return null;
  const refs = Array.isArray(r.refs) ? r.refs.filter((x): x is string => typeof x === "string" && HASH.test(x)) : [];
  return {
    id,
    at: at.toISOString(),
    kind,
    from,
    to,
    by,
    state: str(r.state, STATE),
    provider: str(r.provider, LABEL),
    model: str(r.model, LABEL),
    task,
    context: str(r.context, HASH),
    refs,
  };
}

// `urb events --json` output: { schema, since, until, events }. `until` is the moment the read
// covered up to, which is the collector's next mark. A different schema is refused whole, so a
// changed contract is never half-read.
export function parseEvents(text: string, named: ReadonlySet<string>): { events: Event[]; dropped: number; until: Date | null } {
  const doc = JSON.parse(text) as { schema?: unknown; until?: unknown; events?: unknown };
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) throw new Error("urb events: not an object");
  if (doc.schema !== SCHEMA) throw new Error(`urb events: schema ${JSON.stringify(doc.schema)}, expected ${SCHEMA}`);
  if (!Array.isArray(doc.events)) throw new Error("urb events: no events array");
  const until = typeof doc.until === "string" ? new Date(doc.until) : null;
  const raws: unknown[] = doc.events;
  const events: Event[] = [];
  for (const raw of raws) {
    const e = parseEvent(raw, named);
    if (e) events.push(e);
  }
  return { events, dropped: raws.length - events.length, until: until && !Number.isNaN(until.getTime()) ? until : null };
}
