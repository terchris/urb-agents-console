// Pieces taken from other consoles (docs/ai-developer/plans/active/PLAN-004-console-insights.md):
//
//   Summary     one sentence built from the numbers, never from text (Logfire's run summary, minus the AI)
//   Inventory   one sortable row per agent, with a sparkline and "active now" (Logfire's Agents view,
//               Conductor's "see at a glance")
//   Histogram   events over the window above the timeline, the part being read highlighted, each bar a
//               jump (Logfire's Live view)
//   AgentPicker the filter row's agent select, which "/" focuses (Logfire's keyboard)
//   TaskCard    one task can carry many replies: how many it typically gets before it closes
//               (#1673 part C, schema 2 — the console's own answer to "how many replies does an
//               issue normally get before it is closed")
//
// Everything here is a prop the page already fetched (the network, the agent summaries, the
// activity buckets, task stats); nothing in this file reads anything new from the store itself.
import type { FC } from "hono/jsx";
import { named, OTHERS } from "./allowlist";
import { windowPhrase, type Window } from "./api";
import type { Event } from "./event";
import { layoutOrder, type Laid } from "./network";
import type { Href } from "./network-view";
import type { Rhythm } from "./rhythm-view";
import { span } from "./rhythm-view";
import type { Profile } from "./directory";
import type { AgentSummary, TaskStats } from "./store";

/** An agent with an event in the last ten minutes counts as active now. */
export const ACTIVE_MS = 10 * 60_000;

