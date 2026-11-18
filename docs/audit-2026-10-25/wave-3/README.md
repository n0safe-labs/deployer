# Wave 3 — UI rework and page-organization audit

This wave asks one question: **if the console were designed today, what would it
be?** It is not a bug audit. Wave 1 found 259 defects; wave 2 produced the 52-page
target tree and shipped the first half. Wave 3 audits that result as a product and
proposes the modern rework: the visual language, the page organisation, what to
delete, and what to add.

## Baseline

- Code: the isolated worktree at this branch (`ui-wave-2`), which already contains
  the wave-2 route cut, contracts and capabilities.
- Documents: `REDESIGN.md`, `DELETE-LIST.md`, `NEW-FEATURES.md`,
  `IMPLEMENTATION.md`, plus the wave-1 reports.
- The 52-page tree in `REDESIGN.md` is the **baseline**, not a ceiling: a proposal
  may merge or delete further if it names the job that improves.

## The mandate

Every slice must produce a **rework proposal**, not a findings list:

1. **Modern direction** — the visual and interaction idea for this area, specific
   enough to build (type, colour, density, motion, layout). "Clean and modern" is
   not a direction.
2. **Page organisation** — keep / move / merge / split / delete, with the target
   route and the job it serves.
3. **Destructive actions** — what to remove (route, surface, component, feature)
   and what replaces it. Deletion over addition.
4. **New features & actions** — 5–8, each with the user value, surface, data/API
   need, effort, dependency.
5. **Implementation plan** — ordered, with files and acceptance checks.
6. **Acceptance criteria** — testable statements a reviewer can verify.

## Rework guardrails

- **One product, not a component sampler.** Every surface belongs to the same
  instrument-panel language: editorial data typography, restrained semantic
  colour, hairline structure, calm motion.
- **The job decides the page.** A page exists because someone must do something
  there, not because a resource exists.
- **Command-first.** Navigation, actions and search converge in ⌘K; pages remain
  deep-linkable.
- **Real-time where it changes a decision**, not everywhere.
- **Fewer, deeper pages.** A tab is a route; a modal is for a decision, not a form.
- **Progressive disclosure** for configuration; the default screen is the
  decision, not every field.
- **Deletion is a first-class proposal.** A page or component that cannot finish
  its own job goes.
- **No fake features.** No success without a mutation, no state without an exit,
  no data without a source.
- **Modern includes accessibility, mobile and performance** — not a later pass.

## Slices

| # | Slice | Focus |
|---|---|---|
| 01 | Visual identity | palette, type, scale, radius, elevation, dark mode |
| 02 | Layout & density | page templates, grid, spacing, responsive rhythm |
| 03 | Motion | transitions, streaming, status, reduced motion |
| 04 | Component system | canonical primitives, variants, inventory |
| 05 | Navigation & IA | rail, header, ⌘K, breadcrumbs, cross-linking |
| 06 | Data display | tables, lists, filters, charts, timelines |
| 07 | Forms & configuration | inline edit, progressive disclosure, diff/save |
| 08 | States & feedback | loading, empty, error, offline, streaming |
| 09 | Accessibility | WCAG 2.2, keyboard, SR, contrast |
| 10 | Mobile & on-call | phone reading/decisions, touch, offline |
| 11 | App shell | rail, header, palette, scope |
| 12 | Command center | overview, queue, change stream |
| 13 | Nodes | fleet list, node workspace |
| 14 | Membership | cluster, quorum, mesh |
| 15 | Network | reachability, lanes, exposure |
| 16 | DNS & providers | zones, records, credentials |
| 17 | Docker overview | engine landing, health |
| 18 | Containers | list, detail, actions |
| 19 | Images & storage | images, prune, networks, volumes |
| 20 | Logs & activity | log console, event stream |
| 21 | Projects | list, shell, team |
| 22 | Environments | editor, diff, promotion |
| 23 | Services | list, workspace |
| 24 | Service configuration | general, env, network, provider |
| 25 | Deployments | list, run detail, rollback |
| 26 | Analytics | platform + service charts |
| 27 | Operations | inbox, audit, delivery |
| 28 | Settings | hub, account, security, sessions |
| 29 | Users & roles | directory, roles, access review |
| 30 | Setup & onboarding | wizard, first run, checklist |
| 31 | Auth | sign-in/up, reset, verify, expiry |
| 32 | Public surfaces | invite, device, appliance, 404 |
| 33 | First-run journey | install → first deploy |
| 34 | Daily ops journey | morning check → routine work |
| 35 | Incident journey | alert → diagnose → recover |
| 36 | Release journey | change → deploy → verify |
| 37 | Capacity journey | forecast → allocation → maintenance |
| 38 | Access journey | review → change → audit |
| 39 | Power-user journey | keyboard, command, multi-pane |
| 40 | Fleet at scale | 50+ nodes/projects, mobile on-call |

## Output

One file per slice: `docs/audit-2026-10-25/wave-3/NN-<slug>.md`, 100–180 lines,
following the six-part shape above. No code changes. No builds. Cross-slice notes
at the end, not repeated findings.

## Status

**All 40 slices complete** (7 179 lines). Slice 09 failed on a provider error and
was re-run to completion.

The 40 reports are input. The **decisions** are these four files, and they are the
ones to implement from:

| File | Contents | Read when |
|---|---|---|
| [`REWORK.md`](REWORK.md) | Bench Instrument language, tokens, ten primitives, four templates, the resolved page map, one-owner-per-fact table, ten cross-slice conflicts settled, the denial list | before writing any UI |
| [`DELETE.md`](DELETE.md) | 17 routes, 61 surfaces, 14 duplicate implementations, 23 dead modules, 12 reads, 19 behaviours — each with replacement and evidence | in the same change as a replacement |
| [`FEATURES.md`](FEATURES.md) | ~70 consolidated capabilities, ranked, with the twelve "contract ships, no caller" wins first, and the rejected list | when picking the next slice |
| [`PLAN.md`](PLAN.md) | seven phases with gates, prerequisites outside the web app, risks, measurement | to sequence the work |

Where a slice disagrees with `REWORK.md`, `REWORK.md` wins — each override names
the losing slice and the reason (`REWORK.md` §4).

Two slices contradict an earlier wave and were upheld: containers keep an exec tab
(the terminal/filesystem contracts exist; `REDESIGN.md`'s "no terminal" is
withdrawn), and the environment detail route stays as the editor (21's deletion is
overridden by 22/24).
