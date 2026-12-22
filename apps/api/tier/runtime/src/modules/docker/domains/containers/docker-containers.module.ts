import { Effect } from 'effect'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import { createModuleContext, effectHostProvider } from '@deployer/nest-effect'
import { DatabaseModule } from '@deployer/shared/core/modules/database/database.module'
import {
    GlobalDatabaseService,
    type GlobalDatabaseServiceShape,
} from '@deployer/shared/core/modules/database/services/global-database.service'
import { CoreDockerModule } from '@deployer/shared/core/modules/docker/docker.module'
import {
    CoreEventStreamPoolService,
    type CoreEventStreamPoolServiceShape,
} from '@deployer/shared/core/modules/events/base/index'
import { EventsModule } from '@deployer/shared/core/modules/events/events.module'

import { runtimeReplicaId } from '../../../../core/mesh/runtime-replica-id'
import { DockerRepositoriesModule } from '../../repositories/docker-repositories.module'
import { DockerRepository } from '../../repositories/facade/docker.repository'

import {
    ContainerMetricHistoryRepository,
    DrizzleContainerMetricHistoryRepository,
} from './events/container-metric-history.repository'
import { DockerContainerMetricsStreamService } from './events/docker-container-metrics-stream.service'
import {
    DOCKER_NODE_MESH,
    NODE_AGENT,
    dockerNodeMeshOver,
    type NodeAgent,
} from './mesh/docker-node-mesh'
import {
    LOCAL_NODE_OPERATIONS,
    LocalNodeOperationsImpl,
} from './mesh/local-node-operations'
import {
    ContainersLocalPort,
    ContainersMeshPort,
    DockerContainerResolution,
} from './orchestration/docker-container-resolution/docker-container-resolution'
import { DockerContainers } from './orchestration/docker-containers/docker-containers.service'
import { DockerContainersOrchestratorService } from './orchestration/docker-containers-orchestrator.service'
import {
    ContainerAccessMeshPort,
    DockerContainerAccess,
} from './runtime/docker-container-access/docker-container-access'
import { DockerContainerOps } from './runtime/docker-container-ops/docker-container-ops'
import { containerStreamsOver } from './runtime/docker-container-streams'
import {
    createDockerTerminalSessions,
    DockerTerminalSessions,
} from './runtime/docker-terminal-sessions'
import {
    DrizzleTerminalHistoryRepository,
    TerminalHistoryRepository,
} from './runtime/terminal-history/terminal-history.repository'

export class DockerContainersModule extends createModuleContext({
    imports: [
        CoreDockerModule,
        EventsModule,
        DockerRepositoriesModule,
        DatabaseModule,
    ],
    providers: [
        effectHostProvider(),
        // Built by factories rather than by decorator: they take collaborators, not Nest metadata.
        { provide: DockerContainerOps, useClass: DockerContainerOps.live },
        {
            provide: TerminalHistoryRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new DrizzleTerminalHistoryRepository(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: ContainerMetricHistoryRepository,
            useFactory: (database: GlobalDatabaseServiceShape) =>
                new DrizzleContainerMetricHistoryRepository(database),
            inject: [GlobalDatabaseService],
        },
        {
            provide: DockerTerminalSessions,
            useFactory: (history: TerminalHistoryRepository['Service']) =>
                createDockerTerminalSessions({
                    createSession: (session) =>
                        Effect.runPromise(history.createSession(session)),
                    appendEvent: (event) =>
                        Effect.runPromise(history.appendEvent(event)),
                    closeSession: (input) =>
                        Effect.runPromise(history.closeSession(input)),
                }),
            inject: [TerminalHistoryRepository],
        },
        { provide: ContainerAccessMeshPort, useExisting: DOCKER_NODE_MESH },
        {
            provide: DockerContainerAccess,
            useClass: DockerContainerAccess.live,
        },
        {
            provide: DockerContainerMetricsStreamService,
            useFactory: (
                engine: DockerEngineShape,
                pool: CoreEventStreamPoolServiceShape,
                history: ContainerMetricHistoryRepository['Service']
            ) =>
                new DockerContainerMetricsStreamService(engine, pool, {
                    recordSamples: (samples) =>
                        Effect.runPromise(history.recordSamples(samples)),
                    pruneOlderThan: (cutoff) =>
                        Effect.runPromise(history.pruneOlderThan(cutoff)),
                }),
            inject: [
                DockerEngine,
                CoreEventStreamPoolService,
                ContainerMetricHistoryRepository,
            ],
        },
        // The runtime asks the other nodes through the agent of its own node. The holder is empty until `joinRuntimeMesh` fills it,
        // and a runtime with no agent is simply alone on its node: every question to the mesh answers with nobody.
        {
            provide: NODE_AGENT,
            useFactory: (): NodeAgent => ({
                link: undefined,
                selfReplicaId: runtimeReplicaId(),
            }),
        },
        {
            provide: DOCKER_NODE_MESH,
            useFactory: (holder: NodeAgent) => dockerNodeMeshOver(holder),
            inject: [NODE_AGENT],
        },
        // Container resolution is a constant Effect service; the Nest providers it reads come in as ports.
        { provide: ContainersMeshPort, useExisting: DOCKER_NODE_MESH },
        { provide: ContainersLocalPort, useExisting: DockerRepository },
        {
            provide: DockerContainerResolution,
            useClass: DockerContainerResolution.live,
        },
        {
            provide: LOCAL_NODE_OPERATIONS,
            useFactory: (repository: DockerRepository) =>
                new LocalNodeOperationsImpl(repository),
            inject: [DockerRepository],
        },
        // The container surface: unary calls live on `DockerContainers` (each yields its
        // collaborator); the streams are Streams, so the adapter needs no host and no
        // runtime — the procedures provide their own environment.
        {
            provide: DockerContainersOrchestratorService,
            useFactory: () =>
                new DockerContainersOrchestratorService.live(
                    containerStreamsOver()
                ),
        },
        // `useClass`, not `useValue`: the container must hand the procedures an INSTANCE. With the
        // class as the value, `containers.runAction` was undefined and every container action died
        // with `is not a function` (the fleet's Stop/Start/Remove answered 500).
        { provide: DockerContainers, useClass: DockerContainers.live },
    ],
    exports: [
        LOCAL_NODE_OPERATIONS,
        NODE_AGENT,
        DOCKER_NODE_MESH,
        DockerContainerMetricsStreamService,
        DockerContainerResolution,
        DockerContainersOrchestratorService,
        DockerContainers,
        // The ports `DockerContainerResolution` and `DockerContainerAccess` read: a controller hands them back through
        // `Effect.context` inside its own module scope, so the module that provides them must export them.
        ContainersMeshPort,
        ContainersLocalPort,
        DockerContainerAccess,
        ContainerAccessMeshPort,
        DockerContainerOps,
        DockerTerminalSessions,
        TerminalHistoryRepository,
        ContainerMetricHistoryRepository,
    ],
}) {}
