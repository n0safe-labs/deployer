import { existsSync } from 'node:fs'

import { Context, Effect } from 'effect'
import z from 'zod/v4'

import { agentLink, createMeshClient } from '@deployer/mesh-client'
import '@orpc/effect/extensions/effect'
import {
    engineBrokerCreateContainerResultSchema,
    engineBrokerExecResultSchema,
    engineBrokerImageExistsResultSchema,
    engineBrokerInspectContainerResultSchema,
    engineBrokerListContainersResultSchema,
    engineBrokerListNetworksResultSchema,
    engineBrokerListServicesResultSchema,
    engineBrokerListTasksResultSchema,
    engineBrokerLogsResultSchema,
    engineBrokerNetworkExistsResultSchema,
    engineBrokerPullImageResultSchema,
    engineBrokerRemoveContainerResultSchema,
    engineBrokerRequestSchema,
    engineBrokerResponseSchema,
    engineBrokerStartContainerResultSchema,
    engineBrokerSwarmNodeIdResultSchema,
    type EngineBrokerCreateContainerRequest,
    type EngineBrokerCreateContainerResult,
    type EngineBrokerExecRequest,
    type EngineBrokerExecResult,
    type EngineBrokerImageExistsRequest,
    type EngineBrokerImageExistsResult,
    type EngineBrokerInspectContainerRequest,
    type EngineBrokerInspectContainerResult,
    type EngineBrokerListContainersResult,
    type EngineBrokerListNetworksResult,
    type EngineBrokerListServicesResult,
    type EngineBrokerListTasksRequest,
    type EngineBrokerListTasksResult,
    type EngineBrokerLogsRequest,
    type EngineBrokerLogsResult,
    type EngineBrokerNetworkExistsRequest,
    type EngineBrokerNetworkExistsResult,
    type EngineBrokerPullImageRequest,
    type EngineBrokerPullImageResult,
    type EngineBrokerRemoveContainerRequest,
    type EngineBrokerRemoveContainerResult,
    type EngineBrokerRequest,
    type EngineBrokerStartContainerRequest,
    type EngineBrokerStartContainerResult,
    type EngineBrokerSwarmNodeIdResult,
    type EngineBrokerSuccessResponse,
} from '@deployer/runtime-contracts/modules/engine-broker'

import {
    ENGINE_BROKER_CLIENT_DEPENDENCY,
    ENGINE_BROKER_CLIENT_MANUAL_PATH,
    ENGINE_BROKER_CLIENT_SOCKET_ENV,
    EngineBrokerClientError,
} from './engine-broker-client.errors'

import type { ClientContext, ClientLink } from '@orpc/client'

type AdminNodeAgentEngineBrokerApi = {
    readonly engineBroker: {
        readonly execute: (input: EngineBrokerRequest) => Promise<unknown>
    }
}

type Params<T extends EngineBrokerRequest> = Omit<T, 'capability' | 'verb'>

export type EngineBrokerClientOptions = {
    /** Explicit socket resolver; wins over `NODE_AGENT_ENGINE_BROKER_SOCKET`. */
    readonly socketPath?: () => string | undefined
    /** Test seam: build a link for the path instead of dialling the real socket. */
    readonly link?: (socketPath: string) => ClientLink<ClientContext>
    readonly timeoutMs?: number
    /** Test seam for the environment variable input. */
    readonly env?: Readonly<Record<string, string | undefined>>
}

