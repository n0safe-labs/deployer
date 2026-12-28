import {
    createModuleContext,
    EffectHost,
    EffectHostModule,
    EffectRuntimeModule,
} from '@deployer/nest-effect'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { RoleCatalogueRemoteModule } from '@deployer/shared/core/authz/role-catalogue-remote.module'
import { RemoteAuthModule } from '@deployer/shared/core/modules/auth/remote-auth.module'
import { AppLifecycleModule } from '@deployer/shared/core/modules/lifecycle/lifecycle.module'
import { ProjectionNodeSecretsModule } from '@deployer/shared/core/modules/node-state/projection-node-secrets.module'
import {
    createOrpcModule,
    DEPENDENCIES,
    PreflightModule,
    ServiceHealthModule,
} from '@deployer/shared/server'

import { AgentServiceClientModule } from '@/clients/service-client.module'
import { AgentAuthzModule } from '@/modules/authz/agent-authz.module'
import { CapabilitiesModule } from '@/modules/capabilities/capabilities.module'
import { WorkflowsModule } from '@/modules/workflows/workflows.module'

/** This process declares no preflight dependencies: it opens no database and owns no tables. */
export const PREFLIGHT_DEPENDENCIES = DEPENDENCIES.none

/**
 * The Agent API root module: imports only, no controllers or providers.
 *
 * The Agent API owns no domain tables. It calls project, runtime, fleet, health
 * and identity through the typed clients in `AgentServiceClientModule`, and
 * serves the allowlisted capability gateway and curated workflows.
 */
export class AgentServiceModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        // Global DB-free projection reader for node secrets (PlatformSecret + PurposeSecrets).
        ProjectionNodeSecretsModule,
        // Remote-only auth: session authority lives in identity; no local auth or DB.
        RemoteAuthModule,
        // Remote role catalogue refresher from identity; no local database.
        RoleCatalogueRemoteModule,
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.none }),
        ServiceHealthModule,
        EffectHostModule,
        EffectRuntimeModule,
        AgentAuthzModule,
        AgentServiceClientModule,
        createOrpcModule({
            boundary: { service: 'svc-agent' },
            extraContext: {
                inject: [EffectHost],
                // The request context is the context of the module that owns the controller
                // being called, exactly what the type audit checks.
                resolve: (executionContext, host) => ({
                    'effect/context': host.contextFor(
                        executionContext.getClass()
                    ),
                }),
            },
        }),
        CapabilitiesModule,
        WorkflowsModule,
    ],
}) {}
