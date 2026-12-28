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
import { ProjectionNodeSecretsModule } from '@deployer/shared/core/modules/node-state/projection-node-secrets.module'
import {
    DEPENDENCIES,
    PreflightModule,
    ServiceClientModule,
    ServiceHealthModule,
    createOrpcModule,
} from '@deployer/shared/server'
import { HealthModule } from '@deployer/shared/server/health/health.module'

import { JobsDomainModule } from './modules/jobs/jobs.module'

// Module-load, not a lifecycle hook: the column codecs run at QUERY time and the
// first query can happen during bootstrap — before any `onModuleInit`.
registerSchemaCodecs()

/**
 * The dependencies this process gates on. Database-only (`DEPENDENCIES.database`):
 * svc-jobs reads the database and has no Redis dependency.
 */
export const PREFLIGHT_DEPENDENCIES = DEPENDENCIES.database

/**
 * The jobs service.
 *
 * Imports only: the domain module owns controllers and providers. The shared
 * imports mirror every tier service (EnvModule, DatabaseModule, PreflightModule,
 * ServiceHealthModule, HealthModule, createOrpcModule) so preflight gates the
 * port, readiness is real, and the transport policy is identical.
 */
export class JobsServiceModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        DatabaseModule,
        // Global DB-free projection reader for node secrets (PlatformSecret + PurposeSecrets).
        ProjectionNodeSecretsModule,
        // Identity owns the role tables; the authz gate refreshes the catalogue from there.
        RoleCatalogueRemoteModule,
        // `createOrpcModule()` injects `AuthCoreService`; split services resolve forwarded
        // sessions through identity using the remote auth client, never a local Better Auth DB.
        RemoteAuthModule,
        ServiceClientModule.forRoot(),
        PreflightModule.forRoot({ dependencies: PREFLIGHT_DEPENDENCIES }),
        ServiceHealthModule,
        // The real probes registration: database-only, matching the preflight gate.
        HealthModule.forRoot({ indicators: 'database' }),
        // `.effect()` handlers resolve services from `effect/context`; the runtime
        // contributes that context per request without changing the shared policy.
        EffectHostModule,
        createOrpcModule({
            boundary: { service: 'svc-jobs' },
            extraContext: {
                inject: [EffectHost],
                // The request context is the context of the module that owns the controller being called:
                // this app's handlers can only reach what `JobsDomainModule` provides.
                resolve: (executionContext, host) => ({
                    'effect/context': host.contextFor(
                        executionContext.getClass()
                    ),
                }),
            },
        }),

        // Effect runtime: discovers providers registered under a Context.Service token.
        EffectRuntimeModule,

        JobsDomainModule,
    ],
}) {}
