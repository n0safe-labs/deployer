# G-wave — fifty big features toward the finished platform

Wave G follows the merged F-wave (F01–F10) on `rewrite-v3` at `c34e7c23c`.
It finishes the runtime app-platform (app-door contracts, SDK, storage, data,
jobs, events, identity lifecycle, provisioning) and closes the biggest remaining
operator/product gaps (enterprise identity, delivery workflow, audit/compliance,
managed data/secrets/previews/observability, runtime/network/fleet operations).

Ten bundles of five features each = **50 features**. One manager per bundle;
each manager splits work across `explore` and `general` subagents. The primary
integrates shared files, validates, commits and pushes.

## Where the wave runs

Worktree **`/Users/mathis/.local/share/opencode/worktree/gwave`**, branch
`gwave`, cut from `origin/rewrite-v3` at `c34e7c23c` (includes F01–F10).

**Managers/workers never commit or push.** Primary owns commits, pushes, PR.

## Rules

- Migration slots **0268–0317**, five per bundle, strictly increasing. Slot
  `0268` was noted unused in F10; G takes it. Directory timestamps follow
  `20261216000000_0239` + one minute per slot (slot `0268` →
  `20261216002900_0268_*`; slot `0317` → `20261216011800_0317_*`). Create a
  migration only when schema is actually needed; record unused reserved slots in
  the bundle integration doc. Never reuse a shipped slot or modify old migrations.
  `0268–0292` = runtime G01–G05; `0293–0317` = product G06–G10.
- No manager edits shared integration files: global schema/contract/service/BFF
  barrels, `packages/schema/src/ownership/table-ownership.ts`, app module
  registrations, root `package.json`/`bun.lock`/turbo, `infra/**`, dashboard
  shell/nav/routes/settings-areas. Exception: G01 owns the runtime-app/protocol/
  SDK foundation shared files it creates for its own features. Every manager
  writes exact snippets to `docs/feature-wave/Gxx-integration.md`; primary
  applies them and regenerates OpenAPI snapshot, SDK docs, literal allowlist,
  lockfile and CI gates once.
- Real persisted state and typed failures. No fake success, no client-only
  writes, no polling loops. Features missing an external dependency name it and
  refuse with a typed error + manual path. Never fabricate zero/healthy/empty
  success when a source is missing.
- Tenant scoping: derive service/deployment/project/environment/org from the
  authenticated subject/workload principal; never trust caller-supplied IDs.
  Negative cross-tenant tests required for new reads/mutations.
- Every new controller declares exactly one access middleware; preserve authz
  ceilings. Mutating runtime-app procedures use server-side `Idempotency-Key`
  from G01-2, audit and quota/rate limits.
- Resource rules: **do not run `tsc` / `bun x tsc` / root build-type tasks**.
  Use scoped `bun check --no-script` only. Never run `bun lint` more than once
  per workspace; no repeated whole-workspace checks; no `bun install`/turbo/
  builds. Run targeted `bun --bun vitest run <spec>` only for the owned specs.
  Format touched files only; never root-wide formatting.
- Protocol/SDK: G01 establishes the single feature→procedure→scope registry and
  drift gate. Every new runtime-app procedure updates feature/scope mapping,
  node-agent policy, protocol spec/OpenAPI/JSON Schema/vectors/fake-agent, SDK
  namespace and API reference. Unknown procedure denies by default.

## Bundles

### Runtime app-platform (G01–G05, slots 0268–0292)

| Bundle | Manager                                       | Features                                                                                                                                                                                                                                                                                                                                                                                                                                                | Slots     |
| ------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| G01    | Runtime foundation & app context              | Capability/scope/procedure policy control plane + single registry; delegated workload gateway + durable server-side `Idempotency-Key` dedupe; app config snapshot/ETag/watch SSE; app flag evaluate/versioned snapshot/watch; identity context + deployment metadata + discovery wait + trace propagation                                                                                                                                               | 0268–0272 |
| G02    | Observability, metering & health              | Structured log emit + queryable structured fields; persisted log history query + resumable history SSE; app metrics own-series query + scrape descriptor; app usage/quota consumption + door request metering; app health/readiness report + own health history                                                                                                                                                                                         | 0273–0277 |
| G03    | Storage, DB & secrets services                | App storage volumes + workload-bound presigned GET/PUT; bucket credential-ref redemption + short-lived STS lease; managed DB connection helper + rotate credentials; ephemeral DB branches with workload TTL/quota; scoped secret metadata/read/rotate + step-up audit                                                                                                                                                                                  | 0278–0282 |
| G04    | Compute, jobs, schedules, events              | Supervised child workloads + hardened spec/quotas/orphan GC; child logs SSE + port lease allocator + gated exec into self; one-off task in own image + durable app job enqueue/await/cancel; app schedule CRUD/pause/resume/run-now/history; app event publish + lifecycle/child/job/schedule subscription SSE                                                                                                                                          | 0283–0287 |
| G05    | Identity lifecycle, provisioning, SDK release | Multi-node workload credentials + renewal/token-file + operator rotate/revoke/audit/UI; peer workload auth + own access-log query; runtime governance control plane (quotas, audit verify/export/checkpoints/retention, dashboard); provisioning matrix/hardening (Compose/K8s/Nomad, Helm/installer, socket ownership, workload hardening); SDK 1.0 release + Python/Go SDKs + generated protocol/vectors + real-agent conformance + docs/examples/CLI | 0288–0292 |

