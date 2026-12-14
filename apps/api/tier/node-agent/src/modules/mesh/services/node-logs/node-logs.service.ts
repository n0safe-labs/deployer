import { Context, Duration, Effect } from 'effect'

import type { NodeLogEvent, NodeLogInput } from '@deployer/node-agent-contracts'

import {
    DockerEngine,
    type ContainerLogSummary,
    type DockerEngineError,
} from '../../../../network/doors/docker-engine/docker-engine'
import { MeshLogForwardFailed, MeshNoNode } from '../../mesh.errors'

import { AgentLinkFactory } from '../agent-link-factory.service'
import { NodeAgents } from '../node-agents/node-agents.service'
import { NodeIdentity } from '../node-identity.service'
import { RelaySettings } from '../relay-settings.service'

import type { LogFrame } from '../../../../network/doors/log-frames/log-frames'

/** Where the peer router mounts this procedure: the same path on every agent. */
const STREAM_PATH = ['logs', 'stream']

const SWARM_SERVICE_LABEL = 'com.docker.swarm.service.name'
const COMPOSE_SERVICE_LABEL = 'com.docker.compose.service'

export type NodeLogsShape = {
    /**
     * One node's container output. `input.node` names the agent to read from; omitted/self streams this node's engine,
     * and another node's id is forwarded over the agent's own pooled link, never brokered through the service directory.
     */
    readonly stream: (
        input: NodeLogInput
    ) => Effect.Effect<
        AsyncGenerator<NodeLogEvent>,
        DockerEngineError | MeshNoNode | MeshLogForwardFailed,
        | DockerEngine
        | NodeIdentity
        | NodeAgents
        | AgentLinkFactory
        | RelaySettings
    >
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

/** Whether a container belongs to the engine service a selector names. */
export function containerMatchesService(
    container: ContainerLogSummary,
    service: string
): boolean {
    if (container.labels[SWARM_SERVICE_LABEL] === service) return true
    if (container.labels[COMPOSE_SERVICE_LABEL] === service) return true
    return container.names.some(
        (name) => name === service || name.startsWith(`${service}.`)
    )
}

/** Whether a container is the one an exact id or name selector names. */
export function containerMatchesName(
    container: ContainerLogSummary,
    selector: string
): boolean {
    return (
        container.id === selector ||
        container.names.some((name) => name === selector)
    )
}

/** The container a selector resolves to: a probe of exact id/name first, then a service match, preferring a running one. */
export function selectContainer(
    containers: readonly ContainerLogSummary[],
    selector: { readonly service?: string; readonly container?: string }
): ContainerLogSummary | null {
    let matches: readonly ContainerLogSummary[] = []
    if (selector.container !== undefined) {
        const exact = selector.container
        matches = containers.filter((container) =>
            containerMatchesName(container, exact)
        )
    } else if (selector.service !== undefined) {
        const service = selector.service
        matches = containers.filter((container) =>
            containerMatchesService(container, service)
        )
    }
    return matches.find((container) => container.running) ?? matches[0] ?? null
}

/** The local engine's frames as the contract's events, ending with one `ended` however the stream ends. */
async function* localEvents(
    frames: AsyncIterable<LogFrame>,
    container: string
): AsyncGenerator<NodeLogEvent> {
    try {
        for await (const frame of frames) {
            yield {
                type: 'line',
                container,
                stream: frame.stream,
                line: frame.line,
            }
        }
        yield { type: 'ended' }
    } catch (error) {
        yield { type: 'ended', reason: messageOf(error) }
    }
}

/** Another agent's events, passed through as they arrive; an early stop closes the remote stream. */
async function* forwardedEvents(
    events: AsyncIterable<NodeLogEvent>
): AsyncGenerator<NodeLogEvent> {
    const iterator = events[Symbol.asyncIterator]()
    try {
        for (;;) {
            const step = await iterator.next()
            if (step.done === true) return
            yield step.value
        }
    } finally {
        await iterator.return?.()
    }
}

/** One line field for the no-container answer, so the reader knows what was searched for. */
const selectorText = (input: NodeLogInput): string =>
    input.container !== undefined
        ? `container '${input.container}'`
        : `service '${input.service ?? ''}'`

/**
 * Container logs across the node mesh.
 *
 * The local agent is the only link a service holds, so this is where a log request is pointed at the node that owns the
 * container. A remote call is pinned (`node`) and sent over the agent's own pooled link to the target's peer door; it is
 * never resolved through the service directory, because a node's agent is not a service replica. The target's handler
 * sees its own id in `node` and reads its Docker engine.
 */
export class NodeLogs extends Context.Service<NodeLogs, NodeLogsShape>()(
    'node-agent/NodeLogs'
) {
    static readonly live = class NodeLogsImpl implements NodeLogsShape {
        stream(input: NodeLogInput): ReturnType<NodeLogsShape['stream']> {
            return Effect.gen(function* () {
                const self = yield* NodeIdentity

                if (input.node !== undefined && input.node !== self.nodeId) {
                    const nodeId = input.node
                    const link = yield* (yield* NodeAgents).linkTo(nodeId)
                    const settings = yield* RelaySettings
                    const events = yield* Effect.tryPromise({
                        try: () =>
                            link.call(
                                STREAM_PATH,
                                { ...input, node: nodeId },
                                { context: {} }
                            ) as Promise<AsyncIterable<NodeLogEvent>>,
                        catch: (error) =>
                            new MeshLogForwardFailed({
                                nodeId,
                                reason: messageOf(error),
                            }),
                    }).pipe(
                        Effect.timeoutOrElse({
                            duration: Duration.millis(settings.callTimeoutMs),
                            orElse: () =>
                                Effect.fail(
                                    new MeshLogForwardFailed({
                                        nodeId,
                                        reason: 'the node did not answer in time',
                                    })
                                ),
                        })
                    )
                    return forwardedEvents(events)
                }

                const docker = yield* DockerEngine
                const containers = yield* docker.listContainers()
                const target = selectContainer(containers, input)
                if (target === null) {
                    return (async function* (): AsyncGenerator<NodeLogEvent> {
                        // A generator that only ends still has to be async to match the contract's iterator.
                        await Promise.resolve()
                        yield {
                            type: 'ended',
                            reason: `No ${selectorText(input)} on node ${self.nodeId}.`,
                        }
                    })()
                }
                const frames = yield* docker.containerLogs(target.id, {
                    tail: input.tail,
                    follow: input.follow,
                    ...(input.since === undefined
                        ? {}
                        : { since: input.since }),
                })
                return localEvents(frames, target.names[0] ?? target.id)
            })
        }
    }
}
