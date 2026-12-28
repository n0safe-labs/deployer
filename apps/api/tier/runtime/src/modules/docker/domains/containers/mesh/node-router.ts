import '@orpc/effect/extensions/effect'

import { implement } from '@orpc/server'
import { Effect } from 'effect'

import type { DockerRuntimeEvent } from '@deployer/contracts-entities'
import { runtimeNodeContract } from '@deployer/runtime-contracts/mesh/index'

import type {
    LocalNodeOperations,
    LocalNodeOperationsRequirement,
} from './local-node-operations'
import type { Context } from 'effect'

/** What a node procedure may yield: the services the mesh call brings, this node's own. */
export type NodeRouterContext = {
    readonly 'effect/context': Context.Context<LocalNodeOperationsRequirement>
}

/** What this node adds to its answers for the mesh to follow: its own runtime events, as they happen. */
export type NodeEvents = {
    readonly stream: () => AsyncIteratorObject<DockerRuntimeEvent>
}

/**
 * What this node answers when the mesh asks about its own docker engine, as the runtime's node router.
 *
 * Each procedure is one local operation and nothing else: the answer carries no responder and no envelope, because the
 * mesh already pinned the call to this node. The operations are the same ones the old topic handlers used
 * (`LocalNodeOperations`), so the two surfaces answer identically until the old one is removed.
 *
 * Every procedure is an `.effect()` that yields its own operation. The mesh hands the call this service's Effect
 * context (`JoinServiceMeshOptions.effectContext`), so the procedure runs on the app's services rather than unwrapping
 * one for a Promise handler.
 */
export function buildNodeRouter(
    local: LocalNodeOperations,
    events: NodeEvents
) {
    const c = runtimeNodeContract
    // One context for the whole router: the only thing a node procedure may yield is this node's services.
    const node = implement(c).$context<NodeRouterContext>()

    return {
        containers: {
            list: node.containers.list.effect(function* ({ input }) {
                // `as const` keeps the two answers their own types; without it the iterable
                // overload widens both to one common type.
                const [page, daemonId] = yield* Effect.all([
                    local.listContainers(input),
                    local.getLocalDockerDaemonId(),
                ] as const).pipe(Effect.orDie)
                return { data: page.data, meta: page.meta, daemonId }
            }),
            inspect: node.containers.inspect.effect(function* ({ input }) {
                return {
                    detail: yield* local.inspectContainer(input.containerId).pipe(Effect.orDie),
                }
            }),
            catalog: node.containers.catalog.effect(function* () {
                return {
                    catalog: yield* local.getRuntimeCatalogSnapshot().pipe(Effect.orDie),
                }
            }),
        },
        runtime: {
            logs: node.runtime.logs.effect(function* ({ input }) {
                return yield* local.logsSnapshot(input).pipe(Effect.orDie)
            }),
            processes: node.runtime.processes.effect(function* ({ input }) {
                return yield* local.processes(input).pipe(Effect.orDie)
            }),
            processLogs: node.runtime.processLogs.effect(function* ({ input }) {
                return yield* local.processLogsSnapshot(input).pipe(Effect.orDie)
            }),
            files: node.runtime.files.effect(function* ({ input }) {
                return yield* local.listFiles(input).pipe(Effect.orDie)
            }),
            readFile: node.runtime.readFile.effect(function* ({ input }) {
                return yield* local.readFile(input).pipe(Effect.orDie)
            }),
            writeFile: node.runtime.writeFile.effect(function* ({ input }) {
                return yield* local.writeFile(input).pipe(Effect.orDie)
            }),
            deletePath: node.runtime.deletePath.effect(function* ({ input }) {
                return yield* local.deletePath(input).pipe(Effect.orDie)
            }),
            renamePath: node.runtime.renamePath.effect(function* ({ input }) {
                return yield* local.renamePath(input).pipe(Effect.orDie)
            }),
            createDirectory: node.runtime.createDirectory.effect(function* ({
                input,
            }) {
                return yield* local.createDirectory(input).pipe(Effect.orDie)
            }),
            terminalOpen: node.runtime.terminalOpen.effect(function* ({
                input,
            }) {
                return yield* local.openTerminal(input).pipe(Effect.orDie)
            }),
            terminalEvents: node.runtime.terminalEvents.effect(function* ({
                input,
            }) {
                return yield* local.terminalEvents(input).pipe(Effect.orDie)
            }),
            terminalInput: node.runtime.terminalInput.effect(function* ({
                input,
            }) {
                return yield* local.sendTerminalInput(input).pipe(Effect.orDie)
            }),
            terminalClose: node.runtime.terminalClose.effect(function* ({
                input,
            }) {
                return yield* local.closeTerminal(input).pipe(Effect.orDie)
            }),
        },
        events: {
            // The transport validates a streaming output as an `AsyncIteratorObject`, which is
            // what `NodeEvents.stream` hands back; there is no Stream conversion here because
            // this router is not served through the Nest boundary.
            stream: node.events.stream.effect(function* () {
                // A generator must yield; there is nothing to yield before the answer.
                yield* Effect.void
                return events.stream()
            }),
        },
        images: {
            inspect: node.images.inspect.effect(function* ({ input }) {
                return {
                    detail: yield* local.inspectImage(input.imageId).pipe(Effect.orDie),
                }
            }),
        },
    }
}

/** Every container id on this node, page by page: what a node announces to the mesh as the resources it holds. */
export const containerIds = (
    local: Pick<LocalNodeOperations, 'listContainers'>
): Effect.Effect<readonly string[], unknown> =>
    Effect.gen(function* () {
        const ids: string[] = []
        const limit = 500
        for (let offset = 0; ; offset += limit) {
            const page = yield* local.listContainers({ limit, offset })
            ids.push(...page.data.map((container) => container.id))
            if (!page.meta.hasMore) {
                return ids
            }
        }
    })
