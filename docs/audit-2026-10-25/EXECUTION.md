# EXECUTION — 3 waves × 30 agents

Implementation of `wave-3/REWORK.md` + `wave-4/AUDIT.md`. Read your row, then the
spec parts it cites. Do not read all 90.

## Hard rules for every agent

1. **Edit only the paths in your row.** Need a shared change? Write it in your
   report; do not make it. One file, one owner per wave.
2. **Never edit `vendor/`** — it is gitignored and regenerated. UI tokens are
   overridden by `apps/web/src/app/theme.css` (wave 1, agent 01).
3. **Do not run `bun install`, `next build`, or full-repo checks.** Verify with
   `cd apps/web && bun run type-check` (or the workspace you touched) at most.
   Do not commit; the orchestrator gates and commits per wave.
4. **Services are classes with `static readonly live`.** Never `make*`, `serviceOver`,
   `Ports`, `implOverPorts`. Method-level `yield*`.
5. **Delete with the replacement, in the same change.** `wave-3/DELETE.md` is the
   list; a surface stays until its replacement renders.
6. **No fake success.** No toast without a mutation, no state without an exit, no
   control whose capability you cannot resolve.
7. **Type-safe.** No `any`, no `as unknown as`, no `@ts-expect-error` to silence.
   If a contract is missing, declare what you need in your report instead of casting.
8. Report: files changed, what is verified, what is blocked and on which contract.

## Wave 1 — foundation (30)

Additive primitives, helpers and API truths. Pages are NOT rewritten here except
where a row says so. Wave 2 owns routes.