export type EngineBrokerClientShape = {
    readonly execute: (
        request: EngineBrokerRequest
    ) => Effect.Effect<EngineBrokerSuccessResponse, EngineBrokerClientError>
    readonly inspectContainer: (
        input: Params<EngineBrokerInspectContainerRequest>
    ) => Effect.Effect<
        EngineBrokerInspectContainerResult,
        EngineBrokerClientError
    >
    readonly listContainers: () => Effect.Effect<
        EngineBrokerListContainersResult,
        EngineBrokerClientError
    >
    readonly logs: (
        input: Params<EngineBrokerLogsRequest>
    ) => Effect.Effect<EngineBrokerLogsResult, EngineBrokerClientError>
    readonly exec: (
        input: Params<EngineBrokerExecRequest>
    ) => Effect.Effect<EngineBrokerExecResult, EngineBrokerClientError>
    readonly createContainer: (
        input: Params<EngineBrokerCreateContainerRequest>
    ) => Effect.Effect<
        EngineBrokerCreateContainerResult,
        EngineBrokerClientError
    >
    readonly startContainer: (
        input: Params<EngineBrokerStartContainerRequest>
    ) => Effect.Effect<
        EngineBrokerStartContainerResult,
        EngineBrokerClientError
    >
    readonly removeContainer: (
        input: Params<EngineBrokerRemoveContainerRequest>
    ) => Effect.Effect<
        EngineBrokerRemoveContainerResult,
        EngineBrokerClientError
    >
    readonly imageExists: (
        input: Params<EngineBrokerImageExistsRequest>
    ) => Effect.Effect<EngineBrokerImageExistsResult, EngineBrokerClientError>
    readonly pullImage: (
        input: Params<EngineBrokerPullImageRequest>
    ) => Effect.Effect<EngineBrokerPullImageResult, EngineBrokerClientError>
    readonly networkExists: (
        input: Params<EngineBrokerNetworkExistsRequest>
    ) => Effect.Effect<EngineBrokerNetworkExistsResult, EngineBrokerClientError>
    readonly listNetworks: () => Effect.Effect<
        EngineBrokerListNetworksResult,
        EngineBrokerClientError
    >
    readonly swarmNodeId: () => Effect.Effect<
        EngineBrokerSwarmNodeIdResult,
        EngineBrokerClientError
    >
    readonly listServices: () => Effect.Effect<
        EngineBrokerListServicesResult,
        EngineBrokerClientError
    >
    readonly listTasks: (
        input: Params<EngineBrokerListTasksRequest>
    ) => Effect.Effect<EngineBrokerListTasksResult, EngineBrokerClientError>
}

const DEFAULT_TIMEOUT_MS = 5_000

function replaceControlCharacters(value: string): string {
    let result = ''
    for (const char of value) {
        const code = char.charCodeAt(0)
        result += code <= 0x1f || code === 0x7f ? ' ' : char
    }
    return result
}

function sanitize(value: string, maxLength = 300): string {
    return replaceControlCharacters(value)
        .replace(
            /\b([A-Za-z0-9_.-]*(?:token|secret|password|passwd|api[_-]?key|authorization)[A-Za-z0-9_.-]*\s*[=:]\s*)\S+/gi,
            '$1[REDACTED]'
        )
        .replace(/\b(Bearer)\s+\S+/gi, '$1 [REDACTED]')
        .slice(0, maxLength)
}

function describeError(error: unknown): string {
    if (error instanceof Error && error.message.length > 0) {
        return sanitize(error.message)
    }
    return 'the engine broker is unavailable or refused the request'
}

async function withTimeout<A>(
    promise: Promise<A>,
    timeoutMs: number
): Promise<A> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            promise,
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    reject(
                        new Error(
                            `the engine broker did not answer within ${String(timeoutMs)} ms`
                        )
                    )
                }, timeoutMs)
            }),
        ])
    } finally {
        if (timer !== undefined) clearTimeout(timer)
    }
}

function clientError(options: {
    readonly code: EngineBrokerClientError['code']
    readonly reason: string
    readonly dependency?: string
    readonly manualPath?: string
    readonly retryable: boolean
}): EngineBrokerClientError {
    return new EngineBrokerClientError({
        code: options.code,
        dependency: options.dependency ?? ENGINE_BROKER_CLIENT_DEPENDENCY,
        manualPath: options.manualPath ?? ENGINE_BROKER_CLIENT_MANUAL_PATH,
        reason: sanitize(options.reason, 512),
        retryable: options.retryable,
    })
}

type SocketResolution =
    | { readonly ok: true; readonly socketPath: string }
    | { readonly ok: false; readonly reason: string }

/**
 * Runtime client for the node engine capability broker.
 *
 * It dials only the dedicated broker socket (`NODE_AGENT_ENGINE_BROKER_SOCKET`
 * or explicit config) over the admin link. It has no DockerHost/docker.sock
 * fallback, validates every response and maps broker refusals to a typed
 * `EngineBrokerClientError` carrying the broker's dependency/manual path.
 */
export class EngineBrokerClient extends Context.Service<
    EngineBrokerClient,
    EngineBrokerClientShape
