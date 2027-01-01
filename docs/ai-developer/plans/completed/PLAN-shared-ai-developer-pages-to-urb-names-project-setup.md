---
schema: urb-plan/1
kind: plan
ref: shared-ai-developer-pages-to-urb-names-project-setup
status: completed
owner: urb-agents-console
created: 2027-01-01
work_items: [3060]
started: 2027-01-01
completed: 2027-01-01
---

# Shared ai-developer pages to URB-* names (project-setup)

Moves this repository onto the new shared ai-developer pages (URB-*.md, project.md) that `urb project-setup` writes, and repoints every link.

## What is wrong or wanted

ops-dev (#3060): run `urb project-setup` and do what it lists. The old template pages go, the new
`URB-*` pages come in, and `project-urb-agents-console.md` becomes `project.md`.

## Phase 1: Run the tool and repoint links

- [x] 1.1 `urb project-setup`, then `--replace project-urb-agents-console.md`
- [x] 1.2 Repoint old names in project.md, docs/secrets.md, src/app.tsx and the three backlog investigations
- [x] 1.3 Leave CLAUDE.md and AGENTS.md for Terje: a peer task may not lead to edits there (session rule)
- [x] 1.4 Bump VERSION (a push to main redeploys), test, commit, push, run `urb project-setup` again

## Acceptance Criteria

- [x] `urb project-setup` lists nothing left except CLAUDE.md and AGENTS.md
- [x] No link outside CLAUDE.md/AGENTS.md names a removed page

## How it ended

completed: project-setup says nothing is left (13dfde0, CLAUDE.md/AGENTS.md approved by Terje)