| # | Agent | Owns (paths) | Work |
|---|---|---|---|
| 01 | Theme & contrast | `apps/web/src/app/theme.css` (new), the one import line in `app/layout.tsx`, `scripts/check-contrast.ts` | AUDIT §4.7, §37: neutral chroma, de-hued env chips, chart ramp, dark border ≥3:1, `--control-border` adoption, `--console-*` + terminal tokens, accent-as-text rule. No vendor edits. |
| 02 | Format | `apps/web/src/lib/format/**` (new), `apps/web/src/app/dashboard/docker/_utils/format.ts` | AUDIT P0-9: byte bug (`100 MiB`→`1 MiB`), one byte/number/duration/percent helper, `—` for null, tabular formatting. Tests with non-power-of-two values. |
| 03 | Time | `apps/web/src/lib/format/time.ts` (new), `components/dashboard/relative-time.tsx` | AUDIT §4.3/§24, P1-12: one contract (relative row, absolute tooltip, duration), future-aware, timezone explicit, delete 3 dead helpers. |
| 04 | Status | `apps/web/src/components/dashboard/status/**` (new) | AUDIT §4.2/§31, P1-6: one map for all 32 enums → 4 run words + tones, no fallthrough to `Unknown`, `Status({model,value,form,size})`. |
| 05 | Page frame | `components/dashboard/PageHeader.tsx`, `PageFrame.tsx` (new), `Skeletons.tsx` | AUDIT §4.1/§4.5: four templates with width slots, header anatomy, one `h1`, no skeleton header bones, no `role="status"` on the frame. |
| 06 | Table shell | `components/data-table/**` | AUDIT §4.2: caption, `aria-sort`, focusable scrollport, `stickyHeader`, density, priority ≤7 columns, `meta.total` pager, mobile family prop. Do not migrate pages. |
| 07 | Form primitives | `components/forms/**` | AUDIT §4.3: `FormField` (htmlFor, hint, required text, aria-invalid/describedby, inline error), `FormSaveBar`, `useDirtyGuard` wired to in-app nav. |
| 08 | Dialog primitives | `components/ui/decision-dialog.tsx`, `form-sheet.tsx` (new), `confirm-destructive.tsx` | AUDIT §4.4: three levels, Cancel-first focus, pending blocks close, dirty guard; typed confirm by name. |
| 09 | State primitives | `components/dashboard/EmptyState.tsx`, `PageStates.tsx`, `PageAnnouncer.tsx` (new) | AUDIT §4.5: one sentence + scope + action or docs link; four state owners; one live region; `contentShape` literal. |
| 10 | Rail & sections | `components/dashboard/navigation.ts`, `sections.ts` (new), `DashboardSidebar.tsx`, `SidebarProjectTree.tsx`, `DashboardSidebarSkeleton.tsx` | AUDIT §2.1: 14 rows in 4 groups + 2 home rows, group landing links, no rail search, no tree filter, no hydration label swap. |
| 11 | Palette & keys | `components/dashboard/command-palette.tsx`, `SearchTrigger.tsx`, `keyboard-shortcuts.tsx` | AUDIT §4.9: verbs under `>`, one search, no 100-row loads, chord HUD, no duplicate shortcut tables. |
| 12 | Log console | `components/console/**` (new) | AUDIT §4.11: one console, one line DTO, level stripe + word, search highlight, bounded buffer, scoped copy, URL state props. |
| 13 | Timeline & charts | `components/dashboard/timeline.tsx`, `chart-frame.tsx` (new) | AUDIT §4.7: one timeline, four chart kinds, zeroed Y, dotted null, sentence + table alternative. |
| 14 | URL state | `apps/web/src/lib/query/**` (new), `components/dashboard/filters/**` (new) | AUDIT §4.2/§22: one grammar, `useListQuery`, `?view=` registry, chips, server-mode flag. |
| 15 | Capabilities | `packages/auth/src/authz/**`, `apps/web/src/domains/identity/permissions.ts`, contracts role read | AUDIT P1-21: custom roles resolve real capability set (catalogue join), delete name gates (`useIsPlatformAdmin`, `usePlatformRole`, `useCanManageNetwork`). |
| 16 | Authz mode | `packages/nest/effect/src/access/decision.ts`, `infra/docker/compose/**` authz env, `apps/api/**/access-policy.ts` | AUDIT P0-6: enforce by default, `off` dev-only and loud; no silent `via:'off'`. |
| 17 | Ownership safety | api `project` + `identity/user` services, web remove/transfer dialogs | AUDIT P0-1, P1-10, P1-11: preflight owned projects, real `countOwners`, transfer keeps the new owner row, consequence text. |
| 18 | Config merge | api service config read/write, `apps/web/src/app/dashboard/projects/[projectId]/services/[serviceId]/configuration/**` (provider/general views only) | AUDIT P0-2, P0-3: merge against fetched config (no key rebuild), retention three-state, no `?? false` write-back. |
| 19 | Invites & keys | api invite/api-key modules, contracts, `settings/account` API key card | AUDIT P0-4, P0-5: hash at rest, return token once, wire `invitationRevokeContract`, API-key scopes + expiry + non-session auth. |
| 20 | Project counts | api project list/overview, web project delete dialog + team card | AUDIT P0-7, P1-17: server `_count` + `latestDeployment`, pending invite state truthful. |
| 21 | Export scoping | web export helpers, env export | AUDIT P0-8: export the visible set only, never unmask, filename carries filters. |
| 22 | Deploy safety | `apps/web/src/app/dashboard/projects/**/services/_components/**`, `domains/deployment/**`, `CreateService.flow.ts` | AUDIT P1-1..P1-3: Enter never deploys, confirm names target/source/previous success, flow returns a real id. |
| 23 | Lane truth | `apps/web/src/app/dashboard/network/**`, `_utils/network-copy.tsx` | AUDIT P1-4/5: one lane state derivation, paused ≠ on, delete the 13 dead chooser strings, tri-state. |
| 24 | Analytics truth | api analytics controller/service, web analytics client | AUDIT P1-7, P1-16, §13: pass `compare`/`groupBy`, marker ticks per outcome + aligned axis, health from real state with `lastCheck`, delete orphan panel. |
| 25 | Notifications | api notifications/attention, events, web bell+toast helpers | AUDIT P1-9/§33: approvals notifiable + outbox, `deployment.recovered` emitted, node silence produced, `node.down/up` toggleable, toast ids + dismiss. |
| 26 | Route sweep | `middlewares/WithLegacyRedirects.ts`, delete the 11 paths + 22 files, fix 37 in-app links | AUDIT §5: one-hop 308s, no shadowed `/admin/**`, no orphans, declared params read or removed. |
| 27 | DB indexes | `packages/database/**` migration | AUDIT §4.10: `deployments(created_at)`, `(service_id, created_at)`, `(project_id, created_at)`, `(status, created_at)`, log index. |
| 28 | Contracts paging | `packages/contracts/**` list modules | `q`, `page`, `meta.total`, date range, `sort` on the five big lists; regenerate types. |
| 29 | Incident + probe | api `bff/incident` (new), `deployment.probeHealth`, contracts | AUDIT §35/§36: incident read model over existing tables, verified recovery, SSRF-safe probe. |
| 30 | Environment truth | api environment module + contracts | `environment_variables` API, `requireApproval` column + runtime read, rules read path or delete the card, `securitySettings` table fix. |

## Wave 2 — routes (30)

One owner per route tree. Every agent reads `wave-4/NN-*.md` for its route and
`AUDIT.md` §4. Screens are rebuilt, not patched.

