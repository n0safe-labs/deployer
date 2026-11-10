import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine, type DockerEngineShape } from '@deployer/docker'

import { SwarmCluster } from './swarm-cluster'

/** The cluster yields its engine now, so a spec provides it — the same act the app runtime does. */
const withEngine = <A, E>(
    effect: Effect.Effect<A, E, DockerEngine>,
    engine: DockerEngineShape
): Effect.Effect<A, E> => Effect.provideService(effect, DockerEngine, engine)

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

function docker(state: string, extra: Record<string, unknown> = {}) {
    const init = vi.fn(() => Effect.succeed('node-1' as never))
    const info = vi.fn(() =>
        Effect.succeed({
            LocalNodeState: state,
            ControlAvailable: false,
            NodeID: '',
            Nodes: 0,
            Managers: 0,
        } as never)
    )
    return {
        init,
        info,
        engine: {
            swarmCluster: {
                info,
                init,
                inspect: vi.fn(),
                join: vi.fn(),
                leave: vi.fn(),
            },
            swarmNodes: { list: () => Effect.succeed([]) },
            swarmServices: { list: () => Effect.succeed([]) },
            ...extra,
        } as never,
    }
}

describe('SwarmCluster', () => {
    it('passes the readiness gate only for an active engine', async () => {
        await expect(
            run(
                withEngine(
                    new SwarmCluster.live().assertClusterReady(),
                    docker('active').engine
                )
            )
        ).resolves.toBeUndefined()
        await expect(
            run(
                withEngine(
                    new SwarmCluster.live().assertClusterReady(),
                    docker('inactive').engine
                )
            )
        ).rejects.toMatchObject({ _tag: 'SwarmUnavailable' })
    })

    it('founds a cluster when the engine is inactive', async () => {
        const { engine, init } = docker('inactive')

        await run(
            withEngine(
                new SwarmCluster.live().ensureCluster({
                    AdvertiseAddr: '1.2.3.4:2377',
                }),
                engine
            )
        )

        expect(init).toHaveBeenCalledWith({ AdvertiseAddr: '1.2.3.4:2377' })
    })

    it('reports an inactive engine as a snapshot that carries its state, without probing the cluster', async () => {
        const { engine } = docker('inactive')

        const snapshot = await run(
            withEngine(
                new SwarmCluster.live().getLocalClusterSnapshot(),
                engine
            )
        )

        expect(snapshot).toEqual(
            expect.objectContaining({
                localNodeState: 'inactive',
                nodeCount: 0,
                clusterId: null,
            })
        )
    })

    it('never exposes join tokens on a snapshot, but still reads them internally', async () => {
        const info = Effect.succeed({
            LocalNodeState: 'active',
            ControlAvailable: true,
            NodeID: 'n1',
            Nodes: 1,
            Managers: 1,
        })
        const engine = {
            swarmCluster: {
                info: () => info,
                inspect: () =>
                    Effect.succeed({
                        ID: 'c1',
                        Spec: { Name: 'main' },
                        JoinTokens: {
                            Worker: 'SWMTKN-work',
                            Manager: 'SWMTKN-manage',
                        },
                    }),
            },
            swarmNodes: {
                list: () =>
                    Effect.succeed([
                        {
                            ID: 'n1',
                            Version: { Index: 1 },
                            Spec: {
                                Labels: {},
                                Availability: 'active',
                                Role: 'manager',
                            },
                            Description: { Hostname: 'host-1' },
                            Status: { State: 'ready' },
                            ManagerStatus: { Leader: true },
                        },
                    ]),
            },
            swarmServices: { list: () => Effect.succeed([]) },
        } as never

        const cluster = new SwarmCluster.live()
        const snapshot = await run(
            withEngine(cluster.getLocalClusterSnapshot(), engine)
        )

        expect('joinTokens' in snapshot).toBe(false)
        expect(JSON.stringify(snapshot)).not.toContain('SWMTKN')
        expect(await run(withEngine(cluster.getJoinTokens(), engine))).toEqual({
            worker: 'SWMTKN-work',
            manager: 'SWMTKN-manage',
        })
    })

    it('refuses to re-anchor a cluster with more than one node', async () => {
        const info = Effect.succeed({
            LocalNodeState: 'active',
            ControlAvailable: true,
            NodeID: 'n1',
            Nodes: 2,
            Managers: 1,
        })
        const engine = {
            swarmCluster: {
                info: () => info,
                inspect: () => Effect.succeed({ ID: 'c1', JoinTokens: null }),
                init: vi.fn(),
            },
            swarmNodes: { list: () => Effect.succeed([]) },
            swarmServices: { list: () => Effect.succeed([]) },
        } as never

        await expect(
            run(
                withEngine(
                    new SwarmCluster.live().reanchorLoneCluster('100.88.0.1'),
                    engine
                )
            )
        ).rejects.toMatchObject({ _tag: 'SwarmUnavailable' })
    })
})
