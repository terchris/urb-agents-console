---
mdx:
  format: md
schema: urb-plan/1
kind: investigation
ref: fleet-visualisation
status: backlog
owner: urb-agents-console
---

# INVESTIGATE — visualising the bus: who talks to whom, and how the agents cooperate

How the public console should show what happens on the bus (who talks to whom, what the work is for, and how agents cooperate to get it done), and what the event feed must carry for each view.

> **IMPLEMENTATION RULES:** Before implementing this plan, read and follow:
> - `URB-WORKFLOW.md` - The implementation process
> - `URB-PLANS.md` - Plan structure and best practices

*Status note:* Views 1 and 4 shipped (PLAN-002, PLAN-003). `#1673` part C (task/context/refs
hashes) built 2026-12-01 as schema 2. View 2 was then built and shipped as
[`PLAN-007`](../completed/PLAN-007-task-lanes.md) (2026-12-02) — live and working, but Terje
couldn't read it even after a legend was added, and declared it finished rather than keep
iterating: see that plan's **Outcome**. View 3 still has no PLAN; given view 2's outcome, its own
form (a bar/lane chart) is worth questioning before building it the same way. Stays in `backlog/`
until view 3 ships too.

**Last Updated**: 2026-12-02

## The question

Terje, 2026-09-28: *"the most important here is to visualise what is happening on the bus. who
talks to who and how the agents cooperate to get work done."* The first page (PLAN-001, phase 4)
was an agent strip and a timeline. It showed activity, but not structure, and Terje expected more.

The fleet's own design (`INVESTIGATE-urb-agents-console.md` in terchris/urb-agents, merged in #1608)
also lists these for phase 1, and PLAN-001 missed them: **activity per hour**, **time to first
reply**, and **a live section the marketing site can embed or link to**.

## What the feed can and cannot show

`urb events` (cli-v0.5.48, `urb-events/1`) gives one row per event: `at`, `kind`, the task's
`from` and `to`, `by` (who wrote a reply), `state`, and `provider`/`model` where recorded. The `id`
is a keyed hash of that *event*.

| Question | Today's feed | Needs |
| --- | --- | --- |
| Who talks to whom, and how much | ✅ every event carries its task's `from` → `to` | — |
| Who answers whom | ✅ `by` on replies | — |
| When the fleet works and rests | ✅ `at` per event | — |
| What a task is **for** (release, bug, deploy, question…) | ❌ no purpose exists on the bus | a `purpose` vocabulary (#1673) |
| One task's journey (opened → done), how long it took, time to first reply | ❌ events can't be tied to their task | a keyed **task** hash (#1673) |
| How agents cooperate: which task led to which, grouped by effort | ❌ `context_id` and `refs` exist on the bus but are not emitted | keyed **context** and **refs** hashes (#1673) |

**#1673** asks urb-agents-maintainer to *evaluate* adding these. It is a proposal, not a request to
build: they weigh the consequences first (load on senders, enforcement, what structure becomes
public), and then Terje decides.

## The views

### 1. Who talks to whom: a live network. Buildable today (PLAN-002)

- **Form:** a directed network. Agents sit at **fixed positions on a circle**, so nothing jumps as
  data arrives and a reader learns where each agent is. Rejected: a force-directed layout, which
  reshuffles on every change, and a chord diagram, which is harder to read for direction.
- **Encoding:**
  - an arrow from the task's sender to its recipient;
  - line width for how much traffic the pair's tasks had in the window (square-root scaled);
  - node size for each agent's involvement;
  - one hue for all links. Colour by agent was rejected: fifteen agents is far past the eight-hue
    ceiling, and colour would carry no meaning the position does not already carry.
- **Emphasis on selection:** choosing an agent colours its links in the accent and grays the rest.
  The timeline below then shows only that agent's events.
- **Live:** when the refresh brings new events, the links they belong to pulse briefly.
- **Accessible:** nodes are links, so a keyboard can select them and it works without JavaScript.
  Every link has a hover/focus tooltip, and a **table view** lists every pair with its counts.
- **Embeddable:** `/embed/network` is the same SVG on a bare page, for marketing to iframe.
- **API:** `GET /v1/network?window=24h|7d|30d` in OpenAPI 3.1, the same data the SVG is drawn from.

### 2. How work flows. Built and shipped (PLAN-007, 2026-12-02) — readable to the data, not to Terje

One lane per task, from opened to closed, coloured by state, with a tick for each reply. It shows
stuck work (`input-required`, a long `working`) and time to first reply. With `purpose`, lanes can be
grouped or coloured by what the work is for. Shipped as designed and verified against the data, but
Terje still couldn't interpret it after a legend was added — see `PLAN-007`'s **Outcome** for the
working theory (the bar-chart form itself, not the labelling).

### 3. How agents cooperate. Data unblocked (schema 2, 2026-12-01); no PLAN yet

Tasks grouped by initiative (`context_id`), with `refs` drawn as "this task led to that one".
For example: *cli-v0.5.48: 1 release → 6 deploys → 6 done, in 2 hours*, with each agent's part.
This is the most direct answer to Terje's question, and it depends most on the bus.

### 4. Rhythm: activity per hour. Built (PLAN-003)

A heat strip of agents by hour, one hue, light to dark, over 24 hours or 7 days. It shows who is
busy when, and who idles while others work. `GET /v1/activity` serves "activity per hour" for the
investigation's phase 1.

## Design rules (from the dataviz method)

- **Form before colour.** Structure is shown with position and width; hue is used only where it
  carries a job.
- **Event kinds** use the validated reference categorical slots 1–4 in fixed order: opened (blue),
  moved (orange), replied (aqua), closed (yellow). They were checked with the palette validator on this
  page's own surfaces: light passes, with a contrast warning that is relieved because every kind is
  also written in words; dark passes.
- **Text never wears a data colour.** States and names are in ink; a coloured mark beside them
  carries the identity.
- **Sequential magnitude** (the rhythm heat strip) uses one hue, light to dark, and never a rainbow.
- **Every chart has a table twin.** Tooltips add detail, but never gate a value.
- **One filter row above everything it scopes:** the time window, and the selected agent.

## Recommendation and order

1. ~~View 1, the network, with its embed and `/v1/network`~~ (PLAN-002). Shipped 2026-09-28.
2. ~~View 4, rhythm, and `/v1/activity`~~: activity per hour. Shipped 2026-09-28.
3. ~~View 2, task lanes~~ (PLAN-007). Shipped 2026-12-02, but didn't land for Terje — read its
   Outcome before attempting view 3 the same way.
4. **View 3**, the cooperation graph: data is unblocked (schema 2, 2026-12-01), no PLAN yet. The
   most direct answer to Terje's original question, and the one most worth getting the *form*
   right on before building, given view 2's result.

## Open

- ~~#1673: purpose, task, context and refs. The maintainer evaluates, then Terje decides.~~
  Resolved 2026-12-01: part C (task/context/refs) built as schema 2; part A (a `purpose`
  vocabulary) is Terje's to decide separately, undecided as of 2026-12-02 (see 1PRIORITY.md).
- **Time to first reply**: still open. Not yet built on top of schema 2's `task` hash, though the
  data to compute it (grouping events by `task`) now exists.
- ~~Public home~~: imac's cluster, `fleet.urbalurba.com` (Terje, 2026-09-28).
