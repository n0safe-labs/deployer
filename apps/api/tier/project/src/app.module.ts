import {
    createModuleContext,
    EffectRuntimeModule,
    EffectHost,
    EffectHostModule,
} from '@deployer/nest-effect'
import { registerSchemaCodecs } from '@deployer/shared/config/drizzle/schema-codecs'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { RoleCatalogueRemoteModule } from '@deployer/shared/core/authz/role-catalogue-remote.module'
import { RemoteAuthModule } from '@deployer/shared/core/modules/auth/remote-auth.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { MeshNodeModule } from '@deployer/shared/core/modules/mesh-node/mesh-node.module'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'
import { AppLifecycleModule } from '@deployer/shared/core/modules/lifecycle/lifecycle.module'
import {
    DEPENDENCIES,
    PreflightModule,
    ServiceClientModule,
    ServiceHealthModule,
    createOrpcModule,
} from '@deployer/shared/server'
import { HealthModule } from '@deployer/shared/server/health/health.module'

import { ComposeReviewModule } from './modules/config-repo/compose-review/compose-review.module'
import { ConfigRepoModule } from './modules/config-repo/config-repo.module'
import { DeclarativeDomainModule } from './modules/declarative/declarative.module'
import { DomainModule } from './modules/domain/domain.module'
import { ManifestDomainModule } from './modules/manifest/manifest.module'
import { InternalReadsModule } from './modules/internal-reads/internal-reads.module'
import { InternalWritesModule } from './modules/internal-writes/internal-writes.module'
import { PlatformReadsModule } from './modules/platform-reads/platform-reads.module'
import { ProjectDomainModule } from './modules/project/project.module'
import { ServiceDomainModule } from './modules/service/service.module'
import { TemplateDomainModule } from './modules/template/template.module'
import { ProjectWorkerTasksModule } from './modules/worker-tasks/worker-tasks.module'

// Module-load, not a lifecycle hook: the column codecs run at QUERY time and the
// first query can happen during bootstrap — before any `onModuleInit`.
registerSchemaCodecs()

/**
 * The project service.
 *
 * Owns: project, service, domain.
 *
 * ── WHAT A SERVICE ROOT MODULE CONTAINS ─────────────────────────────────────
 * Imports only. No controllers, no providers: a domain module owns those, and a
 * root module that also declared some would be a second place to look for what
 * this app serves.
 *
 * ── THE SHARED IMPORTS, AND WHY EACH IS HERE ────────────────────────────────
 *   EnvModule, DatabaseModule   configuration + the pool
 *   PreflightModule             proves dependencies BEFORE serving (binds readiness)
 *   ServiceHealthModule         `/health` (liveness) and `/health/ready`
 *   HealthModule                the REAL indicators + their live stream
 *   createOrpcModule()          the transport policy, identical in every app
 */
export class ProjectServiceModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        DatabaseModule,
        MeshNodeModule,
        NodeStateModule,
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
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.database }),
        ServiceHealthModule,
        HealthModule.forRoot({ indicators: 'database' }),
        // ── WHY A @Global MODULE STILL HAS TO BE IMPORTED ───────────────────────
        // `ProjectNetworkService` and `ServiceNetworkService` inject
        // `ServiceClients` — the transport for reaching a PEER's contract, which is
        // how this domain asks fleet for DNS facts without importing fleet's
        // internals. Global only means "visible everywhere once registered"; the
        // module must still be imported ONCE, and this service never did:
        //
        //   Nest can't resolve dependencies of the ProjectNetworkService
        //   (ProjectRepository, ProjectDomainRepository, ?) … ServiceClients at
        //   index [2] is available in the ProjectDomainModule module
        ServiceClientModule.forRoot(),
        // `.effect()` handlers resolve services from `effect/context`; the runtime
        // contributes that context per request without changing the shared policy.
        EffectHostModule,
        createOrpcModule({
            boundary: { service: 'svc-project' },
            extraContext: {
                inject: [EffectHost],
                resolve: (executionContext, host) => ({
                    'effect/context': host.contextFor(
                        executionContext.getClass()
                    ),
                }),
            },
        }),
        EffectRuntimeModule,

        ProjectDomainModule,
        ConfigRepoModule,
        ComposeReviewModule,
        ServiceDomainModule,
        InternalReadsModule,
        InternalWritesModule,
        PlatformReadsModule,
        TemplateDomainModule,
        DomainModule,
        ManifestDomainModule,
        DeclarativeDomainModule,
        ProjectWorkerTasksModule,
    ],
}) {}
