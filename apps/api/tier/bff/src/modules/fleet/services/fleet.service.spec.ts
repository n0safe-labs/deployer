import { Effect, Fiber, Stream } from 'effect'
import { Observable } from 'rxjs'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { FleetClientsPort, ScanClientsPort } from '../fleet.clients.port'

import { FleetService } from './fleet.service'

function makeService(
    cluster: Record<string, unknown>,
    targetNodeId: string | null = 'node-a'
) {
    const fleet = {
        getLocalNode: vi.fn(() =>
            Effect.succeed(
                targetNodeId === null ? null : { nodeId: targetNodeId }
            )
        ),
        ...cluster,
    }
    const effectFor = vi.fn(() => fleet)
    const service = provideTo(new FleetService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(FleetClientsPort, {
                effectFor,
            } as never),
            Effect.provideService(ScanClientsPort, {
                effectFor,
            } as never)
        )
    )
    return { service, effectFor, cluster: fleet, fleet }
}

describe('the fleet node-evacuation surface', () => {
    it('forwards the reconciler status from the fleet cluster contract', async () => {
        const status = {
            config: {
                enabled: true,
                dryRun: false,
                gracePeriodMs: 300_000,
                cooldownMs: 900_000,
                maxServicesPerSweep: 10,
                verificationTimeoutMs: 120_000,
                sweepIntervalMs: 300_000,
            },
            lastSweep: null,
        }
        const cluster = {
            getNodeEvacuationStatus: vi.fn(() => Effect.succeed(status)),
        }
        const { service, effectFor } = makeService(cluster)

        const result = await Effect.runPromise(service.nodeEvacuation())

        expect(effectFor).toHaveBeenCalledWith('fleet', expect.anything())
        expect(cluster.getNodeEvacuationStatus).toHaveBeenCalledWith({})
        expect(result).toBe(status)
    })

    it('forwards the manual sweep input and returns the fleet sweep unchanged', async () => {
        const sweep = {
            sweepId: 'sweep-1',
            trigger: 'manual',
            dryRun: true,
            startedAt: '2026-12-07T10:00:00.000Z',
            finishedAt: '2026-12-07T10:00:01.000Z',
            skippedReason: null,
            nodes: [],
            actions: [],
            summary: {
                evacuated: 0,
                planned: 0,
                pending: 0,
                failed: 0,
                notEvacuated: 0,
            },
        }
        const cluster = {
            triggerNodeEvacuation: vi.fn(() => Effect.succeed(sweep)),
        }
        const { service } = makeService(cluster)

        const input = {
            nodeId: 'node-1',
            dryRun: true,
            gracePeriodMs: 0,
            maxServicesPerSweep: 5,
        }
        const result = await Effect.runPromise(
            service.triggerNodeEvacuation(input)
        )

        expect(cluster.triggerNodeEvacuation).toHaveBeenCalledWith(input)
        expect(result).toBe(sweep)
    })
})

