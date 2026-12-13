import { Effect } from 'effect'

import type {
    DockerContainerInspectDetail,
    DockerImageInspectDetail,
} from '@deployer/contracts-entities'
import type { DockerEngine } from '@deployer/docker'

import { DockerContainerOps } from '../runtime/docker-container-ops/docker-container-ops'
import { DockerTerminalSessions } from '../runtime/docker-terminal-sessions'

import type {
    DockerContainerListRequestPayload,
    DockerContainerListResponsePayload,
    DockerRuntimeCatalogResponsePayload,
} from './node-mesh-types'
import type {
    DockerContainerCreateDirectoryRequestPayload,
    DockerContainerDeletePathRequestPayload,
    DockerContainerFilesSnapshot,
    DockerContainerFilesSnapshotRequestPayload,
    DockerContainerLogsSnapshot,
    DockerContainerLogsSnapshotRequestPayload,
    DockerContainerMutationAck,
    DockerContainerProcessLogsSnapshotRequestPayload,
    DockerContainerProcessesSnapshot,
    DockerContainerProcessesSnapshotRequestPayload,
    DockerContainerReadFileSnapshot,
    DockerContainerReadFileSnapshotRequestPayload,
    DockerContainerRenamePathRequestPayload,
    DockerContainerTerminalCloseRequestPayload,
    DockerContainerTerminalEventsRequestPayload,
    DockerContainerTerminalEventsSnapshot,
    DockerContainerTerminalInputRequestPayload,
    DockerContainerTerminalOpenRequestPayload,
    DockerContainerTerminalOpenResult,
    DockerContainerWriteFileRequestPayload,
} from './node-mesh-types'
import type { DockerRepository } from '../../../repositories/facade/docker.repository'

type Ack = DockerContainerMutationAck

/**
 * What the mesh's node procedures need from the Effect context.
 *
 * The mesh call carries the service's own context (see `JoinServiceMeshOptions.effectContext`), so a node operation
 * runs on the app's services instead of being unwrapped for a Promise handler.
 */
export type LocalNodeOperationsRequirement =
    DockerEngine | DockerContainerOps | DockerTerminalSessions

/** The local operations the mesh asks of this node. Every one is an Effect, never a Promise face over one. */
export type LocalNodeOperations = {
    readonly listContainers: (
        query: DockerContainerListRequestPayload['query']
    ) => Effect.Effect<
        Pick<DockerContainerListResponsePayload, 'data' | 'meta'>,
        unknown
    >
    readonly getLocalDockerDaemonId: () => Effect.Effect<string | null, unknown>
    readonly inspectContainer: (
        containerId: string
    ) => Effect.Effect<DockerContainerInspectDetail, unknown>
    readonly getRuntimeCatalogSnapshot: () => Effect.Effect<
        DockerRuntimeCatalogResponsePayload['catalog'],
        unknown
    >
    readonly inspectImage: (
        imageId: string
    ) => Effect.Effect<DockerImageInspectDetail, unknown>
    readonly logsSnapshot: (
        query: DockerContainerLogsSnapshotRequestPayload['query']
    ) => Effect.Effect<
        DockerContainerLogsSnapshot,
        unknown,
        LocalNodeOperationsRequirement
    >
    readonly processes: (
        query: DockerContainerProcessesSnapshotRequestPayload['query']
    ) => Effect.Effect<
        DockerContainerProcessesSnapshot,
        unknown,
        LocalNodeOperationsRequirement
    >
    readonly processLogsSnapshot: (
        query: DockerContainerProcessLogsSnapshotRequestPayload['query']
    ) => Effect.Effect<
        DockerContainerLogsSnapshot,
        unknown,
        LocalNodeOperationsRequirement
    >
    readonly listFiles: (
        query: DockerContainerFilesSnapshotRequestPayload['query']
    ) => Effect.Effect<
        DockerContainerFilesSnapshot,
        unknown,
        LocalNodeOperationsRequirement
    >
    readonly readFile: (
        query: DockerContainerReadFileSnapshotRequestPayload['query']
    ) => Effect.Effect<
        DockerContainerReadFileSnapshot,
        unknown,
        LocalNodeOperationsRequirement
    >
    readonly writeFile: (
        body: DockerContainerWriteFileRequestPayload['body']
    ) => Effect.Effect<Ack, unknown, LocalNodeOperationsRequirement>
    readonly deletePath: (
        body: DockerContainerDeletePathRequestPayload['body']
    ) => Effect.Effect<Ack, unknown, LocalNodeOperationsRequirement>
    readonly renamePath: (
        body: DockerContainerRenamePathRequestPayload['body']
    ) => Effect.Effect<Ack, unknown, LocalNodeOperationsRequirement>
    readonly createDirectory: (
        body: DockerContainerCreateDirectoryRequestPayload['body']
    ) => Effect.Effect<Ack, unknown, LocalNodeOperationsRequirement>
    readonly openTerminal: (
        body: DockerContainerTerminalOpenRequestPayload['body']
    ) => Effect.Effect<
        DockerContainerTerminalOpenResult,
        unknown,
        LocalNodeOperationsRequirement
    >
    readonly terminalEvents: (
        query: DockerContainerTerminalEventsRequestPayload['query']
    ) => Effect.Effect<
        DockerContainerTerminalEventsSnapshot,
        unknown,
        LocalNodeOperationsRequirement
    >
    readonly sendTerminalInput: (
        body: DockerContainerTerminalInputRequestPayload['body']
    ) => Effect.Effect<Ack, unknown, LocalNodeOperationsRequirement>
    readonly closeTerminal: (
        body: DockerContainerTerminalCloseRequestPayload['body']
    ) => Effect.Effect<Ack, unknown, LocalNodeOperationsRequirement>
}

