import { Deferred, Effect } from 'effect'
import { describe, expect, it, vi, beforeEach } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { StorageFailure } from '../../database/storage'

import {
    NodeInventoryService,
    type NodeInventoryServiceShape,
} from './node-inventory.service'

const activeSnapshot = {
    localNodeState: 'active',
    controlAvailable: true,
    nodeCount: 2,
    managerCount: 1,
    localNode: { nodeId: 'n1', swarmRole: 'manager' },
} as never

const engineNode = (id: string) => ({
    ID: id,
    Version: { Index: 1 },
    Spec: { Name: id, Labels: {}, Role: 'worker', Availability: 'active' },
    Status: { State: 'ready', Addr: '10.0.0.1' },
    Description: { Hostname: `host-${id}` },
    ManagerStatus: null,
})

describe('NodeInventoryService', () => {
    let service: NodeInventoryServiceShape
    // Kept as the mock shape so per-test assertions keep their `vi.fn()` typing; the
    // value is asserted to `SwarmClusterShape` at the single construction site.
    let clusterService: {
        getLocalClusterSnapshot: ReturnType<typeof vi.fn>
        listSwarmNodes: ReturnType<typeof vi.fn>
    }
    let repository: {
        upsertFromEngine: ReturnType<typeof vi.fn>
        markMissingNodeDown: ReturnType<typeof vi.fn>
        list: ReturnType<typeof vi.fn>
    }
    let globalClusterNodes: {
        enrollLocalNode: ReturnType<typeof vi.fn>
        recordLocalNodeSample: ReturnType<typeof vi.fn>
    }

    beforeEach(() => {
        clusterService = {
            getLocalClusterSnapshot: vi
                .fn()
                .mockReturnValue(Effect.succeed(activeSnapshot)),
            listSwarmNodes: vi
                .fn()
                .mockReturnValue(
                    Effect.succeed([engineNode('n1'), engineNode('n2')])
                ),
            // `SwarmClusterShape` exposes 14 members; this unit only drives the two the
            // inventory reads, so the stub is asserted to the interface here.
        }
        repository = {
            upsertFromEngine: vi
                .fn()
                .mockImplementation((row) =>
                    Effect.succeed({ nodeId: row.nodeId })
                ),
            markMissingNodeDown: vi.fn().mockReturnValue(Effect.succeed(0)),
            list: vi.fn().mockReturnValue(Effect.succeed([])),
        }
        globalClusterNodes = {
            enrollLocalNode: vi.fn().mockReturnValue(Effect.succeed(true)),
            recordLocalNodeSample: vi
                .fn()
                .mockReturnValue(Effect.succeed(true)),
        }
        service = new NodeInventoryService.live(
            clusterService as never,
            repository as never,
            globalClusterNodes as never
        )
    })

    const withEngine = <A, E>(effect: Effect.Effect<A, E, DockerEngine>) =>
        Effect.provideService(effect, DockerEngine, {} as never)
    const sync = () => Effect.runPromise(withEngine(service.syncOnce()))

    it('enrolls the local node globally at init + on every sync (FK fix)', async () => {
        const bothEnrollments = Effect.runSync(Deferred.make<undefined>())
        let enrollments = 0
        globalClusterNodes.enrollLocalNode.mockImplementation(() =>
            Effect.sync(() => {
                enrollments += 1
                if (enrollments === 2)
                    Deferred.doneUnsafe(
                        bothEnrollments,
                        Effect.succeed(undefined)
                    )
                return true
            })
        )

        await Effect.runPromise(
            withEngine(service.onModuleInit?.() ?? Effect.void)
        )
        await sync()
        // The detached enrollment at start runs on its own fiber; this resolves it
        // deterministically instead of yielding to the event loop.
        await Effect.runPromise(Deferred.await(bothEnrollments))

        expect(globalClusterNodes.enrollLocalNode).toHaveBeenCalledTimes(2)
    })

    it('persists every engine node and marks vanished nodes down', async () => {
        const count = await sync()

        expect(count).toBe(2)
        expect(repository.upsertFromEngine).toHaveBeenCalledTimes(2)
        expect(repository.upsertFromEngine).toHaveBeenCalledWith(
            expect.objectContaining({ nodeId: 'n1', hostname: 'host-n1' })
        )
        expect(repository.markMissingNodeDown).toHaveBeenCalledWith(
            ['n1', 'n2'],
            // The sweep's start instant, so a node another sweep touched is never marked down.
            expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/u)
        )
    })

    it('returns 0 when the engine is not in an active cluster', async () => {
        clusterService.getLocalClusterSnapshot.mockReturnValue(
            Effect.succeed({
                localNodeState: 'inactive',
            })
        )

        const count = await sync()

        expect(count).toBe(0)
        expect(clusterService.listSwarmNodes).not.toHaveBeenCalled()
        expect(repository.upsertFromEngine).not.toHaveBeenCalled()
    })

    it('does not call the manager-only node list from a worker, and still enrolls it', async () => {
        clusterService.getLocalClusterSnapshot.mockReturnValue(
            Effect.succeed({
                localNodeState: 'active',
                controlAvailable: false,
                nodeCount: 2,
                managerCount: 1,
                localNode: { nodeId: 'w1', swarmRole: 'worker' },
            } as never)
        )

        const count = await sync()

        expect(count).toBe(0)
        expect(clusterService.listSwarmNodes).not.toHaveBeenCalled()
        expect(globalClusterNodes.enrollLocalNode).toHaveBeenCalledWith({
            swarmNodeId: 'w1',
        })
    })

    it('fails the pass when the engine probe fails (the run loop logs it and tries again)', async () => {
        clusterService.listSwarmNodes.mockReturnValue(
            Effect.fail(new Error('engine unreachable'))
        )

        await expect(
            Effect.runPromise(Effect.flip(withEngine(service.syncOnce())))
        ).resolves.toMatchObject({ message: 'engine unreachable' })
    })

    it('does not fail a pass when the shared enrollment fails (the database may not be up)', async () => {
        globalClusterNodes.enrollLocalNode.mockReturnValue(
            Effect.fail(new StorageFailure({ cause: new Error('db down') }))
        )

        expect(await sync()).toBe(2)
    })

    it('marks previously-seen nodes down (drift)', async () => {
        repository.markMissingNodeDown.mockReturnValue(Effect.succeed(1))

        const count = await sync()

        expect(count).toBe(2)
        expect(repository.markMissingNodeDown).toHaveBeenCalled()
    })

    it('tick syncs and samples in one pass, returning the synced count', async () => {
        const engine = {
            info: vi
                .fn()
                .mockReturnValue(
                    Effect.succeed({ NCPU: 2, MemTotal: 4 * 1024 ** 3 })
                ),
            containers: {
                list: vi.fn().mockReturnValue(Effect.succeed([])),
            },
        }
        const count = await Effect.runPromise(
            service
                .tick()
                .pipe(Effect.provideService(DockerEngine, engine as never))
        )

        expect(count).toBe(2)
        expect(repository.upsertFromEngine).toHaveBeenCalledTimes(2)
        expect(globalClusterNodes.recordLocalNodeSample).toHaveBeenCalledTimes(
            1
        )
    })

    it('tick catches a sync failure, still samples, and returns 0', async () => {
        clusterService.listSwarmNodes.mockReturnValue(
            Effect.fail(new Error('engine unreachable'))
        )
        const engine = {
            info: vi.fn().mockReturnValue(Effect.succeed({ NCPU: null })),
            containers: {
                list: vi.fn().mockReturnValue(Effect.succeed([])),
            },
        }

        const count = await Effect.runPromise(
            service
                .tick()
                .pipe(Effect.provideService(DockerEngine, engine as never))
        )

        expect(count).toBe(0)
        expect(engine.containers.list).toHaveBeenCalledTimes(1)
        expect(globalClusterNodes.recordLocalNodeSample).not.toHaveBeenCalled()
    })
})
