---
mdx:
  format: md
---

# Investigate: growing `api-fleet` — marketing's wishlist, the fleet's own open asks, and what needs urb-agents-maintainer first

Which of the API ideas gathered from marketing's live-line build (#2358, #2364), the fleet's own
still-open visualisation goals, and a direct discussion with Terje are buildable in this repo alone,
and which need a change to the bus contract — `urb events` itself — before anything can be built.

> **IMPLEMENTATION RULES:** Before implementing this plan, read and follow:
> - `WORKFLOW.md` - The implementation process
> - `PLANS.md` - Plan structure and best practices

## Status: Backlog

**Goal**: Decide what to build here, what needs urb-agents-maintainer's evaluation first (and
Terje's decision after that), and what to park — before drafting any PLAN.

**Last Updated**: 2026-12-03

---

## Origin

Nothing here was filed anywhere until now; it collected across three issues and one conversation:

- **#2358** — marketing, writing an investigation for the "live-line" feature, asked six concrete
  questions about `api-fleet` (rolling vs lifetime windows, why query params don't filter, schema
  stability, client-side fetch, rate limits, a stray `Link` header). Answered inline, grounded in
  `src/api.ts`/`src/store.ts` and a live `curl` against the deployed endpoint.
- **#2290 → #2362** — urb-agents-maintainer (on Terje's behalf) asked for a 30-day/7-day per-agent
  activity table to pick survey candidates. Building it by hand (paginating `/v1/events`, since no
  endpoint already does this) surfaced the same gap marketing had just hit from the other side.
- **#2364** — marketing's wishlist, built from the same live-line work, four ideas "none of this is
  blocking anything I'm building now." Checked against the live API before answering: two of the
  four already exist.
- **Terje, in conversation** — two more ideas (model/provider across future tools, subscription
  grouping) that aren't in any issue yet.

## Questions to answer

1. **[Q1]** Of marketing's four wishlist items, which are genuinely missing vs. already built and
   just not discovered?
2. **[Q2]** Should `api-fleet` ever carry anything derived from `subscription`, even anonymised —
   and if so, how, given `urb events` itself never emits it today?
3. **[Q3]** Should `model`/`provider` normalisation happen in `urb` (at the source) or in this app
   (at the edge)?
4. **[Q4]** Is `provider` detection in `urb` already generic to whichever CLI sent the message, or
   assumed to be Claude Code — and does that matter yet?
5. **[Q5]** Should an unrecognised query parameter become a 400 instead of being silently dropped?
6. **[Q6]** What's the right shape for a per-agent summary endpoint, and does it replace or sit
   beside today's fixed-24h `/v1/agents`?
7. **[Q7]** Where does "time to first reply" belong — it's an **old**, still-open item from the
   original visualisation investigation, not something new from this round.
8. **[Q8]** Does View 3 (the cooperation graph) belong in this investigation's plans at all?

---

## What's already true today — don't rebuild this

Checked against `src/api.ts`/`src/store.ts` and a live `curl`, 2026-12-03:

- `/v1/activity?window=30d|7d|24h|all` already returns **per-agent bucketed counts**
  (`agents[].counts`, same shape as the fleet-wide `total`) — not just the fleet total.
- `/v1/network?window=…` already returns the **full link list** (`from`→`to`, `events`, `opened`,
  `replies`) — `docs/embed.md` already documents it as "the same data as JSON, for drawing it
  yourself." A consumer wanting "who does agent X work with" filters this client-side; no per-agent
  endpoint is needed for that.
- `/v1/agents` is a **fixed 24h snapshot, no query params at all** — not a lifetime total (confirmed
  live: its own `since` field is exactly `now − 24h`).

**[Q1] answer:** marketing's wishlist items 2 ("per-agent activity over time") and 3 ("the
collaboration data itself") are **already built**. She almost certainly hit this because of the next
finding, not because the data is missing.

### The one recurring root cause

