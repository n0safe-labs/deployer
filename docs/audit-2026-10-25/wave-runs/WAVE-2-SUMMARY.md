# Wave 2 — projects, services, environments and previews (backend half)

Date: 2026-11-18. 30 workstreams; the UI half belongs to the `ui-wave-2` branch, so every
agent here was scoped to API/contracts/DB/resolver/tests and told not to touch `apps/web`.

## Gate

- `turbo run build:types` — 57/57 from scratch
- All 11 workspace type gates clean (8 tiers + shared + web + doc)
- Tests: runtime 1,040 · project 522 · fleet 475 · bff 80 · shared 1,272 ·
  contracts/packages green · web unit 742
- Format check clean; quality ratchet 4 known-red tasks, no new failures

## Delivered (server)

| Items | What is true |
|---|---|
| PROJ-020/021 | Per-key secret audit (`{at, by}`, no values) on the service DTO; DTO/outbox leak spec; operator reseal remains the only open step. |
| PROJ-022/023 | Project `webhookSecret`/`basicAuthPassword` sealed at the single write seam with a reseal sweep; fake Vault/cloud `authSecretRef` values refused. |
| PROJ-025 | `build|runtime|both` variable scopes; build-only values reach build args/BuildKit secrets, never containers. |
| PROJ-026 | Encrypted variable groups with attach/detach, deletion safety and resolver precedence. |
| PROJ-027 | `${{project.KEY}}` refs, cycles/missing errors, dependency refs; deploy-side consumption noted. |
| PROJ-028 | Secret-preserving `.env` merge semantics for import/export round-trips. |
| PROJ-029 | Config revisions with redacted snapshots, diff and append-only restore. |
| PROJ-030 | Canonical config/env hash and per-environment `redeployStatus` endpoint. |
| PROJ-034 | Preview-scoped/preview-only variables, masked secrets, fork-only selection. |
| PROJ-040 | Every saved config key has a parity verdict; consumerless fields refused on write. |
| PROJ-041 | One kind SSOT + total executor registry; unavailable runners/providers refused. |
| PROJ-042/043 | Replicas, restart policy and reservations persisted, clamped and mapped to runners. |
| PROJ-044 | Typed volume schema/resolver, stable names, preview isolation, teardown impact. |
| PROJ-045 | Per-runner editable builder-config catalogue + draft seeder. |
| PROJ-046 | Watch paths validated and gating pushes (`watch_paths_unmatched`); release commands bounded. |
| PROJ-047 | Richer health probes through DB, resolver and Docker/Swarm builders. |
| PROJ-048 | Processes/port mappings typed, persisted (migration) and carried into runtime config. |
| PROJ-049/050 | Unique service/env name and env slug constraints; 409 for pre-checks and races. |
| PROJ-061 | Strict write-side environment/link validation; reads remain legacy-tolerant. |
| PROJ-065 | Strict typed environment patches with explicit `type` derivation. |
| PROJ-070 | Preview dependency plans execute: shared/staging hops are terminal, reused URLs resolve. |
| PROJ-071 | One preview policy resolver (30d/10, clamps) enforced by fleet and reported by project. |
| PROJ-072 | Environment triggers typed/validated; branch mapping on push and PR environment selection. |
| PROJ-073 | Preview server seam verified; one missing fork-toggle spec added. |
| PROJ-080 | Enforcement registry for all 34 project settings with a compile/test guard. |
| PROJ-082 | Service-count quota, project CPU/memory defaults and over-limit refusals. |
| PROJ-085 | Slack webhook URL masked/write-only on read; test-send + UI left to the UI branch. |
| PROJ-089 | `awaiting_approval` park-before-rollout, approve/reject/list, role checks, expiry, events. |

## Integration fixes

- Restored the tree after a parallel session stashed/reset it and started a 243-conflict merge;
  the Wave 2 stash is preserved as tag `w2-stash-backup`.
- Merged the branch-pinned push rule (`branchPinnedByTrigger`) into the trigger policy.
- BFF: generated deploy-hook controllers split into status/create/revoke; `detach` stays a wire
  enum and is converted in the controller; regenerated delegations (424 procedures).
- Table ownership: `deployment_approvals` (runtime); `projects`/`service_dependencies` declared
  as fleet-readable for preview topology.
- Project/runtime spec repairs: authz counts, preview policy fixtures, group source bookkeeping,
  provider-config defaults, plan-verdict parity, approval job hold.
- Contract: `RUNTIME_RUNNER_KINDS` re-exported; environment update spec validates params+body.

## UI hand-off (owned by `ui-wave-2`)

Secrets last-changed display, preview-value editor, build tab, replicas/scale control, volume
card, process/port editor, watch-path input, richer health fields, preview list page, approval
banner/inbox, notification test-send, honest-setting badges, quota prompts.
