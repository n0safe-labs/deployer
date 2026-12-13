import { Context, Effect } from 'effect'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import {
    runtimeProtocolVersion,
    type runtimeInfoSchema,
    type runtimeServiceSchema,
    type runtimeWhoamiSchema,
} from '@deployer/runtime-app-contracts'

import { MeshDirectory } from '../../mesh/services/directory/directory.service'

import type { MeshNoReplica } from '../../mesh/mesh.errors'
import type { MeshDirectoryRepository } from '../../mesh/repositories/directory.repository'
import type { MeshClock } from '../../mesh/services/mesh-clock.service'
import type { NodeIdentity } from '../../mesh/services/node-identity.service'
import type { ReplicaRecord } from '../../mesh/rules/replica-record'

import type { z } from 'zod/v4'

/**
 * The record types below are derived from the contract schemas, not
 * restated: a schema change moves these with it. The `z` import is type-only
 * (erased at runtime), so this file carries no zod runtime import in src.
 */
/** One resolvable service, exactly as the discovery contract declares it. */
export type RuntimeServiceRecord = z.infer<typeof runtimeServiceSchema>

/** The `meta.info` answer, exactly as the contract declares it. */
export type RuntimeInfo = z.infer<typeof runtimeInfoSchema>

/** The `meta.whoami` answer, exactly as the contract declares it. */
export type RuntimeWhoami = z.infer<typeof runtimeWhoamiSchema>

/**
 * The node agent's runtime surface: protocol handshake, caller identity and
 * service discovery over the mesh directory.
 *
 * `info` and `whoami` need no collaborator. `resolve` and `list` delegate to
 * `MeshDirectory`, so their requirement channels carry both the directory tag
 * itself and the services its methods require — the same spelling
 * `MeshBroker` uses. `MeshNoReplica` propagates untouched: mapping it to the
 * discovery contract's `NOT_FOUND` is the controller's job.
 */
export type RuntimeServiceShape = {
    readonly info: () => Effect.Effect<RuntimeInfo>
    readonly whoami: (
        workload: WorkloadPrincipal
    ) => Effect.Effect<RuntimeWhoami>
    readonly resolve: (
        name: string
    ) => Effect.Effect<
        RuntimeServiceRecord,
        MeshNoReplica,
        MeshDirectory | MeshDirectoryRepository | NodeIdentity | MeshClock
    >
    readonly list: () => Effect.Effect<
        { services: RuntimeServiceRecord[] },
        never,
        MeshDirectory | MeshDirectoryRepository | MeshClock
    >
}

/**
 * Tag and implementation together, the mesh-directory precedent: the tag is
 * the contract, `live` the one implementation, provided as
 * `{ provide: RuntimeService, useClass: RuntimeService.live }`.
 *
 * There are no constructor dependencies: each method yields the tags it needs
 * from the Effect context when it runs.
 */
export class RuntimeService extends Context.Service<
    RuntimeService,
    RuntimeServiceShape
>()('node-agent/RuntimeService') {
    static readonly live = class RuntimeServiceImpl implements RuntimeServiceShape {
        info(): ReturnType<RuntimeServiceShape['info']> {
            return Effect.succeed({
                protocolVersion: runtimeProtocolVersion,
                minProtocolVersion: 1,
                maxProtocolVersion: 1,
                features: ['identity', 'discovery'],
            })
        }

        whoami(
            workload: WorkloadPrincipal
        ): ReturnType<RuntimeServiceShape['whoami']> {
            return Effect.succeed({
                workloadId: workload.workloadId,
                serviceId: workload.serviceId,
                deploymentId: workload.deploymentId,
                projectId: workload.projectId,
                environment: workload.environment,
                node: workload.node,
                scopes: [...workload.scopes],
                protocolVersion: runtimeProtocolVersion,
            })
        }

        resolve(name: string): ReturnType<RuntimeServiceShape['resolve']> {
            return Effect.gen(function* () {
                const directory = yield* MeshDirectory
                const resolution = yield* directory.resolve({
                    service: name,
                })
                const snapshot = yield* directory.snapshot()
                return {
                    name,
                    endpoint: resolution.replica.address,
                    healthy: true,
                    replicas: snapshot.filter(
                        (record) => record.service === name
                    ).length,
                    // A replica record carries no deployment: discovery on
                    // this node cannot name one, so it stays null ("known
                    // service, no deployment" in the contract's terms).
                    deploymentId: null,
                }
            })
        }

        list(): ReturnType<RuntimeServiceShape['list']> {
            return Effect.gen(function* () {
                const directory = yield* MeshDirectory
                // The directory snapshot already drops expired records
                // (the repository evicts `expiresAt <= now`), so every
                // record below is a live replica and `healthy` is true.
                const snapshot = yield* directory.snapshot()

                const byService = new Map<string, ReplicaRecord[]>()
                for (const record of snapshot) {
                    const group = byService.get(record.service)
                    if (group === undefined) {
                        byService.set(record.service, [record])
                    } else {
                        group.push(record)
                    }
                }

                // Sorted by name so the answer is deterministic regardless
                // of registration or gossip order.
                const services: RuntimeServiceRecord[] = [...byService.keys()]
                    .sort()
                    .map((name) => {
                        const group = byService.get(name) ?? []
                        const best = group.reduce((a, b) =>
                            b.load < a.load ||
                            (b.load === a.load && b.replicaId < a.replicaId)
                                ? b
                                : a
                        )
                        return {
                            name,
                            endpoint: best.address,
                            healthy: true,
                            replicas: group.length,
                            deploymentId: null,
                        }
                    })
                return { services }
            })
        }
    }
}
