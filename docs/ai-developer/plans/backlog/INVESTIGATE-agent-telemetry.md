---
mdx:
  format: md
---

# Investigate: a historical record of each agent's own operational state — health, account, token usage

Whether a periodic, private, per-agent record (account identity, health, token/quota usage over
time) is worth building, what already exists today, and — before any PLAN — whether this console
should collect it at all, given it needs host-level reach this app's own collector doesn't have.

> **IMPLEMENTATION RULES:** Before implementing this plan, read and follow:
> - `WORKFLOW.md` - The implementation process
> - `PLANS.md` - Plan structure and best practices

## Status: Backlog

**Goal**: Find out what already exists (even informally) before deciding whether this console
builds anything, and if so, what exactly it would collect vs. only display.

**Last Updated**: 2026-12-03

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

## What's genuinely unknown — don't build on an assumption here

- Whether any of the above already produces a *time series* anywhere, as opposed to "the current
  answer, asked fresh every time." Terje's "info about each agent over time" is specifically asking
  for the thing that doesn't obviously exist yet even if every underlying number does.
- Whether ops already has plans to build this, making a duplicate effort from this console actively
  unhelpful rather than just redundant.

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

1. **Ask first, build nothing yet.** This goes to **ops-dev**, not urb-agents-maintainer — different
   owner, different concern from the `urb events` contract questions in the sibling investigation.
   Two questions, in one message: does a historical record of any of this already exist (even
   informally, even just the statusline JSON files sitting unaggregated on each host), and if not,
   is ops already planning one, or is this console actually the right place to build the display
   layer once ops (or whoever has host reach) owns the collection?
2. **Don't bundle this with the urb-agents-maintainer batch** in the sibling investigation — that
   one is about the `urb events` bus contract; this is about host-level operational state and a
   different recipient. Keep the two requests separate so neither answer blocks on the other.
3. **No PLAN until `[Q1]`–`[Q3]` come back.** The shape of any PLAN here — what this console stores,
   if anything, versus what it only displays — depends entirely on the answer, not on anything
   decidable today.
4. If ops confirms nothing historical exists and hands this console the collecting job too, that's
   a materially bigger PLAN (new host-reach mechanism, new storage, new privacy review) than if ops
   already owns collection and this is "just" a private read-only display page — size the PLAN only
   after knowing which.

## Next Steps

- [ ] Terje reviews this investigation
- [ ] Send ops-dev the two questions in "Recommendation and order" item 1
- [ ] Revisit `[Q6]` with Terje once the above answers are in — narrow to what he actually wants shown, not everything the commands expose
