import { createModuleContext } from '@deployer/nest-effect'
import { EnvModule, EnvService } from '@deployer/shared/config/env/env.module'
import { ConfigurationCoreModule } from '@deployer/shared/core/modules/configuration/configuration-core.module'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import { ProjectCoreModule } from '@deployer/shared/core/modules/project/project-core.module'

import { RuntimeDb } from '../../core/database/runtime-db'
import { DeploymentDomainModule } from '../deployment/deployment.module'
import { DeploymentRepository } from '../deployment/repositories/deployment.repository'
import { KubernetesClusterRepository } from '../runners/kubernetes/registry/kubernetes-cluster.repository'
import { KubernetesClusterRegistry } from '../runners/kubernetes/registry/kubernetes-cluster-registry.service'
import { RunnerEnvPort } from '../runners/runners.ports'
import { ServiceScheduleRepository } from '../schedules/repositories/service-schedule.repository'
import { ScheduleDeploymentPort } from '../schedules/schedule.ports'

import { ScheduleExecutorAdapters } from './schedule-executor.adapters'
import { ScheduleExecutorRepository } from './schedule-executor.repository'
import { ScheduleExecutorService } from './schedule-executor.service'
import { ScheduleExecutorSource } from './schedule-executor.source'
import { ScheduleExecutorsController } from './schedule-executors.controller'

/**
 * H09 F3: Kubernetes CronJob / Nomad periodic job schedule executors.
 *
 * Dedicated module so the existing schedules module stays untouched until the
 * primary applies the registration snippet. It re-provides the existing
 * repositories/tags it reads (schedule repository, deployment port, cluster
 * registry, env port) and owns the persisted mapping + operation ledger.
 */
export class ScheduleExecutorsModule extends createModuleContext({
    imports: [
        DatabaseModule,
        EnvModule,
        ProjectCoreModule,
        ConfigurationCoreModule,
        DeploymentDomainModule,
    ],
    controllers: [ScheduleExecutorsController],
    providers: [
        { provide: RuntimeDb, useValue: RuntimeDb.live },
        { provide: RunnerEnvPort, useExisting: EnvService },
        {
            provide: ServiceScheduleRepository,
            useClass: ServiceScheduleRepository.live,
        },
        {
            provide: ScheduleDeploymentPort,
            useExisting: DeploymentRepository,
        },
        {
            provide: KubernetesClusterRepository,
            useClass: KubernetesClusterRepository.live,
        },
        {
            provide: KubernetesClusterRegistry,
            useClass: KubernetesClusterRegistry.live,
        },
        {
            provide: ScheduleExecutorRepository,
            useClass: ScheduleExecutorRepository.live,
        },
        {
            provide: ScheduleExecutorSource,
            useClass: ScheduleExecutorSource.live,
        },
        {
            provide: ScheduleExecutorAdapters,
            useClass: ScheduleExecutorAdapters.live,
        },
        {
            provide: ScheduleExecutorService,
            useClass: ScheduleExecutorService.live,
        },
    ],
}) {}