### Operator/product (G06–G10, slots 0293–0317)

| Bundle | Manager                                        | Features                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Slots     |
| ------ | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| G06    | Enterprise identity & access security          | Tenant-scoped organization role bindings; SAML 2.0 SSO provider support; SCIM 2.0 maturity (compound filters, tenant-scoped group grants, deprovision); SSO production hardening + live provider reload; account recovery + credential/session security (reset flow, 2FA/passkey reauth, admin revoke, invitation verification)                                                                                                                                                                                                                                                            | 0293–0297 |
| G07    | Delivery workflow & declarative product UX     | Git integration consolidation + Bitbucket/Gitea parity; release workflow controls (sole-member approval, policy edits, queue concurrency/retry, build metadata); declarative deploy + environment parity (plan/apply UI, clone parity, versioned group tree, origins); unified search + saved views; template marketplace trust + rollout                                                                                                                                                                                                                                                  | 0298–0302 |
| G08    | Audit, compliance & retention                  | Legal hold governance (org scope + dual-control approvals); auth audit server filters/export/saved views; audit correlation + enrichment (request/trace/correlation links); retention policy unification (requests/Docker/auth/runtime enforce-all); access governance completion (CIDR/richer conditions, reviewer capabilities/reminders, deep snapshots, rank-checked revoke)                                                                                                                                                                                                           | 0303–0307 |
| G09    | Managed data, secrets, previews, observability | Preview protection + policy enforcement (sign-in/token via Traefik middleware, richer triggers, explicit secret inheritance); secrets/rotation completion (PlatformSecret store, scoped webhooks + overlap grace, provider/Redis rotation adapters); managed DB engine parity + branching; managed data protection/DB ops (durable backup dir, PITR history/rollback, HA resize/auto-failover, operation reaper, volume backup schedules); observability/alerting completion (metric history, log search index, trace unconfigured state, alert evaluator onboarding/retries/auto-resolve) | 0308–0312 |
| G10    | Runtime operator workspace, network, fleet ops | Container operator controls (signals, terminal resize, file edit/binary upload, metric history); durable terminal/exec + dev-session history; network/edge parity (tunnel detail, Docker networks, multi-provider DNS, ACME HTTP-01); cloud/fleet lifecycle (server adoption, account validation history, event-stream task history, node attribution, fleet logs); scheduling/runbook automation parity (K8s/Nomad placement, validate/next-run UI, extensible runbook handlers/approval, wildcard matching, delete UI)                                                                   | 0313–0317 |

## Integration order

1. **Batch 1 (active):** G01 runtime foundation; in parallel G06 identity
   security and G07 delivery workflow (disjoint ownership; shared snippets only).
2. **Batch 2:** G08 compliance/retention (after G06 for identity/access files and
   after G07 for saved-view scope), G02 observability/metering/health (after G01
   protocol/SDK foundation), G09 managed data/secrets/previews/observability
   only after G02's runtime-app observability contract and G03 secrets boundaries
   are known — or partition files strictly.
3. **Batch 3:** G03 storage/DB/secrets, G04 compute/jobs/schedules/events, G10
   runtime operator/network/fleet ops (distinct operator vs runtime-app files).
4. **Batch 4:** G05 identity lifecycle/provisioning/SDK release last (needs all
   new procedures/features registered for generated artifacts + conformance).
5. Primary applies shared integration snippets after each batch, regenerates
   OpenAPI/SDK/allowlist/lockfile/gates, runs final scoped validation, commits,
   pushes, opens PR, drives CI green.

## Definition of done

Every feature works end to end against persisted state or refuses with a typed
error naming the missing dependency — never a screen that pretends. Each bundle
ships `docs/feature-wave/Gxx-integration.md` with slots/tables claimed, exact
shared-file snippets, degraded paths, typed refusals, and validation commands
actually run.
