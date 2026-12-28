# Standardization: clients, data boundaries and builds

> **Status:** canonical, **normative** for `apps/api/**`, `packages/**`, `tooling/**` and the
> language SDKs under `sdks/`.
> **Answers:** how a client is created from the BFF or an API tier, who may touch a database,
> how every workspace builds, and which guards verify each rule.
> **Companions:** [04 — Services & BFF](./04-services-and-bff.md),
> [05 — Service anatomy](./05-service-anatomy.md),
> [database-per-service](./database-per-service.md), [auth-authority](./auth-authority.md).

## 1. One service-client stack

`@deployer/service-client` is the only transport/client implementation:

- `ServiceClientRegistry` caches one bound client per `(service, contract)` and owns the
  transport (direct OpenAPI link or mesh link), retries, deadlines and per-request headers.
- `BaseClient<typeof contract>` is the typed client class for a service; its flattened leaves
  are Effect procedures.
- `bindEffect(service, contract)` is the canonical cached client.
- `bindEffectWithHeaders(service, contract, headers)` is the fresh, per-call client for
  credentials that belong to one request/claim (system actor, forwarded caller credentials).
  Headers merge over `ServiceClientOptions.headers` and are read per call.
- `bind(service, contract)` is a deprecated Promise boundary only; do not add callers.

`@deployer/shared/server` provides the one app-facing wiring:

```ts
// apps/api/shared/src/server/service-client/service-client.ts
export class ServiceClientRegistry extends PackageRegistry {
    systemActorEffectFor(name, contract, token) {
        return this.bindEffectWithHeaders(name, contract, () => ({
            [SYSTEM_ACTOR_HEADER]: token,
        }))
    }
}

export class ServiceClients extends Context.Service<
    ServiceClients,
    ServiceClientRegistry
>()('service-client/ServiceClients') {}
```

`ServiceClientModule.forRoot(options?)` provides both the injectable `ServiceClientRegistry` and
the Effect tag `ServiceClients` globally. It defaults to the tier transport (`apiServiceUrl`,
optional mesh relay, stream link plugin); the BFF passes `bffServiceClientOptions` (caller claim
headers from ALS, `serviceOrigin`, observable plugin, mesh link). There is one class, one tag,
one module, no local `*.clients.port` copy and no app-owned registry subclass.

`ServiceClientRegistry<ServiceName>` is generic over the service-name union (`ApiServiceName` for
the platform registry). Origins, headers and links receive that union and `BaseClient<Contract,
ServiceName>` binds one literal service, so wrong service/contract pairings are compile errors
without casts — the fluent type flows from the contract, not an assertion.

### How to create a client

| Where                        | Pattern                                                                                                                                                                                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BFF procedure/Effect service | `const clients = yield* ServiceClients` then `yield* clients.bindEffect('project', projectContract).list(...)`, or inject a `BaseClient` for the service when the module uses it repeatedly                |
| BFF per-call identity        | `clients.systemActorEffectFor('identity', identityInternalContract, token)` for a freshly minted system-actor claim; `clients.bindEffectWithHeaders(service, contract, headers)` for forwarded credentials |
| API tier Effect service      | `const clients = yield* ServiceClients` then `clients.bindEffect(...)` / `clients.systemActorEffectFor(...)` / `clients.bindEffectWithHeaders(...)`                                                        |
| API tier module wiring       | `ServiceClientModule.forRoot()` once in the root module (plus an explicit custom-timeout registry only where a screen procedure needs a longer deadline)                                                   |
| Mesh/agent transport         | `@deployer/mesh-client` (`serviceLink`, `createMeshClient`) inside the transport layer only; app code uses the registry                                                                                    |

Banned outside `packages/service-client` (and documented transport adapters):
`createORPCClient`, `OpenAPILink`, `RPCLink`, `createMeshClient`, `new ServiceClientRegistry` in app
source, per-module `*.clients.port.ts` registry clones, local `ServiceClientModule`/`ServiceClients`
copies, raw `fetch` to a service origin (edge proxies must document why they cannot use oRPC).

