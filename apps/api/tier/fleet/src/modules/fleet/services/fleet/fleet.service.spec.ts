import { Cause, Effect, Exit } from 'effect'
import { describe, it, expect, beforeEach, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { FleetInvalid, FleetNotFound } from '@/core/fleet.errors'

import {
    FleetRepository,
    FleetDatabasePort,
    type FleetRepositoryShape,
} from '../../repositories/fleet.repository'

import { FleetService } from './fleet.service'

/** Run an Effect and reject with the ORIGINAL failure, so `rejects.toBeInstanceOf(...)` reads the real error. */
async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

/** The promise-returning fakes below, lifted the way the real repository lifts its queries. */
function asEffects(fakes: object): FleetRepositoryShape {
    return Object.fromEntries(
        Object.entries(
            fakes as Record<string, (...args: unknown[]) => unknown>
        ).map(([name, fake]) => [
            name,
            (...args: unknown[]) =>
                Effect.tryPromise(() => Promise.resolve(fake(...args))),
        ])
    ) as unknown as FleetRepositoryShape
}

/**
 * FleetService had no spec despite being the backing service for the `nodes.*`
 * ORPC contract, and despite P1-7 fixing a fabricated-zero return in
 * `setServerCapacity` — a fix with no regression guard until now.
 *
 * The repository is a plain fake rather than a NestJS testing module: this
 * service has a single dependency and does no DI-scoped work, so a module
 * would only add indirection.
 */

const iso = (value: string) => new Date(value)

function mkServerRow(overrides: Record<string, unknown> = {}) {
    return {
        nodeId: 'node-1',
        serverUrl: 'http://node-1:3012',
        displayName: 'Node One',
        status: 'active',
        healthy: true,
        lastSeenAt: iso('2026-09-17T10:00:00.000Z'),
        swarmNodeId: 'swarm-1',
        maxCpuMillicores: 4000,
        maxMemoryMb: 8192,
        cpuUsage: null,
        reportedAt: null,
        ...overrides,
    }
}

function mkAllocationRow(overrides: Record<string, unknown> = {}) {
    return {
        nodeId: 'node-1',
        serverUrl: 'http://node-1:3012',
        maxCpuMillicores: 4000,
        maxMemoryMb: 8192,
        allocation: {
            id: 'alloc-1',
            serverNodeId: 'node-1',
            allocationMode: 'shared',
            cpuMillicores: 1000,
            memoryMb: 2048,
            maxServices: 10,
            isEnabled: true,
            updatedAt: iso('2026-09-17T10:00:00.000Z'),
        },
        ...overrides,
    }
}

function mkAdmissionRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 'req-1',
        status: 'pending',
        requestedServerNodeId: 'node-1',
        decisionServerNodeId: null,
        requestedCpuMillicores: 500,
        requestedMemoryMb: 512,
        requestedServices: 1,
        requesterUserId: 'user-1',
        requesterNote: null,
        reviewedByUserId: null,
        reviewerNote: null,
        reviewedAt: null,
        createdAt: iso('2026-09-17T10:00:00.000Z'),
        updatedAt: iso('2026-09-17T10:00:00.000Z'),
        ...overrides,
    }
}

