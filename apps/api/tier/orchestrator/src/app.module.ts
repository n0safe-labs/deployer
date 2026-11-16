import {
    createModuleContext,
    EffectHost,
    EffectHostModule,
    EffectRuntimeModule,
} from '@deployer/nest-effect'
import { registerSchemaCodecs } from '@deployer/shared/config/drizzle/schema-codecs'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { AppLifecycleModule } from '@deployer/shared/core/modules/lifecycle/lifecycle.module'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'
import {
    DEPENDENCIES,
    PreflightModule,
    ServiceHealthModule,
    createOrpcModule,
} from '@deployer/shared/server'

import { OrchestratorDomainModule } from './modules/orchestrator/orchestrator.module'

registerSchemaCodecs()

/**
 * The orchestrator host: the same taxonomy as every tier service, no special app.
 *
 * It owns the boot decision, so it must be able to answer BEFORE the thing it
 * gates exists. That rules out both the global Postgres (the orchestrator is the
 * one that releases it) and auth. Node state is the node's own SQLite, available
 * from the first millisecond, which is why `NodeStateModule` — not
 * `DatabaseModule` — is imported here.
 */
export class OrchestratorServiceModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        NodeStateModule,
        // The engine the provision procedure schedules the tier onto.
        CoreDockerModule,
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.none }),
        ServiceHealthModule,
        EffectHostModule,
        createOrpcModule({
            boundary: { service: 'svc-orchestrator' },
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
        OrchestratorDomainModule,
    ],
}) {}