| # | Route | Spec |
|---|---|---|
| 01 | Command center | 02 |
| 02 | Operations inbox | 03 |
| 03 | Audit + delivery | 03, 27 |
| 04 | Incidents | 35, 29 |
| 05 | Nodes fleet + membership + capacity tabs | 04, 13, 14, 37 |
| 06 | Node detail (3 tabs) | 04 |
| 07 | Network register | 05, 15 |
| 08 | DNS + providers | 05, 16 |
| 09 | Projects list | 06, 21 |
| 10 | Project detail + overview | 06 |
| 11 | Project settings (+ domains, access) | 06, 16, 38 |
| 12 | Environments ledger + editor | 07, 22 |
| 13 | Services list | 08 |
| 14 | Service workspace (masthead + 3 tabs) | 08, 23 |
| 15 | Config: runtime | 09, 24 |
| 16 | Config: build + variables + network | 09, 24 |
| 17 | Deployments ledger | 10, 25 |
| 18 | Run detail route | 10, 25, 36 |
| 19 | Docker engine landing | 11, 17 |
| 20 | Containers + container route | 11, 18 |
| 21 | Images + image route | 12, 19 |
| 22 | Storage | 12, 19 |
| 23 | Logs | 12, 20 |
| 24 | Activity | 12, 20 |
| 25 | Analytics | 13, 26 |
| 26 | Settings account/security/sessions | 14, 28 |
| 27 | Access: people, person, roles | 15, 29, 38 |
| 28 | Auth routes | 16, 31 |
| 29 | Public + setup + 404 | 16, 30, 32, 33 |
| 30 | Phone/PWA shell + manifest | 39, 10, 40 |

## Wave 3 — sweeps and features (30)

| # | Agent | Work |
|---|---|---|
| 01 | Dialogs sweep | convert 25 form-modals to `FormSheet`, 9 to routes, delete 4 |
| 02 | Forms sweep | `htmlFor`, required text, inline validation, Enter semantics across 128 forms |
| 03 | Destructive sweep | all 56 acts on the three-tier policy, typed names where required |
| 04 | Mutation feedback | 24 missing invalidations, optimistic + rollback, pending/settle, 2 s dedupe |
| 05 | Empty states | 26 inert empties, first-run variants, `installStage` |
| 06 | Loading | `placeholderData`, `contentShape`, 180 ms, refetch dims, delete `PageSkeleton` |
| 07 | Errors | frame survives, one alert, preserved retry, stale-table marker, 409/429 |
| 08 | Tables | migrate all 45 to the shell, sort/caption/scrollport, mobile families |
| 09 | Filters | move 14 `useState`/2 localStorage surfaces to the URL grammar |
| 10 | Time | apply the time contract everywhere, kill `just now` on future dates |
| 11 | Numbers | apply format helpers, fix 39 StatStrip figures, units everywhere |
| 12 | Naming | apply the glossary: 5 names for the landing page → 1, admission → 1, etc. |
| 13 | Icons | 16/20 ramp, `aria-hidden`, names where sole label, brand mark |
| 14 | Keyboard | list cursor on 6 families, route focus, chord HUD, `?` per page |
| 15 | Palette verbs | `ActionDef`, verbs, recents/pins, server search |
| 16 | Focus mode + panes | `⌘.`, `?pane=`, `?compare=`, copy view |
| 17 | Virtualization + bulk | inventories virtualized, `?sel=` + select-all-matching |
| 18 | Saved views | `?view=` registry, 5 pinned, shareable |
| 19 | Incidents UI | correlated timeline, notes, postmortem export |
| 20 | Capacity UI | allocation editor, admission sheet, drain wizard, placement |
| 21 | Node metrics | `cluster_node_metrics` writer + history read + sparkline |
| 22 | DNS workbench | record editor, rotation, adopt, bulk |
| 23 | Images ops | pull progress, update detection, prune preview, registry creds |
| 24 | Container ops | live stats, exec history, files diff, bulk by predicate |
| 25 | Secret UX | copy-once dialog, reveal + step-up, deadline register, log scan |
| 26 | Delivery | ledger read, persistent test, six event toggles, push |
| 27 | Contrast & a11y | axe clean on 6 core surfaces, focus ring, contrast pairs, HC theme |
| 28 | Phone | `RequiresDesktop` refusals, card projections, 44 px, sheets |
| 29 | Performance | shell reads ≤50 rows, `/` ≤2 blocking, heavy imports route-local |
| 30 | Docs + verify | AGENTS/docs for new concepts, then full `lint`/`type-check`/`test`/`build` |

## Gates

After each wave: `bun x turbo run type-check lint --filter=@deployer/web --filter=@deployer/api`
(plus `build:types` for touched packages), fix what the gate reports, commit.

Wave 2 may not start until wave 1 primitives exist. Wave 3 may not start until
wave 2 routes use them — otherwise the sweeps rewrite what the routes already did.
