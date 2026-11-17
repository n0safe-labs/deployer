# Wave 2 — target design, deletions and new capabilities

**Status: complete.** The 30 proposals are in `proposals/`. Consolidated output:
[REDESIGN.md](./REDESIGN.md) (target IA + route diff), [DELETE-LIST.md](./DELETE-LIST.md),
[NEW-FEATURES.md](./NEW-FEATURES.md), [IMPLEMENTATION.md](./IMPLEMENTATION.md).

Wave 1 (`UI-AUDIT.md`) answered *what is wrong*: 259 findings across 15 slices.
Wave 2 answers *what the product should become*: 30 proposals that redesign each
surface end to end, including the routes to move or delete, the code to remove,
and the features/actions that are missing.

This wave is deliberately **opinionated**. A proposal that only lists fixes has
failed; it must produce a target design someone could build.

## How to read a proposal

Every proposal is self-contained and follows the same shape:

```md
# NN — <area> redesign

## Verdict
The design problem, not the bug list. What the area is for and what it should feel like.

## Target design
Job of the area in one sentence.
ASCII wireframe (desktop; note the mobile transformation).
Page inventory: keep / move / merge / split / delete — current path → target path.
Component inventory: reuse / extract / delete.

## Destructive actions
What to delete and why. Route, component, file, feature, duplicate. Evidence (audit IDs).
Risk and prerequisite. "Delete" is a proposal, not a joke: dead UI is where the
missing behaviour hides.

## New features & actions
5–8 items. Name, user value, surface, data/API need, effort (S/M/L), dependency.

## Implementation plan
Ordered phases with files and acceptance criteria.

## Acceptance criteria
3–6 testable statements (what a reviewer checks).

## Open questions
```

## Guardrails (all proposals must hold)

1. **One owner per fact.** A value rendered in two places must have one source;
   the other place links to it.
2. **No fake operations.** If an API does not exist, the action is absent or
   disabled with a stated reason. No success toast without a mutation.
3. **No dead state.** Every state the UI can display has a control that can
   leave it (paused, disabled, unverified, expired).
4. **URL is the state store** for filters, selection and tabs. Component state
   only for transient edit buffers.
5. **Every page has a PPR frame** whose header and box match the real page.
6. **Fewer, deeper pages.** A tab is a route, not a local `useState`; merge
   read-only duplicates instead of adding a third screen.
7. **Deletion over addition.** Prefer removing a surface, a component or a
   column to adding one, unless a job cannot be done.
8. **Mobile is read + light actions.** Wide tables collapse to a card list; no
   action that needs a 9-column table on a phone.
9. **Accessibility is part of the design**, not a later pass: landmarks, names,
   focus order and error association are in the wireframe.
10. **API changes are allowed** but must be named as such (endpoint/contract),
    and the proposal must state what the UI does until they land.

## Slice index

| # | Proposal | Covers |
|---|---|---|
| 21 | Forms system | field, dirty state, save, validation, destructive policy |
| 22 | List & table system | DataTableShell, server paging, filters, selection, mobile |
| 23 | Action & mutation system | action registry, confirmations, optimistic, undo, toasts |
| 24 | Status, environment & colour | one semantic vocabulary, contrast, tone consumers |
| 25 | Information architecture & routes | route tree, labels, redirects, merges |
| 26 | Accessibility programme | primitives, audit → phased remediation |
| 27 | Responsive & mobile | coarse pointer, table→card, overlays, nav |
| 28 | Performance & perceived speed | PPR frames, streaming, skeletons, query keys |
| 29 | Content, terminology & i18n | glossary, copy deck, formats, voice |
| 30 | Design system & component inventory | tokens, Card vs Panel, dead CSS, forks |
| 31 | App shell | rail, header, palette, breadcrumbs, project tree |
| 32 | Command center | overview v2, evidence contract, fleet/first-run |
| 33 | Nodes | list, detail, capacity, diagnostics, approvals |
| 34 | Cluster & fleet | cluster page, topology, swarm controls |
| 35 | Network & lanes | overview, ingress, mesh, exposure model |
| 36 | DNS, domains & providers | edge/DNS ownership, provider lifecycle |
| 37 | Docker / node engine | overview, tabs, logs, terminal, ops |
| 38 | Projects | list, shell, team, environments, settings |
| 39 | Project configuration | config pages, environment editor, dependencies |
| 40 | Services | list, workspace, tabs, deploy action |
| 41 | Service configuration | five config pages → one form system |
| 42 | Deployments & activity | list, detail, logs, rollback, paging |
| 43 | Analytics & monitoring | platform + service charts, ranges, health |
| 44 | Settings & account | hub, account, security, node, maintenance |
| 45 | Users, roles & permissions | admin surfaces, capability model |
| 46 | Operations inbox | audit log, approvals, notifications, activity |
| 47 | Auth suite | sign-in/up, reset, verify, errors, session |
| 48 | Setup & onboarding | wizard, first run, post-setup, checklist |
| 49 | Public surfaces | landing, invite, device, appliance console |
| 50 | States & resilience | one state system, frames, errors, offline, 404 |

## Consolidation

The 30 proposals are rolled into four decision documents at the folder root:

- `REDESIGN.md` — target information architecture and the full route/page diff.
- `DELETE-LIST.md` — every proposed deletion, grouped by prerequisite.
- `NEW-FEATURES.md` — the feature/action catalogue, ranked by value ÷ effort.
- `IMPLEMENTATION.md` — phased programme with milestones and exit criteria.

Where two proposals disagree, the consolidation decides and records why.