describe('the fleet membership screen', () => {
    const snapshotWithScope = {
        generatedAt: '2026-12-08T10:00:00.000Z',
        nodes: [
            {
                nodeId: 'node-a',
                address: 'a:1',
                local: true,
                isSelf: true,
                version: '1.2.3',
            },
            {
                nodeId: 'node-b',
                address: '',
                local: false,
                isSelf: false,
            },
        ],
        replicas: [
            {
                service: 'runtime',
                replicaId: 'r1',
                nodeId: 'node-a',
                load: 0.2,
                keys: ['c1'],
            },
        ],
        available: true,
        error: null,
        scope: {
            mode: 'selected',
            nodeIds: ['node-a', 'node-b'],
            selfNodeId: 'node-a',
            partial: false,
            observedAt: '2026-12-08T10:00:00.000Z',
        },
    }

    function makeMembershipService(snapshot: unknown) {
        const membershipSnapshot = vi.fn(() => Effect.succeed(snapshot))
        const fleet = {
            membershipSnapshot,
            listServers: vi.fn(() =>
                Effect.succeed({
                    items: [{ nodeId: 'node-a', displayName: 'Alpha' }],
                })
            ),
            overlayAdmission: vi.fn(() => Effect.succeed(null)),
            listAdmissions: vi.fn(() =>
                Effect.succeed({ admissions: [], events: [] })
            ),
            listJoinTokens: vi.fn(() => Effect.succeed({ items: [] })),
        }
        return { ...makeService(fleet), membershipSnapshot }
    }

    it('forwards the selected node ids and maps the scope and isSelf onto the members', async () => {
        const { service, membershipSnapshot } =
            makeMembershipService(snapshotWithScope)

        const result = await Effect.runPromise(
            service.membership({ nodeIds: ['node-b', 'node-a'] })
        )

        expect(membershipSnapshot).toHaveBeenCalledWith({
            query: { nodeIds: ['node-b', 'node-a'] },
        })
        expect(result.scope).toEqual(snapshotWithScope.scope)
        expect(result.members.map((member) => member.nodeId)).toEqual([
            'node-a',
            'node-b',
        ])
        expect(result.members[0]).toMatchObject({
            nodeId: 'node-a',
            name: 'Alpha',
            address: 'a:1',
            local: true,
            isSelf: true,
            version: '1.2.3',
            replicas: 1,
        })
        expect(result.members[1]).toMatchObject({
            nodeId: 'node-b',
            address: null,
            local: false,
            isSelf: false,
            version: null,
            replicas: 0,
        })
        expect(result.membersError).toBeNull()
    })

    it('asks for no filter and derives the scope when the fleet answer carries none', async () => {
        const { nodes, replicas, available, error, generatedAt } =
            snapshotWithScope
        const { service, membershipSnapshot } = makeMembershipService({
            generatedAt,
            nodes,
            replicas,
            available,
            error,
        })

        const result = await Effect.runPromise(service.membership())

        expect(membershipSnapshot).toHaveBeenCalledWith({ query: {} })
        expect(result.scope).toEqual({
            mode: 'all',
            nodeIds: ['node-a', 'node-b'],
            selfNodeId: 'node-a',
            partial: false,
            observedAt: generatedAt,
        })
    })
})

/**
 * The activity feed is a forwarder, not a poll: the runtime already projects Docker's
 * event stream into activities and serves it as an observable. These cases pin that the
 * service subscribes to THAT stream (never the paged read), maps once, and lets the
 * caller's cancellation reach the upstream subscription.
 */
describe('the fleet activity stream', () => {
    const activity = (id: string, status: 'info' | 'error') => ({
        id,
        source: 'container' as const,
        action: 'die',
        status,
        severity: status === 'error' ? ('error' as const) : ('info' as const),
        category: 'runtime-event' as const,
        actorId: 'actor-1',
        actorAttributes: { name: 'api' },
        message: 'container stopped',
        progress: null,
        occurredAt: '2026-12-08T10:00:00.000Z',
    })

    const sourceOf = (
        events: readonly ReturnType<typeof activity>[],
        onUnsubscribe?: () => void
    ) =>
        new Observable<ReturnType<typeof activity>>((subscriber) => {
            for (const event of events) subscriber.next(event)
            if (onUnsubscribe === undefined) subscriber.complete()
            return onUnsubscribe
        })

    function makeActivityService(
        source: Observable<ReturnType<typeof activity>>
    ) {
        const activityStream = vi.fn(() => Effect.succeed(source))
        const list = vi.fn()
        const effectFor = vi.fn(() => ({
            runtime: {
                activityStream,
                activity: { list },
            },
        }))
        const service = provideTo(new FleetService.live(), (effect) =>
            effect.pipe(
                Effect.provideService(FleetClientsPort, {
                    effectFor,
                } as never),
                Effect.provideService(ScanClientsPort, {
                    effectFor,
                } as never)
            )
        )
        return {
            service: service as unknown as {
                activityStream: (query: {
                    status?:
                        'queued' | 'running' | 'completed' | 'error' | 'info'
                    source?: string
                }) => Effect.Effect<
                    Stream.Stream<{
                        id: string
                        status: string
                        subject: string | null
                    }>,
                    unknown
                >
            },
            activityStream,
            list,
            effectFor,
        }
    }

    it('forwards the runtime stream and filters the mapped rows by status', async () => {
        const { service, activityStream, list, effectFor } =
            makeActivityService(
                sourceOf([activity('a-1', 'info'), activity('a-2', 'error')])
            )

        const items = await Effect.runPromise(
            Effect.flatMap(
                service.activityStream({
                    status: 'error',
                    source: 'container',
                }),
                (events) => Stream.runCollect(events)
            )
        )

        expect([...items].map((item) => item.id)).toEqual(['a-2'])
        expect([...items][0]).toMatchObject({
            status: 'error',
            subject: 'api',
        })
        expect(activityStream).toHaveBeenCalledWith({
            query: { source: 'container' },
        })
        expect(list).not.toHaveBeenCalled()
        // The client is resolved per call, so the registry's per-call headers apply.
        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
    })

    it('unsubscribes from the runtime stream when the caller cancels', async () => {
        const unsubscribe = vi.fn()
        const { service } = makeActivityService(
            sourceOf([activity('a-1', 'info')], unsubscribe)
        )

        const stream = await Effect.runPromise(service.activityStream({}))
        const fiber = Effect.runFork(Stream.runDrain(stream))
        await new Promise((resolve) => setTimeout(resolve, 10))
        await Effect.runPromise(Fiber.interrupt(fiber))

        expect(unsubscribe).toHaveBeenCalled()
    })
})