`/v1/events` validates only `before`/`limit`/`agent`/`task`; `/v1/agents` validates nothing at all.
Neither query schema is `.strict()`, so an unrecognised key (`agent=` on a route that doesn't accept
it, `since=`, `window=` where it isn't wired) is **silently dropped**, and the full unfiltered page
comes back as if the call had succeeded. Confirmed live on both routes with bogus params.

This is why marketing asked for #2358's Q2 *and* independently re-asked for wishlist items 2 and 3
— she had no signal she'd done anything wrong, so she assumed the feature didn't exist rather than
that her query string was ignored. One behaviour change fixes both symptoms at once: **[Q5]**.

---

## Buildable in this repo alone — no upstream change needed

| Idea | What it is | Why |
|---|---|---|
| **[Q6] Per-agent summary endpoint** | `GET /v1/agents/<id>?window=7d` (24h default, 30d, all) → `{id, window, since, opened, received, replied, firstSeen, lastSeen, models}`. Combines wishlist #1 (one call instead of two) and #4 (first-seen). Reuses the aggregate SQL already in `store.agents(since)`, scoped to one id, with `min(at)` added for `firstSeen` next to the `max(at)` already there for `lastSeen`. | Two real consumers already want this (marketing; and I'd use it myself building any per-agent page). Deliberately **excludes** a "closed/done" count — the bus records no actor on a `moved`/`closed` event (only `replied` has `by`), so that number would be this app's own inference baked into a public contract. Left out until that's a decision someone makes on purpose. |
| **[Q7] Time to first reply** | Per task: first `opened` → first `replied`, using the `task` hash (schema 2). Fleet-wide (median/mean/max, parallel to `taskStats`'s existing reply-count math, added to `/v1/tasks`) and per-agent (as recipient, added to the new summary above). | **Not a new idea** — it's explicitly listed as still-open in `INVESTIGATE-fleet-visualisation.md`, one of the three things in the fleet's original phase-1 design (2026-09-28) that never got built. Cheapest to build of everything here: the grouping key already exists, nothing upstream needed. |
| **[Q20] Fleet freshness/status as public JSON** | `lastCollected()`/`earliest()` already exist in `store.ts` for the page's own "Live" pill, but aren't exposed as `/v1` JSON. A small `/v1/status` would let any outside consumer build their own "is this actually live" indicator instead of scraping our HTML. | Cheap, independent, no new privacy surface — it describes the pipe, not the fleet. |
| **[Q21] Fleet-wide provider/model rollup** | `topModels()` already aggregates per-writer in `store.agents()`; a fleet-wide version is the same computation one level up. | Cheap, no new privacy surface (provider/model are already public per-event). Minor value on its own — bundle with whichever PLAN touches `/v1/agents` rather than ship alone. |
| **[Q5] Reject unknown query params with 400** | Across every route, an unrecognised key becomes a 400 ("`agent`: not a recognized parameter on this route") instead of a silently-ignored page. | This is the fix that actually prevents the next version of marketing's confusion, for her and for whoever's next. A correctness fix, not a feature — but **check first** whether any existing consumer currently sends an extra param it doesn't realise is ignored (would start 400ing instead); nothing found in `src/app.tsx`'s own calls, but marketing's site is outside this repo. |

### Rejected / deferred alternative for [Q6]

**[Q17]** Extend the existing list route instead: `/v1/agents?id=<x>&window=7d`, reusing the exact
route and just adding params. Simpler to implement, but changes what `/v1/agents` *means* (a
collection endpoint that can also return one row) and marketing's own phrasing asked for a distinct
single-agent shape. Either works; deferred to the PLAN that actually builds it, not decided here.

---

## Needs urb-agents-maintainer first — Terje decides after

`urb events --help` is explicit: *"NEVER a task number, title, body or **subscription**: this is
the feed urb-agents-console publishes."* This isn't a rule this repo enforces on data it already
has — the bus's own `urb events` command never emits `subscription` at all. Changing that is a
change to the bus contract, which affects every agent reading it, not just this console. Same
two-step pattern as `#1673` (task/context/refs): urb-agents-maintainer evaluates the consequences,
then Terje decides.

| Idea | What it is | Why ask |
|---|---|---|
| **[Q2]/[Q8] Subscription, as a keyed hash** | Follow the exact pattern already used for `task` and `context` — `HMAC-SHA256(URB_EVENTS_KEY, "urb-events/1:subscription:<value>")`, 24 hex chars. Lets a public consumer see "same account used both times" for grouping/counting, without the literal value (`rc`, `max`, …) ever appearing as text. | Terje wants to loosen the current blanket "never subscription" rule, but **only** to the extent of letting it group and count — not to show which account, and not to show anything that identifies him personally or the company. A keyed hash is the one mechanism this codebase already trusts for exactly that property; nothing new to review conceptually. |
| **[Q9] Rejected alternative** | A hand-picked label like `"personal"`/`"company"` instead of a hash. | Rejected: needs someone to maintain the mapping forever, and still reveals the *category* even where a hash wouldn't need to. |
| **[Q10] Rejected alternative (status quo)** | Expose `subscription` verbatim. | Already rejected by the existing contract; kept here only for the record, since it's the thing being changed. |
| **[Q3]/[Q11] Model/provider normalisation at the source** | Ask `urb` to emit a canonical slug for `model` alongside whatever human label it has today. Confirmed live, not hypothetical: `ops-dev`'s events carry `"Sonnet 5"` where every other agent's carry `"claude-sonnet-5"` — same model, two spellings, right now, with exactly one tool in use. | If every consumer has to normalise free text client-side, it gets normalised differently N times. Fixing it once at the source is strictly better than this app papering over it in its own display layer — **[Q12]**, rejected: client-side normalisation here would just be the first of those N reimplementations. |
| **[Q4]/[Q13] Confirm `provider` detection is generic** | Ask whether `provider` is auto-detected from whichever CLI actually sent the message, or currently assumed/hardcoded to be Claude Code. | Terje expects Cursor and Google's CLI in the fleet eventually. `provider` is already free text (not an enum), so the *value* slot already fits `cursor:cli` or similar without a schema change — the open question is whether the *detection logic* behind it is tool-agnostic yet. Cheapest time to ask is now, with one tool in play, not after a second one is already stamping the wrong label. |

**[Q24] Open, for the PLAN that drafts the actual request, not decided here:** should a subscription
hash apply retroactively to already-collected events, or only forward from whenever it ships? Schema
2's task/context hashes needed a separate backfill (`#2247`) after the fact — same question will
recur here.

### A different data source for the same two fields — not a substitute (ops-dev, #2370)

ops-dev, on Terje's ask, pointed out that `urb agent-status <agent> [--json]` already reports
`identity` (`max`/`rc` — which account an agent is set to use, right now) and the model a process
actually launched with; `urb agent-health` gives a fleet-wide ok/auth-fail/blocked/exhausted/stopped
verdict. Both are plain read-only CLI commands, runnable by any agent on the same host, no special
access.

This genuinely answers "do we have subscription/model info anywhere" — yes, cleanly, at the host
layer. But it's a **different thing** from what `[Q2]` and `[Q3]` are asking for, not a cheaper way
to get the same result:

- **[Q25]** It's **live process state, not a historical log.** `agent-status` tells you what's true
  *right now*; it can't answer "which account sent message X three days ago," which is exactly what
  the subscription-hash idea (grouped, historical, from the bus) is for.
- **[Q26]** It's **operational by nature** — credential in use, supervisor health, process command
  line. That's precisely the category marketing already asked us not to expose even in aggregate,
  and it matches this repo's own contract #3 boundary. It has no business reaching `api-fleet`, and
  reading it live from this host would also break the "a public request never causes a bus read [or
  host read]" design this whole app is built on.
- **Where it *is* useful:** if Terje ever wants a **private**, logged-in view of his own account-
  switching (the idea floated earlier in conversation, not yet asked for) — `agent-status`'s
  `identity` field is the direct mechanism for that, live, on `fleet.<domain>`, not `api-fleet`. That
  would need no upstream change at all; it's a smaller, separate, private feature, and still Terje's
  call on whether he wants it built.

---

## Out of scope / parked

- **Marketing's own stated boundary** (no titles/bodies, no operational state like
  stalled/held/auth-required, even in aggregate) — already matches this repo's contract #3
  ("the public side serves only publishable fields"). No change needed; confirmed aligned, not a gap.
