import {
    createModuleContext,
    EffectRuntimeModule,
    EffectHostModule,
    EffectHost,
} from '@deployer/nest-effect'
import { registerSchemaCodecs } from '@deployer/shared/config/drizzle/schema-codecs'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { RoleCatalogueRemoteModule } from '@deployer/shared/core/authz/role-catalogue-remote.module'
import { RemoteAuthModule } from '@deployer/shared/core/modules/auth/remote-auth.module'
import { ProjectionNodeSecretsModule } from '@deployer/shared/core/modules/node-state/projection-node-secrets.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { AppLifecycleModule } from '@deployer/shared/core/modules/lifecycle/lifecycle.module'
import {
    DEPENDENCIES,
    PreflightModule,
    ServiceClientModule,
    ServiceHealthModule,
    createOrpcModule,
} from '@deployer/shared/server'

import { HealthDomainModule } from './modules/health/health.module'
import { ServiceHealthProbeModule } from './modules/service-health-probe/service-health-probe.module'

// Module-load, not a lifecycle hook: the column codecs run at QUERY time and the
// first query can happen during bootstrap — before any `onModuleInit`.
registerSchemaCodecs()

/**
 * The dependencies this process gates on. Database-only (`DEPENDENCIES.database`):
 * svc-health reads the database and has no Redis dependency, even though the shared
 * compose anchor sets `MANAGED_REDIS_ENABLED` for tier apps that need it (DL-077).
 */
export const PREFLIGHT_DEPENDENCIES = DEPENDENCIES.database

const SERVICE_NAME = 'svc-health'

/**
 * The health service.
 *
 * ── WHAT A SERVICE ROOT MODULE CONTAINS ─────────────────────────────────────
 * Imports only. No controllers, no providers: a domain module owns those, and a
 * root module that also declared some would be a second place to look for what
 * this app serves.
 *
 * ── THE FIVE THINGS EVERY SERVICE IMPORTS, AND WHY EACH ─────────────────────
 *   1. `EnvModule`            validated configuration
 *   2. `DatabaseModule`       the pool (only when the service needs one)
 *   3. `PreflightModule`      proves dependencies BEFORE serving; binds readiness
 *   4. `ServiceHealthModule`  `/health` (liveness) and `/health/ready`
 *   5. `createOrpcModule()`   the transport policy, identical in every app
 *
 * Omitting any of these is not a compile error and fails as "the platform is
 * odd" rather than "this app is wrong" — which is why the set is stated here.
 *
 * ── PREFLIGHT *AND* HealthModule, DELIBERATELY ──────────────────────────────
 * They answer at different times using the SAME real indicators:
 *   - preflight runs ONCE at boot and gates the port (may the process serve?);
 *   - HealthModule streams continuously and answers `/health/detailed` (what is
 *     true now, and what changed?).
 * Preflight binds `SERVICE_READINESS`; `ServiceHealthModule` reads it OPTIONALLY,
 * so the two cannot conflict over the token. `HealthDomainModule` owns the one
 * `HealthModule.forRoot({ indicators: 'database' })` registration; the root does
 * not import `HealthModule` directly (DL-076).
 */
export class HealthServiceModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        DatabaseModule,
        // The outbox dispatcher and its consumer registry: health transitions publish onto it.
        EventsModule,
        // Global DB-free projection reader for node secrets (PlatformSecret + PurposeSecrets)
        // required by RemoteAuthModule and RoleCatalogueRemoteModule.
        ProjectionNodeSecretsModule,
        // Identity owns the role tables; the authz gate refreshes the catalogue from identity here
        // instead of reading a local table, and would refuse every custom role without it
        // (`SEC-062`, `SEC-055`).
        RoleCatalogueRemoteModule,
        // ── WHY EVERY SERVICE IMPORTS THE AUTH MODULE ────────────────────────────
        // `createOrpcModule()` injects `AuthCoreService` to build the auth plugin that
        // populates `context.auth`, so the service it injects has to be in this app's
        // graph. Without it the boot fails with `Nest can't resolve dependencies of
        // the Symbol(ORPC_NEST_MODULE_CONFIG) … AuthCoreService at index [1]`, which
        // names neither this module nor the missing import.
        //
        // A service is NOT the session authority — identity is — but it must still be
        // able to RESOLVE a session from the request the BFF forwards, which is what
        // binding the same remote plugin everywhere buys. Identity and every split
        // service agree on what a session is.
        RemoteAuthModule,
        // Transport to identity; RoleCatalogueRemoteModule uses it to fetch the role catalogue.
        ServiceClientModule.forRoot(),
        PreflightModule.forRoot({ dependencies: PREFLIGHT_DEPENDENCIES }),
        ServiceHealthModule,
        // The shared `ServiceHealthModule` above is liveness/readiness (`/health`, `/health/ready`);
        // this one is the probe RUNNER: it writes health checks, keeps the sweep ledger and
        // publishes transition alerts. Both are imported because they answer different questions.
        ServiceHealthProbeModule,
        // `.effect()` handlers resolve services from `effect/context`; the runtime
        // contributes that context per request without changing the shared policy.
        EffectHostModule,
        createOrpcModule({
            boundary: { service: SERVICE_NAME },
            extraContext: {
                inject: [EffectHost],
                // The request context is the context of the module that owns the controller being called: this app's
                // handlers can only reach what `HealthDomainModule` provides, exactly what the type audit checks.
                resolve: (executionContext, host) => ({
                    'effect/context': host.contextFor(
                        executionContext.getClass()
                    ),
                }),
            },
        }),

        // Effect runtime: discovers providers registered under a Context.Service
        // token (HealthService is the first one).
        EffectRuntimeModule,

        // Owns the single real-probes registration: Terminus indicators with a streaming
        // registry, declared `database` to match the dependencies this process gates on
        // (`DEPENDENCIES.database`, no Redis). Registering `HealthModule.forRoot` here as
        // well would initialize HealthRegistry twice and duplicate its routes/up transitions.
        HealthDomainModule,
    ],
}) {}