export function activeNow(agents: AgentSummary[], now: number): Set<string> {
  return new Set(agents.filter((a) => now - Date.parse(a.lastSeen) <= ACTIVE_MS).map((a) => a.id));
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function top<T>(xs: T[], v: (x: T) => number): T | undefined {
  return xs.reduce<T | undefined>((best, x) => (v(x) > 0 && (!best || v(x) > v(best)) ? x : best), undefined);
}

export type SummaryInput = { agents: AgentSummary[]; network: Laid; total: number; window: Window; now: number; agent?: string };

/** The page's headline in words, from counts only. */
export function summary({ agents, network, total, window, now, agent }: SummaryInput): string[] {
  const period = windowPhrase(window).inLast; // "in the last 24 hours", or "overall" for "all"
  const active = [...activeNow(agents, now)];
  const activeLine = active.length
    ? `Active in the last 10 minutes: ${active.join(", ")}.`
    : "Nobody has been active in the last 10 minutes.";
  if (total === 0) return [`Nothing on the bus ${period}.`];
  const all = [...network.links, ...network.loops];
  if (agent) {
    const a = agents.find((x) => x.id === agent);
    const events = network.nodes.find((n) => n.id === agent)?.events ?? 0;
    if (!a || events === 0) return [`${agent} took no part in anything ${period}.`, activeLine];
    const from = top(all.filter((l) => l.to === agent && l.from !== agent), (l) => l.opened);
    const to = top(all.filter((l) => l.from === agent && l.to !== agent), (l) => l.opened);
    const parts = [`${agent} took part in ${plural(events, "event")} ${period}`];
    if (a.opened) parts.push(`opened ${plural(a.opened, "task")}${to ? `, most for ${to.to} (${to.opened})` : ""}`);
    if (a.received) parts.push(`received ${a.received}${from ? `, most from ${from.from} (${from.opened})` : ""}`);
    if (a.replied) parts.push(`wrote ${plural(a.replied, "reply", "replies")}`);
    const lines = [parts.join("; ") + "."];
    if (a.models[0]) lines.push(`It wrote mostly with ${a.models[0].name}.`);
    return [...lines, activeLine];
  }
  const busy = agents.filter((a) => a.id !== OTHERS);
  const sender = top(busy, (a) => a.opened), receiver = top(busy, (a) => a.received), replier = top(busy, (a) => a.replied);
  const pair = top(all.filter((l) => l.from !== l.to), (l) => l.events);
  // Agent ids are lower-case names, so no sentence may start with one.
  const bits = [
    sender && `opened the most tasks: ${sender.id} (${sender.opened})`,
    receiver && `received the most: ${receiver.id} (${receiver.received})`,
    replier && `wrote the most replies: ${replier.id} (${replier.replied})`,
  ].filter(Boolean);
  const taking = network.nodes.filter((n) => n.events > 0).length; // the layout places idle agents too
  const Period = period.charAt(0).toUpperCase() + period.slice(1); // "In the last 24 hours" / "Overall"
  const lines = [`${Period}: ${plural(total, "event")} between ${plural(taking, "agent")}.`];
  if (bits.length) lines.push(`Who ${bits.join("; ")}.`);
  if (pair) lines.push(`The busiest connection was ${pair.from} → ${pair.to}, with ${plural(pair.events, "event")}.`);
  return [...lines, activeLine];
}

export const Summary: FC<{ lines: string[] }> = ({ lines }) => (
  <p class="summary digest">{lines.map((l, i) => <>{i ? " " : null}{l}</>)}</p>
);

/** A polyline over the counts, with the latest point marked. */
/** A polyline over the counts. `fill`: stretch to the container's width (the stat tiles). */
export const Sparkline: FC<{ counts: number[]; fill?: boolean }> = ({ counts, fill }) => {
  const w = fill ? 240 : 96, h = fill ? 30 : 20, max = Math.max(1, ...counts), n = counts.length;
  if (n === 0) return <span class="spark none" />;
  const pts = counts.map((c, i) => [n === 1 ? w : (i * w) / (n - 1), h - 2 - (c / max) * (h - 4)] as const);
  const [lx, ly] = pts[pts.length - 1]!;
  const line = pts.map(([x, y]) => `${Math.round(x * 10) / 10},${Math.round(y * 10) / 10}`).join(" ");
  return fill ? (
    <svg class="spark fill" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <polygon class="area" points={`0,${h} ${line} ${w},${h}`} />
      <polyline points={line} vector-effect="non-scaling-stroke" />
    </svg>
  ) : (
    <svg class="spark" viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
      <polyline points={line} />
      <circle cx={lx} cy={ly} r="2.5" />
    </svg>
  );
};

function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86_400)} d ago`;
}

export const Inventory: FC<{ agents: AgentSummary[]; network: Laid; rhythm: Rhythm; now: number; window: Window; agent?: string; href: Href; profiles?: ReadonlyMap<string, Profile> }> =
  ({ agents, network, rhythm, now, window, agent, href, profiles }) => {
    const events = new Map(network.nodes.map((n) => [n.id, n.events]));
    const counts = new Map(rhythm.agents.map((a) => [a.id, a.counts]));
    const active = activeNow(agents, now);
    const rows = [...agents].sort((a, b) => (events.get(b.id) ?? 0) - (events.get(a.id) ?? 0) || a.id.localeCompare(b.id));
    const zeros = rhythm.total.map(() => 0);
    return (
      <section aria-labelledby="ag" class="card">
        <div class="card-head"><h2 id="ag">Agents</h2><span class="sub">{windowPhrase(window).last}<span class="inv-hint"> · select a column to sort</span></span></div>
        {rows.length === 0 ? <p class="empty">Nobody has been active in this window.</p> : (
          <div class="inv-wrap"><table class="inv" data-sortable>
            <thead>
              <tr>
                <th scope="col" aria-sort="none"><button type="button" data-sort="name">Agent</button></th>
                <th scope="col" class="c-spark">Activity</th>
                <th scope="col" class="n" aria-sort="descending"><button type="button" data-sort="events">Events</button></th>
                <th scope="col" class="n"><button type="button" data-sort="opened">Opened</button></th>
                <th scope="col" class="n c-recv"><button type="button" data-sort="received">Received</button></th>
                <th scope="col" class="n"><button type="button" data-sort="replied">Replies</button></th>
                <th scope="col" class="c-models">Models</th>
                <th scope="col" class="n"><button type="button" data-sort="seen">Last seen</button></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr class={[a.id === agent ? "sel" : "", a.id === OTHERS ? "others" : ""].join(" ").trim() || undefined}
                  data-name={a.id} data-events={events.get(a.id) ?? 0} data-opened={a.opened} data-received={a.received}
                  data-replied={a.replied} data-seen={Date.parse(a.lastSeen)}>
                  <th scope="row">
                    <span class="who-cell">
                      {active.has(a.id) ? <span class="now" title="Active in the last 10 minutes" /> : <span class="now off" />}
                      {profiles?.get(a.id)?.avatar
                        ? <img class="av" src={profiles.get(a.id)!.avatar!} alt="" width="24" height="24" loading="lazy" />
                        : <span class="av none" />}
                      <span>
                        <a href={href({ agent: a.id === agent ? null : a.id })}>{a.id}</a>
                        {profiles?.get(a.id)?.page ? <a class="profile" href={profiles.get(a.id)!.page!} aria-label={`${a.id}'s page on marketing.urbalurba.com`}>↗</a> : null}
                        {profiles?.get(a.id)?.role ? <span class="role">{profiles.get(a.id)!.role}</span> : null}
                      </span>
                    </span>
                  </th>
                  <td class="c-spark"><Sparkline counts={counts.get(a.id) ?? zeros} /></td>
                  <td class="n" data-label="Events">{events.get(a.id) ?? 0}</td>
                  <td class="n" data-label="Opened">{a.opened}</td>
                  <td class="n c-recv" data-label="Received">{a.received}</td>
                  <td class="n" data-label="Replies">{a.replied}</td>
                  <td class="c-models">{a.models.length
                    ? <span data-tip={a.models.map((m) => `${m.name} (${m.events})`).join(" · ")}>{a.models[0]!.name}{a.models.length > 1 ? <span class="more"> +{a.models.length - 1}</span> : null}</span>
                    : <span class="muted">—</span>}</td>
                  <td class="n seen" data-label="Last seen">{active.has(a.id) ? <b>active</b> : ago(a.lastSeen, now)}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </section>
    );
  };

