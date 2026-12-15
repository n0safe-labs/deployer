# E-wave — the next 30 big features

Wave E follows the D-wave (D01–D10). Where D closed the operator-facing gaps in
the ranked top-15, E takes the next tier: the capabilities that still stand
between "the platform works" and "an operator trusts it with production".

Ten bundles of three features each. One manager per bundle, up to three workers,
disjoint paths. The primary wires every shared file and commits.

## Where the wave runs

Worktree **`/Users/mathis/.local/share/opencode/worktree/dwave`**, branch
`dwave`. The parallel dashboard/fleet refactor still occupies the main checkout;
merge order stays the primary's call once that refactor lands.

**Never commit or push from a worker or a manager.** The primary cherry-picks.

## Grounding

- `docs/audit-2026-10-25/NEW-FEATURES.md` — Tier 1 and Tier 2 tables, plus the
  Tier 3 capabilities whose primitives now exist (D shipped forms, tables,
  status marks, actions, the inbox, saved views, activity).
- `docs/implementation-plan-200.md` — definition of done.
- `docs/PLATFORM_SOURCE_OF_TRUTH_TODOS.md` — API and Web tracks that must both
  land before a statement is complete.
- `docs/feature-wave/D00-roadmap.md` — the D rules, unchanged and still binding.

## Rules (same as D, with the new slots)

- Migration slots **0209–0238**, three per bundle, strictly increasing. No other
  slot is touched. The primary renumbers every E migration into one monotonic
  sequence (slot order == directory-name order) before the final migration pass.
- No manager edits shared files: schema/contract barrels,
  `packages/schema/src/ownership/table-ownership.ts`, app modules, root
  package/bun.lock/turbo, `infra/**`, dashboard shell/nav/routes. Write exact
  snippets in `docs/feature-wave/Exx-integration.md`.
- Real persisted state and typed failures. No fake success, no client-only
  writes, no polling loops (the dashboard polling ratchet is enforced).
- Every new controller declares exactly one access middleware; the
  `check:access-requirements` ledger may only shrink.
- Every feature that cannot work without an external dependency names the
  dependency and refuses with a typed error, and documents the manual path.
- Gates: one workspace at a time, `bun check --no-script <owned paths>` plus
  targeted vitest; `bun fmt` the touched files. Heavy gates are the primary's.

## Bundles

| Bundle | Features                                                                                                                                                                | Slots     |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| E01    | Identity security: password change and session/device revoke; passkey-first sign-in with remembered-device lifetime; one auth error table with a recovery path          | 0209–0211 |
| E02    | Project lifecycle: transfer ownership; archive/restore with default exclusion; copy-link invitations that replace the false "sent"                                      | 0212–0214 |
| E03    | Environment control: pause/resume; clone with include flags and divergence diff; per-environment override matrix                                                        | 0215–0217 |
| E04    | Deployment depth: node-step timeline and compare; deploy to a chosen environment; redeploy from source with its commit                                                  | 0218–0220 |
| E05    | Operator attention: maintenance windows; brief of deltas since last visit; attention queue ownership with age and snooze                                                | 0221–0223 |
| E06    | Access governance: role templates with capability diff; effective-access preview; access-review lens with holder counts                                                 | 0224–0226 |
| E07    | Config integrity: secret references in environment variables; config diff against what is running with history and rollback; `.env` import with dry-run and bulk delete | 0227–0229 |
| E08    | Node operations: editable labels; hardware inventory from the engine; capacity forecast from real reservations                                                          | 0230–0232 |
| E09    | Data surfaces: server-filtered, paged lists everywhere; analytics group-by, compare window and export; deploy/rollback markers on charts                                | 0233–0235 |
| E10    | Delivery and reach: image-update detection with remove/prune preview; delivery console for the real push channels; public health surface limited to status and version  | 0236–0238 |

## Coordination with D01

D01 is still in flight when E starts. It owns the node lifecycle surface
(`node_lifecycle` contracts, `node-lifecycle.service.ts`,
`node-lifecycle-dialog.tsx`, `node-drain-state.ts`, `deployment-scale*`).
**E08 must not touch those paths** — labels, inventory and capacity are separate
surfaces on the same node detail page, and the snippet for that page's mount goes
in its integration doc for the primary.

## Definition of done for a bundle

A bundle is done when every feature either works end to end against real stored
state, or refuses with a typed error naming the dependency it lacks — never a
screen that pretends. Its integration doc holds the exact shared-file snippets,
the tables and slots it claimed, the degraded paths it accepts, and the commands
its manager actually ran.
