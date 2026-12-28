import { AppLifecycle } from '@n0safe-labs/lifecycle'

import {
    createModuleContext,
    effectHostProvider,
    EffectHost,
} from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { ConfigurationCoreModule } from '@deployer/shared/core/modules/configuration/configuration-core.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import {
    PostgresEventBus,
    type PostgresEventBusShape,
} from '@deployer/shared/core/modules/events/bus/postgres-event-bus.service'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { NodeStateModule } from '@deployer/shared/core/modules/node-state/node-state.module'
import { OperatorWebhookNotifier } from '@deployer/shared/core/modules/notifications/operator-webhook/operator-webhook.notifier'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '@deployer/shared/core/modules/auth/orpc/secrets'
import { SwarmCoreModule } from '@deployer/shared/core/modules/swarm/swarm.module'
import { PeerReads } from '@deployer/shared/core/modules/peer-reads/index'
import {
    isWorkerProcess,
    ServiceClients,
    type ServiceClientRegistry,
} from '@deployer/shared/server'

import { RuntimeProjectAccessModule } from '../../core/project-access/runtime-project-access.module'
import { DeploymentDomainModule } from '../deployment/deployment.module'
import { DeploymentRepository } from '../deployment/repositories/deployment.repository'
import { DeploymentService } from '../deployment/services/deployment/deployment.service'
import { RunnersDomainModule } from '../runners/runners.module'
import { RunnerEnvPort } from '../runners/runners.ports'

import { ScheduleController } from './controllers/schedule.controller'
import { ScheduleInternalController } from './controllers/schedule-internal.controller'
import { WorkloadJobsController } from './controllers/workload-jobs.controller'
import { AppJobRepository } from './repositories/app-job.repository'
import { DeploymentScheduleRepository } from './repositories/deployment-schedule.repository'
import { ServiceScheduleRepository } from './repositories/service-schedule.repository'
import {
    ScheduleDeploymentDispatchPort,
    ScheduleDeploymentPort,
} from './schedule.ports'
import { AppJobsService } from './services/app-job/app-job.service'
import { AppJobsWorker } from './services/app-job/app-job.worker'
import {
    DEPLOYMENT_SCHEDULE_LOOP,
    DeploymentScheduleScheduler,
    startDeploymentScheduleScheduler,
} from './services/deployment-schedule-scheduler/deployment-schedule-scheduler.service'
import { ScheduleExecutor } from './services/schedule-executor/schedule-executor.service'
import { ServiceScheduleService } from './services/service-schedule/service-schedule.service'
import { ServiceScheduleRunner } from './services/service-schedule-runner/service-schedule-runner.service'
import {
    SERVICE_SCHEDULE_LOOP,
    ServiceScheduleScheduler,
    startServiceScheduleScheduler,
} from './services/service-schedule-scheduler/service-schedule-scheduler.service'
import {
    SCHEDULE_WAKEUP_LISTENER,
    startScheduleWakeupListener,
} from './services/service-schedule-wakeup.listener'
import { ServiceScheduleWakeup } from './services/service-schedule-wakeup.service'

/**
 * Scheduled one-shot workloads of a service, and the release-policy schedule clock.
 *
 * The workload half depends on the deployment module for exactly two reads — the saved
 * service and its environment — and on the runners for the registry credentials, so a job
 * runs the image the service actually deploys with. The release-policy half reads the
 * mirrored `provider_config` schedule keys and dispatches a due slot through the exported
 * system deployment path. Both clocks sleep until their next occurrence (or a NOTIFY), and
 * each holds its own advisory lease so one replica ticks each.
 *
 * `WorkloadJobsController` exposes the workload-token surface over the same
 * schedules and the durable `app_jobs` queue (SDK-26 enqueue/get under `jobs.run`).
 */
export class SchedulesModule extends createModuleContext({
    imports: [
        DatabaseModule,
        // `LocalNodeConfig` is the node's setup state: the clock gate reads it.
        NodeStateModule,
        EnvModule,
        ConfigurationCoreModule,
        CoreDockerModule,
        EventsModule,
        SwarmCoreModule,
        RuntimeProjectAccessModule,
        DeploymentDomainModule,
        RunnersDomainModule,
    ],
    controllers: [
        ScheduleController,
        ScheduleInternalController,
        WorkloadJobsController,
    ],
    providers: [
        effectHostProvider(),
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
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new ServiceScheduleRepository.live(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: AppJobRepository,
            useClass: AppJobRepository.live,
        },
        // Release-policy schedules: the cursor row and one clock of their own. The
        // dispatch port reuses the exported system deployment path; switching it to
        // `DeploymentEventTriggerService.dispatchAs` only changes this provider.
        {
            provide: DeploymentScheduleRepository,
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new DeploymentScheduleRepository.live(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: ScheduleDeploymentDispatchPort,
            useExisting: DeploymentService,
        },
        {
            provide: DeploymentScheduleScheduler,
            useClass: DeploymentScheduleScheduler.live,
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
            useFactory: (
                services: ServiceClientRegistry,
                secrets: PlatformSecretShape
            ) =>
                new ServiceScheduleService.live(
                    new PeerReads(services, secrets, 'svc-runtime')
                ),
            inject: [ServiceClients, PlatformSecret],
        },
        {
            provide: AppJobsService,
            useClass: AppJobsService.live,
        },
        {
            provide: AppJobsWorker,
            useClass: AppJobsWorker.live,
        },
        {
            provide: ServiceScheduleWakeup,
            useFactory: (bus: PostgresEventBusShape) =>
                new ServiceScheduleWakeup.live(bus),
            inject: [PostgresEventBus],
        },
        ...(isWorkerProcess('execution')
            ? [
                  {
                      provide: SCHEDULE_WAKEUP_LISTENER,
                      useFactory: startScheduleWakeupListener,
                      inject: [
                          EffectHost,
                          PostgresEventBus,
                          ServiceScheduleWakeup,
                          AppLifecycle,
                      ],
                  },
                  {
                      provide: SERVICE_SCHEDULE_LOOP,
                      useFactory: startServiceScheduleScheduler,
                      inject: [EffectHost],
                  },
                  {
                      provide: DEPLOYMENT_SCHEDULE_LOOP,
                      useFactory: startDeploymentScheduleScheduler,
                      inject: [EffectHost],
                  },
              ]
            : []),
    ],
}, DatabasePort) {}
