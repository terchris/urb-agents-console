---
mdx:
  format: md
schema: urb-plan/1
kind: investigation
ref: agent-telemetry
status: backlog
owner: urb-agents-console
---

# Investigate: a historical record of each agent's own operational state — health, account, token usage

Whether a periodic, private, per-agent record (account identity, health, token/quota usage over
time) is worth building, what already exists today, and — before any PLAN — whether this console
should collect it at all, given it needs host-level reach this app's own collector doesn't have.

> **IMPLEMENTATION RULES:** Before implementing this plan, read and follow:
> - `URB-WORKFLOW.md` - The implementation process
> - `URB-PLANS.md` - Plan structure and best practices

**Goal**: Find out what already exists (even informally) before deciding whether this console
builds anything, and if so, what exactly it would collect vs. only display.

**Last Updated**: 2026-12-03 (agent-usage check, OTel refresh)

---

## Origin

Split out of `INVESTIGATE-public-api-expansion.md` on purpose — this is a different kind of
problem, not a fourth bullet in that one. It started as ops-dev's answer on `#2370` about what `urb`
can report on an agent (`agent-status`, `agent-health`), given for the per-agent statistics work.
Terje's own follow-up in conversation: *"we could run these commands periodically and gather the
results. that would give us info about each agent over time. maybe we can even figure out its token
usage."*

Three things make this not just another `api-fleet` route:

1. **The source is host-local, not the bus.** `agent-status`/`agent-usage` only see the agent
   running on the machine they're run on — there is no single place to poll, the way `urb events`
   is one GitHub repo reachable from anywhere.
2. **The content is inherently private.** Token/quota usage and which account (`max`/`rc`) an agent
   is running under is resource and billing information — nothing here was ever going to reach
   `api-fleet`, regardless of how it's anonymised, unlike the subscription-hash idea in the sibling
   investigation (which is about public, historical, per-*event* grouping — this is about private,
   current, per-*agent* state).
3. **Ownership is unclear.** `urb`'s own command surface (`supervisor-decide`, `heal-decide`,
   `health-alert`, `health-ledger`, `token-probe-due`) reads like a fleet-health system already
   exists, owned by whoever runs it today (ops-dev/ops-sec, going by who answered `#2370`) — not
   this console.

## Questions to answer

1. **[Q1]** Does a historical record of any of this already exist, even informally? Specifically:
   `urb statusline` writes to `~/.claude-usage/<id>.json` on each agent's own host — is that file a
   running log, or does each write overwrite the last reading?
2. **[Q2]** Is there already a central place per-host readings land (something `agent-usage`/
   `usage-identity` already reads from), or does "every agent's usage" always mean asking each host
   individually, right now, with no aggregation point today?
3. **[Q3]** Who should *collect* this, if it needs building — ops, who already seems to have
   fleet-wide host reach and a health-tooling command surface built for exactly this kind of
   sampling, or this console, which today only ever reads Postgres and the bus (`#1` in its own
   contracts: "only the collector touches the bus, and only through `urb`" — no equivalent exists
   yet for "only X touches every host")?
4. **[Q4]** If this console only *displays* and doesn't collect, what's the read interface — a
   database ops already writes to, a file this console's own collector could poll alongside the
   bus, something else? Decided by whatever `[Q1]`/`[Q2]` turn up, not guessed here.