Enforced by `bun run check:service-client-imports`
(`scripts/check-service-client-imports.ts`).

## 2. Data boundaries: the BFF never opens the database

Target: **the BFF has no `DatabaseModule`, no `DatabasePort`, no Drizzle/schema imports, no
repositories, no SQL and no DB probe.** It composes screens from service contracts. Each service
owns its tables and its repositories; only repository/shared database infrastructure code touches
Drizzle or `DatabasePort`. Cross-service reads go through signed internal contracts (see
[database-per-service](./database-per-service.md)).

Current state: the BFF owns **zero tables** and has **zero DB-boundary violations**; the shrink-only
ledger is empty. It loads no `DatabaseModule`, Drizzle/schema runtime imports, DB-backed shared
setup/auth/role modules, or platform-control store. Completed migrations: `i18n` (`user_locale_preferences`), `workload-identity`
(`oidc_workload_identities`), operational reports (`operational_reports`), incident postmortems
(`incident_postmortems`, `incident_postmortem_actions`), access review
(`access_review_campaign`, `access_review_item`, `access_review_event`), attention
(`attention_items`), AI ledger rows (`ai_runtime_control`, `ai_suggestions`, `ai_usage_events`),
notification routing (`notification_routes`, `notification_route_alert_rules`,
`notification_route_acks`, `notification_route_digests`, `alert_rule_escalation_bindings`),
alert evaluation (`alert_rule_conditions`, `alert_rule_condition_states`,
`alert_evaluator_state`), ChatOps (`chatops_connections`, `chatops_invocations`), status pages
(`status_pages`, `status_page_components`, `status_page_incidents`,
`status_page_incident_updates`, `status_page_subscribers`, `status_page_deliveries`), platform
metrics (`metric_samples`, `metric_rollups`, `metric_ingest_state`, `observability_dashboards`,
`observability_dashboard_panels`), billing invoices (`billing_invoice`, `billing_invoice_line`,
`billing_invoice_event`, `billing_dunning_attempt`), billing accounts (`billing_account`,
`billing_payment_method`, `billing_subscription`, `billing_checkout_session`,
`billing_webhook_event`) and FinOps (`billing_plan_price`, `price_sheet`, `price_sheet_rate`,
`cost_centre`, `cost_centre_assignment`, `budget`, `budget_alert`) now live in identity behind
its peer-only internal contract; the alerts evaluator reads latest metric samples through
platform-metrics' `MetricStoreRepository` and has no direct BFF DB dependency. The attention-inbox
and notification-route outbox consumers now run in identity alongside the tables they write, and
the shared server barrel no longer re-exports the DB-backed health/worker modules to the BFF, and the
BFF now uses remote-only auth and role-catalogue modules that call identity without importing local
database/auth modules; `upgrade` history (`upgrade_runs`),
the migration journal read and the backup schedule/attempt ledger (`platform_backup_schedules`,
`platform_backup_runs`) now live on the orchestrator platform host behind
`orchestratorPlatformInternalContract`. Their BFF adapters use `ServiceClients`. BFF delegates setup state reads and hint dismissal to the
orchestrator setup surface, while the procedures the orchestrator forwards back to the full API
(probe, trigger, stream, hints list, destination and verification) stay DB-free at BFF using
projection setup state, the orchestrator platform internal probe/config contracts and local
post-setup services, avoiding routing loops. BFF node secrets come from the DB-free
`ProjectionNodeSecretsModule`, and `StorageFailure` plus the pure sealing helpers live in
DB-free modules (`storage-failure.ts`, `sealing.ts`) so no shared DB module enters the BFF
closure. The BFF preflight declares no database dependency.

- `bun run check:bff-db-boundary` scans BFF source **and its static import closure** into
  `apps/api/shared/src` and fails on any new direct DB access or schema table import; the ledger
  records the existing violations with reasons. Fixing one requires deleting its ledger entry.
