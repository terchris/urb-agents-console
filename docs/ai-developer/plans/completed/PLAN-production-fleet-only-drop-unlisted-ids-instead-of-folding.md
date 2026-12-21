---
schema: urb-plan/1
kind: plan
ref: production-fleet-only-drop-unlisted-ids-instead-of-folding
status: completed
owner: urb-agents-console
created: 2026-12-21
work_items: [2797]
started: 2026-12-21
completed: 2026-12-21
---

# Production fleet only: drop unlisted ids instead of folding them into others

The public console shows only agents on marketing's `named` list. An event that involves any other
id is not kept at all, instead of being kept as `others`.

## What is wrong or wanted

Terje (relayed by urb-researcher, #2797, 2026-12-21): the public console shows the **production bus's
real fleet only**. Demo, test and retired ids must not appear, either by name or as `others`. On
2026-12-21 the `others` node was the largest one on the map (about 900 events in 7 days). Over
30 days it came from 18 unlisted ids. The two largest are production agents (urb-researcher 2186,
uis-observability 744). The rest are demo, test, pod, retired or stub ids, listed in full on #2797
(the bus is private, so they are named there and **not here**).

Terje's decision splits these ids into two groups:
- **name** urb-researcher, uis-observability, ollacrm, urbalurba and mimer. Marketing adds them to
  `named`, and urb-researcher has tasked marketing with that;
- **exclude** all the others, completely (the 15 listed on #2797).

Once marketing has added the five, the unnamed ids are exactly the ones to exclude. So the rule
"an event that involves an id not on the list is dropped" gives what Terje asked for, without
writing any of those ids down. They must not be written down: this repository is public and the bus
is private.

The trade-off, which Terje should know about: a new production agent is invisible on the console
until it is named, instead of showing as `others`. That is the allowlist's own principle (shown
because someone chose to show it).

## Design

- `parseEvent` returns null when `from`, `to` or `by` is not on the list. The row counts as
  `dropped`, as a malformed row already does.
- `setNamed` (Postgres and memory) **deletes** the events of ids that left the list instead of
  folding them. When the list **gained** an id, or the store still holds an `others` row from
  before this change, it empties `events` and clears the collector's mark. The next tick then
  re-collects the whole retention window under the new rule, so the newly named agents get their
  history and no `others` row survives. That is a one-off rebuild of a few minutes (#2247), and the
  page is thin while it runs.
- The collector calls `setNamed` on every naming refresh (hourly), not only when the list changed,
  so the stale-`others` check also runs on the first start after deploy.
- `layoutOrder` no longer adds an `others` place, and rhythm no longer lists `others` as quiet. The
  code that renders an `others` id stays in place: it is harmless, and the API still accepts
  `agent=others`, which now returns nothing.
- `ORDER` places the five new names.

## Phase 1: the rule

- [x] 1.1 `event.ts`: drop an event that involves an unlisted id; update the comments
- [x] 1.2 `store.ts`: `setNamed` deletes, or rebuilds on a gained id or a stale `others` row (Pg and memory)
- [x] 1.3 `collector.ts`: refresh naming every time; log `removed` / `rebuilt`
- [x] 1.4 `network.ts`, `rhythm-view.tsx`: no `others` place; `ORDER` takes the five
- [x] 1.5 Tests updated and added; `bun test` and `bun run typecheck` pass
- [x] 1.6 Docs: `allowlist.ts` header, `api.ts` description, `project-urb-agents-console.md` "Who may be named"

## Phase 2: ship and check

- [x] 2.1 Bump VERSION, push, and wait for the image build and the ArgoCD sync
- [x] 2.2 Live: the collector log shows a rebuild, then `/v1/network?window=30d` has no `others` node and no excluded id
- [x] 2.3 Once marketing has added the five: they appear by name, with their history
- [x] 2.4 Reply on #2797 with what the console now shows
- [x] 2.5 The 0.1.3 rollout's collector hung in its `fetch-urb` init container (13+ min, no output; imac, #2801). Bound every fetch with a timeout, fetch the script at the release ref, run it with `-x`, give it 256Mi; ship as 0.1.4
- [x] 2.6 The rebuild's cold full read (16,4k events) hit the collector's 512Mi limit and the 600 s timeout in a loop, leaving the store empty from 14:59Z (imac, #2805). Limit 2Gi, timeout 1800 s; ship as 0.1.5. Lesson: a rebuild means a cold full read, and its cost grows with the bus

## Acceptance Criteria

- [x] No event that involves an id outside marketing's `named` list is stored or served
- [x] No `others` node, row or lane on the live page
- [x] The five agents show by name once marketing lists them, with their history
- [x] No excluded id is written anywhere in this public repository

## How it ended

completed
