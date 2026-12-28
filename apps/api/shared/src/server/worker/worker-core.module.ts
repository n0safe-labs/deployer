import {
    createModuleContext,
    EffectHostModule,
    EffectRuntimeModule,
} from '@deployer/nest-effect'

import { EnvModule } from '../../config/env/env.module'
import { AppLifecycleModule } from '../../core/modules/lifecycle/lifecycle.module'
import { DatabaseModule } from '../../core/modules/database/database.module'
import { NodeStateModule } from '../../core/modules/node-state/node-state.module'
import { PreflightModule, DEPENDENCIES } from '../preflight'
import { ServiceClientModule } from '../service-client/service-client'
import { WorkerTaskClient } from './worker-task-client'

/**
 * The lean Nest core shared by purpose workers.
 *
 * Provides the environment, local node state (including the platform secret), global database
 * pool, dependency preflight, lifecycle, service transport and the Effect host/runtime, plus
 * `WorkerTaskClient` for calling owning tier services' internal task procedures. It intentionally
 * imports no auth module, oRPC controllers or API routes.
 */
export class WorkerCoreModule extends createModuleContext({
    imports: [
        EnvModule,
        AppLifecycleModule.forRoot(),
        DatabaseModule,
        NodeStateModule,
        ServiceClientModule.forRoot(),
        PreflightModule.forRoot({ dependencies: DEPENDENCIES.database }),
        EffectHostModule,
        EffectRuntimeModule,
    ],
    providers: [{ provide: WorkerTaskClient, useClass: WorkerTaskClient.live }],
    exports: [WorkerTaskClient],
}) {}
