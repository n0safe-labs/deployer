import { Effect } from 'effect'

import type {
    DockerContainerInspectDetail,
    DockerImageInspectDetail,
} from '@deployer/contracts-entities'
import type { DockerEngine } from '@deployer/docker'

import { DockerContainerOps } from '../runtime/docker-container-ops'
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
 */
export function makeLocalNodeOperations(
    repository: Pick<
        DockerRepository,
        | 'listContainers'
        | 'getLocalDockerDaemonId'
        | 'inspectContainer'
        | 'getRuntimeCatalogSnapshot'
        | 'inspectImage'
    >
): LocalNodeOperations {
    const read = <A>(use: () => Promise<A>): Effect.Effect<A, unknown> =>
        Effect.tryPromise({ try: use, catch: (error) => error })

    const ops = <A>(
        use: (
            ops: DockerContainerOps['Service']
        ) => Effect.Effect<A, unknown, DockerEngine>
    ) => Effect.flatMap(DockerContainerOps, use)

    const sessions = <A>(
        use: (
            sessions: DockerTerminalSessions['Service']
        ) => Effect.Effect<A, unknown, DockerEngine>
    ) => Effect.flatMap(DockerTerminalSessions, use)

    return {
        listContainers: (query) => read(() => repository.listContainers(query)),
        getLocalDockerDaemonId: () =>
            read(() => repository.getLocalDockerDaemonId()),
        inspectContainer: (containerId) =>
            read(() => repository.inspectContainer(containerId)),
        getRuntimeCatalogSnapshot: () =>
            read(() => repository.getRuntimeCatalogSnapshot()),
        inspectImage: (imageId) => read(() => repository.inspectImage(imageId)),
        logsSnapshot: (query) => ops((o) => o.logsSnapshot(query)),
        processes: (query) => ops((o) => o.processes(query)),
        processLogsSnapshot: (query) =>
            ops((o) => o.processLogsSnapshot(query)),
        listFiles: (query) => ops((o) => o.listFiles(query)),
        readFile: (query) => ops((o) => o.readFile(query)),
        writeFile: (body) => ops((o) => o.writeFile(body)),
        deletePath: (body) => ops((o) => o.deletePath(body)),
        renamePath: (body) => ops((o) => o.renamePath(body)),
        createDirectory: (body) => ops((o) => o.createDirectory(body)),
        openTerminal: (body) => sessions((s) => s.open(body)),
        terminalEvents: (query) => sessions((s) => s.events(query)),
        sendTerminalInput: (body) => sessions((s) => s.sendInput(body)),
        closeTerminal: (body) => sessions((s) => s.close(body)),
    }
}