describe('the fleet destructive engine actions', () => {
    const CREATED_AT = '2026-01-01T00:00:00.000Z'

    function engineCluster() {
        return {
            removeVolume: vi.fn(() =>
                Effect.succeed({ name: 'data', removed: true })
            ),
            pullImage: vi.fn(() =>
                Effect.succeed({
                    reference: 'nginx:latest',
                    id: 'sha256:1',
                })
            ),
            pruneImages: vi.fn(() =>
                Effect.succeed({
                    reclaimedBytes: 2048,
                    deleted: ['a', 'b'],
                })
            ),
        }
    }

    it('forwards same-node actions without the target id and answers the node', async () => {
        const cluster = engineCluster()
        const { service, fleet } = makeService(cluster)

        await expect(
            Effect.runPromise(
                service.removeVolume('node-a', 'data', CREATED_AT)
            )
        ).resolves.toEqual({
            nodeId: 'node-a',
            name: 'data',
            removed: true,
        })
        const pulled = await Effect.runPromise(
            service.pullImage('node-a', 'nginx:latest')
        )
        expect(pulled).toMatchObject({
            nodeId: 'node-a',
            reference: 'nginx:latest',
            id: 'sha256:1',
            securityScan: { status: 'skipped' },
        })
        expect(pulled.securityScan.reason).toContain('release image scan')
        await expect(
            Effect.runPromise(service.pruneImages('node-a', true))
        ).resolves.toEqual({
            nodeId: 'node-a',
            reclaimedBytes: 2048,
            deleted: 2,
        })

        expect(fleet.getLocalNode).toHaveBeenCalledWith({})
        expect(cluster.removeVolume).toHaveBeenCalledWith({
            name: 'data',
            createdAt: CREATED_AT,
        })
        expect(cluster.pullImage).toHaveBeenCalledWith({
            reference: 'nginx:latest',
        })
        expect(cluster.pruneImages).toHaveBeenCalledWith({ all: true })
    })

    it('refuses a different node and never calls the cluster engine', async () => {
        const cluster = engineCluster()
        const { service } = makeService(cluster)

        await expect(
            Effect.runPromise(
                service.removeVolume('node-b', 'data', CREATED_AT)
            )
        ).rejects.toMatchObject({
            code: 'NODE_SCOPE_UNSUPPORTED',
            data: { requestedNodeId: 'node-b', targetNodeId: 'node-a' },
        })
        await expect(
            Effect.runPromise(service.pullImage('node-b', 'nginx:latest'))
        ).rejects.toMatchObject({ code: 'NODE_SCOPE_UNSUPPORTED' })
        await expect(
            Effect.runPromise(service.pruneImages('node-b', false))
        ).rejects.toMatchObject({ code: 'NODE_SCOPE_UNSUPPORTED' })

        expect(cluster.removeVolume).not.toHaveBeenCalled()
        expect(cluster.pullImage).not.toHaveBeenCalled()
        expect(cluster.pruneImages).not.toHaveBeenCalled()
    })

    it('refuses when the BFF cannot resolve its own node', async () => {
        const cluster = engineCluster()
        const { service } = makeService(cluster, null)

        await expect(
            Effect.runPromise(
                service.removeVolume('node-a', 'data', CREATED_AT)
            )
        ).rejects.toMatchObject({
            code: 'NODE_SCOPE_UNSUPPORTED',
            data: {
                requestedNodeId: 'node-a',
                targetNodeId: null,
                reason: 'target-node-unknown',
            },
        })

        expect(cluster.removeVolume).not.toHaveBeenCalled()
    })

    it('caches the local-node lookup across actions', async () => {
        const cluster = engineCluster()
        const { service, fleet } = makeService(cluster)

        await Effect.runPromise(service.pullImage('node-a', 'nginx:latest'))
        await Effect.runPromise(service.pruneImages('node-a', true))

        expect(fleet.getLocalNode).toHaveBeenCalledTimes(1)
    })
})

