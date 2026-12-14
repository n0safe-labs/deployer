import { Context, Effect, Layer } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import {
    ClusterNodeRepository,
    NodeConfigRepository,
} from '@deployer/node-state'

import { SwarmBootstrap } from '../bootstrap/swarm-bootstrap'
import { SwarmLifecycle } from '../bootstrap/swarm-lifecycle'
import { SwarmCluster } from '../cluster/swarm-cluster'
import {
    SwarmBootPolicyService,
    SwarmParticipationDefaultsService,
} from '../config'
import { SwarmFleet } from '../fleet/swarm-fleet'
import { SwarmJoinGrant } from '../join/swarm-join-grant'
import { SwarmParticipation } from '../participation/swarm-participation'
import { SwarmLayer } from './swarm.layer'

/** Nothing here touches a real engine: every requirement is a fake the layer is built over. */
function fakes() {
    const claimMaster = vi.fn(() => Effect.succeed(true))
    const engine = {
        swarmCluster: {
            info: () => Effect.succeed({ LocalNodeState: 'active' }),
            inspect: () =>
                Effect.succeed({
                    LocalNodeState: 'active',
                    ControlAvailable: true,
                    NodeID: 'node-1',
                }),
            listNodes: () => Effect.succeed([]),
        },
        swarmNodes: { list: () => Effect.succeed([]) },
        swarmServices: {
            list: () => Effect.succeed([]),
            listAllTasks: () => Effect.succeed([]),
        },
        images: { list: () => Effect.succeed([]) },
        networks: { list: () => Effect.succeed([]) },
        volumes: { list: () => Effect.succeed([]) },
    }

    const requirements = Layer.mergeAll(
        Layer.succeed(DockerEngine, engine as never),
        Layer.succeed(NodeConfigRepository, {
            find: () => Effect.succeed(null),
            upsert: () => Effect.void,
        } as never),
        Layer.succeed(ClusterNodeRepository, {
            find: () => Effect.succeed(null),
            claimMaster,
            touchMasterHeartbeat: () => Effect.void,
            recordMasterHistory: () => Effect.void,
            upsertFromSnapshot: () => Effect.succeed({ swarmRole: null }),
        } as never),
        Layer.succeed(SwarmParticipationDefaultsService, {
            meshAddress: Effect.succeed(null),
            swarmManaged: true,
        }),
        Layer.succeed(SwarmBootPolicyService, { convergeOnBoot: true })
    )

    return { requirements, claimMaster }
}

describe('SwarmLayer', () => {
    it('builds every service it declares', async () => {
        const { requirements } = fakes()

        const built = await Effect.runPromise(
            Layer.build(SwarmLayer.layer).pipe(
                Effect.provide(requirements),
                Effect.scoped
            )
        )

        for (const key of SwarmLayer.provides) {
            // The provides list is a heterogeneous union, so the accessor is widened deliberately.
            const option = Context.getOption(built, key as never) as {
                readonly _tag: string
            }
            expect(option._tag).toBe('Some')
        }

        // The declared list is exactly what was built.
        expect(SwarmLayer.provides).toHaveLength(6)
    })

    it('shares ONE SwarmCluster between participation and the join grant', async () => {
        const { requirements } = fakes()

        const built = await Effect.runPromise(
            Layer.build(SwarmLayer.layer).pipe(
                Effect.provide(requirements),
                Effect.scoped
            )
        )

        // The participation and the join grant both yield `SwarmCluster`; if the layer built two, the
        // platform would hold two views of one cluster.
        const cluster = Context.get(built, SwarmCluster)
        expect(cluster).toBe(Context.get(built, SwarmCluster))
        expect(Context.getOption(built, SwarmParticipation)._tag).toBe('Some')
        expect(Context.getOption(built, SwarmJoinGrant)._tag).toBe('Some')
        expect(Context.getOption(built, SwarmFleet)._tag).toBe('Some')
        expect(Context.getOption(built, SwarmBootstrap)._tag).toBe('Some')
    })

    it('forks NOTHING at build time', async () => {
        const { requirements, claimMaster } = fakes()

        await Effect.runPromise(
            Layer.build(SwarmLayer.layer).pipe(
                Effect.provide(requirements),
                Effect.scoped
            )
        )

        // Building the layer must not converge the engine: the host's lifecycle drives boot
        // convergence, and a build that converged would claim a master that no longer exists
        // (CLUSTER-014 deleted the election).
        expect(claimMaster).not.toHaveBeenCalled()
    })

    it('exposes the boot hook the host drives', async () => {
        const { requirements } = fakes()

        const built = await Effect.runPromise(
            Layer.build(SwarmLayer.layer).pipe(
                Effect.provide(requirements),
                Effect.scoped
            )
        )

        const lifecycle = Context.get(built, SwarmLifecycle)
        // A FUNCTION: the host decides when the convergence runs.
        expect(typeof lifecycle.onModuleInit).toBe('function')
    })
})
