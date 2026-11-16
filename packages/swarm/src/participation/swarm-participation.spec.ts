import { Cause, Effect, Exit, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

import type { SwarmParticipationInput } from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'
import {
    ClusterNodeRepository,
    NodeConfigRepository,
} from '@deployer/node-state'

import { SwarmCluster } from '../cluster/swarm-cluster'
import { SwarmParticipationDefaultsService } from '../config'

import { SwarmParticipation } from './swarm-participation'

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

/**
 * The flow YIELDS its collaborators, so a spec provides them as a Layer — the same shape the module
 * uses — instead of passing a record of dependencies to a factory.
 */
function makeService(
    dockerInfo: () => Effect.Effect<{ LocalNodeState: string }, unknown> = () =>
        Effect.succeed({ LocalNodeState: 'active' })
) {
    const ports = Layer.mergeAll(
        Layer.succeed(SwarmParticipationDefaultsService, {
            swarmManaged: true,
        } as never),
        Layer.succeed(NodeConfigRepository, {
            find: () =>
                Effect.succeed({
                    swarmConfig: {
                        mode: 'create',
                        policy: 'auto',
                        advertiseAddr: null,
                        joinToken: 'SWMTKN-stored',
                        joinAddrs: [],
                    },
                    setupState: 'setup_done',
                    configuredAt: '2026-01-01T00:00:00.000Z',
                }),
            upsert: () => Effect.void,
        } as never),
        Layer.succeed(ClusterNodeRepository, {} as never),
        Layer.succeed(SwarmCluster, {
            getLocalClusterSnapshot: () =>
                Effect.succeed({
                    localNode: { swarmRole: 'manager', availability: 'active' },
                    nodeCount: 1,
                    managerCount: 1,
                }),
            getJoinTokens: () =>
                Effect.succeed({
                    worker: 'SWMTKN-worker',
                    manager: 'SWMTKN-manager',
                }),
        } as never),
        Layer.succeed(DockerEngine, {
            swarmCluster: { info: dockerInfo },
        } as never)
    )
    const service = new SwarmParticipation.live()
    return {
        view: () => service.view().pipe(Effect.provide(ports)),
        applyConfig: (input: SwarmParticipationInput) =>
            service.applyConfig(input).pipe(Effect.provide(ports)),
    }
}

describe('SwarmParticipation.view', () => {
    it('reports the live cluster state without echoing join tokens', async () => {
        const view = await run(makeService().view())

        expect(view).toMatchObject({
            engineState: 'active',
            role: 'manager',
            nodeCount: 1,
            managerCount: 1,
        })
        expect('joinTokens' in view).toBe(false)
        expect(view.participation.joinToken).toBeNull()
        expect(JSON.stringify(view)).not.toContain('SWMTKN')
    })
})

describe('SwarmParticipation.applyConfig', () => {
    it('returns the convergence failure instead of reporting the old view as applied (CLUSTER-013)', async () => {
        const failure = new Error('swarm init failed')
        const service = makeService(() => Effect.fail(failure))

        await expect(
            run(service.applyConfig({ mode: 'create', joinAddrs: [] }))
        ).rejects.toBe(failure)
    })
})