describe('the fleet volumes read', () => {
    const CREATED_AT = '2026-01-01T00:00:00.000Z'

    function volume(over: Record<string, unknown> = {}) {
        return {
            id: 'v-1',
            name: 'data',
            driver: 'local',
            mountpoint: '/var/lib/docker/volumes/data/_data',
            sizeBytes: 1024,
            usedByContainerIds: [] as string[],
            labels: {},
            createdAt: CREATED_AT,
            updatedAt: CREATED_AT,
            ...over,
        }
    }

    function makeVolumesService(
        volumes: readonly ReturnType<typeof volume>[],
        targetNodeId: string | null = 'node-a'
    ) {
        const list = vi.fn(() =>
            Effect.succeed({
                data: [...volumes],
                meta: { total: volumes.length },
            })
        )
        const removeVolume = vi.fn(() =>
            Effect.succeed({ name: 'data', removed: true })
        )
        return {
            ...makeService({ volumes: { list }, removeVolume }, targetNodeId),
            list,
            removeVolume,
        }
    }

    it('describes the remove target on every merged row and keeps blocked rows', async () => {
        const { service } = makeVolumesService([
            volume(),
            volume({
                id: 'v-2',
                name: 'busy',
                usedByContainerIds: ['c1', 'c2'],
            }),
        ])

        const result = await Effect.runPromise(service.volumes({}))

        expect(result.items).toHaveLength(2)
        expect(result.items[0]).toMatchObject({
            name: 'data',
            usedBy: 0,
            createdAt: CREATED_AT,
            nodeId: 'node-a',
            removable: true,
            removeBlockedReason: null,
        })
        expect(result.items[1]).toMatchObject({
            name: 'busy',
            usedBy: 2,
            nodeId: 'node-a',
            removable: false,
            removeBlockedReason: 'This volume is in use by 2 container(s).',
        })
    })

    it('marks every row non-removable when the console node cannot be resolved', async () => {
        const { service, removeVolume } = makeVolumesService([volume()], null)

        const result = await Effect.runPromise(service.volumes({}))

        expect(result.items).toHaveLength(1)
        expect(result.items[0]).toMatchObject({
            nodeId: null,
            removable: false,
            removeBlockedReason:
                'This console cannot resolve the node its Docker engine belongs to.',
        })
        await expect(
            Effect.runPromise(
                service.removeVolume('node-a', 'data', CREATED_AT)
            )
        ).rejects.toMatchObject({ code: 'NODE_SCOPE_UNSUPPORTED' })
        expect(removeVolume).not.toHaveBeenCalled()
    })
})

describe('the fleet guest admissions', () => {
    function makeGuestService() {
        const issueAdmission = vi.fn(() =>
            Effect.succeed({
                token: 'tok',
                expiresAt: Date.parse('2026-01-01T13:00:00.000Z'),
            })
        )
        return {
            ...makeService({ issueAdmission }),
            issueAdmission,
        }
    }

    it('forwards 60 minutes as the node-agent cap in milliseconds', async () => {
        const { service, issueAdmission } = makeGuestService()

        await Effect.runPromise(service.issueGuest({ ttlMinutes: 60 }))

        expect(issueAdmission).toHaveBeenCalledWith({
            ttlMs: 3_600_000,
            scope: [],
        })
    })

    it('defaults to 60 minutes', async () => {
        const { service, issueAdmission } = makeGuestService()

        await Effect.runPromise(service.issueGuest({}))

        expect(issueAdmission).toHaveBeenCalledWith({
            ttlMs: 3_600_000,
            scope: [],
        })
    })

    it('rejects a TTL above the cap before asking the mesh', async () => {
        const { service, issueAdmission } = makeGuestService()

        await expect(
            Effect.runPromise(service.issueGuest({ ttlMinutes: 61 }))
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })

        expect(issueAdmission).not.toHaveBeenCalled()
    })
})

