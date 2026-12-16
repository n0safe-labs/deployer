import {
    createModuleContext,
    EffectRuntimeModule,
    EffectHostModule,
    EffectHost,
} from '@deployer/nest-effect'
import { registerSchemaCodecs } from '@deployer/shared/config/drizzle/schema-codecs'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { RoleCatalogueModule } from '@deployer/shared/core/authz/role-catalogue.module'
import { AuthModule } from '@deployer/shared/core/modules/auth/auth.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { AppLifecycleModule } from '@deployer/shared/core/modules/lifecycle/lifecycle.module'
import {
    DEPENDENCIES,
    HealthModule,
    PreflightModule,
    ServiceClientModule,
    ServiceHealthModule,
    createOrpcModule,
} from '@deployer/shared/server'

import { HealthDomainModule } from './modules/health/health.module'
import { HealthRuntimeAppRouteModule } from './modules/runtime-app/runtime-app.module'
import { ServiceHealthProbeModule } from './modules/service-health-probe/service-health-probe.module'

// Module-load, not a lifecycle hook: the column codecs run at QUERY time and the
// first query can happen during bootstrap — before any `onModuleInit`.
registerSchemaCodecs()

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
 * so the two cannot conflict over the token.
 */
export class HealthServiceModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        DatabaseModule,
        // The outbox dispatcher and its consumer registry: health transitions publish onto it.
        EventsModule,
        // The authz gate decides from the `roles` table; without this it falls back to the code table
        // and would refuse every custom role (`SEC-062`, `SEC-055`).
        RoleCatalogueModule,
        // ── WHY EVERY SERVICE IMPORTS THE AUTH MODULE ────────────────────────────
        // `createOrpcModule()` injects `AuthCoreService` to build the auth plugin that
        // populates `context.auth`, so the service it injects has to be in this app's
        // graph. Without it the boot fails with `Nest can't resolve dependencies of
        // the Symbol(ORPC_NEST_MODULE_CONFIG) … AuthCoreService at index [1]`, which
        // names neither this module nor the missing import.
        //
        // A service is NOT the session authority — the BFF is — but it must still be
        // able to RESOLVE a session from the request the BFF forwards, which is what
        // binding the same plugin everywhere buys. This is the identical wiring the
        // BFF uses, deliberately: the two sides must agree on what a session is.
        AuthModule,
        // The transport to a peer. Health calls none today; it is here so `ROLE_CATALOGUE_SOURCE=identity` (a service with its own
        // database asking identity for the role catalogue) can reach identity.
        ServiceClientModule.forRoot(),
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.platform }),
        ServiceHealthModule,
        // The shared `ServiceHealthModule` above is liveness/readiness (`/health`, `/health/ready`);
        // this one is the probe RUNNER: it writes health checks, keeps the sweep ledger and
        // publishes transition alerts. Both are imported because they answer different questions.
        ServiceHealthProbeModule,
        // The real probes: Terminus indicators with a streaming registry. Declared
        // `database`, matching the dependencies this process actually gates on
        // (`DEPENDENCIES.database`). A `redis` probe here would report this service down
        // for a dependency it has no probe for and does not use — the platform's Redis
        // health is covered by identity/runtime, which do.
        HealthModule.forRoot({ indicators: 'database' }),
        // `.effect()` handlers resolve services from `effect/context`; the runtime
        // contributes that context per request without changing the shared policy.
        EffectHostModule,
        createOrpcModule({
            boundary: { service: 'svc-health' },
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

        HealthDomainModule,
        HealthRuntimeAppRouteModule,
    ],
}) {}
