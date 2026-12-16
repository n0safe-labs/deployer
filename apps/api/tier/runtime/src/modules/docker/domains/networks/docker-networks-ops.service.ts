/**
 * Docker network operations (create/remove/connect/disconnect) over the raw dockerode connection
 * the host owns. Every failure is mapped to the typed DockerError the contract declares:
 * DockerNotFound, DockerInvalid, DockerConflict or DockerUnavailable.
 */
import { Context, Effect } from 'effect'
import z from 'zod/v4'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    DockerConflict,
    DockerHost,
    DockerInvalid,
    DockerNotFound,
    DockerUnavailable,
    type DockerError,
} from '@deployer/docker'
import type {
    DockerNetworkConnectBodyInput,
    DockerNetworkCreated,
    DockerNetworkCreateBodyInput,
    DockerNetworkDisconnectBodyInput,
    DockerNetworkRemoveBodyInput,
} from '@deployer/runtime-contracts/modules/docker/networks/mutations'

const BUILTIN_NETWORKS = new Set(['bridge', 'host', 'none', 'ingress'])
const ALLOWED_DRIVERS = new Set(['bridge', 'overlay'])

const describe = (cause: unknown): string => {
    if (cause instanceof Error && cause.message !== '') return cause.message
    if (typeof cause === 'object' && cause !== null) {
        const json = (cause as { json?: unknown }).json
        if (
            typeof json === 'object' &&
            json !== null &&
            typeof (json as { message?: unknown }).message === 'string'
        ) {
            return (json as { message: string }).message
        }
        if (typeof (cause as { message?: unknown }).message === 'string') {
            return (cause as { message: string }).message
        }
    }
    return String(cause)
}

const statusOf = (cause: unknown): number | undefined =>
    typeof cause === 'object' && cause !== null
        ? (cause as { statusCode?: unknown }).statusCode === undefined
            ? undefined
            : Number((cause as { statusCode?: unknown }).statusCode)
        : undefined

export function mapDockerNetworkError(
    cause: unknown,
    operation: string,
    resource?: string
): DockerError {
    const status = statusOf(cause)
    const message = describe(cause)
    const lower = message.toLowerCase()
    if (status === 404 || /no such (network|container)|not found/.test(lower)) {
        return new DockerNotFound({
            resource: resource ?? `network (${operation})`,
            cause,
        })
    }
    if (
        status === 409 ||
        status === 403 ||
        /already exists|already (connected|attached)|is in use|has active endpoints|active endpoints|endpoint with name|not connected|refuse to remove/.test(
            lower
        )
    ) {
        return new DockerConflict({
            reason: message || `Docker refused to ${operation}`,
            cause,
        })
    }
    if (
        status === 400 ||
        /invalid|bad parameter|is not a valid|cannot/.test(lower)
    ) {
        return new DockerInvalid({
            reason: message || `Docker could not ${operation}`,
            cause,
        })
    }
    return new DockerUnavailable({
        reason: `Failed to ${operation}: ${message || 'Docker engine error'}`,
        cause,
    })
}

const dockerCall = <A>(
    operation: string,
    resource: string | undefined,
    run: (signal: AbortSignal) => Promise<A>
): Effect.Effect<A, DockerError> =>
    fromAbortable(run, (cause) => cause).pipe(
        Effect.mapError((cause) =>
            mapDockerNetworkError(cause, operation, resource)
        )
    )

const ensureEngineReady = (client: {
    ping: () => Promise<unknown>
}): Effect.Effect<void, DockerError> =>
    fromAbortable(
        async (signal) => {
            signal.throwIfAborted()
            await client.ping()
            signal.throwIfAborted()
        },
        (cause) => cause
    ).pipe(
        Effect.asVoid,
        Effect.mapError(
            (cause) =>
                new DockerUnavailable({
                    reason: `Docker engine is not reachable: ${describe(cause)}`,
                    cause,
                })
        )
    )

const createdSchema = z.object({
    Id: z.string().optional(),
    id: z.string().optional(),
})

export type DockerNetworkOpsServiceShape = {
    readonly create: (
        input: DockerNetworkCreateBodyInput
    ) => Effect.Effect<DockerNetworkCreated, DockerError, DockerHost>
    readonly remove: (
        input: DockerNetworkRemoveBodyInput
    ) => Effect.Effect<void, DockerError, DockerHost>
    readonly connect: (
        input: DockerNetworkConnectBodyInput
    ) => Effect.Effect<void, DockerError, DockerHost>
    readonly disconnect: (
        input: DockerNetworkDisconnectBodyInput
    ) => Effect.Effect<void, DockerError, DockerHost>
}

export class DockerNetworkOpsService extends Context.Service<
    DockerNetworkOpsService,
    DockerNetworkOpsServiceShape