describe('the fleet node detail read', () => {
    function makeNodeService() {
        const listAdmissionRequests = vi.fn(() =>
            Effect.fail(new Error('admissions unavailable'))
        )
        const fleet = {
            listServers: vi.fn(() =>
                Effect.succeed({
                    items: [
                        {
                            nodeId: 'node-a',
                            swarmNodeId: 'node-a',
                            serverUrl: 'http://node-a:9000',
                            displayName: 'Alpha',
                            status: 'active',
                            lastSeenAt: null,
                            maxCpuMillicores: null,
                            maxMemoryMb: null,
                            metrics: null,
                            allocationSummary: {
                                services: 0,
                                cpuMillicores: 0,
                                memoryMb: 0,
                            },
                            labels: {},
                        },
                    ],
                })
            ),
            listNodes: vi.fn(() =>
                Effect.succeed([
                    {
                        nodeId: 'node-a',
                        hostname: 'alpha',
                        swarmRole: 'manager',
                        platformRole: 'both',
                        isMaster: true,
                        isIngress: false,
                        availability: 'active',
                        labels: {},
                        state: 'active',
                        lastSeenAt: null,
                    },
                ])
            ),
            getMaster: vi.fn(() => Effect.succeed({ nodeId: 'node-a' })),
            membershipSnapshot: vi.fn(() =>
                Effect.succeed({
                    nodes: [],
                    replicas: [],
                    available: true,
                    error: null,
                })
            ),
            listAdmissionRequests,
            listTasks: vi.fn(() => Effect.succeed([])),
            listAllocations: vi.fn(() => Effect.succeed({ items: [] })),
            metricsHistory: vi.fn(() => Effect.succeed({ points: [] })),
            nodeInventory: vi.fn(() =>
                Effect.succeed({
                    nodeId: 'node-a',
                    swarmNodeId: 'node-a',
                    os: {
                        value: null,
                        source: null,
                        unknownReason: 'No inventory was probed.',
                    },
                    kernel: {
                        value: null,
                        source: null,
                        unknownReason: 'No inventory was probed.',
                    },
                    engineVersion: {
                        value: null,
                        source: null,
                        unknownReason: 'No inventory was probed.',
                    },
                    architecture: {
                        value: null,
                        source: null,
                        unknownReason: 'No inventory was probed.',
                    },
                    cpuModel: {
                        value: null,
                        source: null,
                        unknownReason: 'No inventory was probed.',
                    },
                    cpuCount: {
                        value: null,
                        source: null,
                        unknownReason: 'No inventory was probed.',
                    },
                    memoryBytes: {
                        value: null,
                        source: null,
                        unknownReason: 'No inventory was probed.',
                    },
                    diskTotalBytes: {
                        value: null,
                        source: null,
                        unknownReason: 'No inventory was probed.',
                    },
                    probedAt: null,
                })
            ),
            nodeCapacity: vi.fn(() =>
                Effect.succeed({
                    status: 'refused',
                    code: 'ceiling-unknown',
                    reason: 'No ceiling is stored for this node.',
                })
            ),
        }
        return { ...makeService(fleet), listAdmissionRequests }
    }

    it('does not report the admissions read, which this page does not carry', async () => {
        const { service, listAdmissionRequests } = makeNodeService()

        const result = await Effect.runPromise(service.node('node-a'))

        expect(result.node?.id).toBe('node-a')
        // The read still happened; only the projection leaves it out.
        expect(listAdmissionRequests).toHaveBeenCalled()
        expect(result.notChecked).not.toContain('admissions')
        // Every section this page does carry answered, so nothing else is missing.
        expect(result.notChecked).toEqual([])
    })
})
