import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import {
    createModuleContext,
    effectHostProvider,
    EffectHost,
    serviceLifecycle,
    type EffectHostShape,
} from '@deployer/nest-effect'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import {
    CoreEventStreamPoolService,
    type CoreEventStreamPoolServiceShape,
} from '@deployer/shared/core/modules/events/base/index'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'
import { isWorkerProcess } from '@deployer/shared/server'

import { DockerContainersModule } from '../domains/containers/docker-containers.module'
import { DockerContainerMetricsStreamService } from '../domains/containers/events/docker-container-metrics-stream.service'
import {
    DOCKER_NODE_MESH,
    type DockerNodeMesh,
} from '../domains/containers/mesh/docker-node-mesh'
import { DockerRepositoriesModule } from '../repositories/docker-repositories.module'
import { DockerRepository } from '../repositories/facade/docker.repository'

import { DockerRuntimeActivityPersistenceService } from './events/docker-runtime-activity-persistence.service'
import {
    DOCKER_RUNTIME_ACTIVITY_RETENTION_SCHEDULER,
    startDockerRuntimeActivityRetentionScheduler,
} from './events/docker-runtime-activity-retention.scheduler'
import { DockerRuntimeEventsSourceService } from './events/docker-runtime-events-source/docker-runtime-events-source.service'
import {
    DockerRuntimeEventsStreamService,
    type DockerRuntimeEventsStreamShape,
} from './events/docker-runtime-events-stream/docker-runtime-events-stream.service'
import { DockerRuntimeMeshRelayService } from './mesh/docker-runtime-mesh-relay.service'
import { DockerRuntimeStreamOrchestratorService } from './runtime/docker-runtime-stream-orchestrator.service'

export class DockerCommonModule extends createModuleContext({
    imports: [
        CoreDockerModule,
        EventsModule,
        DockerRepositoriesModule,
        DockerContainersModule,
    ],
    providers: [
        effectHostProvider(),
        {
            provide: DockerRuntimeEventsSourceService,
            useFactory: (
                engine: DockerEngineShape,
                pool: CoreEventStreamPoolServiceShape
            ) => new DockerRuntimeEventsSourceService(engine, pool),
            inject: [DockerEngine, CoreEventStreamPoolService],
        },
        {
            provide: DockerRuntimeMeshRelayService,
            useFactory: (
                runtimeEvents: DockerRuntimeEventsSourceService,
                mesh: DockerNodeMesh
            ) => new DockerRuntimeMeshRelayService(runtimeEvents, mesh),
            inject: [DockerRuntimeEventsSourceService, DOCKER_NODE_MESH],
        },
        {
            provide: DockerRuntimeEventsStreamService,
            useFactory: (relay: DockerRuntimeMeshRelayService) =>
                new DockerRuntimeEventsStreamService.live(relay),
            inject: [DockerRuntimeMeshRelayService],
        },
        {
            provide: DockerRuntimeActivityPersistenceService,
            useFactory: (
                events: DockerRuntimeEventsStreamShape,
                host: EffectHostShape
            ) => new DockerRuntimeActivityPersistenceService.live(events, host),
            inject: [DockerRuntimeEventsStreamService, EffectHost],
        },
        // Retention scheduling runs only in the standalone runtime worker.
        ...(isWorkerProcess('execution')
            ? [
                  {
                      // The other half of the writer's lifecycle: bound the table it writes to.
                      provide: DOCKER_RUNTIME_ACTIVITY_RETENTION_SCHEDULER,
                      useFactory: startDockerRuntimeActivityRetentionScheduler,
                      inject: [EffectHost],
                  },
              ]
            : []),
        {
            provide: DockerRuntimeStreamOrchestratorService,
            useFactory: (
                events: DockerRuntimeEventsStreamShape,
                host: EffectHostShape,
                metrics: DockerContainerMetricsStreamService,
                repository: DockerRepository
            ) =>
                new DockerRuntimeStreamOrchestratorService(
                    events,
                    host,
                    metrics,
                    repository
                ),
            inject: [
                DockerRuntimeEventsStreamService,
                EffectHost,
                DockerContainerMetricsStreamService,
                DockerRepository,
            ],
        },
        // The persistence is the one service lifetime here; the retention clock beside it owns its own
        // forked fiber (and stops it in `onModuleDestroy`), so it is not registered through serviceLifecycle.
        // Persistence lifecycle runs only in the standalone runtime worker.
        ...(isWorkerProcess('execution')
            ? [serviceLifecycle(DockerRuntimeActivityPersistenceService)]
            : []),
    ],
    exports: [
        DockerRuntimeEventsSourceService,
        DockerRuntimeMeshRelayService,
        DockerRuntimeEventsStreamService,
        DockerRuntimeActivityPersistenceService,
        DockerRuntimeStreamOrchestratorService,
    ],
}) {}
