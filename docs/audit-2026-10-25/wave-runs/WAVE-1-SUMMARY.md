# Wave 1 — deployment pipeline and previews

Date: 2026-11-18. 30 workstreams, one report per stream in this directory (`W1-*.md`).

## Gate at the end of the wave

- `turbo run build:types` — 57/57 packages
- All 8 API tiers `bun check --no-script` — clean
- `apps/setup` — clean; `apps/web type-check` — clean
- Tests: runtime 966, fleet 467, project 391, bff 80, identity 336, health 24,
  orchestrator 313, node-agent 399, setup 12, web unit 742, packages (all) green
- Production web build succeeds through `bun run local:build`

## Delivered

| Items | What is now true |
|---|---|
| DEPLOY-103 | A PR event is claimed by a registered trigger source and deploys the PR ref with `environment: preview`; the preview row links to that run. |
| DEPLOY-104 | One naming function for open/close; TTL from `autoCleanupDays`; daily orphan GC. |
| DEPLOY-105/106 | Preview overlay env applied for `preview`; fork PRs refused unless the project opts in, from verified webhook provenance. |
| DEPLOY-107/108 | Preview provisioning is bounded and retried with `provisioning/failed` states; `maxPreviewEnvironments` enforced before any container. |
| DEPLOY-007 | `deployment.trigger` accepts any project environment by id/slug/name; unknown is a typed 404. |
| DEPLOY-008/096 | One policy gates manual/provider deploys on env `isActive`, link `isEnabled`/overrides, auto-deploy/webhook/auto-sync/branch rules. |
| DEPLOY-010/046 | Builder detection is ordered and explainable, recorded before the build; unavailable builders are reported, never faked. |
| DEPLOY-012/094/095 | Trigger registry dispatches one-to-many; PR/push resolve every linked service; push honours the tracked branch. |
| DEPLOY-019/022 | Terminal writes are claim-CAS'd; finished jobs pruned; worker maps bounded. |
| DEPLOY-020/021 | Error classification, bounded retry/backoff and typed build/deploy timeouts. |
| DEPLOY-023/063 | Queue payloads/results store `env:<KEY>` references and mask on read; manifest `secretRefs` mount as container secrets. |
| DEPLOY-028/029 | Private clone with App/PAT credential, no token in URL/argv/log; non-tip sha and PR refs; default-branch detection. |
| DEPLOY-005/037 | Image digest persisted with the release artifact and replayed on rollback; registry creds on pull/service create. |
| DEPLOY-040 | Terminal attempts delete their checkout; retries keep theirs. |
| DEPLOY-048/049 | Build args + BuildKit secrets (never logs); hardened custom commands and generated Dockerfile. |
| DEPLOY-052 | Image GC keeps N + rollback pins, prunes tag and digest, refuses rollback to a pruned image. |
| DEPLOY-054 | Pre/post-deploy commands in isolated one-shot containers with timeout and typed failure semantics. |
| DEPLOY-059/069/070 | Health config reaches Docker/Swarm healthchecks, endpoint ports and the route probe; no unconditional success log. |
| DEPLOY-060/061 | Replicas, CPU/memory limits/reservations and restart policy reach docker and swarm specs; out-of-range typed. |
| DEPLOY-071 | A failed health gate restores the previous sealed deployment, one attempt, timeline recorded. |
| DEPLOY-077/078 | Deleting a live deployment is 409; delete tears down; retention and zombie deadline enforced. |
| DEPLOY-079 | `service.deleted`/`project.deleted` consume through the outbox and tear down idempotently. |
| DEPLOY-081 | Per-service deploy hook tokens: create/rotate/revoke, constant-time verify, rate-limited, dispatched as system. |
| DEPLOY-085 | The workflow emits status/phase/log events for SSE consumers. |
| DEPLOY-088 | Logs tail the newest window, page backwards, show lag/drop/reconnect, server-side download capped. |
| DEPLOY-090/123 | Contract/implementation drift closed (runner enum, 409s); parity suite checks catalogs and declared errors. |
| DEPLOY-097/098/099 | GitHub rules CRUD + glob gating, skip markers/watch paths, commit status + PR comment/preview URL. |
| DEPLOY-034/038 | GitLab private clone real; provider catalog is exactly github/gitlab/upload/custom. |
| DEPLOY-050/055 | Registry-backed build cache; 2 MiB build-log caps, retention and download. |
| DEPLOY-110/111 | Dead deploy UI removed; typed trigger payloads; role-gated deploy/rollback/cancel controls with honest state. |

## Honest partials (carried forward)

- **DEPLOY-020/021**: the per-service lock is in-process only; retry restarts the plan (no phase resume).
- **DEPLOY-023/063**: legacy rows stay plaintext until the reseal sweep; secret-marked values still travel as container `Env` until PROJ-023/CLUSTER-055.
- **DEPLOY-050/055**: compose/buildpack toolchain builds ignore registry cache flags.
- **DEPLOY-090/123**: dead plan/phase/checkpoint procedures are gated on the DEPLOY-026 decision (not deleted silently).
- DEPLOY-104/107 are durable only once the preview queue moves from the in-process semaphore to the outbox.

## Integration fixes made outside the workstreams

- `SortingSchemaOutput` now narrows to declared sort fields; list contracts are typed, not `string`.
- Node container list wire schema reuses the canonical contract input (no drift).
- BFF directory controllers mount under `/bff` so the served surface equals the contract.
- Orchestrator `ORCHESTRATOR_STATE_FILE` renamed to `ORCHESTRATOR_STATE_PATH` (the `_FILE` convention is for Docker secrets; a state path was being read as a secret).
- Orchestrator tests updated to the deliberate "BFF released with services" gate.
- Web build no longer requires Redocly (`openapi:html` is a separate, optional script).
- `effect-core` vitest aliases point at the vendored package; `@deployer/effect-core` resolves in every test.
- Table ownership registry covers the new config-revision/template/managed-database tables; infrastructure tables report `platform`.
