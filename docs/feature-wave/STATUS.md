# Wave status — D and E

Recorded at the end of the E-wave, on branch `dwave`. Everything below was
measured on this tree, not inferred.

## Gates

| Gate                                                                                    | Result                                                                                        |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `tsc --noEmit` across 21 workspaces (8 API tiers, 5 apps, 8 packages)                   | **0 errors each**                                                                             |
| `bun check:access-requirements`                                                         | OK — every served procedure declares exactly one middleware; 47 legacy exceptions, none added |
| `bun check:contract-implementations`                                                    | OK — 1,745 procedures across 7 contract packages                                              |
| `bun check:contract-errors`                                                             | OK — 1,750 procedures declare `.errors()`                                                     |
| `bun check:di-graph`, `check:di-imports`, `check:global-modules`, `check:module-claims` | OK                                                                                            |
| `bun check:package-subpath-imports`                                                     | OK — every `@deployer` subpath is exported                                                    |
| `bun check:dashboard-polling`                                                           | PASS — 3 legacy refetch sites, 2 approved timers                                              |
| `bun check:design-tokens`                                                               | PASS — 20 recorded sites, no new                                                              |
| `bun check:abort-signal`                                                                | OK — 180 known sites                                                                          |
| `bun check:a11y-audit`                                                                  | PASS — 6 recorded sites                                                                       |
| `bun check:effect-runtime`                                                              | OK                                                                                            |

Two gates cannot run in this worktree and are CI's to run: `check:quality-ratchet`
and root `build:types` (both drive turbo, and this worktree has `vendor/` copied in
against the standalone lockfile). See `D00-integration-ledger.md`.

## Tests

| Workspace                                |      Tests |
| ---------------------------------------- | ---------: |
| runtime                                  |      3,126 |
| dashboard                                |      2,675 |
| BFF                                      |      1,761 |
| fleet                                    |      1,220 |
| project                                  |      1,065 |
| node-agent                               |        682 |
| identity                                 |        568 |
| orchestrator                             |        464 |
| capabilities                             |        230 |
| UI                                       |        180 |
| schema                                   |        140 |
| setup                                    |        140 |
| CLI                                      |         96 |
| SDK                                      |         55 |
| MCP                                      |         46 |
| contracts (bff/runtime/project/identity) |        182 |
| health                                   |         26 |
| **total**                                | **12,656** |

## Migrations

225 migrations apply in directory order to an empty Postgres 16 → 334 tables.
All 30 D-wave slots (0179–0205) and 13 E-wave slots (0212–0233) are present,
renumbered so directory order equals slot order.

## What shipped

Twenty bundles, sixty features, in two waves. Each one is either real persisted
behaviour or a typed refusal naming the dependency it lacks — never a screen that
pretends.

- **D**: operator actions (node drain preview, replica scale on one guardrail
  evaluator, deployment action centre) · served OpenAPI + generated SDK + reference
  portal · template marketplace v2 · dev sessions · comments/activity/watches ·
  search/saved views/recents · billing self-serve · diagnostics bundles ·
  first-run guidance · en/de + RTL + a11y gates.
- **E**: password/device rotation and passkey-first sign-in · project transfer,
  archive, copy-link invitations · environment pause/clone/diff/override matrix ·
  deployment stages, compare, redeploy · maintenance windows, operator brief, queue
  ownership · role provenance, unattributed access, role-scoped review · secret
  references, config drift/restore, `.env` import · node labels, inventory,
  capacity forecast · server-paged lists, grouped insights + CSV, chart markers ·
  image-update proof, email delivery, public health surface.

## Deliberate limits, recorded per bundle

Every `Dxx-integration.md` / `Exx-integration.md` carries its own list. The
recurring shapes:

- a runner that cannot prove exec and per-session isolation refuses
  `dev_sessions_unsupported` instead of starting a session object that does not exist;
- a registry that answers 401/404/timeout yields `unknown`, never "up to date";
- a remote node's kernel, engine version, CPU model and disk stay `unknown` with the
  reason, because only that node's host can measure them;
- a secret value exists only in the runtime's dispatch map, and a spec asserts no
  read path returns it;
- a maintenance window suppresses fault-shaped notifications only, and records every
  dispatch decision including the ones it allowed;
- the invitation preview is the one anonymous project route, and the spec names it.

## Not done here

- **Merge into `rewrite-v3`.** The main checkout holds ~1,750 uncommitted files of
  the parallel dashboard/fleet refactor and its CI is red on that state. Merging
  would collide with work this wave does not own.
- **Live end-to-end runs** (Docker, testcontainers, browsers). Unit and contract
  evidence only, except where a spec drives a real in-process server.
