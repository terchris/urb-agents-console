---
mdx:
  format: md
---

# PLAN-007 — Task lanes: one task's journey, from opened to closed

The recent tasks in the window as horizontal lanes (opened to closed, or still open), each ticked by its replies and coloured by its state — view 2 of the fleet's visualisation investigation, now unblocked by schema 2's `task` hash.

> **IMPLEMENTATION RULES:** Before implementing this plan, read and follow:
> - `WORKFLOW.md` - The implementation process
> - `PLANS.md` - Plan structure and best practices

## Status: Completed

**Completed**: 2026-12-02. Pushed, deployed (`v0.1.2`), confirmed live. Terje: "i still dont get
it. but lets declrate it finished." — see **Outcome** below before building on this view further.

**Goal**: a reader sees which tasks are stuck, how long replies take, and one task's whole story
(opened → moved* → replied* → closed), without ever seeing its number or title.

**Last Updated**: 2026-12-02

**Investigation**: [`INVESTIGATE-fleet-visualisation.md`](../backlog/INVESTIGATE-fleet-visualisation.md), view 2

**Prerequisites**: schema 2 (#1673 part C) — done, live since 2026-12-01. The `task` hash is a
keyed HMAC of the issue number alone, confirmed precisely in `#2271` (see
`docs/ai-developer/project-urb-agents-console.md`'s "The task hash, precisely" row).

## Problem Summary

`/v1/tasks` and the "How many replies before a task closes" card (schema 2, shipped) answer
aggregate questions — mean/median/max replies, how many of the last N tasks are closed. They
cannot answer "which task is the outlier," "which one has been stuck in `input-required` for two
days," or "show me one task's actual journey." That needs per-task rows, not one aggregate row,
and the view the investigation calls for (view 2) was never built — only its data dependency was.

## Decisions

| | |
| --- | --- |
| How many tasks, and which | The most recent **N** tasks (default 20) with at least one event in the window, newest `openedAt` first, paged with `?before=<cursor>` the same way the timeline already pages — not every task in `window=all`, which would be thousands. |
| Still-open tasks | A lane with no `closed` event extends to *now*, drawn with a distinct end-cap (not a plain closed edge) so it never reads as finished. Its current `state` still colours it. |
| Colour | The already-validated kind/state categorical slots (no new palette). The lane's fill is its **current state** (`submitted`/`working`/`done`/… — the open ones; `completed`/`failed`/`canceled`/`rejected` — the closed ones); replies are small ticks on top, not separate colours. State is also written in words in the tooltip and the table twin — a colour never carries a value alone. |
| X-axis | The window's own time range (`since` → now), the same scale `RhythmView` already uses — a task opened before `since` is clipped at the left edge, which is expected and noted once, not per-lane. |
| Selecting a task | `?task=<hash>` scopes the page exactly like `?agent=` does today: the timeline below shows only that task's events, with a "stop following" link. This reuses the existing filter-row convention rather than inventing a second one. |
| Privacy | Nothing new: `task` is already public (schema 2), and the lane shows only what today's contract already exposes — `from`, `to`, `by`, `at`, `kind`, `state`. The issue number is never computed or displayed; the hash stays opaque (lanes are numbered 1..N on the page, not by their hash). |
| Table twin | A `<details>` listing every shown task: index, from → to, opened, duration (or "still open, Xh"), replies, state — the same rule as every other chart here ("every chart has a table twin"). |

## Phase 1: Data

### Tasks

- [x] 1.1 `store.recentTasks(since, limit, before?)`: per task with ≥1 event in the window, its
      `task` hash, `from`, `to`, `openedAt`, `closedAt` (null if still open), current `state`, and
      **`replyAts`** — built as each reply's own timestamp, not just a count, since the lane needs
      to place a tick at the right spot, not just know how many — newest `openedAt` first, with a
      cursor for paging. Both stores, one behaviour suite.
- [x] 1.2 `store.readEvents` grows an optional `task` filter alongside its existing `agent` filter,
      for the full per-task event list a selected lane needs.
- [x] 1.3 `GET /v1/task-list?window=&before=&limit=` and `GET /v1/events?task=`, both in the
      OpenAPI 3.1 spec, with tests. `/v1/tasks`'s existing aggregate shape is unchanged.

### Validation

`bun test` passes (102 tests, including real-Postgres behaviour when `TEST_DATABASE_URL` is set —
unverified against real Postgres in this session, same as every other store change this week; CI
confirms it on push, as it did for the backfill's two bugs).

## Phase 2: The view

### Tasks

- [x] 2.1 `src/task-view.tsx`: `laneSpan`, a pure layout function (bar position/width, reply tick
      positions, closed/stuck flags, given the window's time range) — unit-tested directly.
- [x] 2.2 `TaskLanes` component: one lane per task, current-state fill (closed → `--good`, open →
      `--link`, stuck [`input-required`/`auth-required`] → `--moved` — the three colours already
      validated for this page, not a new palette), reply ticks in `--replied`, a distinct open-end
      arrow cap for unclosed tasks, hover/focus tooltip in words (never the hash).
- [x] 2.3 The table twin (`<details>`), numbered 1..N, matching what the lanes show — never the
      hash, only the index.
- [x] 2.4 `?task=<hash>`: a plain link per lane, scoping the timeline below exactly as `?agent=`
      does, with its own "stop following" chip (`#stop-following-task`).

### Validation

Rendered against a seeded `MemoryStore` and inspected by hand (dev server, not a browser
screenshot): an open+stuck lane, a closed multi-reply lane, and a near-instant closed lane all
render distinctly; the table twin never leaks the hash; `?task=` selection marks the right row
`sel` and scopes the timeline. Full cross-browser/phone-width screenshots not done this session.

## Phase 3: Wire into the page

### Tasks

- [x] 3.1 Place `TaskLanes` on the page, scoped by the same window, independent of the followed
      agent (an agent filter would hide most of a task's own lane, which defeats the point).
- [x] 3.2 Paging past the default 20 — via **`?tbefore=`**, not `?before=` as originally written
      here: `?before=` is already the events timeline's own cursor, and sharing it would make
      paging the timeline silently change which tasks are shown. A second, independent cursor
      keeps the two lists paging on their own.

### Validation

`bun test` covers both pagings acting independently; a quick manual render confirmed the page
reads sensibly with lanes in place above the timeline.

## Acceptance Criteria

- [x] Only allowlisted ids and `others`; nothing beyond the contract's fields — the task's number
      is never computed, stored for display, or shown; lanes are numbered 1..N on the page, and
      the table twin excludes the hash (the lane's own link legitimately carries it in `?task=`,
      which is safe: the hash decodes to nothing without `URB_EVENTS_KEY`)
- [x] A still-open task is never drawn as if it had ended (it extends to "now", not its last event,
      and gets a distinct open-end arrow cap)
- [x] Every value in a lane is also in the table view
- [x] Works without JavaScript: selecting a task and paging (`?tbefore=`) are plain links
- [x] Terje reviews it before it is pushed (pushing is publishing). Pushed and live (`v0.1.2`),
      2026-12-02 — see **Outcome**: the review landed, but comprehension didn't.

## Outcome

Live and working correctly (data, privacy boundary, paging all hold up), but Terje couldn't read
it even after a first pass at explanation (an intro paragraph, then a legend added in response —
`v0.1.1` → `v0.1.2`). He declared it finished rather than keep iterating on the explanation.
**Lesson for next time, if this view is revisited:** the gap is probably the form itself, not the
words around it — horizontal time-span bars with a colour-coded status may not be a legible shape
for this data to a first-time reader, independent of how well-labelled it is. Worth trying a
different representation (e.g. a vertical list of per-task state badges with plain-language
duration, rather than a bar chart) before adding more legend or copy to this one.

## Open

- **[Q1]** Default lane count (20, above) and whether it should differ by viewport (fewer on
  phone) — a design call, not a data one.
- **[Q2]** Whether `by` (who replied) should get its own face/initial on each tick, the way the
  timeline already shows an actor's face — nice-to-have, not required for the first version.

## Files to Modify

- `src/store.ts` — `recentTasks`, `readEvents`'s `task` filter
- `src/api.ts` — `GET /v1/task-list`, `/v1/events?task=`
- `src/task-view.tsx` — new
- `src/page.tsx` — wire `TaskLanes` in, `?task=` filter handling
- `src/design.ts` — lane styles (reuses existing state/kind colour tokens)
- `config/init-database.sql` — none needed; `events_task` index already exists
