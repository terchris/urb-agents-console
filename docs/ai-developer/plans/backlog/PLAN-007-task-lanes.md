---
mdx:
  format: md
---

# PLAN-007 — Task lanes: one task's journey, from opened to closed

The recent tasks in the window as horizontal lanes (opened to closed, or still open), each ticked by its replies and coloured by its state — view 2 of the fleet's visualisation investigation, now unblocked by schema 2's `task` hash.

> **IMPLEMENTATION RULES:** Before implementing this plan, read and follow:
> - `WORKFLOW.md` - The implementation process
> - `PLANS.md` - Plan structure and best practices

## Status: Backlog — not yet put to Terje

**Goal**: a reader sees which tasks are stuck, how long replies take, and one task's whole story
(opened → moved* → replied* → closed), without ever seeing its number or title.

**Last Updated**: 2026-12-02

**Investigation**: [`INVESTIGATE-fleet-visualisation.md`](INVESTIGATE-fleet-visualisation.md), view 2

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

- [ ] 1.1 `store.recentTasks(since, limit, before?)`: per task with ≥1 event in the window, its
      `task` hash, `from`, `to`, `openedAt`, `closedAt` (null if still open), current `state`, and
      reply count — newest `openedAt` first, with a cursor for paging. Both stores, one behaviour
      suite (mirrors `store.network`/`store.activity`'s existing pattern).
- [ ] 1.2 `store.readEvents` grows an optional `task` filter alongside its existing `agent` filter,
      for the full per-task event list a selected lane needs.
- [ ] 1.3 `GET /v1/task-list?window=&before=` (a new endpoint — `/v1/tasks` keeps its existing
      aggregate shape unchanged) and `GET /v1/events?task=`, both in the OpenAPI 3.1 spec, with
      tests.

### Validation

`bun test` passes, and the spec passes the 3.1 validator.

## Phase 2: The view

### Tasks

- [ ] 2.1 `src/task-view.tsx`: pure layout (lane y-positions newest-first, x from the window's
      `since` to now, reply ticks), unit-tested the same way `src/network.ts`/`src/time.ts` are.
- [ ] 2.2 `TaskLanes` component: one lane per task, current-state fill, reply ticks, a distinct
      open-ended cap for unclosed tasks, hover/focus tooltip with the words (state, from→to,
      duration, replies — never the hash).
- [ ] 2.3 The table twin (`<details>`), numbered 1..N, matching what the lanes show.
- [ ] 2.4 `?task=<hash>`: a plain link per lane, scoping the timeline below exactly as `?agent=`
      does, with its own "stop following" link.

### Validation

Screenshots in light and dark, at phone width, with a task selected. Driven in a real Chrome: a
long-running or `input-required` task is visibly distinct from a quick one; selecting a lane
scopes the timeline and the stop-following link clears it; no page errors.

## Phase 3: Wire into the page

### Tasks

- [ ] 3.1 Place `TaskLanes` on the page, scoped by the same window (not by the followed agent —
      an agent filter would hide most of a task's own lane, which defeats the point).
- [ ] 3.2 `?before=` paging past the default 20, same convention as the timeline's own paging.

### Validation

User confirms the page reads well with the lanes in place alongside the existing cards.

## Acceptance Criteria

- [ ] Only allowlisted ids and `others`; nothing beyond the contract's fields — the task's number
      is never computed, stored for display, or shown; lanes are numbered 1..N on the page
- [ ] A still-open task is never drawn as if it had ended
- [ ] Every value in a lane is also in the table view
- [ ] Works without JavaScript: selecting a task and paging are plain links
- [ ] Terje reviews it before it is pushed (pushing is publishing)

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
