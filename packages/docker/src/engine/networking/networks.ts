import { Effect } from 'effect'
import z from 'zod/v4'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    dockerodeNetworkSummarySchema,
    type DockerodeNetworkSummary,
    type SwarmOverlayNetworkRequest,
} from '@deployer/contracts-entities'

import { isNotFound } from '../../errors/classify'
import {
    DockerConflict,
    DockerUnavailable,
    type DockerError,
} from '../../errors/errors'
import { engineCall } from '../call'

import { EgressFirewall, type FirewallCommand } from './egress-firewall'

import type { SwarmServicesShape } from '../swarm/swarm-services'
import type Docker from 'dockerode'

const VXLAN_ID_OPTION = 'com.docker.network.driver.overlay.vxlanid_list'

export type RecreateOverlayOptions = {
    /** Containers to force-disconnect before the network is removed. */
    readonly detachContainerIds?: string[]
    /** VXLAN ids the caller already knows are poisoned. */
    readonly avoidVxlanIds?: number[]
}

export type RecreateOverlayResult = {
    readonly vxlanId: number
    readonly avoidedVxlanIds: number[]
    readonly removedServices: string[]
}

/** A bridge network the standalone runner creates for a workload's egress boundary. */
export type WorkloadBridgeRequest = {
    readonly name: string
    readonly labels?: Record<string, string>
    /** `network.egress = none`: no external route. */
    readonly internal?: boolean
    /** The boundary CIDR; also the static-rule selector when one is declared. */
    readonly subnet?: string
    /** Driver options, e.g. `com.docker.network.bridge.name`. */
    readonly options?: Record<string, string>
}

export type NetworksShape = {
    /** Attaches a container to a network, best effort: a container that is already attached or gone is left alone. */
    readonly connectContainer: (
        networkName: string,
        containerIdOrName: string
    ) => Effect.Effect<void>
    /**
     * Attaches a container to a network under `aliases`. `DockerConflict` means the endpoint already
     * exists (the engine answers 403), `DockerNotFound` that the container or network is gone.
     */
    readonly attachContainer: (
        networkName: string,
        containerIdOrName: string,
        aliases?: readonly string[]
    ) => Effect.Effect<void, DockerError>
    /** Force-detaches a container from a network, best effort: not being attached is not a failure. */
    readonly detachContainer: (
        networkName: string,
        containerIdOrName: string
    ) => Effect.Effect<void>
    /** Networks on this engine, including swarm overlays when it is a manager. */
    readonly list: () => Effect.Effect<DockerodeNetworkSummary[], DockerError>
    /**
     * Repairs an overlay whose VXLAN id is poisoned: removes the services attached to it, drops the
     * network, and creates it again on an unused, different id. Any other endpoint still holding the
     * network makes the removal fail with the engine's own message rather than being evicted.
     */
    readonly recreateOverlay: (
        request: SwarmOverlayNetworkRequest,
        options?: RecreateOverlayOptions
    ) => Effect.Effect<RecreateOverlayResult, DockerError>
    /**
     * Makes sure an overlay network named `request.name` exists: created once, reused by name, and
     * tolerant of another node creating it at the same moment.
     *
     * Only for networks Deployer owns (per-project overlays). A same-named network that is not an
     * overlay, such as a Compose-created bridge, is a `DockerConflict`: swarm rejects bridge networks
     * on services, and reusing one would break scheduling in a confusing way.
     */
    readonly ensureOverlay: (
        request: SwarmOverlayNetworkRequest
    ) => Effect.Effect<void, DockerError>
    /**
     * Makes sure a labeled bridge network exists for a standalone workload's egress boundary.
     * Reused by name; a same-named non-bridge network is a `DockerConflict`.
     */
    readonly ensureBridge: (
        request: WorkloadBridgeRequest
    ) => Effect.Effect<void, DockerError>
    /**
     * Install the rendered workload-egress program. A rule already present is skipped, so this is
     * idempotent across redeploys.
     */
    readonly applyEgressRules: (
        chain: string,
        commands: readonly FirewallCommand[]
    ) => Effect.Effect<void, DockerError>
    /** Remove a workload's egress chain, best effort. */
    readonly removeEgressRules: (
        chain: string,
        commands: readonly FirewallCommand[]
    ) => Effect.Effect<void>
}

