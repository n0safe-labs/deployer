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
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { AppLifecycleModule } from '@deployer/shared/core/modules/lifecycle/lifecycle.module'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'
import { ServiceClientModule } from '@deployer/shared/server'
import { HealthModule } from '@deployer/shared/server/health/health.module'
import {
    DEPENDENCIES,
    PreflightModule,
    ServiceHealthModule,
    createOrpcModule,
    isWorkerProcess,
} from '@deployer/shared/server'

import { AutomationModule } from './modules/automation/automation.module'
import { BuildServersModule } from './modules/build-servers/build-servers.module'
import { BuildsModule } from './modules/builds/builds.module'
import { CdnModule } from './modules/cdn/cdn.module'
import { DatabaseDomainModule } from './modules/database/database.module'
import { ContainerLinkModule } from './modules/deployment/container-link.module'
import { DeploymentDomainModule } from './modules/deployment/deployment.module'
import { DockerDomainModule } from './modules/docker/docker.module'
import { EdgeModule } from './modules/edge/edge.module'
import { RuntimeFlagsModule } from './modules/flags/flags.module'
import { InternalReadsModule } from './modules/internal-reads/internal-reads.module'
import { MeteringModule } from './modules/metering/metering.module'
import { ObservabilityModule } from './modules/observability/observability.module'
import { RegistryDomainModule } from './modules/registry/registry.module'
import { RequestsModule } from './modules/requests/requests.module'
import { SchedulesModule } from './modules/schedules/schedules.module'
import { SecretsProvidersModule } from './modules/secrets-providers/secrets-providers.module'
import { StorageProductModule } from './modules/storage/storage-product.module'
import { WebhooksModule } from './modules/webhooks/webhooks.module'

// Module-load, not a lifecycle hook: the column codecs run at QUERY time and the
// first query can happen during bootstrap — before any `onModuleInit`.
registerSchemaCodecs()

// The execution purpose worker composes this module; keep its boundary name
// distinct so it is never mistaken for the API service's surface.
const SERVICE_NAME = isWorkerProcess('execution')
    ? 'svc-execution-worker'
    : 'svc-runtime'

/**
 * The runtime service.
 *
 * Owns: deployment, docker, runners.
 *
 * ── WHAT A SERVICE ROOT MODULE CONTAINS ─────────────────────────────────────
 * Imports only. No controllers, no providers: a domain module owns those, and a
 * root module that also declared some would be a second place to look for what
 * this app serves.
 *
 * ── THE SHARED IMPORTS, AND WHY EACH IS HERE ────────────────────────────────
 *   EnvModule, DatabaseModule   configuration + the shared DatabasePort (global)
 *   PreflightModule             proves dependencies BEFORE serving (binds readiness)
 *   ServiceHealthModule         `/health` (liveness) and `/health/ready`
 *   HealthModule                the REAL indicators + their live stream
 *   createOrpcModule()          the transport policy, identical in every app
 */
export class RuntimeServiceModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        DatabaseModule,
        // Identity owns the role tables; the authz gate refreshes the catalogue from identity here
        // instead of reading a local table, and would refuse every custom role without it
        // (`SEC-062`, `SEC-055`).
        RoleCatalogueRemoteModule,
        // ── WHY THE NODE-STATE MODULE ───────────────────────────────────────────
        // It is what registers the LOCAL SQLite database (`NODE_LOCAL_DB_PATH` +
        // migrations) and the node repositories over it. Shared modules read that
        // database — the mesh config, the health disk indicator, `node-status` — so
        // without this import the app boots and then fails at first read with
        // `no such table: node_config`, from a module that names neither the table nor
        // the missing registration.
        NodeStateModule,
        // Cross-service approval guard (`SEC-072`): reaching identity's ledger needs its client.
        ServiceClientModule.forRoot(),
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
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.platform }),
        ServiceHealthModule,
        HealthModule.forRoot({ indicators: 'platform' }),
        // `.effect()` handlers resolve services from `effect/context`; the runtime contributes that
        // context per request without changing the shared transport policy.
        EffectHostModule,
        createOrpcModule({
            boundary: { service: SERVICE_NAME, passThroughFailures: true },
            extraContext: {
                inject: [EffectHost],
                // The request context is the context of the module that owns the controller being called: the
                // handler can only reach what its module provides or exports, exactly what the type audit checks.
                resolve: (executionContext, host) => ({
                    'effect/context': host.contextFor(
                        executionContext.getClass()
                    ),
                }),
            },
        }),
        // Effect services are provided by the modules that own them; the runtime discovers them.
        EffectRuntimeModule,
        // The host is how a boundary (the oRPC transport here, a loop elsewhere) reaches the runtime as a service.

        // The container link resolver crosses module boundaries the same way: `DockerRepositoriesModule` builds the
        // container facade in its own injector and cannot see a provider declared by `DeploymentDomainModule`.
        ContainerLinkModule,

        BuildServersModule,
        BuildsModule,
        DeploymentDomainModule,
        DockerDomainModule,
        MeteringModule,
        InternalReadsModule,
        DatabaseDomainModule,
        StorageProductModule,
        ObservabilityModule,
        RequestsModule,
        WebhooksModule,
        SecretsProvidersModule,
        RegistryDomainModule,
        SchedulesModule,
        RuntimeFlagsModule,
        AutomationModule,
        EdgeModule,
        CdnModule,
    ],
}) {}