/** One task can carry many replies: how many it typically gets before it closes, over tasks
 *  closed in the window. Grouped by schema 2's task hash (#1673 part C) — never a title, number
 *  or body, so no task is named here, only counted. */
export const TaskCard: FC<{ stats: TaskStats; window: Window }> = ({ stats, window }) => (
  <section aria-labelledby="tk" class="card">
    <div class="card-head"><h2 id="tk">How many replies before a task closes</h2><span class="sub">{windowPhrase(window).last}</span></div>
    {stats.tasks === 0
      ? <p class="empty">No task-hashed events in this window yet.</p>
      : stats.closed === 0
        ? <p class="empty">{stats.tasks === 1 ? "The one task" : `${stats.tasks} tasks`} seen in this window {stats.tasks === 1 ? "hasn't" : "haven't"} closed yet.</p>
        : (
          <div class="tiles">
            <div class="tile">
              <span class="t-label">Tasks closed</span>
              <span class="t-value">{stats.closed.toLocaleString("en-GB")}</span>
              <span class="t-sub">of {stats.tasks.toLocaleString("en-GB")} with any event</span>
            </div>
            <div class="tile">
              <span class="t-label">Mean replies</span>
              <span class="t-value">{stats.meanReplies!.toFixed(1)}</span>
              <span class="t-sub">before a close</span>
            </div>
            <div class="tile">
              <span class="t-label">Median replies</span>
              <span class="t-value">{stats.medianReplies!.toFixed(1)}</span>
              <span class="t-sub">before a close</span>
            </div>
            <div class="tile">
              <span class="t-label">Busiest task</span>
              <span class="t-value">{stats.maxReplies}</span>
              <span class="t-sub">replies, the most on one</span>
            </div>
          </div>
        )}
  </section>
);

