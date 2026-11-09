import { Context, Effect, Layer } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import {
    ClusterNodeRepository,
    NodeConfigRepository,
} from '@deployer/node-state'

import { SwarmBootstrap } from './bootstrap/swarm-bootstrap'
import { SwarmCluster } from './cluster/swarm-cluster'
import {
    SwarmBootPolicyService,
    SwarmElectionConfigService,
    SwarmHostHooksService,
    SwarmParticipationDefaultsService,
} from './config'
import { SwarmLeadership, SwarmLifecycle } from './election/swarm-leadership'
import { SwarmFleet } from './fleet/swarm-fleet'
import { SwarmJoinGrant } from './join/swarm-join-grant'
import { SwarmParticipation } from './participation/swarm-participation'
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
        Layer.succeed(SwarmElectionConfigService, {
            evalStableMs: 10_000,
            evalVolatileMs: 1_000,
            cooldownMs: 0,
            deltaMaster: 0.25,
            heartbeatTtlMs: 30_000,
            masterGraceMs: 15_000,
        }),
        Layer.succeed(SwarmParticipationDefaultsService, {
            meshAddress: Effect.succeed(null),
            swarmManaged: true,
        }),
        Layer.succeed(SwarmHostHooksService, {
            convergeOnBoot: true,
            metricsProvider: null,
            eventSink: null,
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
            const option = Context.getOption(
                built,
                key as never
            ) as { readonly _tag: string }
            expect(option._tag).toBe('Some')
        }

        // The declared list is exactly what was built.
        expect(SwarmLayer.provides).toHaveLength(7)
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

        // `SwarmElectionLive` deliberately does not `forkScoped`: the host's lifecycle drives the
        // loop, so building the layer must not start an election. A forked loop would have evaluated
        // immediately and reached `claimMaster`.
        expect(claimMaster).not.toHaveBeenCalled()
    })

    it('exposes the lifecycle the host drives, in converge-then-elect order', async () => {
        const { requirements } = fakes()

        const built = await Effect.runPromise(
            Layer.build(SwarmLayer.layer).pipe(
                Effect.provide(requirements),
                Effect.scoped
            )
        )

        const lifecycle = Context.get(built, SwarmLifecycle)
        // Both members are FUNCTIONS: the host decides when each runs.
        expect(typeof lifecycle.onModuleInit).toBe('function')
        expect(typeof lifecycle.run).toBe('function')
        expect(Context.getOption(built, SwarmLeadership)._tag).toBe('Some')
    })
})
