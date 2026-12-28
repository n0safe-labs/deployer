import {
    createModuleContext,
    EffectHost,
    effectHostProvider,
    type EffectHostShape,
} from '@deployer/nest-effect'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import { RuntimeProjectAccessModule } from '../../../core/project-access/runtime-project-access.module'
import {
    isWorkerProcess,
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { DeploymentDomainModule } from '../../deployment/deployment.module'
import { DeploymentService } from '../../deployment/services/deployment/deployment.service'

import { RunbookController } from './controllers/runbook.controller'
import { RunbookDispatchPort, RunbookDeploymentPort } from './runbook.ports'
import { RunbookRepository } from './repositories/runbook.repository'
import {
    RunbookExecutor,
    type RunbookExecutorShape,
} from './services/runbook-executor/runbook-executor.service'
import {
    RUNBOOK_SCHEDULE_LOOP,
    RunbookScheduler,
    startRunbookScheduler,
} from './services/runbook-scheduler/runbook-scheduler.service'
import { RunbookService } from './services/runbook/runbook.service'

/**
 * Executable runbooks: curated actions over the runtime's own resources.
 *
 * The module owns the repository, the executor (the only place an action's side
 * effect happens), the management/approval service and the schedule clock. The
 * deployment module supplies the system redeploy and rollback paths; the shared
 * docker module supplies container restart, swarm scale and one-shot exec.
 *
 * Worker B's `automation.module.ts` imports this class; nothing here imports
 * the rotation half.
 */
export class RunbooksModule extends createModuleContext({
    imports: [
        DatabaseModule,
        // The service/project access rule every management procedure delegates to.
        RuntimeProjectAccessModule,
        CoreDockerModule,
        // `triggerDeploymentAsSystem` and `rollbackDeployment` are the real
        // deployment paths, not a second queue.
        DeploymentDomainModule,
    ],
    controllers: [RunbookController],
    providers: [
        effectHostProvider(),
        {
            provide: RunbookRepository,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new RunbookRepository.live(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: RunbookDeploymentPort,
            useExisting: DeploymentService,
        },
        { provide: RunbookExecutor, useClass: RunbookExecutor.live },
        { provide: RunbookService, useClass: RunbookService.live },
        {
            // Triggering records the run and returns; the action may take minutes.
            // The fork belongs to the app host so shutdown interrupts it cleanly.
            provide: RunbookDispatchPort,
            useFactory: (
                host: EffectHostShape,
                executor: RunbookExecutorShape
            ) => new RunbookDispatchPort.live(host, executor),
            inject: [EffectHost, RunbookExecutor],
        },
        { provide: RunbookScheduler, useClass: RunbookScheduler.live },
        // Runbook scheduling runs only in the standalone runtime worker.
        ...(isWorkerProcess('execution')
            ? [
                  {
                      provide: RUNBOOK_SCHEDULE_LOOP,
                      useFactory: startRunbookScheduler,
                      inject: [EffectHost],
                  },
              ]
            : []),
    ],
}, DatabasePort) {}