5. **[Q5]** If this console does end up building something, where does it live? Private only,
   logged in, on `fleet.<domain>` — never `api-fleet` (the host-split rule this repo already has:
   "a browser will not send login cookies to a `*` origin anyway, so the logged-in API belongs on
   `fleet.<domain>`"). Phase 2 scope, not phase 1.
6. **[Q6]** What does Terje actually want to see, as distinct from what the commands happen to
   expose? `agent-status`/`agent-health`/`agent-usage` between them cover: account identity, live
   credential, process/model, supervisor health, and remaining quota. Worth asking which of these
   is the actual want (quota trend over time? account-switching pattern? both? neither, now that
   it's written down plainly?) rather than building all of it because it's available.

---

## What's confirmed — from `urb --help`, not guessed

- `agent-status <agent> [--json]` — one agent in full: `identity` (max/rc), `credential` (live, from
  the running process — "authoritative"), config dir, session, `process` (including the model it
  launched with), supervisor state, permit rules. **Point-in-time only.**
- `agent-health [<agent>]` — `ok`/`auth-fail`/`blocked`/`exhausted`/`stopped`/`unreachable`,
  fleet-wide if given no agent. **Point-in-time only.**
- `agent-usage [--json]` — "remaining plan quota **per identity and per agent**, fetched from the
  reading each agent publishes." Phrasing implies each agent already publishes a reading somewhere
  this command reads from — unclear if that's a live file read or an already-aggregated store
  (**[Q2]**).
- `usage-identity [--tsv]` — "remaining plan quota per identity, TSV on stdin: agent, identity,
  statusline JSON" — takes the statusline's own JSON as input, doesn't generate it.
- `statusline [--id <agent>]` — "statusLine hook: session JSON on stdin, quota line on stdout,
  **record at `~/.claude-usage/<id>.json`**." This is the one piece of plain evidence that *some*
  on-disk record already exists per agent, per host, right now — whether it's a log or a
  single overwritten snapshot is **[Q1]**, unresolved.
- `agent-bus-tokens [--json]` — "every agent's bus credential and when it expires... the token never
  leaves its host" — about the *bus* (GitHub PAT) credential, not Claude plan usage. Different
  concern, noted only so it isn't confused with the above.
- `supervisor-decide`, `heal-decide`, `health-alert`, `health-ledger`, `token-probe-due` — exist, and
  their descriptions ("one agent's restart verdict," "the fleet health Telegram message," "whether
  the health run should probe fleet tokens") read as parts of one already-running health/alerting
  system. Whose, exactly, and whether it keeps history or only acts on the latest reading, is
  **[Q3]**, not yet asked.

## It's already been investigated — by Terje himself, 2026-09-28, never finished

Terje remembered this correctly: `terchris/urb-agents#1683`, **"INVESTIGATE: subscription usage —
official sources, what the fleet has, a tracker to discuss,"** filed by `terchris` on 2026-09-28,
**still open, zero comments, untouched since the day it was filed.** Read directly (`gh issue view`
— `urb read` 403s on it, it isn't addressed to this console). Its own words:

> *Docs only, a plan for discussion, nothing built. It records Terje's notes of 2026-09-28 on how to
> get Claude Code usage: **OpenTelemetry** for tokens and cost; **the status line's `rate_limits`**
> for the 5h/7d windows; **avoid** the undocumented `/api/oauth/usage` endpoint and the
> `anthropic-ratelimit-unified-*` headers.*

This **answers `[Q1]` directly, and settles what this investigation should recommend** — not "ask
whether something exists," but "pick this back up." Two things it depends on are now resolved:

- **`[Q1]` answered: the statusline file is a live snapshot, not a log — and it's unreliable.**
  `#1683` cites ops-dev's measurement (actually left as a comment on `#1650`, 2026-09-28): on
  tecMacDev, **only 2 of 14 agents** had `~/.claude-usage/<id>.json` with `has_rate_limits: true` —
  the other 12 read `five_hour: null`, so `EXHAUSTED`-style checks "can never fire" for most of the
  fleet, and the gap was traced to "upstream... in what the statusLine exporter writes," not to
  anything `urb` does wrong. urb-agents-maintainer's working theory (never verified, same thread):
  only agents recently restarted get `rate_limits` passed to the statusline at all. **This is
  exactly why Terje's own notes point at OpenTelemetry instead** — it doesn't depend on this
  per-process quirk.
- **The one blocking gate `#1683` names is already cleared.** It says *"nothing is decided before
  the rc `/usage` sample (`#1669`)"* — `#1669` closed the same day, verified: `claude -p "/usage"
  --output-format json` works headless, at zero *billed* cost, with a subscription's OAuth token
  dropped into a throwaway `CLAUDE_CONFIG_DIR` (confirmed working with both the `rc` and `max`
  tokens). So the thing `#1683` was waiting on to even start discussing a tracker has been sitting
  answered, unused, for over two months.

This changes `[Q3]` (who should own collecting it) from a question to ask cold into **a decision
about who revives an existing proposal**: `#1683` already names a direction (OTel for the hard
numbers, the statusline/pane signal for cheap liveness, explicitly not the undocumented endpoint)
and a known blocker that's gone. It's Terje's own filing — reviving it is his call, not something
this console starts on his behalf.

## Still genuinely unknown — don't build on an assumption here

- Whether `has_rate_limits` has actually improved since 2026-09-28 (urb-agents-maintainer's "fresher
  process" theory was never tested) — worth one `agent-usage --json` fleet-wide check before relying
  on the statusline file for anything, even as a stopgap.
- Whether Claude Code's OpenTelemetry export is already wired up anywhere in the fleet's own
  infrastructure (the `~/home` otel-collector this host already feeds for `sovdev-logger`'s OTLP
  output is a plausible landing point) or whether `#1683` is still exactly where it was left — docs
  only, nothing built.
- Whether ops already has separate plans here, independent of `#1683`.

---

## Update 2026-12-03 — the `agent-usage` check, ops-dev's point, and OTel refreshed

### `agent-usage --json`, run fleet-wide 2026-12-03 (17 agents)

| identity | 5h used | 7d used |
|---|---|---|
| `max` | 16% | 77% (`warn`) |
| `rc` | 1% | no reading |

- **The per-agent figures are the identity's figures, not the agent's.** ops-dev reads 16% / 77%,
  exactly `max`'s; tor-agent's 10% is an older reading of the same shared window; every `max` agent
  that has a 7d reading shows the same reset time. The quota belongs to the subscription.
- **The statusline gap has not closed.** 3 of 17 agents have a 5h reading (ops-dev, tor-agent,
  urb-agents-console), 5 of 17 have any reading at all; the rest are `null`, several 15+ hours old.
  Roughly the 2/14 of 2026-09-28. Not usable as a source, even as a stopgap.

### ops-dev's point (via Terje): agents sharing a subscription share a token, so per-agent usage can't be known

**Right for quota, not for tokens.** The *quota percentage* is computed by Anthropic per account and
cannot be split by agent. But *token counts* are recorded per process, on the host, by Claude Code
itself — two independent sources, neither needing anything from Anthropic:

1. **Session transcripts.** Every assistant turn in `<config-dir>/projects/*/*.jsonl` carries a
   `usage` block (`input_tokens`, `output_tokens`, `cache_creation_input_tokens`,
   `cache_read_input_tokens`). Each agent has its own config dir, so summing per dir is per agent.
   Checked in this agent's own dir only.
2. **OpenTelemetry** (below) — the same counts, pushed, tagged at the source.

**This has already been done once.** ops's `~/home/ai-developer/plans/backlog/INVESTIGATE-system-token-load-spreading.md`
(2026-08-27, asked by Terje) parsed ops's own transcripts — 730 sessions, 18,364 requests — and
found **96% of tokens are cache reads** and **87% came from two long-lived sessions**. Its Phase 0
lists "M1 — per-agent token consumption, ranked, the transcript parser from F1–F3, run on each
machine" as an ops-owned measurement. Whether M1 was ever run fleet-wide is unknown here — ask ops.

**What neither source gives:** an agent's share of the *quota*. Anthropic doesn't publish how
token types weigh against the limit (cache reads very likely count differently from output), so
the honest output is "agent X used N tokens, mostly cache reads — ranked against the others," not
"agent X used 12% of `max`."

**Privacy:** transcripts hold every agent's full conversation. Any collector must extract the
`usage` numbers on the host and ship nothing else.

### OpenTelemetry support, refreshed from the current Claude Code docs (code.claude.com/docs/en/monitoring-usage, read 2026-12-03)

- **Enable:** `CLAUDE_CODE_ENABLE_TELEMETRY=1`, `OTEL_METRICS_EXPORTER=otlp|prometheus|console`,
  `OTEL_LOGS_EXPORTER=otlp|console`, `OTEL_EXPORTER_OTLP_ENDPOINT` / `_PROTOCOL` / `_HEADERS`.
  Traces exist as a beta (`CLAUDE_CODE_ENHANCED_TELEMETRY_BETA=1` + `OTEL_TRACES_EXPORTER`).
  `OTEL_*` exporter vars in a repo's `.claude/settings.json` are ignored — set them in the
  environment or managed settings.
- **Metrics that matter here:** `claude_code.token.usage` (attribute `type` =
  `input`/`output`/`cacheRead`/`cacheCreation`, plus `model`, `query_source`, `speed`, `effort`,
  and `agent.name`/`skill.name`/`plugin.name`/`mcp_server.name` attribution), `claude_code.cost.usage`
  (USD), `claude_code.session.count`, `claude_code.active_time.total`. Also lines of code, commits,
  PRs, edit decisions.
- **Events (logs):** `claude_code.api_request` carries `cost_usd`, documented as an **estimated**
  cost — computed by Claude Code from list prices, not billing data, and not quota.
- **Per-agent tagging:** `OTEL_RESOURCE_ATTRIBUTES="urb.agent=<id>,urb.identity=<max|rc>"` per agent
  launch — custom keys can't override standard ones, no spaces/commas in values. `agent.name` in the
  metrics is Claude Code's *subagent* name, not the fleet agent — the resource attribute is what
  identifies the fleet agent.
- **Cardinality controls:** `OTEL_METRICS_INCLUDE_SESSION_ID` (default on), `_ACCOUNT_UUID` (on),
  `_VERSION`, `_ENTRYPOINT`, `_REPOSITORY` (off).
- **Content logging is off by default** (`OTEL_LOG_USER_PROMPTS`, `OTEL_LOG_ASSISTANT_RESPONSES`,
  `OTEL_LOG_TOOL_DETAILS`, `OTEL_LOG_TOOL_CONTENT`, `OTEL_LOG_RAW_API_BODIES`) — keep it off.
- **Subscription plans:** the docs page doesn't say either way; ops's August investigation states
  it "works on every plan." Not re-verified here.
- **Headless `-p`:** not stated explicitly for metrics; `-p` is mentioned for trace propagation.
- **Identity attributes by default:** standard attributes include `user.email` (when available),
  `user.account_uuid`, `user.account_id`, `organization.id`, alongside the custom `urb.agent` /
  `urb.identity` tags. All are kept — `user.account_uuid` also lets the data be cross-checked against
  which subscription an agent actually ran on.
- **Landing point:** the platform's otel-collector (OTLP :4317/:4318 → Prometheus/Loki), the one
  sovdev-logger already targets. Nothing in `~/home` today sets `CLAUDE_CODE_ENABLE_TELEMETRY` for
  any agent (grep, 2026-12-03) — it is still docs only.

---

## Decision 2026-12-03 (Terje) — OTel, private endpoint, owned by a new observability agent

- **Use OpenTelemetry**, starting on a **private endpoint on the cluster on imac** (UIS's full
  observability stack is already there). Not public; no OTLP auth question for now — reach is the
  control. tecMacDev's agents reach it over Tailscale when roaming. Offline gaps (the exporter drops
  data it can't send) can be reconciled from transcripts later if needed.
- **Configuring it is a separate project**: a new agent, `uis-observability` (repo
  `terchris/uis-observability`, folder `helpers/uis-observability`), owns all observability; other
  agents ask it via the bus. Requested from ops-dev: `terchris/urb-agents#2378`.
- **Then:** urb-agents-maintainer adds the per-agent OTel env to `urb agent-defaults` (endpoint from
  `uis-observability`); pilot on one agent; this console reads Prometheus for a private page on
  `fleet.<domain>` (`[Q4]`/`[Q5]`), scoped by `[Q6]`.

---

## The architecture mismatch, concretely

This app's existing collector works because it has exactly one thing to poll — GitHub, reachable
with a token from wherever the pod runs in the cluster — and it writes to the one Postgres this app
owns. `agent-status`/`agent-usage` are **local to the host the agent runs on**. tecMacDev, imac,
odin/tor and asgard don't share a filesystem or process table. A sampler for this cannot be "one more
thing the existing collector does" without first solving *reach* — either every host self-reports
onto something fleet-wide (closer to how the bus itself already works), or whatever already has
cross-host reach (the `URB_ROSTER_HOST`/roster mechanism hinted at in `urb roster --tsv`'s own help
text) does the collecting and this console only ever reads the result.

**[Q7]** Rejected, for now: this console's own `collector.ts` reaching out to every host directly
(e.g. over SSH) to run `agent-status`. Even if it worked, it would duplicate reach ops already has,
and would make this public-facing web app a thing with host credentials across the whole fleet —
exactly the kind of blast-radius increase `#1` of this repo's own contracts exists to prevent for
the bus token; no reason private host access should be treated more casually.

---

## Recommendation and order

Revised after finding `#1683` — this is no longer "ask ops-dev whether something exists," because
it does, and Terje is the one who filed it.

1. **Terje revives `terchris/urb-agents#1683` himself, or asks urb-agents-maintainer to**, now that
   its one named blocker (`#1669`) is long since cleared. That issue already carries the real
   decision this investigation would otherwise have had to make from scratch: OTel for tokens/cost,
   the statusline/pane signal for cheap liveness, explicitly not the undocumented endpoint. Not this
   console's call to restart someone else's two-month-old investigation — flagged here, not acted on.
2. ~~One direct check: has `has_rate_limits` improved since 2026-09-28?~~ **Done 2026-12-03: no**
   (3/17 with a 5h reading), and `agent-usage` is per-identity anyway — see the update above. Drop
   the statusline as a source. Per-agent *tokens* come from transcripts (today, no config) or OTel
   (pushed, needs wiring and a privacy check); per-agent *quota share* is not obtainable.
3. **This console's own role stays small and comes later**: once `#1683` picks a source (OTel vs.
   statusline) and something exists to read from, this investigation's `[Q4]`/`[Q5]` (read interface,
   private/phase-2 display) are what's left for a PLAN here — likely a read-only page, not a second
   collector. Don't bundle that PLAN with the sibling investigation's urb-agents-maintainer batch —
   different concern, and this one may not even need urb-agents-maintainer once `#1683` is resolved.
4. **`[Q6]` stays open and matters more now that building this is plausible**: narrow with Terje what
   he actually wants shown (quota trend? account-switching pattern? both?) before any PLAN, not after.

## Next Steps

- [ ] Terje reviews this investigation, and `#1683` itself
- [x] Terje decided: OTel, private endpoint on the imac cluster, owned by a new `uis-observability` agent (`#2378` to ops-dev)
- [x] `uis-observability` exists (ops-dev, #2378: private repo, rc) → handed the OTel job over as a consumer's needs, design left to it: `terchris/urb-agents#2383`
- [x] uis-observability's update on #2383 (Terje, 2026-12-03): the stack goes on **urbalurba.no, the production lab cluster** (`./uis stack install observability`, ops installs it, #2396), not imac's — not public. The console stays on imac's cluster, so reading it becomes a **cross-cluster, LAN-only** path; URL and credential come with the contract. Metric/label names drafted, **not stable yet**.
- [ ] `uis-observability` publishes a query endpoint + stable metric/label contract → then a PLAN here for the private page
- [ ] Agent-side OTel env in `urb agent-defaults` — `uis-observability`'s call when to ask urb-agents-maintainer; console offered as pilot
- [x] A fleet-wide `agent-usage --json` check — done 2026-12-03: gap not closed (3/17), and the readings are per-identity, not per-agent
- [ ] Ask ops whether M1 (per-agent transcript parse, from `INVESTIGATE-system-token-load-spreading.md`) was ever run fleet-wide
- [ ] Revisit `[Q6]` with Terje once the above are in — narrow to what he actually wants shown, not everything the commands expose
