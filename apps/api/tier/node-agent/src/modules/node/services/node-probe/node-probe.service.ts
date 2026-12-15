import { performance } from 'node:perf_hooks'

import { Context, Duration, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type {
    NodeProbeInput,
    NodeProbeOutput,
} from '@deployer/node-agent-contracts'
import { nodeProbeOutputSchema } from '@deployer/node-agent-contracts'

import {
    DockerEngine,
    type ContainerLogSummary,
    type DockerEngineShape,
} from '../../../../network/doors/docker-engine/docker-engine'
import { AgentLinkFactory } from '../../../mesh/services/agent-link-factory.service'
import { NodeAgents } from '../../../mesh/services/node-agents/node-agents.service'
import { NodeIdentity } from '../../../mesh/services/node-identity.service'
import { RelaySettings } from '../../../mesh/services/relay-settings.service'

import {
    buildHttpProbeCommand,
    commandMatchesDeclaration,
    containerProbeUrlAllowed,
    healthLatencyMs,
    parseHttpStatus,
    probeMessage,
    probeStatusOfHealth,
    selectProbeContainer,
} from './node-probe.rules'

import type { ClientContext, ClientLink } from '@orpc/client'

/**
 * The in-container probe, on the node that owns the container.
 *
 * A fleet scheduler holds one link: its node's agent. This service is what the
 * agent does with a probe request. It never leaves the node to read another
 * node's engine: a request naming another node is forwarded over the agent's
 * own pooled link, exactly as a log stream is, and the target agent sees its own
 * id and reads its own Docker.
 *
 * When the caller does not know the node (the common case: a fleet sweep only
 * has a service id), the local agent checks its own engine first, then asks the
 * peers it knows, in a bounded sequential search. A positive answer is cached
 * for a minute so the next sweep goes straight to the right node.
 */

const FORWARDED_NODE_LIMIT = 8
const NODE_CACHE_TTL_MS = 60_000

type CacheEntry = { readonly nodeId: string; readonly expiresAt: number }

export type NodeProbeShape = {
    readonly exec: (
        input: NodeProbeInput
    ) => Effect.Effect<
        NodeProbeOutput,
        never,
        | DockerEngine
        | NodeIdentity
        | NodeAgents
        | AgentLinkFactory
        | RelaySettings
    >
}

const notFound = (nodeId: string): NodeProbeOutput => ({
    found: false,
    nodeId,
    container: null,
    healthy: false,
    status: 'unknown',
    message: 'the service has no container on this node',
    latencyMs: null,
    httpStatus: null,
    exitCode: null,
})

/** The one shape a Docker failure becomes: a probe that ran and did not answer. */
const probeFailure = (nodeId: string, message: string): NodeProbeOutput => ({
    found: true,
    nodeId,
    container: null,
    healthy: false,
    status: 'unhealthy',
    message,
    latencyMs: null,
    httpStatus: null,
    exitCode: null,
})

/** A probe that could not run as declared: not an outage, not a healthy. */
const probeUnknown = (nodeId: string, message: string): NodeProbeOutput => ({
    found: true,
    nodeId,
    container: null,
    healthy: false,
    status: 'unknown',
    message,
    latencyMs: null,
    httpStatus: null,
    exitCode: null,
})

/** The container name a probe reports: the engine's own name for it, not a label. */
const containerNameOf = (container: ContainerLogSummary): string =>
    container.names[0] ?? container.id

export class NodeProbe extends Context.Service<NodeProbe, NodeProbeShape>()(
    'node-agent/NodeProbe'
) {
    static readonly live = class NodeProbeImpl implements NodeProbeShape {
        constructor(
            private readonly cache = new Map<string, CacheEntry>(),
            /** A service no peer reported is not asked again for one TTL. */
            private readonly misses = new Map<string, number>()
        ) {}

        exec(input: NodeProbeInput): ReturnType<NodeProbeShape['exec']> {
            return Effect.gen({ self: this }, function* () {
                const self = yield* NodeIdentity
                const target = input.node
                if (target !== undefined && target !== self.nodeId) {
                    const forwarded = yield* this.forward(target, input)
                    return forwarded ?? notFound(target)
                }

                const local = yield* this.probeLocal(input, self.nodeId)
                if (local.found || target !== undefined) {
                    if (local.found) this.remember(input, self.nodeId)
                    return local
                }

                const missedUntil = this.misses.get(this.cacheKey(input))
                if (missedUntil !== undefined && missedUntil > Date.now()) {
                    return local
                }

                const cached = this.cachedNode(input)
                if (cached !== null && cached !== self.nodeId) {
                    const forwarded = yield* this.forward(cached, input)
                    if (forwarded?.found === true) return forwarded
                    this.cache.delete(this.cacheKey(input))
                }

                const agents = yield* NodeAgents
                const peers = (yield* agents.known())
                    .filter((peer) => peer.nodeId !== self.nodeId)
                    .slice(0, FORWARDED_NODE_LIMIT)
                for (const peer of peers) {
                    const forwarded = yield* this.forward(peer.nodeId, input)
                    if (forwarded?.found !== true) continue
                    this.remember(input, peer.nodeId)
                    return forwarded
                }
                this.misses.set(
                    this.cacheKey(input),
                    Date.now() + NODE_CACHE_TTL_MS
                )
                return local
            })
        }

        private probeLocal(
            input: NodeProbeInput,
            nodeId: string
        ): Effect.Effect<NodeProbeOutput, never, DockerEngine> {
            return Effect.gen(function* () {
                const docker = yield* DockerEngine
                const containers = yield* docker
                    .listContainers()
                    .pipe(
                        Effect.catch((error) =>
                            Effect.succeed<NodeProbeOutput>(
                                probeFailure(
                                    nodeId,
                                    `docker did not list containers: ${String(error.status)}`
                                )
                            )
                        )
                    )
                if (!Array.isArray(containers)) return containers
                const container = selectProbeContainer(containers, {
                    serviceId: input.serviceId,
                    ...(input.environment === undefined
                        ? {}
                        : { environment: input.environment }),
                })
                if (container === null) return notFound(nodeId)
                if (input.mode === 'health') {
                    return yield* probeHealth(docker, container, nodeId)
                }
                return yield* probeCommand(docker, container, input, nodeId)
            })
        }

        private forward(
            nodeId: string,
            input: NodeProbeInput
        ): Effect.Effect<
            NodeProbeOutput | null,
            never,
            NodeAgents | AgentLinkFactory | RelaySettings
        > {
            return Effect.gen(function* () {
                const agents = yield* NodeAgents
                const settings = yield* RelaySettings
                const link = yield* agents
                    .linkTo(nodeId)
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                if (link === null) return null
                return yield* callAgent(
                    link,
                    { ...input, node: nodeId },
                    settings.callTimeoutMs
                )
            })
        }

        private cacheKey(input: NodeProbeInput): string {
            return `${input.serviceId}\u0000${input.environment ?? ''}`
        }

        private cachedNode(input: NodeProbeInput): string | null {
            const key = this.cacheKey(input)
            const entry = this.cache.get(key)
            if (entry === undefined) return null
            if (entry.expiresAt <= Date.now()) {
                this.cache.delete(key)
                return null
            }
            return entry.nodeId
        }

        private remember(input: NodeProbeInput, nodeId: string): void {
            const key = this.cacheKey(input)
            this.misses.delete(key)
            this.cache.set(key, {
                nodeId,
                expiresAt: Date.now() + NODE_CACHE_TTL_MS,
            })
        }
    }
}

/** The Docker healthcheck already runs inside the container: read its verdict. */
function probeHealth(
    docker: DockerEngineShape,
    container: ContainerLogSummary,
    nodeId: string
) {
    return docker.inspectContainer(container.id).pipe(
        Effect.match({
            onFailure: (error) =>
                probeFailure(
                    nodeId,
                    `docker could not inspect the container: ${String(error.status)}`
                ),
            onSuccess: (inspected) => {
                if (inspected === null) return notFound(nodeId)
                const status = probeStatusOfHealth(inspected.health)
                return {
                    found: true,
                    nodeId,
                    container: containerNameOf(container),
                    healthy: status === 'healthy',
                    status,
                    message: probeMessage({
                        mode: 'health',
                        status,
                        exitCode: null,
                        timedOut: false,
                        httpStatus: null,
                    }),
                    latencyMs: healthLatencyMs(inspected.healthLog),
                    httpStatus: null,
                    exitCode: inspected.healthLog?.exitCode ?? null,
                } satisfies NodeProbeOutput
            },
        })
    )
}

/** A bounded shell probe inside the container. Exit 0 is healthy; anything else is not. */
function probeCommand(
    docker: DockerEngineShape,
    container: ContainerLogSummary,
    input: NodeProbeInput,
    nodeId: string
) {
    const command = commandOf(input)
    if (command === null) {
        return Effect.succeed(
            probeUnknown(nodeId, 'the probe declaration has no usable target')
        )
    }
    return Effect.gen(function* () {
        // A command probe may only re-run the healthcheck the container declares.
        // Without this check the allowlisted procedure would be arbitrary exec.
        if (input.mode === 'command') {
            const inspected = yield* docker
                .inspectContainer(container.id)
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (
                inspected === null ||
                !commandMatchesDeclaration(
                    inspected.healthcheckCommand,
                    command
                )
            ) {
                return probeUnknown(
                    nodeId,
                    'the container does not declare this probe command'
                )
            }
        }
        const started = performance.now()
        return yield* docker
            .execInContainer(
                container.id,
                command,
                input.timeoutSeconds * 1_000
            )
            .pipe(
                Effect.match({
                    onFailure: (error) =>
                        probeFailure(
                            nodeId,
                            `docker could not exec in the container: ${String(error.status)}`
                        ),
                    onSuccess: (result) => {
                        const httpStatus =
                            input.mode === 'http'
                                ? parseHttpStatus(result.output)
                                : null
                        const healthy =
                            !result.timedOut && result.exitCode === 0
                        const status = healthy ? 'healthy' : 'unhealthy'
                        return {
                            found: true,
                            nodeId,
                            container: containerNameOf(container),
                            healthy,
                            status,
                            message: probeMessage({
                                mode: input.mode,
                                status,
                                exitCode: result.exitCode,
                                timedOut: result.timedOut,
                                httpStatus,
                            }),
                            latencyMs: Math.max(
                                0,
                                Math.round(performance.now() - started)
                            ),
                            httpStatus,
                            exitCode: result.exitCode,
                        } satisfies NodeProbeOutput
                    },
                })
            )
    })
}

/** The command a mode runs; null when the declaration was refused. */
function commandOf(input: NodeProbeInput): string | null {
    if (input.mode === 'command') {
        return input.command !== undefined && !input.command.includes('\u0000')
            ? input.command
            : null
    }
    if (input.url === undefined) return null
    try {
        const url = new URL(input.url)
        if (!containerProbeUrlAllowed(url)) return null
        return buildHttpProbeCommand({
            url: url.toString(),
            method: input.method,
            expectedStatus: input.expectedStatus,
            expectedText: input.expectedText,
        })
    } catch {
        return null
    }
}

/** One forwarded call, parsed instead of trusted: the answer comes over a socket. */
function callAgent(
    link: ClientLink<ClientContext>,
    input: NodeProbeInput,
    timeoutMs: number
): Effect.Effect<NodeProbeOutput | null> {
    return fromAbortable(
        () => link.call(['probe', 'exec'], input, { context: {} }),
        () => null
    ).pipe(
        Effect.timeoutOption(Duration.millis(timeoutMs)),
        Effect.match({
            onFailure: () => null,
            onSuccess: (answer) => {
                const value = optionValue(answer)
                if (value === null) return null
                const parsed = nodeProbeOutputSchema.safeParse(value)
                return parsed.success ? parsed.data : null
            },
        })
    )
}

function optionValue(value: unknown): unknown {
    if (typeof value === 'object' && value !== null && '_tag' in value) {
        const option = value as {
            readonly _tag?: unknown
            readonly value?: unknown
        }
        if (option._tag === 'Some') return option.value
        if (option._tag === 'None') return null
    }
    return value
}