>()('runtime/EngineBrokerClient') {
    static readonly live = class EngineBrokerClientImpl implements EngineBrokerClientShape {
        private readonly timeoutMs: number

        constructor(private readonly options: EngineBrokerClientOptions = {}) {
            this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
        }

        execute(
            request: EngineBrokerRequest
        ): ReturnType<EngineBrokerClientShape['execute']> {
            return this.invoke(request, (response) => response)
        }

        inspectContainer(
            input: Params<EngineBrokerInspectContainerRequest>
        ): ReturnType<EngineBrokerClientShape['inspectContainer']> {
            const request: EngineBrokerRequest = {
                capability: 'containers.read',
                verb: 'inspectContainer',
                ...input,
            }
            return this.callResult(
                request,
                engineBrokerInspectContainerResultSchema
            )
        }

        listContainers(): ReturnType<
            EngineBrokerClientShape['listContainers']
        > {
            return this.callResult(
                {
                    capability: 'containers.read',
                    verb: 'listContainers',
                },
                engineBrokerListContainersResultSchema
            )
        }

        logs(
            input: Params<EngineBrokerLogsRequest>
        ): ReturnType<EngineBrokerClientShape['logs']> {
            const request: EngineBrokerRequest = {
                capability: 'containers.logs',
                verb: 'logs',
                ...input,
            }
            return this.callResult(request, engineBrokerLogsResultSchema)
        }

        exec(
            input: Params<EngineBrokerExecRequest>
        ): ReturnType<EngineBrokerClientShape['exec']> {
            const request: EngineBrokerRequest = {
                capability: 'containers.exec',
                verb: 'exec',
                ...input,
            }
            return this.callResult(request, engineBrokerExecResultSchema)
        }

        createContainer(
            input: Params<EngineBrokerCreateContainerRequest>
        ): ReturnType<EngineBrokerClientShape['createContainer']> {
            const request: EngineBrokerRequest = {
                capability: 'containers.lifecycle',
                verb: 'createContainer',
                ...input,
            }
            return this.callResult(
                request,
                engineBrokerCreateContainerResultSchema
            )
        }

        startContainer(
            input: Params<EngineBrokerStartContainerRequest>
        ): ReturnType<EngineBrokerClientShape['startContainer']> {
            const request: EngineBrokerRequest = {
                capability: 'containers.lifecycle',
                verb: 'startContainer',
                ...input,
            }
            return this.callResult(
                request,
                engineBrokerStartContainerResultSchema
            )
        }

        removeContainer(
            input: Params<EngineBrokerRemoveContainerRequest>
        ): ReturnType<EngineBrokerClientShape['removeContainer']> {
            const request: EngineBrokerRequest = {
                capability: 'containers.lifecycle',
                verb: 'removeContainer',
                ...input,
            }
            return this.callResult(
                request,
                engineBrokerRemoveContainerResultSchema
            )
        }

        imageExists(
            input: Params<EngineBrokerImageExistsRequest>
        ): ReturnType<EngineBrokerClientShape['imageExists']> {
            const request: EngineBrokerRequest = {
                capability: 'images.read',
                verb: 'imageExists',
                ...input,
            }
            return this.callResult(request, engineBrokerImageExistsResultSchema)
        }

        pullImage(
            input: Params<EngineBrokerPullImageRequest>
        ): ReturnType<EngineBrokerClientShape['pullImage']> {
            const request: EngineBrokerRequest = {
                capability: 'images.pull',
                verb: 'pullImage',
                ...input,
            }
            return this.callResult(request, engineBrokerPullImageResultSchema)
        }

        networkExists(
            input: Params<EngineBrokerNetworkExistsRequest>
        ): ReturnType<EngineBrokerClientShape['networkExists']> {
            const request: EngineBrokerRequest = {
                capability: 'networks.read',
                verb: 'networkExists',
                ...input,
            }
            return this.callResult(
                request,
                engineBrokerNetworkExistsResultSchema
            )
        }

        listNetworks(): ReturnType<EngineBrokerClientShape['listNetworks']> {
            return this.callResult(
                {
                    capability: 'networks.read',
                    verb: 'listNetworks',
                },
                engineBrokerListNetworksResultSchema
            )
        }

        swarmNodeId(): ReturnType<EngineBrokerClientShape['swarmNodeId']> {
            return this.callResult(
                {
                    capability: 'swarm.read',
                    verb: 'swarmNodeId',
                },
                engineBrokerSwarmNodeIdResultSchema
            )
        }

        listServices(): ReturnType<EngineBrokerClientShape['listServices']> {
            return this.callResult(
                {
                    capability: 'swarm.read',
                    verb: 'listServices',
                },
                engineBrokerListServicesResultSchema
            )
        }

        listTasks(
            input: Params<EngineBrokerListTasksRequest>
        ): ReturnType<EngineBrokerClientShape['listTasks']> {
            const request: EngineBrokerRequest = {
                capability: 'swarm.read',
                verb: 'listTasks',
                ...input,
            }
            return this.callResult(request, engineBrokerListTasksResultSchema)
        }

        private callResult<Out>(
            request: EngineBrokerRequest,
            schema: z.ZodType<Out>
        ): Effect.Effect<Out, EngineBrokerClientError> {
            return this.invoke(request, (response) => {
                const parsed = schema.safeParse(response.result)
                return parsed.success ? parsed.data : null
            })
        }

        private invoke<Out>(
            request: EngineBrokerRequest,
            parse: (response: EngineBrokerSuccessResponse) => Out | null
        ): Effect.Effect<Out, EngineBrokerClientError> {
            return Effect.gen({ self: this }, function* () {
                const validated = engineBrokerRequestSchema.safeParse(request)
                if (!validated.success) {
                    return yield* Effect.fail(
                        clientError({
                            code: 'invalid_request',
                            reason: 'Invalid engine broker request',
                            retryable: false,
                        })
                    )
                }
                const socket = this.resolveSocketPath()
                if (!socket.ok) {
                    return yield* Effect.fail(
                        clientError({
                            code: 'not_configured',
                            reason: socket.reason,
                            retryable: false,
                        })
                    )
                }
                const linkFactory = this.options.link
                if (
                    linkFactory === undefined &&
                    !existsSync(socket.socketPath)
                ) {
                    return yield* Effect.fail(
                        clientError({
                            code: 'unreachable',
                            reason: `Engine broker socket '${socket.socketPath}' is unavailable`,
                            retryable: true,
                        })
                    )
                }
                let link: ClientLink<ClientContext>
                try {
                    link =
                        linkFactory !== undefined
                            ? linkFactory(socket.socketPath)
                            : agentLink(socket.socketPath)
                } catch (cause) {
                    return yield* Effect.fail(
                        clientError({
                            code: 'unreachable',
                            reason: `Could not open the engine broker link: ${describeError(cause)}`,
                            retryable: true,
                        })
                    )
                }
                const raw = yield* Effect.tryPromise({
                    try: (signal) => this.send(link, validated.data, signal),
                    catch: (cause) =>
                        clientError({
                            code: 'unreachable',
                            reason: `Engine broker request failed: ${describeError(cause)}`,
                            retryable: true,
                        }),
                })
                const response = engineBrokerResponseSchema.safeParse(raw)
                if (!response.success) {
                    return yield* Effect.fail(
                        clientError({
                            code: 'invalid_response',
                            reason: 'Engine broker returned an invalid response',
                            retryable: false,
                        })
                    )
                }
                const payload = response.data
                if (!payload.ok) {
                    return yield* Effect.fail(
                        new EngineBrokerClientError({
                            code: payload.code,
                            dependency: payload.dependency,
                            manualPath: payload.manualPath,
                            reason: sanitize(payload.message, 512),
                            retryable: payload.retryable,
                        })
                    )
                }
                if (
                    payload.verb !== validated.data.verb ||
                    payload.capability !== validated.data.capability
                ) {
                    return yield* Effect.fail(
                        clientError({
                            code: 'invalid_response',
                            reason: 'Engine broker answered a different capability or verb',
                            retryable: false,
                        })
                    )
                }
                const parsed = parse(payload)
                if (parsed === null) {
                    return yield* Effect.fail(
                        clientError({
                            code: 'invalid_response',
                            reason: 'Engine broker response result is invalid',
                            retryable: false,
                        })
                    )
                }
                return parsed
            })
        }

        private resolveSocketPath(): SocketResolution {
            const explicit = this.options.socketPath?.()
            const env =
                this.options.env !== undefined
                    ? this.options.env[ENGINE_BROKER_CLIENT_SOCKET_ENV]
                    : (() => {
                           
                          return process.env[ENGINE_BROKER_CLIENT_SOCKET_ENV]
                      })()
            const raw =
                explicit !== undefined && explicit.trim().length > 0
                    ? explicit.trim()
                    : (env ?? '').trim()
            if (raw.length === 0) {
                return {
                    ok: false,
                    reason: `Engine broker socket is not configured (${ENGINE_BROKER_CLIENT_SOCKET_ENV})`,
                }
            }
            if (raw.includes('\0') || !raw.startsWith('/')) {
                return {
                    ok: false,
                    reason: 'Engine broker socket path is invalid',
                }
            }
            return { ok: true, socketPath: raw }
        }

        private async send(
            link: ClientLink<ClientContext>,
            request: EngineBrokerRequest,
            signal: AbortSignal
        ): Promise<unknown> {
            signal.throwIfAborted()
            const pooled = link as ClientLink<ClientContext> & {
                closeAll?: () => Promise<void>
            }
            try {
                const client =
                    createMeshClient<AdminNodeAgentEngineBrokerApi>(link)
                const result = await withTimeout(
                    Effect.runPromise(client.engineBroker.execute(request)),
                    this.timeoutMs
                )
                signal.throwIfAborted()
                return result
            } finally {
                if (typeof pooled.closeAll === 'function') {
                    await pooled.closeAll().catch(() => undefined)
                }
            }
        }
    }
}