- `packages/schema/src/ownership/bff-table-access.spec.ts` keeps the ownership registry honest
  (only BFF-owned tables are readable by BFF source; never a writer of another owner’s table).

The ledger is now empty; any new DB access or schema runtime import in BFF source or its static
import closure fails the guard. Adding a capability means routing it through the owning service's
typed contract (or a DB-free projection module), never reintroducing a BFF DB handle.

Enforced by `bun run check:bff-db-boundary` and the schema ownership specs.

## 3. One build standard

| Workspace class                                                    | `build`                                                                                                | Output                                                 | Runtime                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/**`, `tooling/**`, `vendor/packages/**`                  | `bun --bun pkg-build` (`pkg-build.config.ts`)                                                          | `dist/esm/*.mjs`, `dist/cjs/*.js`, `dist/types/**`     | consumed from `dist` / package exports                                                                                                                                                                                                                                                                                         |
| `apps/api/shared`, `apps/api/tier/*`                               | `bun --bun pkg-build` (`pkg-build.config.ts`, `formats: ['esm']`, `target: 'bun'`, `types: false`)     | `dist/esm/*.mjs` (real bundle with decorator metadata) | dev+prod run TS source (`bun src/main.ts`); prod image compiles with `bun compile --no-script --trim` from the app dir; declarations are validated by `type-check: bun check --no-script` (declaration emit is intentionally off: Nest private members and BFF aliases into `shared/src` fail isolated `tsc` declaration emit) |
| `packages/sdk`, `packages/runtime-sdk`                             | `bun --bun pkg-build`                                                                                  | ESM + `dist/types/**`                                  | published npm packages                                                                                                                                                                                                                                                                                                         |
| Next/Vite apps (`dashboard`, `doc`, `setup`, `setup/ui`)           | framework build                                                                                        | `.next` / `out` / `dist`                               | framework                                                                                                                                                                                                                                                                                                                      |
| `apps/cli`, `apps/mcp`, `apps/relay`, `apps/examples/nest-runtime` | `bun build` (real JS bundle)                                                                           | `dist/*.js`                                            | bundle or TS source depending on image; `relay`/`nest-runtime` keep `pkg-build.config.ts` for declarations (`--types`)                                                                                                                                                                                                         |
| `sdks/go`                                                          | not a JS workspace — no pkg-build config; CI runs `gofmt`, `go vet`, `go build ./...`, `go test ./...` | Go module via proxy tag                                | Go module                                                                                                                                                                                                                                                                                                                      |
| `sdks/python`                                                      | not a JS workspace — no pkg-build config; CI runs unittest + `python -m build`                         | wheel/sdist (`py.typed` included)                      | PyPI                                                                                                                                                                                                                                                                                                                           |

`pkg-build` configs are typed by `@n0safe-labs/pkg-build/config`; never add a legacy `pkgBuild`
block to `package.json`. Every buildable workspace includes its `pkg-build.config.ts` in
`tsconfig.json` `include` and declares `@n0safe-labs/pkg-build` in `devDependencies`.

Enforced by `bun run check:build-standard` (`scripts/check-build-standard.ts`) plus the normal
`type-check`, `lint`, `test`, `build` and `test:build` gates (CI).

## 4. Verification map

| Rule                                | Script / test                                 | CI                        |
| ----------------------------------- | --------------------------------------------- | ------------------------- |
| Canonical client creation           | `check:service-client-imports` + fixture test | `checks`                  |
| BFF database boundary (shrink-only) | `check:bff-db-boundary` + fixture test        | `checks`                  |
| Table ownership / BFF read access   | `packages/schema` ownership specs             | `tests`                   |
| Build config/scripts standard       | `check:build-standard`                        | `checks`                  |
| Language SDKs build/test            | `sdks` CI jobs                                | `ci.yml`                  |
| DI graph / module claims / access   | existing `check:*` scripts                    | `checks` / `architecture` |