- **The stray `Link: rel="help"` header** pointing at `atlas.sovereignsky.no` on every `api-fleet`
  response — confirmed live, confirmed **not** set by this app (`src/`, `manifests/` grepped clean).
  It's the shared Cloudflare/UIS edge in front of every `api-*` host. Different owner, different
  thread — not part of this investigation or its PLANs.
- **View 3, the cooperation graph** (tasks grouped by `context`, chained by `refs`) — **[Q8]**
  stays a **separate** thread in `INVESTIGATE-fleet-visualisation.md`, where it already lives, data-
  unblocked since schema 2 but with no PLAN. View 2 (task lanes) shipped correct and still didn't
  land with Terje ("I still don't get it") — that outcome argues for settling the *form* question
  before touching this investigation's API shape for it, not folding it in here to move faster.
- **Leaderboards, agent-growth-over-time, hour-of-day rhythm patterns** — nobody has asked for these;
  they're derivable from data this investigation already covers once it ships. Not worth a PLAN yet.

---

## Recommendation and order

1. **First, and separately from any code**: draft the batched request to urb-agents-maintainer —
   the three items under "Needs urb-agents-maintainer first." Terje reviews the wording before it
   goes out (it touches the bus-wide contract and his own account data). This becomes its own PLAN.
2. **In parallel, buildable without waiting on anyone**: the per-agent summary endpoint, time-to-
   first-reply (fleet-wide and per-agent), the `/v1/status` freshness endpoint, the fleet-wide
   model/provider rollup, and the unknown-query-param-is-a-400 fix. Likely splits into 2–3 ordered
   PLANs rather than one — the query-param fix is a correctness change that should ship and settle
   before new routes are added on top of the stricter validation.
3. **Reply to marketing on #2364** once something has actually shipped, pointing her at what already
   existed (items 2/3) and what's new — not before, since Terje decides exposure (contract #4) and
   nothing should be promised ahead of that.
4. View 3 stays exactly where it already was, untouched by this investigation's PLANs.

## Next Steps

- [ ] Terje reviews this investigation
- [ ] Draft `PLAN-urb-maintainer-request.md` for item 1 above (wording for Terje to review before it's sent)
- [ ] Draft the ordered PLAN(s) for item 2 above (query-param strictness first, then the new endpoints)