describe('FleetService', () => {
    let service: ReturnType<
        typeof provideTo<InstanceType<typeof FleetService.live>>
    >
    let repo: {
        listServersWithMetrics: ReturnType<typeof vi.fn>
        listEnabledAllocations: ReturnType<typeof vi.fn>
        updateServerCapacity: ReturnType<typeof vi.fn>
        listAllocationsWithNames: ReturnType<typeof vi.fn>
        listAllocations: ReturnType<typeof vi.fn>
        listAllocationsForRequester: ReturnType<typeof vi.fn>
        findEnabledAllocations: ReturnType<typeof vi.fn>
        insertAdmissionRequest: ReturnType<typeof vi.fn>
        listAdmissionRequests: ReturnType<typeof vi.fn>
        findAdmissionRequest: ReturnType<typeof vi.fn>
        decideAdmissionRequestIfPending: ReturnType<typeof vi.fn>
        upsertAllocation: ReturnType<typeof vi.fn>
        deleteAllocation: ReturnType<typeof vi.fn>
    }

    beforeEach(() => {
        repo = {
            listServersWithMetrics: vi.fn().mockResolvedValue([]),
            listEnabledAllocations: vi.fn().mockResolvedValue([]),
            updateServerCapacity: vi.fn().mockResolvedValue(null),
            listAllocationsWithNames: vi.fn().mockResolvedValue([]),
            listAllocations: vi.fn().mockResolvedValue([]),
            listAllocationsForRequester: vi.fn().mockResolvedValue([]),
            findEnabledAllocations: vi.fn().mockResolvedValue([]),
            insertAdmissionRequest: vi.fn().mockResolvedValue([]),
            listAdmissionRequests: vi.fn().mockResolvedValue([]),
            findAdmissionRequest: vi.fn().mockResolvedValue(null),
            decideAdmissionRequestIfPending: vi.fn().mockResolvedValue(null),
            upsertAllocation: vi.fn().mockResolvedValue([]),
            deleteAllocation: vi.fn().mockResolvedValue({ rowCount: 0 }),
        }
        service = provideTo(
            new FleetService.live(asEffects(repo) as never),
            (effect) =>
                effect.pipe(
                    Effect.provideService(FleetRepository, asEffects(repo)),
                    // The fake repository never reaches the database; the port is discharged so the run stays `R = never`.
                    Effect.provideService(FleetDatabasePort, {} as never)
                )
        )
    })

    describe('listServers — allocation aggregation', () => {
        it('sums enabled allocations per server instead of reporting zeros', async () => {
            repo.listServersWithMetrics.mockResolvedValue([mkServerRow()])
            repo.listEnabledAllocations.mockResolvedValue([
                { serverNodeId: 'node-1', cpuMillicores: 500, memoryMb: 256 },
                { serverNodeId: 'node-1', cpuMillicores: 250, memoryMb: 128 },
            ])

            const { items } = await run(service.listServers())

            expect(items).toHaveLength(1)
            expect(items[0]?.allocationSummary).toEqual({
                services: 2,
                cpuMillicores: 750,
                memoryMb: 384,
            })
        })

        it('attributes allocations only to their own server', async () => {
            repo.listServersWithMetrics.mockResolvedValue([
                mkServerRow({ nodeId: 'node-1' }),
                mkServerRow({ nodeId: 'node-2' }),
            ])
            repo.listEnabledAllocations.mockResolvedValue([
                { serverNodeId: 'node-2', cpuMillicores: 900, memoryMb: 512 },
            ])

            const { items } = await run(service.listServers())

            const one = items.find(
                (i: { nodeId: string }) => i.nodeId === 'node-1'
            )
            const two = items.find(
                (i: { nodeId: string }) => i.nodeId === 'node-2'
            )
            expect(one?.allocationSummary).toEqual({
                services: 0,
                cpuMillicores: 0,
                memoryMb: 0,
            })
            expect(two?.allocationSummary).toEqual({
                services: 1,
                cpuMillicores: 900,
                memoryMb: 512,
            })
        })

        it('treats null allocation amounts as zero', async () => {
            repo.listServersWithMetrics.mockResolvedValue([mkServerRow()])
            repo.listEnabledAllocations.mockResolvedValue([
                { serverNodeId: 'node-1', cpuMillicores: null, memoryMb: null },
            ])

            const { items } = await run(service.listServers())

            expect(items[0]?.allocationSummary).toEqual({
                services: 1,
                cpuMillicores: 0,
                memoryMb: 0,
            })
        })

        it('reports metrics as null when none were reported', async () => {
            repo.listServersWithMetrics.mockResolvedValue([
                mkServerRow({ cpuUsage: null }),
            ])

            const { items } = await run(service.listServers())

            expect(items[0]?.metrics).toBeNull()
            expect(items[0]?.lastSeenAt).toBe('2026-09-17T10:00:00.000Z')
        })

        it('defaults missing metric fields to zero rather than undefined', async () => {
            repo.listServersWithMetrics.mockResolvedValue([
                mkServerRow({
                    cpuUsage: { cpuUsage: 12 },
                    reportedAt: iso('2026-09-17T11:00:00.000Z'),
                }),
            ])

            const { items } = await run(service.listServers())

            expect(items[0]?.metrics).toEqual({
                cpuUsage: 12,
                memoryUsage: 0,
                cpuMillicores: null,
                memoryTotalMb: null,
                memoryUsedMb: null,
                runningContainers: 0,
                activeStreams: 0,
                queueDepth: 0,
                reportedAt: '2026-09-17T11:00:00.000Z',
            })
        })
    })

    describe('setServerCapacity — P1-7 regression', () => {
        it('returns the aggregated allocation summary, not zeros', async () => {
            repo.updateServerCapacity.mockResolvedValue(mkServerRow())
            repo.listEnabledAllocations.mockResolvedValue([
                { serverNodeId: 'node-1', cpuMillicores: 400, memoryMb: 256 },
                { serverNodeId: 'node-1', cpuMillicores: 600, memoryMb: 512 },
                { serverNodeId: 'other', cpuMillicores: 9999, memoryMb: 9999 },
            ])

            const summary = await run(
                service.setServerCapacity({
                    serverNodeId: 'node-1',
                    maxCpuMillicores: 8000,
                    maxMemoryMb: 16384,
                })
            )

            // The other server's allocation must not leak into this summary —
            // the pre-P1-7 code returned a hardcoded zero object here.
            expect(summary.allocationSummary).toEqual({
                services: 2,
                cpuMillicores: 1000,
                memoryMb: 768,
            })
            expect(summary.nodeId).toBe('node-1')
        })

        it('throws NotFound when the server does not exist', async () => {
            repo.updateServerCapacity.mockResolvedValue(null)

            await expect(
                run(
                    service.setServerCapacity({
                        serverNodeId: 'ghost',
                        maxCpuMillicores: 1,
                        maxMemoryMb: 1,
                    })
                )
            ).rejects.toBeInstanceOf(FleetNotFound)
        })
    })

    describe('checkMyAdmission — feasibility', () => {
        const request = {
            requestedCpuMillicores: 500,
            requestedMemoryMb: 512,
            requestedServices: 1,
        }

        it('allows when an allocation has room', async () => {
            repo.findEnabledAllocations.mockResolvedValue([mkAllocationRow()])

            const result = await run(service.checkMyAdmission(request))

            expect(result.allowed).toBe(true)
            expect(result.reason).toBeNull()
        })

        it('denies with a node-specific reason when there are no enabled allocations', async () => {
            repo.findEnabledAllocations.mockResolvedValue([])

            const result = await run(service.checkMyAdmission(request))

            expect(result.allowed).toBe(false)
            expect(result.reason).toBe(
                'No enabled allocation for the requested node'
            )
        })

        it('denies with a capacity-specific reason when allocations exist but are full', async () => {
            repo.findEnabledAllocations.mockResolvedValue([
                mkAllocationRow({
                    maxCpuMillicores: 1000,
                    maxMemoryMb: 2048,
                    allocation: {
                        ...mkAllocationRow().allocation,
                        cpuMillicores: 1000,
                        memoryMb: 2048,
                    },
                }),
            ])

            const result = await run(service.checkMyAdmission(request))

            expect(result.allowed).toBe(false)
            expect(result.reason).toBe(
                'No allocation has enough remaining capacity for the requested resources'
            )
        })

        it('clamps negative availability to zero rather than going negative', async () => {
            repo.findEnabledAllocations.mockResolvedValue([
                mkAllocationRow({
                    maxCpuMillicores: 1000,
                    maxMemoryMb: 2048,
                    allocation: {
                        ...mkAllocationRow().allocation,
                        cpuMillicores: 9999,
                        memoryMb: 9999,
                    },
                }),
            ])

            const result = await run(service.checkMyAdmission(request))

            expect(result.candidates[0]?.availableCpuMillicores).toBe(0)
            expect(result.candidates[0]?.availableMemoryMb).toBe(0)
        })

        it('ignores the services limit when the request asks for none', async () => {
            repo.findEnabledAllocations.mockResolvedValue([
                mkAllocationRow({
                    allocation: {
                        ...mkAllocationRow().allocation,
                        maxServices: 0,
                    },
                }),
            ])

            const result = await run(
                service.checkMyAdmission({
                    ...request,
                    requestedServices: 0,
                })
            )

            expect(result.allowed).toBe(true)
        })

        it('enforces the services limit when the request asks for several', async () => {
            repo.findEnabledAllocations.mockResolvedValue([
                mkAllocationRow({
                    allocation: {
                        ...mkAllocationRow().allocation,
                        maxServices: 2,
                    },
                }),
            ])

            const result = await run(
                service.checkMyAdmission({
                    ...request,
                    requestedServices: 5,
                })
            )

            expect(result.allowed).toBe(false)
        })

        it('treats an unlimited allocation as satisfying any service count', async () => {
            repo.findEnabledAllocations.mockResolvedValue([
                mkAllocationRow({
                    allocation: {
                        ...mkAllocationRow().allocation,
                        maxServices: null,
                    },
                }),
            ])

            const result = await run(
                service.checkMyAdmission({
                    ...request,
                    requestedServices: 999,
                })
            )

            expect(result.allowed).toBe(true)
        })
    })

    describe('admission request writes', () => {
        it('throws BadRequest when the insert returns no row', async () => {
            repo.insertAdmissionRequest.mockResolvedValue([])

            await expect(
                run(
                    service.createMyAdmissionRequest('user-1', {
                        requestedCpuMillicores: 1,
                        requestedMemoryMb: 1,
                        requestedServices: 1,
                    })
                )
            ).rejects.toBeInstanceOf(FleetInvalid)
        })

        it('throws NotFound when resolving an unknown request', async () => {
            repo.findAdmissionRequest.mockResolvedValue(null)
            repo.decideAdmissionRequestIfPending.mockResolvedValue(null)

            await expect(
                run(
                    service.resolveAdmissionRequest({
                        requestId: 'missing',
                        decision: 'approved',
                        reviewerUserId: 'admin-1',
                    })
                )
            ).rejects.toBeInstanceOf(FleetNotFound)
        })

        it('refuses self-approval and writes nothing', async () => {
            repo.findAdmissionRequest.mockResolvedValue(
                mkAdmissionRow({ requesterUserId: 'user-1' })
            )

            await expect(
                run(
                    service.resolveAdmissionRequest({
                        requestId: 'req-1',
                        decision: 'approved',
                        reviewerUserId: 'user-1',
                    })
                )
            ).rejects.toBeInstanceOf(FleetInvalid)
            expect(repo.decideAdmissionRequestIfPending).not.toHaveBeenCalled()
        })

        it('refuses a request that is no longer pending', async () => {
            repo.findAdmissionRequest.mockResolvedValue(
                mkAdmissionRow({ status: 'approved' })
            )

            await expect(
                run(
                    service.resolveAdmissionRequest({
                        requestId: 'req-1',
                        decision: 'rejected',
                        reviewerUserId: 'admin-1',
                    })
                )
            ).rejects.toBeInstanceOf(FleetInvalid)
            expect(repo.decideAdmissionRequestIfPending).not.toHaveBeenCalled()
        })

        it('lets exactly one of two concurrent decisions win', async () => {
            // The fake models the real statement: `status = 'pending'` is part of the WHERE, so
            // the first writer claims the row and the second sees nothing to update.
            let stored: Record<string, unknown> = mkAdmissionRow({
                requesterUserId: 'user-1',
            })
            repo.findAdmissionRequest.mockImplementation(() => stored)
            repo.decideAdmissionRequestIfPending.mockImplementation(
                (
                    _id: string,
                    decision: string,
                    _note: string | null,
                    _node: string | null,
                    reviewer: string
                ) => {
                    if (stored.status !== 'pending') return null
                    stored = {
                        ...stored,
                        status: decision,
                        reviewedByUserId: reviewer,
                    }
                    return stored
                }
            )

            const [first, second] = await Promise.allSettled([
                run(
                    service.resolveAdmissionRequest({
                        requestId: 'req-1',
                        decision: 'approved',
                        reviewerUserId: 'admin-1',
                    })
                ),
                run(
                    service.resolveAdmissionRequest({
                        requestId: 'req-1',
                        decision: 'rejected',
                        reviewerUserId: 'admin-2',
                    })
                ),
            ])

            expect(
                [first, second].filter((r) => r.status === 'fulfilled')
            ).toHaveLength(1)
            const loser = [first, second].find((r) => r.status === 'rejected')
            expect(loser?.status).toBe('rejected')
            expect(loser!.reason).toBeInstanceOf(FleetInvalid)
            expect(stored.status).toBe('approved')
            expect(stored.reviewedByUserId).toBe('admin-1')
        })

        it('persists the reviewer who decided the request', async () => {
            repo.findAdmissionRequest.mockResolvedValue(
                mkAdmissionRow({ requesterUserId: 'user-1' })
            )
            repo.decideAdmissionRequestIfPending.mockResolvedValue(
                mkAdmissionRow({
                    status: 'approved',
                    reviewedByUserId: 'admin-1',
                })
            )

            const result = await run(
                service.resolveAdmissionRequest({
                    requestId: 'req-1',
                    decision: 'approved',
                    reviewerUserId: 'admin-1',
                })
            )

            // No explicit node: the request's own `requestedServerNodeId` is the allocation.
            expect(repo.decideAdmissionRequestIfPending).toHaveBeenCalledWith(
                'req-1',
                'approved',
                null,
                'node-1',
                'admin-1'
            )
            expect(result.reviewedByUserId).toBe('admin-1')
        })

        it('approval with no chosen node allocates the requested node', async () => {
            repo.findAdmissionRequest.mockResolvedValue(
                mkAdmissionRow({
                    requesterUserId: 'user-1',
                    requestedServerNodeId: 'node-1',
                })
            )
            repo.decideAdmissionRequestIfPending.mockResolvedValue(
                mkAdmissionRow({
                    status: 'approved',
                    decisionServerNodeId: 'node-1',
                    reviewedByUserId: 'admin-1',
                })
            )

            const result = await run(
                service.resolveAdmissionRequest({
                    requestId: 'req-1',
                    decision: 'approved',
                    reviewerUserId: 'admin-1',
                })
            )

            expect(repo.decideAdmissionRequestIfPending).toHaveBeenCalledWith(
                'req-1',
                'approved',
                null,
                'node-1',
                'admin-1'
            )
            expect(result.decisionServerNodeId).toBe('node-1')
        })

        it('an explicit reviewer choice wins over the requested node', async () => {
            repo.findAdmissionRequest.mockResolvedValue(
                mkAdmissionRow({
                    requesterUserId: 'user-1',
                    requestedServerNodeId: 'node-1',
                })
            )
            repo.decideAdmissionRequestIfPending.mockResolvedValue(
                mkAdmissionRow({
                    status: 'approved',
                    decisionServerNodeId: 'node-2',
                    reviewedByUserId: 'admin-1',
                })
            )

            await run(
                service.resolveAdmissionRequest({
                    requestId: 'req-1',
                    decision: 'approved',
                    decisionServerNodeId: 'node-2',
                    reviewerUserId: 'admin-1',
                })
            )

            expect(repo.decideAdmissionRequestIfPending).toHaveBeenCalledWith(
                'req-1',
                'approved',
                null,
                'node-2',
                'admin-1'
            )
        })

        it('approval with neither a requested nor a chosen node is refused and writes nothing', async () => {
            repo.findAdmissionRequest.mockResolvedValue(
                mkAdmissionRow({
                    requesterUserId: 'user-1',
                    requestedServerNodeId: null,
                })
            )

            await expect(
                run(
                    service.resolveAdmissionRequest({
                        requestId: 'req-1',
                        decision: 'approved',
                        reviewerUserId: 'admin-1',
                    })
                )
            ).rejects.toBeInstanceOf(FleetInvalid)
            expect(repo.decideAdmissionRequestIfPending).not.toHaveBeenCalled()
        })

        it('rejection with neither node still writes a null allocation', async () => {
            repo.findAdmissionRequest.mockResolvedValue(
                mkAdmissionRow({
                    requesterUserId: 'user-1',
                    requestedServerNodeId: null,
                })
            )
            repo.decideAdmissionRequestIfPending.mockResolvedValue(
                mkAdmissionRow({
                    status: 'rejected',
                    reviewedByUserId: 'admin-1',
                })
            )

            await run(
                service.resolveAdmissionRequest({
                    requestId: 'req-1',
                    decision: 'rejected',
                    reviewerUserId: 'admin-1',
                })
            )

            expect(repo.decideAdmissionRequestIfPending).toHaveBeenCalledWith(
                'req-1',
                'rejected',
                null,
                null,
                'admin-1'
            )
        })

        it("scopes 'my admission requests' to the caller", async () => {
            repo.listAdmissionRequests.mockResolvedValue([
                { request: mkAdmissionRow() },
            ])

            await run(service.listMyAdmissionRequests('user-1', {}))

            expect(repo.listAdmissionRequests).toHaveBeenCalledWith(
                undefined,
                'user-1'
            )
        })
    })

    describe('listMyAllocations', () => {
        it("reads only the allocations behind the caller's approved requests", async () => {
            repo.listAllocationsForRequester.mockResolvedValue([
                mkAllocationRow(),
            ])

            const result = await run(service.listMyAllocations('user-1'))

            expect(repo.listAllocationsForRequester).toHaveBeenCalledWith(
                'user-1'
            )
            expect(repo.listAllocations).not.toHaveBeenCalled()
            expect(result.items).toHaveLength(1)
        })
    })

    describe('upsertAllocation', () => {
        const allocRow = (overrides: Record<string, unknown> = {}) => ({
            id: 'alloc-1',
            serverNodeId: 'node-1',
            allocationMode: 'dedicated',
            cpuMillicores: 2000,
            memoryMb: 4096,
            maxServices: 5,
            isEnabled: true,
            updatedAt: iso('2026-09-17T12:00:00.000Z'),
            ...overrides,
        })

        it('writes with ONE conflicting insert, so a first write needs no prior read', async () => {
            repo.upsertAllocation.mockResolvedValue([allocRow()])

            const result = await run(
                service.upsertAllocation({
                    serverNodeId: 'node-1',
                    allocationMode: 'dedicated',
                    cpuMillicores: 2000,
                    memoryMb: 4096,
                    maxServices: 5,
                })
            )

            expect(repo.upsertAllocation).toHaveBeenCalledWith({
                serverNodeId: 'node-1',
                allocationMode: 'dedicated',
                cpuMillicores: 2000,
                memoryMb: 4096,
                maxServices: 5,
                isEnabled: true,
            })
            expect(result.cpuMillicores).toBe(2000)
        })

        it('lets two concurrent upserts of the same node converge on one row', async () => {
            // The fake is the real statement: a unique index on `server_node_id` plus
            // `ON CONFLICT DO UPDATE`. Both calls succeed and the row is written twice, never
            // duplicated — the old read-then-insert gave one caller a constraint failure.
            const rows = new Map<string, Record<string, unknown>>()
            repo.upsertAllocation.mockImplementation(
                (values: Record<string, unknown>) => {
                    const row = allocRow({
                        ...values,
                        id:
                            rows.get(String(values.serverNodeId))?.id ??
                            'alloc-1',
                    })
                    rows.set(String(values.serverNodeId), row)
                    return [row]
                }
            )

            const [first, second] = await Promise.all([
                run(
                    service.upsertAllocation({
                        serverNodeId: 'node-1',
                        allocationMode: 'shared',
                        cpuMillicores: 100,
                        memoryMb: 100,
                    })
                ),
                run(
                    service.upsertAllocation({
                        serverNodeId: 'node-1',
                        allocationMode: 'dedicated',
                        cpuMillicores: 4000,
                        memoryMb: 8192,
                    })
                ),
            ])

            expect(rows.size).toBe(1)
            expect(first.id).toBe('alloc-1')
            expect(second.id).toBe('alloc-1')
            expect(repo.upsertAllocation).toHaveBeenCalledTimes(2)
        })

        it('throws BadRequest when the write returns no row', async () => {
            repo.upsertAllocation.mockResolvedValue([])

            await expect(
                run(
                    service.upsertAllocation({
                        serverNodeId: 'node-1',
                        allocationMode: 'shared',
                        cpuMillicores: 1,
                        memoryMb: 1,
                    })
                )
            ).rejects.toBeInstanceOf(FleetInvalid)
        })
    })

    describe('deleteAllocation', () => {
        it('reports deleted=true only when a row was removed', async () => {
            repo.deleteAllocation.mockResolvedValue({ rowCount: 1 })
            await expect(
                run(service.deleteAllocation({ serverNodeId: 'node-1' }))
            ).resolves.toEqual({
                deleted: true,
            })

            repo.deleteAllocation.mockResolvedValue({ rowCount: 0 })
            await expect(
                run(service.deleteAllocation({ serverNodeId: 'node-1' }))
            ).resolves.toEqual({
                deleted: false,
            })
        })

        it('treats a null rowCount as not deleted', async () => {
            repo.deleteAllocation.mockResolvedValue({ rowCount: null })

            await expect(
                run(service.deleteAllocation({ serverNodeId: 'node-1' }))
            ).resolves.toEqual({
                deleted: false,
            })
        })
    })
})
