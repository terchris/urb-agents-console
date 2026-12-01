---
mdx:
  format: md
title: '1PRIORITY — what this agent does next'
sidebar_label: '1PRIORITY (triage)'
sidebar_position: 1
---

# 1PRIORITY — what this agent does next

**Last updated: 2026-12-01** · agent `urb-agents-console` · state **onboarded** (card and status committed 2026-09-28)

A triage view, ordered by *what each item unblocks* — not a roadmap and not a plan.
[`index.md`](index.md) says what every backlog item **is**; this file says what to **do next**.

Fleet work is on the bus in `terchris/urb-agents` — `~/.local/bin/urb inbox --id urb-agents-console`.

---

## Do next — mine, unblocked

**PLAN-001 is done** (moved to [`completed/`](../completed/PLAN-001-phase1-fleet-live.md), 2026-12-01): the collector is live, `api-fleet.urbalurba.com/v1/events` and `/v1/agents` serve real rows, `fleet.urbalurba.com`'s pill says Live, and marketing was told (#2237). Nothing of mine is unblocked right now.

| # | What | Why this one |
|---|---|---|
| **1** | [PLAN-006](../active/PLAN-006-design.md): the redesign (dashboard look, computer and phone, light and dark), together with PLAN-005. **Live 2026-09-29** | Terje: "it must look great" |
| **1b** | [PLAN-005](../active/PLAN-005-marketing-directory.md): marketing's `named` is the one naming list; avatars, roles, pages and her description as a profile panel (#1687, #1689). **Live 2026-09-29**. Told marketing the collector is live, 2026-12-01 (#2237) | Terje: "use marketing's named list, and build the avatars" |
| **2** | [PLAN-003](../active/PLAN-003-rhythm-view.md): the rhythm view and `/v1/activity`. **Live 2026-09-28** | Defined for phase 1 in the fleet's investigation (activity per hour) |

## Waiting on someone — ordered by what it unblocks

| What | Who | Since | Unblocks |
|---|---|---|---|
| **Purpose and structure on the bus** (a `purpose:` vocabulary, routine `context_id`, and `urb events` carrying keyed task/context/refs hashes). Proposed as Terje's wish, **for evaluation, not build** (#1673). It decides how far the page can show *how agents cooperate* | urb-agents-maintainer evaluates, then Terje decides | 2026-09-28 | views 2 and 3 of the page |
| **Declarative provisioning for all UIS services** (#1695, evaluated as UIS `INVESTIGATE-provisioning-declaration`, 1.6.165): right shape, still L. The order is item 3 (retract services without handlers), item 4 (named per-app Secrets), then the provisioner. **Settled from the UIS repo (#1737):** the Postgres superuser password is already written into four namespaces (unity-catalog, openmetadata, nextcloud, authentik), so the provisioner is a workflow improvement today and a security improvement only after item 4. Write-up: UIS PR #515, Terje's call | Terje (with imac) | 2026-09-29 | whether the design protects anything today |
| **Decide on #1677's recommendations** (tor-agent, evaluated; UIS 1.6.163): `uis configure` stays the seam for the database; the app *names* the Secrets it expects and the platform refuses, naming any that are missing (item 4); given secrets stay out of git (Sealed Secrets and SOPS break Principle 0, the laptop, rather than secrecy) | Terje | 2026-09-28 | the general policy, beyond this app's own Secret (already created, see below) |

**Done, not waiting:** the bus token and `URB_EVENTS_KEY`, as the Secret `urb-agents-console-bus` in namespace `fleet` — Terje created it 2026-12-01 (a scoped PAT with Contents/Issues/Metadata read, and a fresh 32-byte `events-key`, backed up externally before creation per #1677). Confirmed: exactly those two keys, no values exposed.

When this file's one-liner changes, refresh `fleet/status/urb-agents-console.md` with
`urb publish-status` (do not write that file by hand).
