import {
    createModuleContext,
    EffectHost,
    EffectHostModule,
    EffectRuntimeModule,
} from '@deployer/nest-effect'
import { registerSchemaCodecs } from '@deployer/shared/config/drizzle/schema-codecs'
import { EnvModule } from '@deployer/shared/config/env/env.module'
import { AuthModule } from '@deployer/shared/core/modules/auth/auth.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { AppLifecycleModule } from '@deployer/shared/core/modules/lifecycle/lifecycle.module'
import {
    DEPENDENCIES,
    PreflightModule,
    ServiceHealthModule,
    createOrpcModule,
} from '@deployer/shared/server'

import { OrchestratorDomainModule } from './modules/orchestrator/orchestrator.module'

registerSchemaCodecs()

/** The orchestrator host: the same taxonomy as every tier service, no special app. */
export class OrchestratorServiceModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        DatabaseModule,
        AuthModule,
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.database }),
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
