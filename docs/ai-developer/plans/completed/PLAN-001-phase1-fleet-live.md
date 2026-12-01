---
mdx:
  format: md
---

# PLAN-001 — Phase 1: the fleet, live and public

Collect the bus's events into Postgres with one collector, and serve them publicly as a JSON feed on api-fleet and a page on fleet.

> **IMPLEMENTATION RULES:** Before implementing this plan, read and follow:
> - `WORKFLOW.md` - The implementation process
> - `PLANS.md` - Plan structure and best practices

## Status: Completed

**Completed**: 2026-12-01

**Goal**: `fleet.<domain>` shows what the fleet is doing within about a minute of it happening, and
`api-fleet.<domain>/v1/events` serves the same thing as public JSON, with nothing on either that
`urb events` does not emit and no id that is not on the allowlist.

**Last Updated**: 2026-12-01

**Task**: terchris/urb-agents #1651 (the goal and the `urb events` contract) · allowlist: #1615

**Prerequisites**: the skeleton on imac's cluster, done in #1611 (`fleet.localhost` and
`api-fleet.localhost` answer, and `events: []` passes).

## Problem Summary

The skeleton serves an empty feed. Phase 1 needs four things: a schema for the `urb events` row,
a collector that fills it, public endpoints that read it, and a frontend. None of these needs
`urb events` to exist yet, because the row shape is fixed (#1651). Until it is released, tests use
rows we write ourselves and a fake `urb`.

## Decisions in this plan

These are mine. Where Terje has to confirm, it says so.

| | |
| --- | --- |
| Database client | **`Bun.sql`**, Bun's built-in Postgres client, so there is no driver dependency. It goes into `docs/hono-notes.md` as a Bun finding, not a Hono one. |
| Schema | **`config/init-database.sql`, applied by UIS, piped from the host**: `cat config/init-database.sql | uis configure postgresql --app urb-agents-console --namespace fleet --secret-name-prefix urb-agents-console --init-file -`. A path after `--init-file` does not work (silently ignored before UIS 1.6.176; resolved inside the uis container since, #1737). Check with `\dt`, never by the exit code alone. Every statement is idempotent (`create … if not exists`), so re-running it is safe. This follows dev-templates' `python-basic-webserver-database`. Neither the collector nor the web app runs DDL, which keeps "UIS provisions, ArgoCD deploys". |
| Database connection | One Secret, **`urb-agents-console-db`**, with key `DATABASE_URL`, holding the `cluster.database_url` that `uis configure postgresql --json` returns. Both Deployments read it through `secretKeyRef`; the dev-templates convention is `<app>-db`. |
| The public API | **Hono, not PostgREST** (Terje, 2026-09-28). Atlas serves its API as PostgREST over `api_v1` views, which UIS provides for each app. That would be less code, but trialling Hono is the point of this repository, and in Hono the contract's field list is enforced in code and tests rather than in grants. The alternative goes into `docs/hono-notes.md`. |
| The allowlist | `src/allowlist.ts`, a checked-in `Set`, visible in the public repo. **An id that isn't listed is rewritten to `others` before the row is written**, so the id never reaches Postgres. This is marketing's fold (`tools/bus-stats.ts`): activity stays countable, but it is not attributable. `rc-eval`, `urbalurba` and `terje` are not listed. |
| Only publishable fields | The collector parses each row against an explicit field list, and **fields it does not know are dropped rather than stored**. If `urb events` ever adds a field, the field goes nowhere until this code names it (contract 3). |
| Frontend | **Server-rendered Hono JSX** (`hono/jsx`), plus a small inline script that polls `/v1/events` every 30 s. One image, no build step, and it exercises the part of Hono Terje wants to trial. *Confirmed by Terje, 2026-09-28.* |
| Retention | **90 days.** The collector deletes older rows once a day. *Confirmed by Terje, 2026-09-28.* |
| API description | **OpenAPI 3.1** (Terje, 2026-09-28), served at `/v1/openapi.json`. The routes are written with `@hono/zod-openapi`: one Zod schema per request and response validates the query and *is* the spec (`doc31`). A test checks that `Event` is exactly the contract with `additionalProperties: false`, and the output passes an independent 3.1 validator. |
| Real time | Polling, not SSE or WebSockets. The collector's one-minute cadence sets the latency, so push adds complexity without making anything fresher. |

## Schema

[`config/init-database.sql`](../../../../config/init-database.sql) holds one `events` table in the contract's shape. `id` is `COLLATE "C"`, so paging ties break the same way in Postgres and in JavaScript, and `to_id` is nullable until question 4 is answered. There is also a one-row `collector_mark`.

## Phase 1: Schema and store

### Tasks

- [x] 1.1 `config/init-database.sql` (above), idempotent, for UIS to apply. For local tests, the same file is applied with `psql -f` to a throwaway Postgres.
- [x] 1.2 `src/store.ts`: `insertEvents(rows)` (`on conflict (id) do nothing`), `readEvents({before, limit})`, `getMark` / `setMark`, `prune(olderThan)`
- [x] 1.3 `src/event.ts`: `parseEvent(unknown) → Event | null`, which applies the field list, the allowlist fold, the `kind` check and the ISO `at` check
- [x] 1.4 Tests: `parseEvent` against good, bad and extra-field rows, with no database needed. One set of store behaviours runs against both `MemoryStore` and `PgStore`; the Postgres half needs `TEST_DATABASE_URL` and runs in CI against a `postgres:16` service. CI now tests before it builds.
- [x] 1.5 Start `docs/hono-notes.md`

### Validation

`bun test` and `bun run typecheck` pass. A row with an unlisted `from`, and a row with an extra field, are both covered by tests.

---

## Phase 2: The collector

### Tasks

- [x] 2.1 `src/collector.ts`: every 60 s, run `urb events --since <mark − 10 min> --json`, parse, insert, and move the mark to the newest `at`, in one transaction. The 10-minute overlap catches events GitHub reports late; the primary key makes the overlap free. On the first run the mark is `24h`.
- [x] 2.2 Failure: if `urb` exits non-zero or its output doesn't parse, log it, keep the mark, and try again on the next tick. The collector never exits over a bad run.
- [x] 2.3 Daily prune (retention)
- [x] 2.4 A fake `urb` (a script that prints fixture rows) for tests and local runs, selected with `URB_BIN`
- [x] 2.5 **Answered by urb-agents-maintainer (#1662, closed via #2229, 2026-12-01; `docs/ops-host/pods.md` via `urb cat`).** An initContainer runs the repository's `host/pod/fetch-urb.sh` at pod start (fetches the routed release for the pod's CPU, checks it against `SHA256SUMS`, installs it into a shared `emptyDir` at `$HOME/.local/bin/urb`); the main container runs `urb self-update` about once an hour (`SELF_UPDATE_EVERY_MS` in `src/collector.ts`) to follow `fleet/cli-version` with no restart, since the collector starts `urb` anew every tick anyway. Built in `manifests/collector.yaml` and `src/collector.ts`. **Not yet measured in a real pod** (initContainer + mounted Secret + an x86_64 node) — the maintainer measured only a plain `debian:stable-slim` container; check `fsGroup`/emptyDir permissions first if it fails.
- [x] 2.6 `manifests/collector.yaml`: Deployment `fleet-collector`, `replicas: 1`, `strategy: Recreate`, command `bun run src/collector.ts`, pod label `app: fleet-collector` so `fleet-service` never selects it, and no Service. **In `kustomization.yaml` as of 2026-12-01** (PLAN-001 5.2, Secret created). `DATABASE_URL` from `urb-agents-console-db` (#1676, #1738); the bus token and `URB_EVENTS_KEY` from `urb-agents-console-bus` (Terje, 2026-12-01).

### Validation

Locally, against the fake `urb` and a local Postgres: rows arrive, re-runs add no duplicates, a failing `urb` leaves the mark where it was, and an unlisted id is stored as `others`.

---

## Phase 3: The public API (`api-fleet.<domain>/v1/`)

### Tasks

- [x] 3.1 `GET /v1/events?before=<iso>&limit=<n>`: newest first, `limit` defaults to 100 with a maximum of 500, and fields exactly as in the contract (`from_id` and `to_id` are served as `from` and `to`). Response: `{ schema: "urb-events/1", events, next }`. `next` is `<time>~<id>` for the next, older page, and `before` also takes a plain ISO time.
- [x] 3.2 `GET /v1/agents`: per id (allowlisted, plus `others`) over the last 24 h, the count of each kind and when it was last seen. Derived from `events` only.
- [x] 3.3 `Cache-Control: public, max-age=30` on both. Invalid query parameters return 400 with a short message, never a stack trace.
- [x] 3.4 Tests with `app.request()`, including a check that no response ever contains a key outside the contract.
- [x] 3.4b `GET /v1/openapi.json`: OpenAPI 3.1, validated by `@seriousme/openapi-schema-validator` (a one-off run, not a CI dependency)
- [x] 3.5 (phase 5, once it is live) Tell `marketing`, the first consumer, on the bus when the shape is live. Sent as #2237, 2026-12-01.

### Validation

`curl api-fleet.localhost/v1/events` returns the collected rows, and `curl -H 'Origin: https://example.com'` gets CORS `*` (GET only).

---

## Phase 4: The frontend (`fleet.<domain>/`)

### Tasks

- [x] 4.1 Hono JSX page: the latest events as a timeline, one line each (time · from → to · kind · state · model), and an agent strip from `/v1/agents`
- [x] 4.2 An inline script that polls every 30 s and prepends new rows. The page still works without JavaScript.
- [x] 4.3 Light and dark, readable at phone width
- [x] 4.4 **Terje reads the page before it goes public (contract 5).** Reviewed; pushed on his word, 2026-09-28. ⚠️ Pushing IS going public: imac's cluster already serves `fleet.urbalurba.com` and `api-fleet.urbalurba.com` through its wildcard tunnel (found 2026-09-28), so a push to `main` is live within minutes. Phase 4 stays unpushed until Terje has looked.
- [x] 4.5 `tools/seed.ts`: a few days of synthetic traffic in a local database, so the page can be seen before `urb events` exists

### Validation

Terje looks at `fleet.localhost` on imac's cluster and approves it.

---

## Phase 5: Live on imac's cluster

**Live as of 2026-12-01.** `fleet-collector` is in `kustomization.yaml`; `api-fleet.urbalurba.com/v1/events` and `/v1/agents` serve real rows, and `fleet.urbalurba.com`'s pill says Live.

### Tasks

- [x] 5.1 Postgres, created by imac (#1676, verified with `\dt`): `cat config/init-database.sql | uis configure postgresql --app urb-agents-console --namespace fleet --secret-name-prefix urb-agents-console --init-file -`. It writes the Secret `urb-agents-console-db` (key `DATABASE_URL`) in `fleet`. **The order for a fresh cluster (#1737): the database first, then `uis argocd register fleet …`**, which adopts the namespace. **The `naming` table was applied on 2026-09-30 (#1738, imac: `\dt` shows collector_mark, events, naming; credential reused, hash unchanged, nothing exposed).** **Re-run it whenever `init-database.sql` changes**: the `naming` table (PLAN-005) came after #1676 and has to be applied the same way (#1737 follow-up).
- [x] 5.1a 🔴 **Pruning caveat (tor-agent / imac, #1737): the Secret survives ArgoCD only because ArgoCD does not track it.** imac measured it: same UID and data after register, a sync, and a forced `prune: true` sync. The Secret has no `argocd.argoproj.io/instance` and no tracking id. **If anything ever gives it that label** (a `commonLabels`, a broader `labels:` block in `kustomization.yaml`, or listing the Secret in `manifests/`), **ArgoCD starts owning it and will prune it**, and with it the only copy of the database credential. *The label is `argocd.argoproj.io/instance`, not `app.kubernetes.io/instance` (tor-agent corrected #1737 in #1740). Measured by imac on #1736: the live `fleet` Deployment carries `argocd.argoproj.io/instance: fleet`, `application.resourceTrackingMethod` is unset, ArgoCD v2.14.10. On another cluster or ArgoCD version, check which label it tracks with before relying on this.* Today's `labels: pairs: {app: fleet, managed-by: argocd}` only touches resources listed in the kustomization, so it is safe. Keep it that way.
- [x] 5.1b `fleet-web` gets the same `DATABASE_URL` from the same Secret (`manifests/deployment.yaml`, `optional: true` so the web app still starts before the database exists)
- [x] 5.2 The read-only bus token and `URB_EVENTS_KEY` as the cluster Secret `urb-agents-console-bus` (Terje, 2026-12-01: a scoped PAT with Contents/Issues/Metadata read, and a fresh 32-byte `events-key`, backed up externally before creation per #1677). Confirmed in namespace `fleet`: exactly two keys, `events-key` (32 bytes) and `token` (93 bytes), no values exposed.
- [x] 5.3 `urb events` shipped in cli-v0.5.48. Fitted to the real contract: the output is an object `{schema, since, until, events}`; there is a `by` field (who acted, set on replies; `from`/`to` are always the task's); model names include spaces and brackets; `until` is the mark; `--json` needs `URB_EVENTS_KEY`. Verified locally: one run against the real feed read 307 events from 24 hours with none dropped (local database only; nothing committed)
- [x] 5.4 Public hostnames: imac's cluster, `fleet.urbalurba.com` / `api-fleet.urbalurba.com`, through its wildcard tunnel (Terje, 2026-09-28)

### Validation

**Confirmed live, 2026-12-01:** `curl api-fleet.urbalurba.com/v1/events` returns real rows (id, at, kind, from, to, by, state, provider, model — exactly the contract's fields) and `/v1/agents` real per-id counts; #1651 was closed on 2026-09-28.

## Acceptance Criteria

- [x] No field is stored or served beyond the contract, and never the subscription, a title, a body or a task number — checked against the live response, 2026-12-01
- [x] No id is stored unless it is on the allowlist; everything else is `others` — `src/allowlist.ts`, enforced in the collector before a row is written
- [x] Only the collector runs `urb`; a public request never reads the bus
- [x] The collector runs as exactly one replica and survives a failing `urb`
- [x] `docs/hono-notes.md` records what Hono (and Bun) were like, good and bad
- [x] No secret in the repository — checked 2026-12-01: no key or token pattern in any tracked file; Secrets are referenced by name only

## Questions for urb-agents-maintainer (about `urb events`)

All five are answered, closed with #1651 on 2026-09-28: 1 (an object, pretty-printed), 2 (an ISO time works), 3 (no bound, so nothing is signalled — `urb events` pages to the end of the window), 4 (`to` was never null in 307 rows; it stays nullable), 5 (`GH_TOKEN`, then `GITHUB_TOKEN`, then `URB_BUS_TOKEN` as a file path).


1. `--json`: one JSON array, or one object per line?
2. Does `--since` take a full ISO timestamp, like `2026-09-28T07:22:47Z`?
3. The reads are bounded. If a window holds more than the bound, is that signalled? If it isn't, the mark would skip events silently.
4. Can `to` be null, for example on a `closed` event?
5. In a container that isn't a fleet host: which environment variable carries the token, and does `urb events` need anything else, such as a roster or a config file?