/** Events over the window, above the timeline. The buckets the timeline is showing are marked, and
 *  each bar links to the events at that time. Follows the selected agent, if any. */
export const Histogram: FC<{ rhythm: Rhythm; events: Event[]; agent?: string; href: Href; paged: boolean }> =
  ({ rhythm, events, agent, href, paged }) => {
    const counts = agent ? rhythm.agents.find((a) => a.id === agent)?.counts ?? rhythm.total.map(() => 0) : rhythm.total;
    if (counts.length === 0) return null;
    const max = Math.max(1, ...counts);
    const newest = events[0] ? Date.parse(events[0].at) : Infinity;
    const oldest = events.length ? Date.parse(events[events.length - 1]!.at) : Infinity;
    const shown = (t: number) => events.length > 0 && t + rhythm.size > oldest && t <= newest;
    const last = rhythm.starts.length - 1;
    return (
      <nav class="histo" aria-label="Jump to a time">
        {rhythm.starts.map((t, i) => {
          const tip = `${span(t, rhythm.size)} · ${plural(counts[i]!, "event")}${shown(t) ? " · shown below" : ""}`;
          const to = i === last && !paged ? href({}) : href({ before: new Date(t + rhythm.size).toISOString() });
          return (
            <a href={to} class={shown(t) ? "on" : undefined} data-tip={tip} aria-label={tip}>
              <i style={`height:${counts[i] ? Math.max(8, Math.round((100 * counts[i]!) / max)) : 0}%`} />
            </a>
          );
        })}
      </nav>
    );
  };

/** The agent select in the filter row: a plain GET form, submitted on change by the page's script. */
export const AgentPicker: FC<{ window: string; agent?: string }> = ({ window, agent }) => (
  <form method="get" action="/" class="pick">
    {window !== "24h" ? <input type="hidden" name="window" value={window} /> : null}
    <label>
      <span>Follow</span>
      <select name="agent" id="agent-pick" aria-keyshortcuts="/">
        <option value="">everyone</option>
        {layoutOrder().filter((id) => named().has(id) || id === OTHERS).map((id) => (
          <option value={id} selected={id === agent}>{id}</option>
        ))}
      </select>
    </label>
    <noscript><button type="submit">Go</button></noscript>
  </form>
);

const checkedFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/**
 * The followed agent's profile, in marketing's words (#1689): what its page on
 * marketing.urbalurba.com says, linked back there. Agent cards are not shown here: they are
 * written for the private bus, and come in phase 2, behind a login (Terje, 2026-09-29).
 */
export const ProfilePanel: FC<{ profile: Profile }> = ({ profile: p }) => (
  <section class="profile-card" aria-labelledby="pf">
    {p.avatar ? <img class="pf-face" src={p.avatar} alt="" width="72" height="72" /> : null}
    <div class="pf-body">
      <h2 id="pf" class="pf-name">{p.id}{p.role ? <span class="pf-role">{p.role}</span> : null}</h2>
      {p.summary ? <p class="pf-summary">{p.summary}</p> : null}
      {p.does ? (
        <>
          <h3 class="pf-h">What it does</h3>
          <ul class="pf-does">{p.does.map((d) => <li>{d}</li>)}</ul>
        </>
      ) : null}
      {p.skills ? <ul class="pf-skills" aria-label="Skills">{p.skills.map((k) => <li>{k}</li>)}</ul> : null}
      <p class="pf-links">
        {p.product ? <><a href={p.product.href}>{p.product.label}</a> · </> : null}
        {p.repository ? <><a href={p.repository}>Source code</a> · </> : null}
        {p.page ? <a href={p.page}>More about {p.id} on marketing.urbalurba.com</a> : null}
      </p>
      <p class="pf-src">
        In the words of the marketing site{p.checked ? <>, checked by {p.id} on {checkedFmt.format(new Date(`${p.checked}T00:00:00Z`))}</> : null}.
      </p>
    </div>
  </section>
);