/** DI token for this node's local operations: the answers the node router serves. */
export const LOCAL_NODE_OPERATIONS = Symbol('runtime:local-node-operations')

/**
 * This node's own operations, as the mesh asks for them.
 *
 * The container operations and terminal sessions are yielded at the point each operation runs, so a node procedure
 * declares what it needs instead of the router unwrapping an Effect for a Promise handler. The engine reads are the
 * repository's Promises, converted here with `tryPromise` so a rejection stays in the error channel.
 *
 * The repository is a constructor argument: the module builds the operations once next to the port they answer.
 */
export class LocalNodeOperationsImpl implements LocalNodeOperations {
    constructor(
        private readonly repository: Pick<
            DockerRepository,
            | 'listContainers'
            | 'getLocalDockerDaemonId'
            | 'inspectContainer'
            | 'getRuntimeCatalogSnapshot'
            | 'inspectImage'
        >
    ) {}

    private read<A>(use: () => Promise<A>): Effect.Effect<A, unknown> {
        return Effect.tryPromise({ try: use, catch: (error) => error })
    }

    private ops<A>(
        use: (
            ops: DockerContainerOps['Service']
        ) => Effect.Effect<A, unknown, DockerEngine>
    ): Effect.Effect<A, unknown, DockerEngine | DockerContainerOps> {
        return Effect.flatMap(DockerContainerOps, use)
    }

    private sessions<A>(
        use: (
            sessions: DockerTerminalSessions['Service']
        ) => Effect.Effect<A, unknown, DockerEngine>
    ): Effect.Effect<A, unknown, DockerEngine | DockerTerminalSessions> {
        return Effect.flatMap(DockerTerminalSessions, use)
    }

    listContainers(
        query: DockerContainerListRequestPayload['query']
    ): ReturnType<LocalNodeOperations['listContainers']> {
        return this.read(() => this.repository.listContainers(query))
    }

    getLocalDockerDaemonId(): ReturnType<
        LocalNodeOperations['getLocalDockerDaemonId']
    > {
        return this.read(() => this.repository.getLocalDockerDaemonId())
    }

    inspectContainer(
        containerId: string
    ): ReturnType<LocalNodeOperations['inspectContainer']> {
        return this.read(() => this.repository.inspectContainer(containerId))
    }

    getRuntimeCatalogSnapshot(): ReturnType<
        LocalNodeOperations['getRuntimeCatalogSnapshot']
    > {
        return this.read(() => this.repository.getRuntimeCatalogSnapshot())
    }

    inspectImage(
        imageId: string
    ): ReturnType<LocalNodeOperations['inspectImage']> {
        return this.read(() => this.repository.inspectImage(imageId))
    }

    logsSnapshot(
        query: DockerContainerLogsSnapshotRequestPayload['query']
    ): ReturnType<LocalNodeOperations['logsSnapshot']> {
        return this.ops((o) => o.logsSnapshot(query))
    }

    processes(
        query: DockerContainerProcessesSnapshotRequestPayload['query']
    ): ReturnType<LocalNodeOperations['processes']> {
        return this.ops((o) => o.processes(query))
    }

    processLogsSnapshot(
        query: DockerContainerProcessLogsSnapshotRequestPayload['query']
    ): ReturnType<LocalNodeOperations['processLogsSnapshot']> {
        return this.ops((o) => o.processLogsSnapshot(query))
    }

    listFiles(
        query: DockerContainerFilesSnapshotRequestPayload['query']
    ): ReturnType<LocalNodeOperations['listFiles']> {
        return this.ops((o) => o.listFiles(query))
    }

    readFile(
        query: DockerContainerReadFileSnapshotRequestPayload['query']
    ): ReturnType<LocalNodeOperations['readFile']> {
        return this.ops((o) => o.readFile(query))
    }

    writeFile(
        body: DockerContainerWriteFileRequestPayload['body']
    ): ReturnType<LocalNodeOperations['writeFile']> {
        return this.ops((o) => o.writeFile(body))
    }

    deletePath(
        body: DockerContainerDeletePathRequestPayload['body']
    ): ReturnType<LocalNodeOperations['deletePath']> {
        return this.ops((o) => o.deletePath(body))
    }

    renamePath(
        body: DockerContainerRenamePathRequestPayload['body']
    ): ReturnType<LocalNodeOperations['renamePath']> {
        return this.ops((o) => o.renamePath(body))
    }

    createDirectory(
        body: DockerContainerCreateDirectoryRequestPayload['body']
    ): ReturnType<LocalNodeOperations['createDirectory']> {
        return this.ops((o) => o.createDirectory(body))
    }

    openTerminal(
        body: DockerContainerTerminalOpenRequestPayload['body']
    ): ReturnType<LocalNodeOperations['openTerminal']> {
        return this.sessions((s) => s.open(body))
    }

    terminalEvents(
        query: DockerContainerTerminalEventsRequestPayload['query']
    ): ReturnType<LocalNodeOperations['terminalEvents']> {
        return this.sessions((s) => s.events(query))
    }

    sendTerminalInput(
        body: DockerContainerTerminalInputRequestPayload['body']
    ): ReturnType<LocalNodeOperations['sendTerminalInput']> {
        return this.sessions((s) => s.sendInput(body))
    }

    closeTerminal(
        body: DockerContainerTerminalCloseRequestPayload['body']
    ): ReturnType<LocalNodeOperations['closeTerminal']> {
        return this.sessions((s) => s.close(body))
    }
}
