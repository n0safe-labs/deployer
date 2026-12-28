import { Context, Effect, Stream } from 'effect'

import type {
    MeshLocal,
    MeshPeers,
    MeshPeersSource,
    MeshTopology,
} from '@deployer/bff-contracts'
import type {
    NodeAgentLookupInput,
    NodeAgentLookupResult,
} from '@deployer/contracts-entities'
import { meshContract, reachabilityContract } from '@deployer/fleet-contracts'
import { toAsyncIteratorFromObservable } from '@deployer/orpc-utils/observable/contract'

import {
    optional,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import { MeshViewUnavailable } from '../mesh-view.errors'
import { MeshViewClientsPort } from '../mesh-view.clients.port'

import { toMeshLocal, toMeshPeers, toMeshTopology } from './mesh-view.mappers'

/** The filter the mesh reads accept: the node ids a screen selected; omitted means every node. */
export type MeshViewQuery = { readonly nodeIds?: readonly string[] }

/** The `query` a mesh procedure forwards; `{}` when no selection was made, like `FleetService.membership`. */
function queryOf(query: MeshViewQuery) {
    return query.nodeIds === undefined ? {} : { nodeIds: [...query.nodeIds] }
}

/** The names of the sources that did not answer, once each. */
function unread(sections: readonly Section[]): MeshPeersSource[] {
    return sections.flatMap((section) =>
        section.ok ? [] : [section.name as MeshPeersSource]
    )
}

export type MeshViewShape = {
    /** This node as the agent sees it, with its overlay admission and the ingress mesh slice. */
    readonly local: () => Effect.Effect<MeshLocal, unknown, MeshViewClientsPort>
    /** The peers screen. A mesh agent that answered "not available" is `MeshViewUnavailable`. */
    readonly peers: (
        query: MeshViewQuery
    ) => Effect.Effect<MeshPeers, unknown, MeshViewClientsPort>
    /** The swarm as the agents report it, sent again whenever it changes. */
    readonly topologyStream: (
        query: MeshViewQuery
    ) => Effect.Effect<
        Stream.Stream<MeshTopology, unknown>,
        unknown,
        MeshViewClientsPort
    >
    /** Which replica the agent would route `key` to; a miss is `found: false`, not a failure. */
    readonly lookup: (
        input: NodeAgentLookupInput
    ) => Effect.Effect<NodeAgentLookupResult, unknown, MeshViewClientsPort>
}

/**
 * The mesh screens, read from the fleet service and the agent behind it.
 *
 * Nothing is measured here: the nodes, replicas, links and admission are what the agents
 * report, and the fleet service alone talks to them. The BFF composes the answers into the
 * shapes the screens render and forwards the caller's credentials; it re-implements no rule.
 *
 * Degradation is per source. The links (the reachability ingress read) are optional: when
 * they do not answer the peers are still listed with `notChecked: ['links']`. The membership
 * snapshot is NOT optional: an agent that did not answer is a typed failure, because an empty
 * peer list would be a lie about an empty swarm.
 */
export class MeshViewService extends Context.Service<
    MeshViewService,
    MeshViewShape
>()('bff/MeshViewService') {
    static readonly live = class MeshViewServiceImpl implements MeshViewShape {
        local(): Effect.Effect<MeshLocal, unknown, MeshViewClientsPort> {
            return Effect.gen(function* () {
                const clients = yield* MeshViewClientsPort
                const mesh = clients.bindEffect('fleet', meshContract)
                const reachability = clients.bindEffect(
                    'fleet',
                    reachabilityContract
                )
                const sections: Section[] = []
                const [node, overlay, ingress] = yield* Effect.all(
                    [
                        mesh.getLocalNode({}),
                        mesh.overlayAdmission({}),
                        optional(
                            sections,
                            'links',
                            reachability.getIngress({})
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )

                const failure = sections.find((section) => !section.ok)
                return toMeshLocal({
                    node,
                    overlay,
                    mesh: ingress?.mesh ?? null,
                    meshError:
                        ingress === null
                            ? (failure?.reason ??
                              'The ingress read did not answer')
                            : null,
                })
            })
        }

        peers(
            query: MeshViewQuery
        ): Effect.Effect<MeshPeers, unknown, MeshViewClientsPort> {
            return Effect.gen(function* () {
                const clients = yield* MeshViewClientsPort
                const mesh = clients.bindEffect('fleet', meshContract)
                const reachability = clients.bindEffect(
                    'fleet',
                    reachabilityContract
                )
                const sections: Section[] = []
                const [snapshot, ingress] = yield* Effect.all(
                    [
                        mesh.membershipSnapshot({ query: queryOf(query) }),
                        optional(
                            sections,
                            'links',
                            reachability.getIngress({})
                        ),
                    ] as const,
                    { concurrency: 'unbounded' }
                )

                // "Not available" is not an empty swarm: fail, so the screen does not draw
                // zero peers from a question nobody answered.
                if (snapshot.available === false) {
                    return yield* Effect.fail(
                        new MeshViewUnavailable({
                            detail:
                                snapshot.error ??
                                'The mesh agent did not answer',
                        })
                    )
                }

                return toMeshPeers({
                    snapshot,
                    members: ingress?.mesh.members ?? [],
                    health: ingress?.mesh.health ?? null,
                    notChecked: unread(sections),
                    generatedAt: new Date().toISOString(),
                })
            })
        }

        topologyStream(
            query: MeshViewQuery
        ): Effect.Effect<
            Stream.Stream<MeshTopology, unknown>,
            unknown,
            MeshViewClientsPort
        > {
            return Effect.gen(function* () {
                const clients = yield* MeshViewClientsPort
                const mesh = clients.bindEffect('fleet', meshContract)
                const snapshots = yield* mesh.streamTopology({
                    query: queryOf(query),
                })
                return Stream.fromAsyncIterable(
                    toAsyncIteratorFromObservable(snapshots),
                    (error) => error
                ).pipe(Stream.map(toMeshTopology))
            })
        }

        lookup(
            input: NodeAgentLookupInput
        ): Effect.Effect<NodeAgentLookupResult, unknown, MeshViewClientsPort> {
            return Effect.gen(function* () {
                const clients = yield* MeshViewClientsPort
                const mesh = clients.bindEffect('fleet', meshContract)
                // The agent's miss (`found: false`, null replica) is an answer; forwarding the
                // body unchanged keeps `key` absent when the caller did not send one.
                return yield* mesh.lookupResource(input)
            })
        }
    }
}
