/**
 * DEPLOY-079 — the deploy side of a deletion.
 *
 * The project tier deletes its rows and announces them (`service.deleted`,
 * `project.deleted`); the runtime owns everything those rows produced: swarm
 * services, containers, Traefik routes and the volumes they mounted. Nothing
 * about this may depend on the HTTP request that started the delete surviving:
 * the consumer is driven by the durable outbox, which retries.
 *
 * Idempotent by construction, because delivery is at-least-once:
 *  - resources are found by the entity id on a LABEL (`deployer.service_id` /
 *    `deployer.project_id`), never by a name remembered from the request;
 *  - removing an absent service/container/volume is not an error;
 *  - the result lists what THIS pass removed, so a retry reports nothing.
 *
 * Volumes are KEPT unless the deletion asked for them (`volumes: 'delete'`):
 * destroying customer data is the one thing a redelivered event must never do
 * by accident. `deployer-storage-<serviceId>` is the swarm runner's stable data
 * volume (CLUSTER-043), so it is always a candidate.
 *
 * Previews need no separate sweep: a preview is a deployment of the same
 * service, so its tasks carry the same `deployer.service_id` label and its
 * `preview_environments` row cascades off the deployment row.
 */

import { Context, Effect } from 'effect'

import type { DockerodeServiceSummary } from '@deployer/contracts-entities'
import { DockerEngine, type DockerEngineShape } from '@deployer/docker'
import {
    type PeerReads,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

import { fleetPeerWritesContract } from '../peer-reads/deployment-peer-contracts'

/** Either the deleted entity itself, or the project whose whole tree went with it. */
export type TeardownScope =
    | {
          readonly kind: 'service'
          readonly serviceId: string
          /** Operator choice on the confirmation screen; keeping data is the default. */
          readonly volumes?: 'keep' | 'delete'
      }
    | { readonly kind: 'project'; readonly projectId: string }

export type TeardownResult = {
    readonly swarmServicesRemoved: string[]
    readonly containersRemoved: string[]
    readonly routeConfigsRemoved: string[]
    readonly volumesRemoved: string[]
}

export type ServiceTeardownShape = {
    /** Remove every resource the deleted entity owns. Safe to call twice. */
    readonly teardown: (
        scope: TeardownScope
    ) => Effect.Effect<TeardownResult, unknown, DockerEngine>
}

/** The label a scope is looked up by, and the id on it. */
const labelOf = (scope: TeardownScope): [string, string] =>
    scope.kind === 'service'
        ? ['deployer.service_id', scope.serviceId]
        : ['deployer.project_id', scope.projectId]

export class ServiceTeardownService extends Context.Service<
    ServiceTeardownService,
    ServiceTeardownShape
>()('runtime/ServiceTeardownService') {
    static readonly live = class ServiceTeardownServiceImpl implements ServiceTeardownShape {
        constructor(private readonly peer?: PeerReads) {}

        teardown(
            scope: TeardownScope
        ): ReturnType<ServiceTeardownShape['teardown']> {
            return Effect.gen({ self: this }, function* () {
                const docker = yield* DockerEngine
                const [label, id] = labelOf(scope)

                // Listing is the one step that must FAIL so the outbox retries:
                // an engine that cannot answer knows nothing about what it owns.
                const swarmServices =
                    (yield* docker.swarmServices.list()).filter(
                        (service) => service.Spec.Labels[label] === id
                    )
                const containers = (yield* docker.containers.list({
                    all: true,
                })).filter((container) => container.Labels[label] === id)

                const swarmServicesRemoved = yield* this.removeSwarmServices(
                    docker,
                    swarmServices
                )
                const containersRemoved = yield* this.removeContainers(
                    docker,
                    containers
                )

                const routeConfigsRemoved =
                    scope.kind === 'service'
                        ? yield* Effect.gen({ self: this }, function* () {
                              const peer = yield* requirePeerReads(this.peer)
                              const { removed } = yield* peer.call(
                                  'fleet',
                                  fleetPeerWritesContract,
                                  (client) =>
                                      client.ingressDeleteServiceConfigs({
                                          serviceId: scope.serviceId,
                                      })
                              )
                              return removed
                          })
                        : []

                const volumesRemoved =
                    scope.kind === 'service' && scope.volumes === 'delete'
                        ? yield* this.removeVolumes(docker, scope, containers)
                        : []

                if (
                    swarmServicesRemoved.length +
                        containersRemoved.length +
                        routeConfigsRemoved.length +
                        volumesRemoved.length >
                    0
                ) {
                    yield* Effect.logInfo(
                        `${scope.kind} ${id} torn down: ${String(swarmServicesRemoved.length)} service(s), ${String(containersRemoved.length)} container(s), ${String(routeConfigsRemoved.length)} route config(s), ${String(volumesRemoved.length)} volume(s)`
                    )
                }

                return {
                    swarmServicesRemoved,
                    containersRemoved,
                    routeConfigsRemoved,
                    volumesRemoved,
                }
            })
        }

        /**
         * Names come back the way the engine reports them, and removal uses
         * that same name, so a second pass simply has nothing to list.
         */
        private removeSwarmServices(
            docker: DockerEngineShape,
            services: readonly DockerodeServiceSummary[]
        ): Effect.Effect<string[]> {
            return Effect.gen(function* () {
                const removed: string[] = []
                for (const service of services) {
                    const name = service.Spec.Name || service.ID
                    if (!name) continue
                    yield* docker.swarmServices.remove(name).pipe(
                        Effect.tap(() =>
                            Effect.sync(() => {
                                removed.push(name)
                            })
                        ),
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Service teardown: could not remove swarm service ${name}: ${String(error)}`
                            )
                        )
                    )
                }
                return removed
            })
        }

        private removeContainers(
            docker: DockerEngineShape,
            containers: readonly {
                readonly Id: string
                readonly Names?: readonly string[] | null
            }[]
        ): Effect.Effect<string[]> {
            return Effect.gen(function* () {
                const removed: string[] = []
                for (const container of containers) {
                    const name =
                        container.Names?.[0]?.replace(/^\//, '') ?? container.Id
                    yield* docker.containers.removeIfExists(name).pipe(
                        Effect.tap(() =>
                            Effect.sync(() => {
                                removed.push(name)
                            })
                        ),
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Service teardown: could not remove container ${name}: ${String(error)}`
                            )
                        )
                    )
                }
                return removed
            })
        }

        /**
         * Every volume the service's containers mounted, plus its stable data
         * volume — a Set, because a container can mount the same volume twice
         * (two paths) and the stable name is one of them.
         *
         * Only volumes the engine still has are removed: a redelivery must
         * report an empty result, not re-issue a removal per candidate.
         */
        private removeVolumes(
            docker: DockerEngineShape,
            scope: Extract<TeardownScope, { kind: 'service' }>,
            containers: readonly {
                readonly Mounts?:
                    | readonly {
                          readonly Type?: string
                          readonly Name?: string
                      }[]
                    | null
            }[]
        ): Effect.Effect<string[]> {
            const candidates = new Set<string>([
                `deployer-storage-${scope.serviceId}`,
            ])
            for (const container of containers) {
                for (const mount of container.Mounts ?? []) {
                    if (mount.Type === 'volume' && mount.Name) {
                        candidates.add(mount.Name)
                    }
                }
            }
            return Effect.gen(function* () {
                const engineVolumes = yield* docker.volumes.list().pipe(
                    Effect.map(
                        (rows) =>
                            new Set(
                                rows.flatMap((volume) =>
                                    volume.Name ? [volume.Name] : []
                                )
                            )
                    ),
                    // An engine that cannot list leaves every candidate to the
                    // removal attempt, which tolerates an absent volume.
                    Effect.catch(() => Effect.succeed(null))
                )
                const removed: string[] = []
                for (const name of candidates) {
                    if (engineVolumes !== null && !engineVolumes.has(name)) {
                        continue
                    }
                    yield* docker.volumes.remove(name).pipe(
                        Effect.tap(() =>
                            Effect.sync(() => {
                                removed.push(name)
                            })
                        ),
                        // A volume another container still mounts is not an
                        // error of this teardown: the sweeps re-report it.
                        Effect.catch((error) =>
                            Effect.logWarning(
                                `Service teardown: could not remove volume ${name}: ${String(error)}`
                            )
                        )
                    )
                }
                return removed
            })
        }
    }
}
