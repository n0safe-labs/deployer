# Implementation programme

The order is not negotiable in one respect: **stop lying and stop losing data
before changing what the product looks like.** A prettier console with a fake
“Container created” toast is a worse product. After P0 the order is driven by
dependencies: primitives → route cut → surface rewrites → capabilities.

Estimates assume one senior frontend engineer; multiply by 0.7 per additional
engineer where the work is parallel (not all of it is). API work is named but not
estimated.

## Phase 0 — truth and safety (1–2 weeks)

The 12 immediate fixes from `SUMMARY.md` P0. Every one is a small diff with a
visible behaviour change.

| # | Fix | Slice | Exit criterion |
|---|---|---|---|
| 1 | Disable Docker create + image actions; remove fake progress; “not available yet” | 06 D-01/D-02 | No path can toast success without a mutation |
| 2 | Provider save blocks on schema error | 08 S8-02 | A failed schema read cannot write `null` |
| 3 | Audit export sends every visible filter | 09-02 / 15 F-01 | Export row count equals the filtered table |
| 4 | Remove the fabricated fleet map and healthy markers | 04 N-01/N-02 | Diagnostics has no positional claim |
| 5 | `healthy` requires every critical source ready; missing sources become attention items | 03 CC-01 | Killing the API cannot yield “healthy” |
| 6 | Failed reads render `unavailable`, not `0`/`unknown` | 12 S-01 | A rejected query is never a zero |
| 7 | Lane “Turn off” is teardown with a typed confirm; soft-off copy deleted | 05 N-01 | No copy promises a non-destructive off |
| 8 | No deploy target default: `all`/custom disabled with reason; button names env | 08 S8-01, 07 P01 | A deploy cannot silently target production |
| 9 | DNS edit restricted to A/AAAA/CNAME/TXT; no delete-then-create | 05 N-02/N-03 | Editing MX is impossible, not lossy |
| 10 | Setup retry retries the failed step; “Start over” is separate | 11 11-01 | A retry never discards credentials |
| 11 | `StatStrip` tone uses text tokens | 01 F1 | Toned figures ≥4.5:1 |
| 12 | Users search reaches the API | 10 F1 | Searching a user outside the first 20 finds them |

**Gate:** build green; the S1 register’s rows 1–12 have a test or a manual check;
no new console error.

## Phase 1 — primitives (3–4 weeks)

Each item is a contract plus a migration; none is a rewrite of every page.

| Order | Work | Depends on | Exit criterion |
|---|---|---|---|
| 1.1 | `semantic-colour.ts` (5 axes × 6 tones, channel accessors) + `statusTextClasses`; migrate `StatStrip`, badges, env labels | — | One status table; contrast spec green |
| 1.2 | `routes/labels.ts` + `sections.ts`; wire rail, breadcrumbs, palette, titles, shortcuts; delete `pathLabels` and hand lists | 1.1 for tones | One label per route; browser titles specific |
| 1.3 | `FormField` + `FormSaveBar` + `useDirtyGuard` on TanStack; migrate auth, setup, service config, project/settings forms | 1.1 | 0 unassociated labels in touched forms; one save per record |
| 1.4 | `ActionDef`/`useAction` + `ConfirmDestructive`; migrate all mutations; delete 5 dialogs | 1.3 | Toast only from `onSuccess`; every destructive action has a level |
| 1.5 | `DataTableShell` (families A/B/C, URL state, server paging) + `useListQuery`; migrate the six list families | 1.1, 1.4 | Row 101 reachable; no fake sticky; mobile card fallback |
| 1.6 | `PageFrame` v2 (`actions`/`badge`/`shape`), `fallback` required, `ContentSkeleton`; delete `PageSkeleton` page use | 1.2 | Compiler forces a frame on every loader route; no CLS at the header |
| 1.7 | State vocabulary: `RouteError`, `InlineError`, `Unavailable`, one announcer; delete `QueryErrorBoundary`/`PageErrorState`/404 trio | 1.6 | One alert per page; every failure has a recovery |
| 1.8 | A11y primitives: single `<main>`, focusable skip target, `<Command label>`, `ColumnHeader` `aria-sort`+ring, `CardTitle` heading, `auth/layout` | 1.2 | `a11y.e2e` `it.fails` promoted to `it`; axe smoke green |
| 1.9 | Mobile layer: `pointer: coarse` in UI package, labelled scroll region, `dvh` overlays, rail sheet close, `RequiresDesktop` | 1.5 | 375×667: no 0-height table, no hidden dismiss |

**Gate:** primitives have tests; two pilot surfaces (Services list, Settings
account) migrated; no page regresses its shell.

## Phase 2 — the route cut (2–3 weeks)

Delete/merge/redirect in this order. Every route ships with its redirect in the
same PR and a release note.

1. **Nodes**: tabs + `node-status.ts` + identity; move capacity/diagnostics/join
   token; delete the map; then redirect cluster/mesh/capacity/diagnostics.
2. **Network**: Reachability + DNS/providers; move domain ownership to project
   Settings; delete the ingress/dns/domains pages; lane `enabled` when the contract
   lands (until then, teardown-only copy).
