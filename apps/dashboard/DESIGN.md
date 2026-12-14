# Dashboard — design plan

The operator dashboard for Deployer. Same libraries (Next 16, Tailwind 4,
`@n0safe-labs/ui`, TanStack Query, oRPC, better-auth) and the same contracts —
`@deployer/*-contracts` are the only API this app knows.

## Subject, audience, job

A self-hosted deployment platform. The people using it run a handful of services
on a few machines and are usually here for one of three jobs, in this order:

1. **See what is moving and what is broken** — right now, in one glance.
2. **Ship a change and watch it land** — or roll it back.
3. **Fix the machine under it** — nodes, network, access.

Everything below serves those three jobs. Anything that does not is cut.

## The idea: a departure board

A deployment is a departure. It has a destination (the environment), a version,
a state, and a time. The whole product is organised around that: the home screen
is **the Board**, a live list of what is rolling out and what just left. It is
the one memorable element; everything else is deliberately quiet.

Orange means _in motion_. Nothing else is orange.

## Tokens

### Colour — shipping-yard, not SaaS

| Name      | Hex       | Role                                         |
| --------- | --------- | -------------------------------------------- |
| Concrete  | `#E8EBE6` | page background (cool grey-green, not cream) |
| Paper     | `#F7F8F5` | surfaces and the Board                       |
| Ink       | `#16201D` | text, the sidebar                            |
| Container | `#1E6B61` | primary action, "live"                       |
| Safety    | `#E8590C` | in motion — building, rolling out, draining  |
| Hazard    | `#C8312A` | failed, blocked                              |
| Tarp      | `#8A948F` | secondary text, rules (≥4.5:1 on Paper)      |

Dark theme inverts surfaces (Ink page, `#1D2A26` surfaces), keeps the same three
signal colours at adjusted lightness. Status is never colour alone: every state
has a word and a glyph.

### Type — signage, not startup

- **Barlow Condensed** (600/700) — headings, big numbers, the Board. Highway-sign
  proportions; narrow, so a column of versions and counts stays tabular.
- **Public Sans** (400/500/600) — all body and controls. Built for signage
  legibility, calm at small sizes.
- **IBM Plex Mono** — ids, hashes, commands, log lines. Nothing else.

Scale (px/line): 12/16 meta · 14/20 body · 16/24 lead · 20/26 section ·
28/32 page · 44/44 Board numerals. Body never below 14.

### Layout

Left rail 232px (Ink), content max 1280, 8px grid, 24/32 section rhythm.
Left-aligned everywhere; numbers right-aligned in tables.

```
┌────────┬──────────────────────────────────────────────────────┐
│ Deployer│  Board                          [ New release ]      │
│ ─────── │ ┌──────────────────────────────────────────────────┐ │
│ Board   │ │ Rolling out now                                  │ │
│ Groups  │ │  api       prod     v2.14.0   ████████░░  80%    │ │
│ Releases│ │  web       staging  v5.2.1    ██░░░░░░░░  20%    │ │
│ Fleet   │ ├──────────────────────────────────────────────────┤ │
│ Network │ │ Just left                                        │ │
│ Access  │ │  worker    prod     v1.9.3    live     4 min ago │ │
│ Settings│ │  docs      prod     v0.8.0    failed   1 h ago   │ │
│         │ └──────────────────────────────────────────────────┘ │
│         │  Needs you (2)            Fleet 1/1   Edge   Engine  │
└────────┴──────────────────────────────────────────────────────┘
```

The sketch is schematic: the rail is not a fixed list. `src/lib/nav/nav.ts` builds
`WORK`/`ADMIN`/`INBOX` from builders in `@/routes`, and that module is the
source for what the rail and palette offer.

## Information architecture

Navigation is builder-generated (`src/lib/nav/nav.ts`: `WORK`, `ADMIN`, `INBOX`,
`DEEP_LINKS`, every href a call to a builder from `@/routes`), not a fixed
section list. A group or service tree lives at `/groups/[...path]`; a service's
own screens live under `/services/[serviceId]/...`. No page is reachable only
through a sidebar entry that duplicates another.

This page is the review bar, not the tree. Where a file goes is answered by
[`docs/architecture/19-file-structure.md`](../../docs/architecture/19-file-structure.md).

## Principles

1. **State is true before it is pretty.** A failed read is "Not checked", never
   `0`. An empty list says what it would hold and the next action.
2. **One row, one verb.** Every list row has exactly one primary action, in the
   same place.
3. **Words are the interface.** Sentence case. Buttons say what they do
   ("Roll back to v2.13.2"). Errors say what broke and what to try; they never
   apologise.
4. **Motion only for change.** The one orchestrated moment is the Board's rows
   settling when data arrives. Hover and focus are instant. Reduced motion is
   respected.
5. **Keyboard first.** Visible focus everywhere, `⌘K` palette (`WORK`/`ADMIN`/
   `INBOX` plus `DEEP_LINKS` entries), and per-item `g <key>` go-to keys defined
   on each nav item in `src/lib/nav/nav.ts`.

## Review against the brief (and what changed)

Checked the plan against the defaults I would produce for "a deployment
dashboard": near-black + one neon accent, KPI card row, rounded identical cards,
tracked uppercase labels, mono for every small label, Inter/Geist.

- **Changed:** my first palette drifted to deep-teal panel + amber phosphor text
  (the "dark terminal + one accent" default). Replaced with a light concrete
  page and the container/safety/hazard set, which comes from the subject (the
  yard, the signage), and made dark a derived theme, not the identity.
- **Changed:** the Board is not skeuomorphic. No split-flap animation, no fake
  LEDs — only the _structure_ of a departure board (fixed columns, one line per
  event). Everywhere else it is plain tables and forms.
- **Changed:** removed the stat-card row. Counts live next to the thing they
  count (a service count beside "Projects"), not in a decorative strip.
- **Kept deliberately plain:** surfaces use one radius (8px) and rules, not
  shadows. The single exception to quiet is the Board.
- **Labels:** no uppercase eyebrows. Section titles are sentence case.

## Build order

1. Foundation — tokens, fonts, shell (rail, header, palette), providers, auth gate.
2. Data layer — oRPC client + TanStack hooks per domain (the domain trio for
   mutations: `endpoints.ts` + `invalidations.ts` + `hooks.ts`), with the "Not
   checked" state built in.
3. Board.
4. Groups (`/groups/[...path]`) → service screens (`/services/[serviceId]/...`).
5. Releases (+ roll back, approvals).
6. Fleet, then Network.
7. Access, then Settings.

Verification per step: `bun run type-check`, `bun run test`,
`bun run test:component` and `bun run format:check` (from `apps/dashboard`), the
page in the browser pane at 1440 and 375 wide, keyboard-only pass.