>()('runtime/DockerNetworkOpsService') {
    static readonly live = class DockerNetworkOpsServiceImpl implements DockerNetworkOpsServiceShape {
        create = (input: DockerNetworkCreateBodyInput) =>
            Effect.gen(function* () {
                const host = yield* DockerHost
                const driver = input.driver ?? 'bridge'
                if (!ALLOWED_DRIVERS.has(driver)) {
                    return yield* Effect.fail(
                        new DockerInvalid({
                            reason: `Unsupported network driver '${driver}'. Allowed drivers: bridge, overlay`,
                        })
                    )
                }
                if (BUILTIN_NETWORKS.has(input.name.toLowerCase())) {
                    return yield* Effect.fail(
                        new DockerInvalid({
                            reason: `Network name '${input.name}' is reserved for a Docker built-in network`,
                        })
                    )
                }
                const subnet = input.ipam?.subnet ?? input.subnet
                const gateway = input.ipam?.gateway ?? input.gateway
                yield* ensureEngineReady(host.client)
                const raw = yield* dockerCall(
                    `create network '${input.name}'`,
                    `network '${input.name}'`,
                    (signal) =>
                        host.client.createNetwork({
                            Name: input.name,
                            Driver: driver,
                            ...(input.internal === true
                                ? { Internal: true }
                                : {}),
                            ...(input.attachable === undefined
                                ? {}
                                : { Attachable: input.attachable }),
                            ...(input.options === undefined ||
                            Object.keys(input.options).length === 0
                                ? {}
                                : { Options: { ...input.options } }),
                            ...(subnet === undefined && gateway === undefined
                                ? {}
                                : {
                                      IPAM: {
                                          Driver: 'default',
                                          Config: [
                                              {
                                                  ...(subnet === undefined
                                                      ? {}
                                                      : { Subnet: subnet }),
                                                  ...(gateway === undefined
                                                      ? {}
                                                      : {
                                                            Gateway: gateway,
                                                        }),
                                              },
                                          ],
                                      },
                                  }),
                            abortSignal: signal,
                        })
                )
                const parsed = createdSchema.safeParse(raw)
                const id = parsed.success
                    ? (parsed.data.Id ?? parsed.data.id ?? '')
                    : ''
                yield* Effect.logInfo(
                    `Docker network '${input.name}' created (${driver})`
                )
                return { id, name: input.name, driver }
            })

        remove = (input: DockerNetworkRemoveBodyInput) =>
            Effect.gen(function* () {
                const host = yield* DockerHost
                const target = input.networkIdOrName.trim()
                if (BUILTIN_NETWORKS.has(target.toLowerCase())) {
                    return yield* Effect.fail(
                        new DockerInvalid({
                            reason: `Cannot remove built-in Docker network '${target}'`,
                        })
                    )
                }
                yield* ensureEngineReady(host.client)
                yield* dockerCall(
                    `remove network '${target}'`,
                    `network '${target}'`,
                    (signal) =>
                        host.client
                            .getNetwork(target)
                            .remove({ abortSignal: signal })
                )
                yield* Effect.logInfo(`Docker network '${target}' removed`)
            })

        connect = (input: DockerNetworkConnectBodyInput) =>
            Effect.gen(function* () {
                const host = yield* DockerHost
                const aliases = input.aliases ?? []
                yield* ensureEngineReady(host.client)
                yield* dockerCall(
                    `connect container '${input.containerId}' to network '${input.networkIdOrName}'`,
                    `network '${input.networkIdOrName}' or container '${input.containerId}'`,
                    (signal) =>
                        host.client.getNetwork(input.networkIdOrName).connect({
                            Container: input.containerId,
                            ...(aliases.length === 0
                                ? {}
                                : {
                                      EndpointConfig: {
                                          Aliases: [...aliases],
                                      },
                                  }),
                            abortSignal: signal,
                        } as Parameters<
                            ReturnType<typeof host.client.getNetwork>['connect']
                        >[0])
                )
                yield* Effect.logInfo(
                    `Container '${input.containerId}' connected to network '${input.networkIdOrName}'`
                )
            })

        disconnect = (input: DockerNetworkDisconnectBodyInput) =>
            Effect.gen(function* () {
                const host = yield* DockerHost
                yield* ensureEngineReady(host.client)
                yield* dockerCall(
                    `disconnect container '${input.containerId}' from network '${input.networkIdOrName}'`,
                    `network '${input.networkIdOrName}' or container '${input.containerId}'`,
                    (signal) =>
                        host.client
                            .getNetwork(input.networkIdOrName)
                            .disconnect({
                                Container: input.containerId,
                                Force: input.force ?? false,
                                abortSignal: signal,
                            } as Parameters<
                                ReturnType<
                                    typeof host.client.getNetwork
                                >['disconnect']
                            >[0])
                )
                yield* Effect.logInfo(
                    `Container '${input.containerId}' disconnected from network '${input.networkIdOrName}'`
                )
            })
    }
}
