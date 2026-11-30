import {
    createModuleContext,
    effectHostProvider,
    EffectHost,
} from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { ConfigurationCoreModule } from '@deployer/shared/core/modules/configuration/configuration-core.module'
import { OperatorWebhookNotifier } from '@deployer/shared/core/modules/notifications/operator-webhook.notifier'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import { SwarmCoreModule } from '@deployer/shared/core/modules/swarm/swarm.module'

import { RuntimeDb } from '../../core/database/runtime-db'
import { DeploymentDomainModule } from '../deployment/deployment.module'
import { DeploymentRepository } from '../deployment/repositories/deployment.repository'
import { RunnersDomainModule } from '../runners/runners.module'
import { RunnerEnvPort } from '../runners/runners.ports'

import { ScheduleController } from './controllers/schedule.controller'
import { ServiceScheduleRepository } from './repositories/service-schedule.repository'
import { ScheduleDeploymentPort } from './schedule.ports'
import { ScheduleExecutor } from './services/schedule-executor.service'
import { ServiceScheduleRunner } from './services/service-schedule-runner.service'
import {
    SERVICE_SCHEDULE_LOOP,
    ServiceScheduleScheduler,
    startServiceScheduleScheduler,
} from './services/service-schedule-scheduler.service'
import { ServiceScheduleService } from './services/service-schedule.service'

/**
 * Scheduled one-shot workloads of a service.
 *
 * It depends on the deployment module for exactly two reads — the saved service and its
 * environment — and on the runners for the registry credentials, so a job runs the image
 * the service actually deploys with. The clock is a forked fiber with a shutdown hook,
 * like the retention and image-GC sweeps; the advisory lease keeps one replica ticking.
 */
export class SchedulesModule extends createModuleContext({
    imports: [
        DatabaseModule,
        // `LocalNodeConfig` is the node's setup state: the clock gate reads it.
        NodeStateModule,
        EnvModule,
        ProjectCoreModule,
        ConfigurationCoreModule,
        CoreDockerModule,
        SwarmCoreModule,
        DeploymentDomainModule,
        RunnersDomainModule,
    ],
    controllers: [ScheduleController],
    providers: [
        effectHostProvider(),
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        { provide: RunnerEnvPort, useExisting: EnvService },
        // One env-configured chat relay; the deployment module provides its own instance
        // because the workflow is built by a factory outside the Effect context.
        {
            provide: OperatorWebhookNotifier,
            useFactory: (env: EnvService) =>
                new OperatorWebhookNotifier.live(
                    env.get('DEPLOYER_NOTIFY_WEBHOOK_URL') ?? null,
                    env.get('DEPLOYER_NOTIFY_WEBHOOK_SECRET') ?? null
                ),
            inject: [EnvService],
        },
        // The saved-service read the deploy path uses, not a second copy of it.
        { provide: ScheduleDeploymentPort, useExisting: DeploymentRepository },
        {
            provide: ServiceScheduleRepository,
            useClass: ServiceScheduleRepository.live,
        },
        { provide: ScheduleExecutor, useClass: ScheduleExecutor.live },
        {
            provide: ServiceScheduleRunner,
            useClass: ServiceScheduleRunner.live,
        },
        {
            provide: ServiceScheduleScheduler,
            useClass: ServiceScheduleScheduler.live,
        },
        {
            provide: ServiceScheduleService,
            useClass: ServiceScheduleService.live,
        },
        {
            provide: SERVICE_SCHEDULE_LOOP,
            useFactory: startServiceScheduleScheduler,
            inject: [EffectHost],
        },
    ],
}) {}
