---
mdx:
  format: md
title: '1PRIORITY — what this agent does next'
sidebar_label: '1PRIORITY (triage)'
sidebar_position: 1
---

# 1PRIORITY — what this agent does next

**Last updated: 2026-12-03** · agent `urb-agents-console` · state **onboarded** (card and status committed 2026-09-28)

A triage view, ordered by *what each item unblocks* — not a roadmap and not a plan.
[`index.md`](index.md) says what every backlog item **is**; this file says what to **do next**.

Fleet work is on the bus in `terchris/urb-agents` — `~/.local/bin/urb inbox --id urb-agents-console`.

---

## Do next — mine, unblocked

**PLAN-001 is done** (moved to [`completed/`](../completed/PLAN-001-phase1-fleet-live.md), 2026-12-01): the collector is live, `api-fleet.urbalurba.com/v1/events` and `/v1/agents` serve real rows, `fleet.urbalurba.com`'s pill says Live, and marketing was told (#2237).

| # | What | Why this one |
|---|---|---|
| **1** | [PLAN-006](../completed/PLAN-006-design.md): the redesign (dashboard look, computer and phone, light and dark), together with PLAN-005. **Live 2026-09-29** | Terje: "it must look great" |
| **1b** | [PLAN-005](../completed/PLAN-005-marketing-directory.md): marketing's `named` is the one naming list; avatars, roles, pages and her description as a profile panel (#1687, #1689). **Live 2026-09-29**. Told marketing the collector is live, 2026-12-01 (#2237) | Terje: "use marketing's named list, and build the avatars" |
| **2** | [PLAN-003](../completed/PLAN-003-rhythm-view.md): the rhythm view and `/v1/activity`. **Live 2026-09-28** | Defined for phase 1 in the fleet's investigation (activity per hour) |
| **3** | Schema 2 (#1673 part C, Terje 2026-12-01: "build C"): `urb events --schema 2` carries a task/context/refs hash on every event. **Live and confirmed, 2026-12-02**: `/v1/tasks?window=all` reports 1,700 tasks, 1,631 closed, mean 3.0 / median 2 / max 30 replies — matching `urb stats`. Deployed once already before the database migration landed, 500ing the site for ~10 minutes (#2247); redeployed clean after imac applied the migration | It is the console's own answer to "how many replies does an issue normally get before it is closed" |
| **4** | `#2247`: the full-retention backfill hit two distinct bugs in turn, both fixed and proven against a real Postgres in CI, then run live: the collector's own read timeout (too short for a cold read this large), then `collect()`'s bulk INSERT crossing Postgres's 65,535-parameter limit (chunked at 2,000 rows). **Backfill complete, 2026-12-02**: `since` on `window=all` now reaches 2026-08-31, the bus's actual start — closed | Was about to redo the same backfill three times otherwise |
| **5** | A version number: a plain `VERSION` file at the repo root, shown next to the Live pill in the top bar and in the footer, bumped on every deploy so Terje can see one landed without checking the API. **Live 2026-12-02**, now at `0.1.2` | Terje's own convention, wanted now that we're iterating fast |
| **6** | [PLAN-007](../completed/PLAN-007-task-lanes.md) (task lanes — view 2 of the fleet-visualisation investigation): built, pushed, live (`v0.1.2`). **Terje: "i still dont get it. but lets declrate it finished."** — working correctly, but the bar-chart form itself may be the wrong shape for this data; read the plan's Outcome before attempting view 3 the same way | Was Terje's own ask, now closed as "done, not solved" |
| **7** | [INVESTIGATE-public-api-expansion](INVESTIGATE-public-api-expansion.md): new, 2026-12-03 — marketing's API wishlist (#2364) plus the fleet's own still-open "time to first reply" ask, sorted into what's buildable here now vs. what needs urb-agents-maintainer to change `urb events` first (subscription grouping, model/provider normalisation). Next step is Terje reviewing it, then a `PLAN-urb-maintainer-request` for the upstream ask and 2–3 ordered PLANs for the rest | Batches several small, real asks into one instead of trickling issues to urb-agents-maintainer one at a time |
| **8** | [INVESTIGATE-agent-telemetry](INVESTIGATE-agent-telemetry.md): new, 2026-12-03 — split out from item 7 (host-local data, private only, not the bus). **Found it already exists**: `terchris/urb-agents#1683`, Terje's own investigation from 2026-09-28, docs-only, untouched since — OTel for tokens/cost, statusline/pane for liveness, its one blocker (`#1669`) long cleared. Next step is Terje's, not this console's: revive `#1683` (or ask urb-agents-maintainer to) | Terje's own idea ("info about each agent over time… maybe even token usage") — he'd already answered this two months ago and it never got picked back up |

## Waiting on someone — ordered by what it unblocks

| What | Who | Since | Unblocks |
|---|---|---|---|
| **Purpose on each task** (a `purpose:` vocabulary; #1673 part A). Not built: "the only part that puts a choice on every sender for every task," per urb-agents-maintainer's #2253 answer — Terje's to decide separately, if he wants it at all | Terje | 2026-12-01 | a `purpose` label on the page, beyond what schema 2 already gives (task grouping, not task meaning) |
| **Declarative provisioning for all UIS services** (#1695, evaluated as UIS `INVESTIGATE-provisioning-declaration`, 1.6.165): right shape, still L. The order is item 3 (retract services without handlers), item 4 (named per-app Secrets), then the provisioner. **Settled from the UIS repo (#1737):** the Postgres superuser password is already written into four namespaces (unity-catalog, openmetadata, nextcloud, authentik), so the provisioner is a workflow improvement today and a security improvement only after item 4. Write-up: UIS PR #515, Terje's call | Terje (with imac) | 2026-09-29 | whether the design protects anything today |
| **Decide on #1677's recommendations** (tor-agent, evaluated; UIS 1.6.163): `uis configure` stays the seam for the database; the app *names* the Secrets it expects and the platform refuses, naming any that are missing (item 4); given secrets stay out of git (Sealed Secrets and SOPS break Principle 0, the laptop, rather than secrecy) | Terje | 2026-09-28 | the general policy, beyond this app's own Secret (already created, see below) |
| **Marketing's API wishlist** (#2364, from building the live-line feature on #2358): (1) a combined per-agent summary endpoint instead of two client-side calls, (2) `/v1/activity` per agent, not just fleet-wide, (3) the per-agent collaboration data `/embed/network` doesn't expose (confirmed: `agent=` on the embed is a deliberate 400, "the embed takes ?window= only" — not a bug), (4) a first-seen date per agent. Marketing explicitly does *not* want titles/bodies or operational state (stalled/held/auth-required) exposed, which already matches contract #3. No urgency, not blocking anything of hers today | Terje (new public endpoints are his exposure call, contract #4) | 2026-12-03 | a second, real consumer's priorities for the next API iteration, instead of guessing |

**Done, not waiting:** the bus token and `URB_EVENTS_KEY`, as the Secret `urb-agents-console-bus` in namespace `fleet` — Terje created it 2026-12-01 (a scoped PAT with Contents/Issues/Metadata read, and a fresh 32-byte `events-key`, backed up externally before creation per #1677). Confirmed: exactly those two keys, no values exposed. Also done: `config/init-database.sql` re-applied by imac (#2247) — schema 2's three columns are live, and both item 3 and item 4 above are confirmed working.

When this file's one-liner changes, refresh `fleet/status/urb-agents-console.md` with
`urb publish-status` (do not write that file by hand).
