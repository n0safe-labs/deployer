# H-wave — fifty more big features toward the finished platform

Wave H follows the merged G-wave (G01–G10, PR #36) on `rewrite-v3` at
`363c03050`. It finishes the runtime app-platform's operational gaps and closes
the next biggest product/operator/enterprise gaps.

Ten bundles of five features each = **50 features**. One manager per bundle;
each manager splits work across `explore` and `general` subagents. The primary
integrates shared files, validates, commits and pushes.

## Where the wave runs

Worktree **`/Users/mathis/.local/share/opencode/worktree/hwave`**, branch
`hwave`, cut from `origin/rewrite-v3` at `363c03050` (includes F01–F10 and
G01–G10).

**Managers/workers never commit or push.** Primary owns commits, pushes, PR.

## Rules

- Migration slots **0318–0367**, five per bundle, strictly increasing. Slot
  `0318` → `20261216011900_0318_*`; one minute per slot; slot `0367` →
  `20261216020800_0367_*`. Runtime bundles H01–H05 own slots `0318–0342`;
  product bundles H06–H10 own slots `0343–0367`. Create a migration only when
  schema is needed; record unused reserved slots in the bundle integration doc;
  never reuse a shipped slot or edit old migrations.
- Product managers (H06–H10) do **not** edit shared integration files: global
  schema/contract/service/BFF barrels, `packages/schema/src/ownership/table-ownership.ts`,
  app module registrations, root `package.json`/`bun.lock`/turbo, `infra/**`,
  dashboard shell/nav/routes/settings-areas. Write exact snippets in
  `docs/feature-wave/Hxx-integration.md`; primary applies them and regenerates
  BFF OpenAPI snapshot/SDK/docs/literal allowlist/lockfile once.
- Runtime managers (H01–H05) run one at a time and extend the G-wave
  runtime-app/protocol/SDK/node-agent foundation for their own procedures in
  sequence (single registry + regenerated protocol OpenAPI/JSON Schema/vectors/
  fake-agent, SDK contract/client/fake-agent/vectors/API.md, node-agent
  runtime transport/controller, runtime-app module additive wiring). They do
  not edit global schema/contract/service barrels/ownership/root config/infra/
  dashboard shell — write those snippets for primary.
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

## Bundles

### Runtime app-platform (H01–H05, slots 0318–0342)

| Bundle | Manager                                          | Features                                                                                                                                                                                                                                                                                                                                           | Slots     |
| ------ | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| H01    | Runtime identity, access & multi-node control    | Full-scope workload token minting + renewal + introspection; multi-node placement resolver + governance fan-out; token delivery file/env split + unified path defaults; effective policy + quota introspection; app identity/auth hardening (verified actor claim, secret-reveal permission, app-instance token lifecycle, peer key rotate/retire) | 0318–0322 |
| H02    | Runtime execution, provisioning & lifecycle      | Runtime jobs worker loop + lease recovery/expiry; due-schedule tick + K8s/Nomad batch schedule/job executors; real process engine adapter + hardening gates; K8s/Nomad runtime door provisioning + network/egress policy; orphan/TTL GC + port-lease GC + app health auto-probe/report                                                             | 0323–0327 |
| H03    | App self-service data, secrets & storage         | App volume backup/restore/list/drill procedures; secret grant admin + app secret write/bind lifecycle; platform-secret binding resolver + workload step-up proof; DB credential lease/redeem + connection-helper delivery + non-Docker managed DB lifecycle; native K8s/Nomad volume backup/restore + storage free-space stat                      | 0328–0332 |
| H04    | Remote runtime gateway & app edge/network        | Remote HTTPS/SSE runtime gateway + gateway auth/token exchange; app own URLs/hostnames/TLS/route read model; public webhook route + outbound event webhook delivery; CDN purge self-service; dynamic sidecars + public child port allocation/exposure                                                                                              | 0333–0337 |
| H05    | Observability, config durability & event streams | Live workload logs debug/text/fields tail; app metric emit/stream + scrape-config self-service; scheduled metric history/rollups/prune + K8s/Nomad log/metric collectors; app log emit→log-drain delivery + multi-source access-log adapters; durable config/flags watch history + typed conditional headers + batch flag evaluation               | 0338–0342 |

### Operator/product (H06–H10, slots 0343–0367)

| Bundle | Manager                                 | Features                                                                                                                                                                                                                                    | Slots     |
| ------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| H06    | Enterprise identity, access & approvals | Live grant-condition/group-grant/node-selector enforcement; action-bound approval workflow enforcement; API-key CIDR network allowlists; organization-scoped MFA/passkey policy; service accounts for machine identity                      | 0343–0347 |
| H07    | Delivery & configuration control plane  | Git-backed config-repository operator surface; compose stack lifecycle manager; group-setting narrowing (`allow`) enforcement + runtime seed; server-persisted service drafts; feature-flag scheduled changes + approvals/delegation        | 0348–0352 |
| H08    | Data, observability & SRE completion    | Native OTLP trace ingestion + persisted trace store; external database connectors + read-only query console; object-storage object browser + bucket CORS/health/measure-all; heartbeat/dead-man monitors; runtime-log retention enforcement | 0353–0357 |
| H09    | Fleet, DR & edge operations             | Multi-region failover execution + game-day drills; remote-node hardware/telemetry inventory via node agent; Kubernetes/Nomad schedule executors; ACME HTTP-01 challenge solver; external registry tag/manifest mutations                    | 0358–0362 |
| H10    | Enterprise comms, compliance & status   | Audit SIEM streaming/sinks; access-review reminder delivery + reviewer access path; status-page subscriber administration; status-page custom domain + ownership/TLS; generic inbound webhooks + runbook webhook trigger                    | 0363–0367 |

## Integration order

1. **Batch 1:** H01 runtime identity/multi-node (owns runtime foundation chain
   first) + H06 identity/access/approvals + H07 delivery/config.
2. **Batch 2:** H02 runtime execution/provisioning + H08 data/observability/SRE
   (+ H09/H10 product slots as managers free).
3. **Batch 3:** H03 runtime data/secrets/storage + remaining product bundles.
4. **Batch 4:** H04 runtime gateway/edge; H05 runtime observability/config last
   (needs H01–H04 procedures for final generated protocol/SDK coherence).
5. Primary applies shared snippets after each batch, regenerates BFF OpenAPI
   snapshot/SDK/docs/literal allowlist/lockfile, runs quality/test ratchets and
   repository gates, commits, pushes, opens PR, drives CI green.

## Definition of done

Every feature works end to end against persisted state or refuses with a typed
error naming the missing dependency — never a screen that pretends. Each bundle
ships `docs/feature-wave/Hxx-integration.md` with slots/tables claimed, exact
shared-file snippets, degraded paths, typed refusals, and validation commands
actually run.
