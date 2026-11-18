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

    it('refuses to re-init a LOCKED swarm instead of treating it as inactive', async () => {
        const { engine, init } = docker('locked')

        await expect(
            run(
                withEngine(
                    new SwarmCluster.live().ensureCluster({
                        AdvertiseAddr: '1.2.3.4:2377',
                    }),
                    engine
                )
            )
        ).rejects.toMatchObject({ _tag: 'SwarmUnavailable' })
        expect(init).not.toHaveBeenCalled()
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

    it('reports an active WORKER from info, without the manager-only probes', async () => {
        const info = Effect.succeed({
            LocalNodeState: 'active',
            ControlAvailable: false,
            NodeID: 'w1',
            Nodes: 3,
            Managers: 2,
        })
        const list = vi.fn()
        const inspect = vi.fn()
        const engine = {
            swarmCluster: {
                info: () => info,
                inspect,
                init: vi.fn(),
                join: vi.fn(),
                leave: vi.fn(),
            },
            swarmNodes: { list },
            swarmServices: { list: () => Effect.succeed([]) },
        } as never

        const snapshot = await run(
            withEngine(
                new SwarmCluster.live().getLocalClusterSnapshot(),
                engine
            )
        )

        expect(snapshot).toMatchObject({
            localNodeState: 'active',
            controlAvailable: false,
            nodeCount: 3,
            managerCount: 2,
            master: null,
            localNode: { nodeId: 'w1', swarmRole: 'worker' },
        })
        expect(inspect).not.toHaveBeenCalled()
        expect(list).not.toHaveBeenCalled()
    })

    it('does not claim a master when a multi-node cluster names no leader', async () => {
        const engine = {
            swarmCluster: {
                info: () =>
                    Effect.succeed({
                        LocalNodeState: 'active',
                        ControlAvailable: true,
                        NodeID: 'n1',
                        Nodes: 2,
                        Managers: 2,
                    }),
                inspect: () =>
                    Effect.succeed({ ID: 'c1', Spec: { Name: 'main' } }),
            },
            swarmNodes: {
                list: () =>
                    Effect.succeed([
                        {
                            ID: 'n1',
                            Spec: {
                                Labels: {},
                                Availability: 'active',
                                Role: 'manager',
                            },
                            Description: { Hostname: 'h1' },
                            Status: { State: 'ready' },
                            ManagerStatus: { Leader: false },
                        },
                        {
                            ID: 'n2',
                            Spec: {
                                Labels: {},
                                Availability: 'active',
                                Role: 'manager',
                            },
                            Description: { Hostname: 'h2' },
                            Status: { State: 'ready' },
                            ManagerStatus: { Leader: false },
                        },
                    ]),
            },
            swarmServices: { list: () => Effect.succeed([]) },
        } as never
        const cluster = new SwarmCluster.live()

        const snapshot = await run(
            withEngine(cluster.getLocalClusterSnapshot(), engine)
        )

        expect(snapshot.master).toBeNull()
    })

    it('bumps the term only when the engine names a different leader', async () => {
        let leaderId = 'n1'
        const node = (id: string) => ({
            ID: id,
            Spec: { Labels: {}, Availability: 'active', Role: 'manager' },
            Description: { Hostname: id },
            Status: { State: 'ready' },
            ManagerStatus: { Leader: id === leaderId },
        })
        const engine = {
            swarmCluster: {
                info: () =>
                    Effect.succeed({
                        LocalNodeState: 'active',
                        ControlAvailable: true,
                        NodeID: 'n1',
                        Nodes: 2,
                        Managers: 2,
                    }),
                inspect: () =>
                    Effect.succeed({ ID: 'c1', Spec: { Name: 'main' } }),
            },
            swarmNodes: {
                list: () => Effect.succeed([node('n1'), node('n2')]),
            },
            swarmServices: { list: () => Effect.succeed([]) },
        } as never
        const cluster = new SwarmCluster.live()
        const read = () =>
            run(withEngine(cluster.getLocalClusterSnapshot(), engine))

        const first = await read()
        const again = await read()
        expect(first.master).toMatchObject({ nodeId: 'n1', term: 1 })
        expect(again.master).toMatchObject({ nodeId: 'n1', term: 1 })

        leaderId = 'n2'
        const changed = await read()
        expect(changed.master).toMatchObject({ nodeId: 'n2', term: 2 })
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