const notOverlay = (name: string, driver: string, concurrently: boolean) =>
    new DockerConflict({
        reason: concurrently
            ? `Network "${name}" was concurrently created with driver "${driver}" — refusing to use a non-overlay network for a swarm workload.`
            : `Network "${name}" already exists with driver "${driver}" — refusing to use a non-overlay network for a swarm workload. ` +
              'The network is likely owned by Compose/supervisor, not Deployer workloads.',
    })

const vxlanIdsOf = (options: Record<string, string> | undefined): number[] => {
    const raw = options?.[VXLAN_ID_OPTION]
    if (raw === undefined) return []
    return raw
        .split(',')
        .map(Number)
        .filter((n) => Number.isInteger(n))
}

export function makeNetworks(
    client: Docker,
    swarmServices: SwarmServicesShape,
    firewall: EgressFirewall = new EgressFirewall()
): NetworksShape {
    const inspectNetwork = (name: string) =>
        engineCall(
            `inspect network ${name}`,
            async () => {
                const info = await client.getNetwork(name).inspect()
                return {
                    driver: info.Driver.toLowerCase(),
                    internal: info.Internal,
                }
            },
            `network '${name}'`
        )

    const ensureOverlay: NetworksShape['ensureOverlay'] = Effect.fn(
        'DockerNetworks.ensureOverlay'
    )(function* (request) {
        const existing = yield* inspectNetwork(request.name).pipe(
            Effect.map((info) => ({ found: true as const, ...info })),
            Effect.catchTag('DockerNotFound', () =>
                Effect.succeed({ found: false as const })
            )
        )
        if (existing.found) {
            if (existing.driver && existing.driver !== 'overlay') {
                return yield* Effect.fail(
                    notOverlay(request.name, existing.driver, false)
                )
            }
            // `Internal` cannot be changed after creation. Refusing is the honest
            // answer; silently reusing the network would run a `none` boundary with
            // an external route.
            if (
                request.internal !== undefined &&
                existing.internal !== request.internal
            ) {
                return yield* Effect.fail(
                    new DockerConflict({
                        reason: `Network "${request.name}" exists with internal=${String(existing.internal)} but this release requires internal=${String(request.internal)}. Remove the network after detaching its services and retry.`,
                    })
                )
            }
            return
        }

        yield* engineCall(`create overlay network ${request.name}`, () =>
            client.createNetwork({
                Name: request.name,
                Driver: request.driver,
                Attachable: request.attachable,
                Ingress: request.ingress,
                EnableIPv6: request.enableIpv6,
                Labels: request.labels,
                ...(request.internal === true ? { Internal: true } : {}),
                ...(request.options === undefined ||
                Object.keys(request.options).length === 0
                    ? {}
                    : { Options: { ...request.options } }),
                ...(request.subnet === undefined
                    ? {}
                    : {
                          IPAM: {
                              Driver: 'default',
                              Config: [{ Subnet: request.subnet }],
                          },
                      }),
                ...(request.vxlanId === undefined
                    ? {}
                    : {
                          Options: {
                              ...(request.options ?? {}),
                              [VXLAN_ID_OPTION]: String(request.vxlanId),
                          },
                      }),
            })
        ).pipe(
            // Another node may have created it first: accept it when it now exists as an overlay.
            Effect.catch((createFailure) =>
                inspectNetwork(request.name).pipe(
                    Effect.mapError(() => createFailure),
                    Effect.flatMap((info) =>
                        info.driver && info.driver !== 'overlay'
                            ? Effect.fail(
                                  notOverlay(request.name, info.driver, true)
                              )
                            : Effect.void
                    )
                )
            )
        )
        yield* Effect.logInfo(`Ensured overlay network ${request.name}`)
    })

    /**
     * A standalone workload's egress boundary is a bridge the platform owns. It is labeled so
     * the cleanup policy can find it, and named after the service so a redeploy reuses it.
     */
    const ensureBridge: NetworksShape['ensureBridge'] = Effect.fn(
        'DockerNetworks.ensureBridge'
    )(function* (request) {
        const existing = yield* inspectNetwork(request.name).pipe(
            Effect.map((info) => ({ found: true as const, ...info })),
            Effect.catchTag('DockerNotFound', () =>
                Effect.succeed({ found: false as const })
            )
        )
        if (existing.found) {
            if (existing.driver !== 'bridge') {
                return yield* Effect.fail(
                    new DockerConflict({
                        reason: `Network "${request.name}" already exists with driver "${existing.driver}" — a workload egress boundary must be a bridge network.`,
                    })
                )
            }
            if (
                request.internal !== undefined &&
                existing.internal !== request.internal
            ) {
                return yield* Effect.fail(
                    new DockerConflict({
                        reason: `Workload bridge "${request.name}" exists with internal=${String(existing.internal)} but this release requires internal=${String(request.internal)}. Remove the bridge and redeploy.`,
                    })
                )
            }
            return
        }
        yield* engineCall(
            `create bridge network ${request.name}`,
            async () => {
                await client.createNetwork({
                    Name: request.name,
                    Driver: 'bridge',
                    ...(request.labels === undefined
                        ? {}
                        : { Labels: request.labels }),
                    ...(request.internal === true ? { Internal: true } : {}),
                    ...(request.options === undefined ||
                    Object.keys(request.options).length === 0
                        ? {}
                        : { Options: { ...request.options } }),
                    ...(request.subnet === undefined
                        ? {}
                        : {
                              IPAM: {
                                  Driver: 'default',
                                  Config: [{ Subnet: request.subnet }],
                              },
                          }),
                })
            },
            `network '${request.name}'`
        )
        yield* Effect.logInfo(
            `Ensured workload bridge ${request.name}${request.internal === true ? ' (internal)' : ''}`
        )
    })

    const applyEgressRules: NetworksShape['applyEgressRules'] = (
        chain,
        commands
    ) => firewall.apply(chain, commands)

    const removeEgressRules: NetworksShape['removeEgressRules'] = (
        chain,
        commands
    ) => firewall.remove(chain, commands)

    const list: NetworksShape['list'] = Effect.fn('DockerNetworks.list')(
        function* () {
            return yield* engineCall('list engine networks', async () =>
                z
                    .array(dockerodeNetworkSummarySchema)
                    .parse(await client.listNetworks())
            )
        }
    )

    /** Service removal is asynchronous: the engine releases the network once the last task is gone. */
    const removeWhenReleased = (name: string, budgetMs = 60_000) =>
        Effect.gen(function* () {
            const deadline = Date.now() + budgetMs
            for (;;) {
                const outcome = yield* fromAbortable(
                    async (signal) => {
                        await client
                            .getNetwork(name)
                            .remove({ abortSignal: signal })
                    },
                    (cause) => cause
                ).pipe(
                    Effect.map(() => null),
                    Effect.catch((cause) => Effect.succeed({ cause }))
                )
                if (outcome === null || isNotFound(outcome.cause)) return
                if (Date.now() >= deadline) {
                    return yield* Effect.fail(
                        new DockerUnavailable({
                            reason: `Failed to remove network ${name}: still in use after ${String(budgetMs)}ms`,
                            cause: outcome.cause,
                        })
                    )
                }
                yield* Effect.sleep(2_000)
            }
        })

    const recreateOverlay: NetworksShape['recreateOverlay'] = Effect.fn(
        'DockerNetworks.recreateOverlay'
    )(function* (request, options = {}) {
        const poisoned = new Set(options.avoidVxlanIds ?? [])
        const network = client.getNetwork(request.name)
        const existing = yield* engineCall(
            `inspect network ${request.name}`,
            () => network.inspect(),
            `network '${request.name}'`
        ).pipe(
            Effect.map((info) => ({ id: info.Id, options: info.Options })),
            Effect.catchTag('DockerNotFound', () => Effect.succeed(null))
        )

        const removedServices: string[] = []
        if (existing !== null) {
            for (const id of vxlanIdsOf(existing.options)) poisoned.add(id)
            for (const service of yield* swarmServices.list()) {
                const attached = service.Spec.TaskTemplate?.Networks?.some(
                    (n) => n.Target === existing.id || n.Target === request.name
                )
                if (attached === true) {
                    yield* swarmServices.remove(service.Spec.Name)
                    removedServices.push(service.Spec.Name)
                }
            }
            for (const containerId of options.detachContainerIds ?? []) {
                yield* fromAbortable(
                    async (signal) => {
                        await network.disconnect({
                            Container: containerId,
                            Force: true,
                            abortSignal: signal,
                        })
                    },
                    (cause) => cause
                ).pipe(Effect.ignore)
            }
            yield* removeWhenReleased(request.name)
        }

        const used = new Set<number>()
        for (const net of yield* engineCall('list networks', () =>
            client.listNetworks()
        )) {
            for (const id of vxlanIdsOf(net.Options)) used.add(id)
        }
        let vxlanId = Math.max(4096, ...poisoned) + 1
        while (used.has(vxlanId) || poisoned.has(vxlanId)) vxlanId += 1

        yield* ensureOverlay({ ...request, vxlanId })
        yield* Effect.logWarning(
            `Recreated overlay ${request.name} on VXLAN id ${String(vxlanId)} ` +
                `(avoiding ${[...poisoned].join(', ') || 'none'}); removed services: ${removedServices.join(', ') || 'none'}`
        )
        return { vxlanId, avoidedVxlanIds: [...poisoned], removedServices }
    })

    const connectContainer: NetworksShape['connectContainer'] = (
        networkName,
        containerIdOrName
    ) =>
        fromAbortable(
            async (signal) => {
                const options = {
                    Container: containerIdOrName,
                    abortSignal: signal,
                }
                await client.getNetwork(networkName).connect(options)
            },
            (cause) => cause
        ).pipe(Effect.ignore)

    const attachContainer: NetworksShape['attachContainer'] = (
        networkName,
        containerIdOrName,
        aliases
    ) =>
        engineCall(
            `attach container ${containerIdOrName} to network ${networkName}`,
            async (signal) => {
                await client.getNetwork(networkName).connect({
                    Container: containerIdOrName,
                    ...(aliases === undefined
                        ? {}
                        : { EndpointConfig: { Aliases: [...aliases] } }),
                    abortSignal: signal,
                } as Parameters<Docker.Network['connect']>[0])
            },
            `container '${containerIdOrName}' or network '${networkName}'`
        ).pipe(
            Effect.catchTag(
                'DockerUnavailable',
                (error): Effect.Effect<never, DockerError> => {
                    const status = (
                        error.cause as { statusCode?: unknown } | undefined
                    )?.statusCode
                    return status === 403 ||
                        status === 409 ||
                        /already (exists|connected|attached)/i.test(
                            error.reason
                        )
                        ? Effect.fail(
                              new DockerConflict({ reason: error.reason })
                          )
                        : Effect.fail(error)
                }
            ),
            Effect.asVoid
        )

    const detachContainer: NetworksShape['detachContainer'] = (
        networkName,
        containerIdOrName
    ) =>
        fromAbortable(
            async (signal) => {
                await client.getNetwork(networkName).disconnect({
                    Container: containerIdOrName,
                    Force: true,
                    abortSignal: signal,
                } as Parameters<Docker.Network['disconnect']>[0])
            },
            (cause) => cause
        ).pipe(Effect.ignore)

    return {
        ensureOverlay,
        ensureBridge,
        applyEgressRules,
        removeEgressRules,
        list,
        recreateOverlay,
        connectContainer,
        attachContainer,
        detachContainer,
    }
}
