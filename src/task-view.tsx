// Task lanes (PLAN-007, backlog/PLAN-007-task-lanes.md): the most recent tasks in the window as
// horizontal lanes, opened to closed (or still open), ticked by each reply, coloured by state.
// Answers what the aggregate card (TaskCard, src/insight-view.tsx) cannot: which task is the
// outlier, which one is stuck, and one task's actual shape — without ever showing its number.
//
// HTML, not SVG (the same choice rhythm-view.tsx made): percentage-positioned bars reflow at phone
// width, unlike a fixed drawing. The window's own time range is the x-axis; a task opened before
// it is clipped at the left edge rather than widening the axis for one outlier.
import type { FC } from "hono/jsx";
import type { Href } from "./network-view";
import type { TaskLane } from "./store";

export const TASK_LANE_LIMIT = 20;

/** Needs an answer or an auth grant to move at all — the state a reader most wants to spot. */
const STUCK_STATES = new Set(["input-required", "auth-required"]);

export type LaneSpan = {
  /** The bar's position and width, 0–100, relative to [domainStart, domainEnd]. */
  leftPct: number;
  widthPct: number;
  /** Each reply's position along the full domain, 0–100 — not relative to the bar itself, so a
   *  tick still lines up correctly even where the bar's own left edge is clipped. */
  tickPcts: number[];
  closed: boolean;
  stuck: boolean;
};

/** Pure layout: given the window's time range, where does this lane's bar and its ticks sit? */
export function laneSpan(lane: TaskLane, domainStart: number, domainEnd: number): LaneSpan {
  const span = domainEnd - domainStart;
  const pct = (ms: number) => (span <= 0 ? 0 : Math.min(100, Math.max(0, ((ms - domainStart) / span) * 100)));
  const openedMs = Date.parse(lane.openedAt);
  const closed = lane.closedAt !== null;
  const endMs = closed ? Date.parse(lane.closedAt!) : domainEnd;
  const left = pct(openedMs);
  const right = pct(Math.max(openedMs, endMs));
  return {
    leftPct: left,
    widthPct: Math.max(right - left, 1.5), // a near-instant task still reads as a mark, not nothing
    tickPcts: lane.replyAts.map((at) => pct(Date.parse(at))),
    closed,
    stuck: !closed && STUCK_STATES.has(lane.state ?? ""),
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function laneTip(lane: TaskLane, now: number): string {
  const durationMs = (lane.closedAt ? Date.parse(lane.closedAt) : now) - Date.parse(lane.openedAt);
  const h = Math.round(durationMs / 3_600_000);
  const dur = h < 1 ? "under an hour" : h < 48 ? `${h} h` : `${Math.round(h / 24)} d`;
  const who = lane.to ? `${lane.from} → ${lane.to}` : lane.from;
  const status = lane.closedAt ? `closed, ${dur} to close` : `still open (${lane.state ?? "no state recorded"}), open ${dur} so far`;
  return `${who} · ${status} · ${plural(lane.replyAts.length, "reply", "replies")}`;
}

/** One task's row: a track, its bar, and ticks for each reply. */
const Lane: FC<{ lane: TaskLane; index: number; domainStart: number; domainEnd: number; now: number; selected: boolean; href: Href }> =
  ({ lane, index, domainStart, domainEnd, now, selected, href }) => {
    const s = laneSpan(lane, domainStart, domainEnd);
    const tip = laneTip(lane, now);
    return (
      <li class={selected ? "lane-row sel" : "lane-row"}>
        <span class="lane-idx">{index}</span>
        <a class="lane-track" href={href({ task: selected ? null : lane.task })} data-tip={tip} aria-label={tip}>
          <span class={["lane-bar", s.closed ? "closed" : "open", s.stuck ? "stuck" : ""].join(" ").trim()}
            style={`left:${s.leftPct}%;width:${s.widthPct}%`}>
            {s.tickPcts.map((t) => <i class="tick" style={`left:${Math.max(0, t - s.leftPct)}%`} />)}
          </span>
        </a>
      </li>
    );
  };

/** The table twin: every shown task, numbered the same as the lanes above. */
const LaneTable: FC<{ lanes: TaskLane[]; now: number }> = ({ lanes, now }) => (
  <details class="twin">
    <summary>Show as a table ({plural(lanes.length, "task")})</summary>
    <table>
      <thead>
        <tr><th scope="col">#</th><th scope="col">From</th><th scope="col">To</th><th scope="col">Opened</th><th scope="col">Status</th><th scope="col" class="n">Replies</th></tr>
      </thead>
      <tbody>
        {lanes.map((l, i) => {
          const h = Math.round(((l.closedAt ? Date.parse(l.closedAt) : now) - Date.parse(l.openedAt)) / 3_600_000);
          const dur = h < 1 ? "<1h" : h < 48 ? `${h}h` : `${Math.round(h / 24)}d`;
          return (
            <tr>
              <td>{i + 1}</td><td>{l.from}</td><td>{l.to ?? "—"}</td>
              <td>{new Date(l.openedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</td>
              <td>{l.closedAt ? `closed, ${dur}` : `open, ${dur} so far${l.state ? ` (${l.state})` : ""}`}</td>
              <td class="n">{l.replyAts.length}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  </details>
);

/** The most recent tasks in the window, as lanes. Independent of any followed agent — filtering by
 *  agent would hide most of a task's own lane, which defeats the point (PLAN-007's decision). */
export const TaskLanes: FC<{ lanes: TaskLane[]; next: string | null; since: string; now: number; task?: string; href: Href }> =
  ({ lanes, next, since, now, task, href }) => {
    const domainStart = Date.parse(since);
    return (
      <section aria-labelledby="tkl" class="card">
        <div class="card-head"><h2 id="tkl">Task lanes</h2><span class="sub">{plural(lanes.length, "task")}, most recently opened first</span></div>
        <p class="how">
          Each bar is one task's life: it starts where the task opened and runs to where it closed,
          or ends in a small arrow if it's still open. A bar cut off at the left edge opened before
          this window — it isn't shorter, just older than what's shown. Click a lane (or its row in
          the table) to see just that task's events below.
        </p>
        <ul class="legend lane-legend" aria-label="What a lane's colour means">
          <li><i class="lane-swatch open" aria-hidden="true" />still open</li>
          <li><i class="lane-swatch stuck" aria-hidden="true" />waiting on input or auth</li>
          <li><i class="lane-swatch closed" aria-hidden="true" />closed</li>
          <li><i class="tick-swatch" aria-hidden="true" />a reply</li>
        </ul>
        {lanes.length === 0
          ? <p class="empty">No task-hashed events in this window yet.</p>
          : (
            <>
              <ol class="lanes">
                {lanes.map((l, i) => <Lane lane={l} index={i + 1} domainStart={domainStart} domainEnd={now} now={now} selected={l.task === task} href={href} />)}
              </ol>
              <LaneTable lanes={lanes} now={now} />
              {next ? <p class="more"><a href={href({ tbefore: next })}>Older tasks →</a></p> : null}
            </>
          )}
      </section>
    );
  };
