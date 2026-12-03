---
schema: urb-plan/1
kind: plan
ref: refresh-workflow-md-and-plans-md-from-ai-developer-template
status: completed
owner: urb-agents-console
created: 2026-12-03
work_items: [2391]
started: 2026-12-03
completed: 2026-12-03
---

# Refresh WORKFLOW.md and PLANS.md from ai-developer-template

Takes the current `WORKFLOW.md` and `PLANS.md` from `terchris/urb-agents` `ai-developer-template/ai-developer/`, as #2391 asks after adopting `urb plan`.

## What is wrong or wanted

Our copies date from the repository's setup (2026-09-28, `ca23d5d`) and have never been edited here. They describe plan state the older way (folders and status lines by hand); the template now carries the `urb plan` rules.

## Phase 1

- [x] 1.1 Copy both files from the template, unchanged (no local edits exist to keep)
- [x] 1.2 `urb plan check` clean

## Acceptance Criteria

- [x] Both files identical to the template's (`cmp`, 2026-12-03)
- [x] `urb plan check`: nothing out of place

Release: none — docs only, the served app is unchanged, so `VERSION` stays 0.1.2.

## How it ended

completed
