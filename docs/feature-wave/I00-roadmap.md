# I-wave — fifty next big features toward the finished platform

Wave I follows the merged H-wave (H01–H10, PR #44) on `rewrite-v3` at
`7e403e6b8`. It closes the remaining production-operability gaps in the
runtime app-platform, finishes the operator surfaces left API-only by H08/H09,
and lands the next platform-resilience and developer-experience capabilities.

Ten bundles of five features each = **50 features**. One manager per bundle;
each manager splits work across `explore` and `general` subagents. The primary
integrates shared files, validates, commits and pushes.

## Where the wave runs

Worktree **`/Users/mathis/.local/share/opencode/worktree/iwave`**, branch
`iwave`, cut from `origin/rewrite-v3` at `7e403e6b8` (includes F/G/H waves).

**Managers/workers never commit or push.** Primary owns commits, pushes, PR.

## Rules

- Migration slots **0368–0417**, five per bundle, strictly increasing. Slot
  `0368` → `20261216020900_0368_*`; one minute per slot; slot `0417` →
  `20261216025800_0417_*`. Create a migration only when schema is needed;
  record unused reserved slots in the bundle integration doc; never reuse a
  shipped slot or edit old migrations.
- Managers do **not** edit shared integration files: global schema/contract/
  service/BFF barrels, `packages/schema/src/ownership/table-ownership.ts`,
  app module registrations, root `package.json`/`bun.lock`/turbo, `infra/**`,
  dashboard shell/nav/routes/settings-areas. Write exact snippets in
  `docs/feature-wave/Ixx-integration.md`; primary applies them and regenerates
  BFF OpenAPI snapshot/SDK/docs/literal allowlist/protocol artifacts once.
- Real persisted state and typed failures. No fake success, no client-only
  writes, no polling loops. Missing external dependency names it and refuses
  with a typed error + manual path. Never fabricate zero/healthy/empty/clean
  when a source is missing.
- Tenant scoping from authenticated subject/workload principal; never trust
  caller-supplied IDs. Negative cross-tenant tests required for new reads/mutations.
- Every new controller declares exactly one access middleware. New runtime-app
  procedures use server-side idempotency, audit, quota/rate limits, feature/scope
  gates, protocol drift/conformance/coverage checks.
- Resource rules: **do not run `tsc` / `bun x tsc` / root build/type tasks**.
  Scoped `bun check --no-script` only. Never run `bun lint` more than once per
  workspace; no repeated whole-workspace checks; no `bun install`/turbo/builds.
  Targeted `bun --bun vitest run <spec>` only for owned specs. Format touched
  files only with `bun fmt <files>` (CI uses Bun's formatter, not root Prettier).
  Never root-wide format.
- Do not duplicate work already owned by the parallel `feat/group-workspace`
  branch (extensions marketplace, process logs, flag variants/segments/change
  requests, group activity feed, dashboard i18n literal extraction).

## Bundles

### Runtime platform (I01–I03, slots 0368–0382)

| Bundle | Manager                                          | Features                                                                                                                                                                                                                                                                                                                                                   | Slots     |
| ------ | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| I01    | Runtime app-door, workloads & networking          | K8s/Nomad runtime-door provisioning wired into deployment/reconcile/delete + default runtime transport enablement; supervised child workload gates (real cosign enforce, default-deny egress readback, process create/exec approvals); runtime-app hostname routing + public child/sidecar port exposure via ingress/Traefik; runtime-app sidecar secret env resolution through platform-secret bindings; node-agent admin job executor + remote node-targeted runtime-app jobs | 0368–0372 |
| I02    | Runtime data, secrets, capacity & retention       | Non-Docker managed database lifecycle operator surface/wiring; database connection delivery writer invoked from delivery route/workflow; secret-write step-up enforcement + expired platform-binding reaper/resolver filtering; fleet allocation/capacity admission guard in deployment resolution; scheduled OTLP trace retention prune worker with lease/metrics | 0373–0377 |
| I03    | Runtime edge, DR, notifications & backups         | Status-page custom-domain routing/TLS lane + ACME HTTP-01 solver binding; mesh-gateway edge provider (BYO VPS front door); heartbeat monitor notification delivery with ledger/retry; managed backup destinations CRUD + encrypted creds + adapters + schedule binding + test; live multi-region failover traffic switch/relinquish adapter with preflight/rollback | 0378–0382 |

### Product, enterprise & operator (I04–I10, slots 0383–0417)

| Bundle | Manager                                          | Features                                                                                                                                                                                                                                                                                                                                                   | Slots     |
| ------ | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| I04    | Enterprise trust, governance & approvals         | Guardrail policy platform (authz_policies CRUD/validation, request-path evaluator, shadow/enforce, decision log, signed bundle/explain); JIT access elevation/break-glass expiring grants; action-bound approvals for runtime-app high-risk mutations + MCP writes; org-scoped audit/SIEM attribution (schema, producers, read/filter, SIEM filter/backfill); node-side exec session recording/replay/redaction/kill-switch tied to JIT grants | 0383–0387 |
| I05    | Release safety, SRE & recovery                    | SLO burn-rate auto-rollback policy/evaluator/executor; verify-before-flip smoke gate + traffic shadowing; actual-state drift collector + auto-reconcile policy/scheduler; platform/global Postgres PITR restore planner/dry-run/scratch verification/cutover/audit; project-wide time machine snapshot/diff/restore | 0388–0392 |
| I06    | Delivery, setup, upgrade & game days              | Setup v2 signed join codes + cluster spec revisions + join preview; pull-by-agent canary self-upgrade with signed release target + SLO soak + pre-authorized rollback; migration compatibility/N-1 version-skew + expand/contract gates + schema-version writers/refusals; safe-fault Game Day drills (reversible fault catalogue, preconditions, timeline, RTO report); service-draft deploy gate + queue/schedule/scale guards | 0393–0397 |
| I07    | Platform scalability, isolation & resilience      | Replica-safe stateful tier (shared SSE/event fan-out, leader/fencing for singleton duties, replica-safe caches, >1 replica); Docker-socket least-privilege split / engine capability broker; mesh-replicated DR + recovery kit (signed snapshot manifests, peer shard transfer/repair, Shamir recovery kit/fresh-node restore); partition-tolerant island mode + last-good ingress config cache/status/refusals; isolated build sandbox pool (`builder` member kind + rootless BuildKit capability/attestation dispatch) | 0398–0402 |
| I08    | Operator surfaces A — H08/H09 API-only features   | External DB connectors + read-only query console UI; heartbeat monitors UI; persisted OTLP trace explorer UI; Kubernetes/Nomad schedule executor UI; registry tag/manifest mutations + tag policy UI                                                                                                                                                          | 0403–0407 |
| I09    | Operator surfaces B — reliability, streaming, scale | Multi-region failover execution + game-day drills UI; ACME HTTP-01 order management UI; cross-service log explorer live tail; offline action outbox / in-flight mutation ledger; scale/perf pass: server-paged lists + table virtualization                                                                                                                                 | 0408–0412 |
| I10    | DX, docs & accessibility                         | Command palette actions (permission-checked, confirm/parameter prompts, recent commands); docs portal truth refresh + in-console contextual help; accessibility automation (axe-core Playwright checks, fix autofocus backlog, promote rules); docs governance (generated source-linked catalogue + docs-same-change CI gate + archive superseded docs); mount remaining operator panels (runtime-log retention + node telemetry snapshot + compact on-call route) | 0413–0417 |

## Integration order

1. **Batch 1:** I01 (runtime app-door foundation) + I04 (enterprise trust) + I08 (operator surfaces A).
2. **Batch 2:** I02 (runtime data/secrets/capacity) + I05 (release safety/SRE/recovery) + I09 (operator surfaces B).
3. **Batch 3:** I03 (runtime edge/DR/notifications) + I06 (delivery/setup/upgrade/game days) + I10 (DX/docs/a11y).
4. **Batch 4:** I07 (platform scalability/isolation/resilience) after the above shared wiring settles.
5. Primary applies shared snippets after each batch, regenerates BFF OpenAPI snapshot/SDK/docs/literal allowlist/protocol artifacts, runs quality/test ratchets and repository gates, commits, pushes, opens PR, drives CI green, merges when green.

## Definition of done

Every feature works end to end against persisted state or refuses with a typed
error naming the missing dependency — never a screen that pretends. Each bundle
ships `docs/feature-wave/Ixx-integration.md` with slots/tables claimed, exact
shared-file snippets, degraded paths, typed refusals, and validation commands
actually run.