3. **Docker**: storage merge, detail routes, action registry; delete shell, fake
   ops, volume files, events source.
4. **Projects/services**: six-tab shell, four-tab service, deps→graph, domains→
   settings, remove secrets/configuration pages; deployment scopes → query params.
5. **Settings/operations**: split account/security/sessions; move audit/approvals
   to `/operations`; delete maintenance; add integrations.
6. **Auth/public**: auth layout + five routes; delete signup/`me`; landing → `/`
   router; delete offline/SW; setup single host.
7. **Labels and breadcrumbs** switch to the new tree in one change (no period with
   two names).

**Gate:** every old URL redirects one hop; no dead rail entry; `next build` route
table matches `REDESIGN.md`; e2e route-contract spec updated.

## Phase 3 — surface rewrites (4–6 weeks)

Ordered by first-viewport value.

| Order | Surface | Key deliverable | Depends on |
|---|---|---|---|
| 3.1 | Command center | Queue + state sentence + change stream; delete rail/chips/vitals/needs-you | 1.7, attention API (or client union) |
| 3.2 | Nodes | Fleet list + Membership + join queue; node workspace tabs | 2.1 |
| 3.3 | Services | `Deploy to <env>`, 4 tabs, scale/rollback/cancel, one log console | 1.4, 1.5, 2.4 |
| 3.4 | Deployments | One surface, `/deployments/[id]`, timeline, same-env rollback fix | 3.3, 42 API |
| 3.5 | Projects | Six-tab shell, team (add member/transfer), env editor | 2.4 |
| 3.6 | Docker | Six destinations, one log console, real remove/prune/pull | 2.3, contracts |
| 3.7 | Settings/users/roles | Split hub, one gate, matrix + effective access | 1.4, 45 API |
| 3.8 | Operations | Inbox + audit + delivery | attention API |
| 3.9 | Analytics | One chart system, ranges, markers | 1.1, 3.4 |
| 3.10 | Auth/setup/public | AuthShell, six-step setup, sign-in footer, public pages | 1.8, 2.6 |

**Gate:** each surface passes its proposal’s acceptance criteria; a before/after
capture of the four shell routes; no surface loses a job it had.

## Phase 4 — capabilities (continuous, after P1)

Ship `NEW-FEATURES.md` Tier 1 during Phases 2–3 (most need no API), Tier 2 as its
contract lands, Tier 3 only after the primitives are stable. Every capability
ships with an empty/loading/error state and a test.

**Dependency map (text):**

```
P0 ──────────────────────────────► release
P1.1 status ─► P1.2 labels ─► P1.8 a11y
P1.3 forms ─► P1.4 actions ─► P1.5 tables ─► P2.4 projects/services
P1.6 frames ─► P1.7 states ─► P3.1 command center
P1.9 mobile ─► P3.6 docker / P3.3 services
P2.1 nodes ─► P2.2 network ─► P2.3 docker ─► P2.5 settings
Tier 1 capabilities ── can ship any time after P1.4/P1.5
Tier 3 ── after P3
```

## Phase 5 — hardening (ongoing, start in P1)

- **Token lint** (ban raw palette, arbitrary px, unapproved alphas), **import
  boundary**, **format ownership**, **glossary** check.
- **Component + state gallery** (`/_dev/components`, `/_states`), dev-gated.
- **Visual regression** at 2 themes × 2 widths; **contrast gate** on computed
  colours; **dark/light parity** test for literal `rgb()` values.
- **Frame-parity fixture**: one page per family at 375/768/1440, assert the frame
  and content boxes match.
- **101st-row fixture** for every list.
- **Measurement**: `Server-Timing` from `page()`, `useReportWebVitals`, oRPC
  request counter; define “good” as shell TTFB < 200 ms local, no CLS at header,
  navigation to a list < 300 ms from cache.

## Definition of done (whole programme)

1. No operation reports success without a mutation; no state without an exit.
2. `fallback` is required; every loader route has a real frame; no header bones.
3. One form, one table, one action, one status, one state, one chart vocabulary.
4. Every fact has one owner; every list is server-filtered and paginated.
5. 79 → 52 pages; every removed route redirects once.
6. A11y: one `<main>`, one `h1`, named controls, sortable `aria-sort`, focus
   visible, labels associated, contrast AA, reduced motion honoured.
7. Phones read + decide; authoring routes refuse with an explanation.
8. The audit’s S1s are closed with a test or a documented manual check.

## Risks and mitigations

| Risk | Mitigation |
|---|---|
| Route cut breaks bookmarks | 308s in the same PR, one-hop rule, a route-contract e2e. |
| Primitives migrate unevenly | Pilot two surfaces first; lint rules enforce the new imports; old primitives deleted last. |
| Deletions remove needed capability (previews, secrets, shell) | Each deletion names the replacement or states “absent until API”; no capability is removed silently. |
| Permission surface widens during provider/account moves | Move the gate with the route; test as a viewer. |
| Alert/attention work invents an API | Ship the client-union v1 with controls disabled and reasons; no fake queue. |
| Scope creep from Tier 3 | Tier 3 starts only after P3; every item names its contract. |
| No browser in CI for visuals | State/component galleries + Playwright snapshots; manual checklist for the four shell routes. |
