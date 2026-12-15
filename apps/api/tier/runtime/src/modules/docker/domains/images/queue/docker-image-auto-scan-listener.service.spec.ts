import { Effect, PubSub, Stream } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DockerRuntimeEvent } from '@deployer/contracts-entities'
import {
    dockerContainerRuntimeEventSchema,
    dockerImageRuntimeEventSchema,
} from '@deployer/contracts-entities'
import { resetHeavyWorkForTests } from '@deployer/shared/core/utils/heavy-work/heavy-work.registry'

import { setScanPressureForTests } from '../../../services/scan-concurrency'

import { DockerImageAutoScanListenerService } from './docker-image-auto-scan-listener.service'

/**
 * The queue asks the MACHINE whether it can take another scan (memory, swap,
 * load, and the other heavy work in flight). A test must not inherit the host's
 * pressure, so every test in this file runs with a healthy, idle box.
 */
beforeEach(() => {
    resetHeavyWorkForTests()
    setScanPressureForTests({
        memAvailableRatio: 0.6,
        swapUsedRatio: 0,
        loadPerCore: 0.1,
    })
})

afterEach(() => {
    setScanPressureForTests(null)
    resetHeavyWorkForTests()
})

async function flushAsyncWork(): Promise<void> {
    // The bootstrap path awaits listImages + reconcile before the drain queue
    // runs, so give the microtask chain enough rounds to complete.
    for (let i = 0; i < 10; i++) {
        await Promise.resolve()
    }
}

function createServiceHarness(options?: {
    listImagesImpl?: (offset: number) => Promise<{
        data: { id: string | null }[]
        meta: { total: number; limit: number; offset: number; hasMore: boolean }
    }>
    scanTimeoutMs?: number
    relayRuntimeEvent?: (event: DockerRuntimeEvent) => void
}) {
    // A PubSub stands in for the relay's Stream source: the tests publish into it and
    // the listener reads it.
    const runtimeEvents$ = Effect.runSync(
        PubSub.unbounded<DockerRuntimeEvent>({ replay: 1 })
    )

    const nodeMesh = {
        selfNodeId: vi.fn(() => 'node-local'),
    }

    const dockerRuntimeEventsStreamService = {
        observeEvents: vi.fn(() => Stream.fromPubSub(runtimeEvents$)),
    }

    const dockerRuntimeMeshRelayService = {
        relayRuntimeEvent: vi.fn(
            options?.relayRuntimeEvent ?? (() => undefined)
        ),
    }

    const dockerImagesApplicationService = {
        ensureImageSecurityScan: vi.fn((input: { imageId: string }) => ({
            started: true,
            reason: 'started' as const,
            imageId: input.imageId,
        })),
        listImages: vi.fn(async ({ offset }: { offset: number }) => {
            const page = options?.listImagesImpl
                ? await options.listImagesImpl(offset)
                : {
                      data: [],
                      meta: { total: 0, limit: 500, offset, hasMore: false },
                  }
            return page
        }),
    }
    const dockerImageSecurityRepository = {
        recordAutoScanAttempt: vi.fn(() => undefined),
        reconcileImageLifecycleWithActiveSet: vi.fn(() => undefined),
        ensureImageAutoScanEligibility: vi.fn(() => ({
            shouldScan: true,
        })),
    }

    const envService = {
        get: vi.fn(() => false),
    }

    const service = new DockerImageAutoScanListenerService.live(
        nodeMesh,
        dockerRuntimeEventsStreamService,
        dockerRuntimeMeshRelayService,
        dockerImagesApplicationService as never,
        dockerImageSecurityRepository as never,
        envService as never,
        options?.scanTimeoutMs
    )

    return {
        service,
        runtimeEvents$,
        dockerImagesApplicationService,
        dockerImageSecurityRepository,
    }
}

describe('DockerImageAutoScanListenerService', () => {
    it('triggers auto-scan for container start events with image payload', async () => {
        const { service, runtimeEvents$, dockerImagesApplicationService } =
            createServiceHarness()

        await Effect.runPromise(service.onModuleInit())
        await flushAsyncWork()

        PubSub.publishUnsafe<DockerRuntimeEvent>(
            dockerContainerRuntimeEventSchema.parse({
                type: 'docker_event',
                source: 'container',
                action: 'start',
                actorId: 'ctr-1',
                actorAttributes: {
                    meshNodeId: 'node-local',
                },
                scope: null,
                from: null,
                eventId: 'evt-1',
                nodeId: null,
                timestamp: '2026-04-17T09:30:00.000Z',
                timestampNano: null,
                raw: {},
                payload: {
                    containerId: 'ctr-1',
                    containerName: 'api',
                    image: 'repo/app:latest',
                    exitCode: null,
                    signal: null,
                },
            })
        )(runtimeEvents$)

        await flushAsyncWork()

        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenCalledTimes(1)
        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenCalledWith(
            {
                imageId: 'repo/app:latest',
                forceScan: false,
                maxCacheAgeMs: 21_600_000,
            },
            {
                waitForCompletion: true,
            }
        )

        await Effect.runPromise(service.onModuleDestroy())
    })

    it('ignores non-container and non-create runtime events', async () => {
        const runtimeEvents$ = Effect.runSync(
            PubSub.unbounded<DockerRuntimeEvent>({ replay: 1 })
        )
        const { service, dockerImagesApplicationService } =
            createServiceHarness()

        const dockerRuntimeEventsStreamService = {
            observeEvents: vi.fn(() => Stream.fromPubSub(runtimeEvents$)),
        }

        const dockerImageSecurityRepository = {
            recordAutoScanAttempt: vi.fn(() => undefined),
        }
        const envService = { get: vi.fn(() => false) }

        const serviceWithCustomStream =
            new DockerImageAutoScanListenerService.live(
                { selfNodeId: vi.fn(() => 'node-local') },
                dockerRuntimeEventsStreamService,
                { relayRuntimeEvent: vi.fn() },
                dockerImagesApplicationService as never,
                dockerImageSecurityRepository as never,
                envService as never
            )

        await Effect.runPromise(serviceWithCustomStream.onModuleInit())
        await flushAsyncWork()

        PubSub.publishUnsafe<DockerRuntimeEvent>(
            dockerImageRuntimeEventSchema.parse({
                type: 'docker_event',
                source: 'image',
                action: 'pull',
                actorId: 'img-1',
                actorAttributes: {
                    meshNodeId: 'node-local',
                },
                scope: null,
                from: null,
                eventId: 'evt-2',
                nodeId: null,
                timestamp: '2026-04-17T09:30:01.000Z',
                timestampNano: null,
                raw: {},
                payload: {
                    imageId: 'img-1',
                    imageName: 'repo/app',
                    repository: 'repo/app',
                    tag: 'latest',
                },
            })
        )(runtimeEvents$)

        PubSub.publishUnsafe<DockerRuntimeEvent>(
            dockerContainerRuntimeEventSchema.parse({
                type: 'docker_event',
                source: 'container',
                action: 'start',
                actorId: 'ctr-2',
                actorAttributes: {
                    meshNodeId: 'node-local',
                },
                scope: null,
                from: null,
                eventId: 'evt-3',
                nodeId: null,
                timestamp: '2026-04-17T09:30:02.000Z',
                timestampNano: null,
                raw: {},
                payload: {
                    containerId: 'ctr-2',
                    containerName: 'worker',
                    image: 'repo/worker:latest',
                    exitCode: null,
                    signal: null,
                },
            })
        )(runtimeEvents$)

        await flushAsyncWork()

        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).not.toHaveBeenCalled()

        await Effect.runPromise(serviceWithCustomStream.onModuleDestroy())
        await Effect.runPromise(service.onModuleDestroy())
    })

    it('ignores container start events emitted by a different mesh node', async () => {
        const { service, runtimeEvents$, dockerImagesApplicationService } =
            createServiceHarness()

        await Effect.runPromise(service.onModuleInit())
        await flushAsyncWork()

        PubSub.publishUnsafe<DockerRuntimeEvent>(
            dockerContainerRuntimeEventSchema.parse({
                type: 'docker_event',
                source: 'container',
                action: 'start',
                actorId: 'ctr-3',
                actorAttributes: {
                    meshNodeId: 'node-remote',
                },
                scope: null,
                from: null,
                eventId: 'evt-4',
                nodeId: null,
                timestamp: '2026-04-17T09:30:03.000Z',
                timestampNano: null,
                raw: {},
                payload: {
                    containerId: 'ctr-3',
                    containerName: 'remote-api',
                    image: 'repo/remote:latest',
                    exitCode: null,
                    signal: null,
                },
            })
        )(runtimeEvents$)

        await flushAsyncWork()

        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).not.toHaveBeenCalled()

        await Effect.runPromise(service.onModuleDestroy())
    })

    it('queues startup scans for unique local container images', async () => {
        const { service, dockerImagesApplicationService } =
            createServiceHarness({
                listImagesImpl: () =>
                    Promise.resolve({
                        data: [
                            { id: 'sha256:image-a' },
                            { id: 'sha256:image-a' },
                            { id: 'repo/worker:latest' },
                        ],
                        meta: {
                            total: 3,
                            limit: 500,
                            offset: 0,
                            hasMore: false,
                        },
                    }),
            })

        await Effect.runPromise(service.onModuleInit())
        await flushAsyncWork()

        expect(dockerImagesApplicationService.listImages).toHaveBeenCalledTimes(
            1
        )
        expect(dockerImagesApplicationService.listImages).toHaveBeenCalledWith({
            limit: 500,
            offset: 0,
            sortBy: 'lastSeenAt',
            sortDirection: 'desc',
            filter: {},
        })

        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenCalledTimes(2)
        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenNthCalledWith(
            1,
            {
                imageId: 'sha256:image-a',
                forceScan: false,
                maxCacheAgeMs: 21_600_000,
            },
            {
                waitForCompletion: true,
            }
        )
        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenNthCalledWith(
            2,
            {
                imageId: 'repo/worker:latest',
                forceScan: false,
                maxCacheAgeMs: 21_600_000,
            },
            {
                waitForCompletion: true,
            }
        )

        await Effect.runPromise(service.onModuleDestroy())
    })

    it('drains startup queue sequentially by waiting for each scan completion', async () => {
        // Deferred-resolve holder — TS narrows closure-written lets to never, so
        // keep the mutable slot OUT of the mock closure (a mutable holder object).
        const deferred: { resolveFirst: (() => void) | null } = {
            resolveFirst: null,
        }

        const { service, dockerImagesApplicationService } =
            createServiceHarness({
                listImagesImpl: () =>
                    Promise.resolve({
                        data: [{ id: 'sha256:first' }, { id: 'sha256:second' }],
                        meta: {
                            total: 2,
                            limit: 500,
                            offset: 0,
                            hasMore: false,
                        },
                    }),
            })

        // Vitest's generic mockImplementationOnce collapses heterogeneous
        // implementations to never — keep the plain mock type at the fixture
        // boundary (consistent with the file's existing `as never` fixtures).
        ;(
            dockerImagesApplicationService as {
                ensureImageSecurityScan: ReturnType<typeof vi.fn>
            }
        ).ensureImageSecurityScan = vi
            .fn()
            .mockImplementationOnce(
                () =>
                    new Promise<{
                        started: boolean
                        reason: string
                        imageId: string
                    }>((resolve) => {
                        deferred.resolveFirst = () => {
                            resolve({
                                started: true,
                                reason: 'started' as const,
                                imageId: 'sha256:first',
                            })
                        }
                    })
            )
            .mockImplementationOnce(() => ({
                started: true,
                reason: 'started' as const,
                imageId: 'sha256:second',
            })) as ReturnType<typeof vi.fn>

        await Effect.runPromise(service.onModuleInit())
        await flushAsyncWork()

        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenCalledTimes(1)
        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenNthCalledWith(
            1,
            {
                imageId: 'sha256:first',
                forceScan: false,
                maxCacheAgeMs: 21_600_000,
            },
            {
                waitForCompletion: true,
            }
        )

        deferred.resolveFirst?.()
        await flushAsyncWork()

        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenCalledTimes(2)
        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenNthCalledWith(
            2,
            {
                imageId: 'sha256:second',
                forceScan: false,
                maxCacheAgeMs: 21_600_000,
            },
            {
                waitForCompletion: true,
            }
        )

        await Effect.runPromise(service.onModuleDestroy())
    })

    it('keeps scanning later images when one scan and its error report both throw', async () => {
        const { service, runtimeEvents$, dockerImagesApplicationService } =
            createServiceHarness({
                listImagesImpl: () =>
                    Promise.resolve({
                        data: [{ id: 'sha256:broken' }, { id: 'sha256:good' }],
                        meta: {
                            total: 2,
                            limit: 500,
                            offset: 0,
                            hasMore: false,
                        },
                    }),
                // The failure path's own reporter fails too: the queue must not reject.
                relayRuntimeEvent: (event) => {
                    if (event.action === 'scan_error') {
                        throw new Error('relay down')
                    }
                },
            })

        ;(
            dockerImagesApplicationService as {
                ensureImageSecurityScan: ReturnType<typeof vi.fn>
            }
        ).ensureImageSecurityScan = vi
            .fn()
            .mockRejectedValueOnce(new Error('scan exploded'))
            .mockResolvedValue({
                started: true,
                reason: 'started' as const,
                imageId: 'sha256:good',
            }) as ReturnType<typeof vi.fn>

        await Effect.runPromise(service.onModuleInit())
        await flushAsyncWork()

        // The second image still ran after the first scan + its error report threw.
        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenCalledTimes(2)
        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenNthCalledWith(
            2,
            {
                imageId: 'sha256:good',
                forceScan: false,
                maxCacheAgeMs: 21_600_000,
            },
            { waitForCompletion: true }
        )

        // And the drain flag was released, so a later event starts a new drain.
        PubSub.publishUnsafe<DockerRuntimeEvent>(
            dockerContainerRuntimeEventSchema.parse({
                type: 'docker_event',
                source: 'container',
                action: 'start',
                actorId: 'ctr-late',
                actorAttributes: { meshNodeId: 'node-local' },
                scope: null,
                from: null,
                eventId: 'evt-late',
                nodeId: null,
                timestamp: '2026-04-17T09:31:00.000Z',
                timestampNano: null,
                raw: {},
                payload: {
                    containerId: 'ctr-late',
                    containerName: 'late',
                    image: 'repo/late:latest',
                    exitCode: null,
                    signal: null,
                },
            })
        )(runtimeEvents$)

        await flushAsyncWork()

        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenCalledTimes(3)

        await Effect.runPromise(service.onModuleDestroy())
    })

    it('gives up on a stuck scan and drains the next image', async () => {
        const { service, dockerImagesApplicationService } =
            createServiceHarness({
                scanTimeoutMs: 20,
                listImagesImpl: () =>
                    Promise.resolve({
                        data: [{ id: 'sha256:stuck' }, { id: 'sha256:next' }],
                        meta: {
                            total: 2,
                            limit: 500,
                            offset: 0,
                            hasMore: false,
                        },
                    }),
            })

        ;(
            dockerImagesApplicationService as {
                ensureImageSecurityScan: ReturnType<typeof vi.fn>
            }
        ).ensureImageSecurityScan = vi
            .fn()
            .mockImplementationOnce(() => new Promise(() => undefined))
            .mockResolvedValue({
                started: true,
                reason: 'started' as const,
                imageId: 'sha256:next',
            }) as ReturnType<typeof vi.fn>

        // Only the wall-clock timer is faked: the watchdog is the thing under test,
        // and Effect's own scheduler keeps running on the real event loop.
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        try {
            await Effect.runPromise(service.onModuleInit())
            await flushAsyncWork()

            expect(
                dockerImagesApplicationService.ensureImageSecurityScan
            ).toHaveBeenCalledTimes(1)

            await vi.advanceTimersByTimeAsync(20)
            await flushAsyncWork()

            expect(
                dockerImagesApplicationService.ensureImageSecurityScan
            ).toHaveBeenCalledTimes(2)
        } finally {
            vi.useRealTimers()
        }
        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenNthCalledWith(
            2,
            {
                imageId: 'sha256:next',
                forceScan: false,
                maxCacheAgeMs: 21_600_000,
            },
            { waitForCompletion: true }
        )

        await Effect.runPromise(service.onModuleDestroy())
    })

    it('runs the age-based rescan pass for stale images only and isolates candidate failures', async () => {
        const {
            service,
            dockerImagesApplicationService,
            dockerImageSecurityRepository,
        } = createServiceHarness({
            listImagesImpl: () =>
                Promise.resolve({
                    data: [
                        { id: 'sha256:stale' },
                        { id: 'sha256:fresh' },
                        { id: 'sha256:broken' },
                    ],
                    meta: {
                        total: 3,
                        limit: 500,
                        offset: 0,
                        hasMore: false,
                    },
                }),
        })

        const eligibility = vi.fn(
            (imageId: string, _options?: { maxAgeMs?: number }) => {
                if (imageId === 'sha256:fresh') {
                    return Promise.resolve({ shouldScan: false })
                }
                if (imageId === 'sha256:broken') {
                    return Promise.reject(new Error('inspect exploded'))
                }
                return Promise.resolve({ shouldScan: true })
            }
        )
        ;(
            dockerImageSecurityRepository as {
                ensureImageAutoScanEligibility: unknown
            }
        ).ensureImageAutoScanEligibility = eligibility

        const result = await service.runRescanPolicyPass({
            rescanMaxAgeHours: 24,
        })
        await flushAsyncWork()

        expect(result).toEqual({ checked: 3, queued: 1 })
        expect(eligibility).toHaveBeenCalledWith('sha256:stale', {
            maxAgeMs: 86_400_000,
        })
        expect(eligibility).toHaveBeenCalledWith('sha256:fresh', {
            maxAgeMs: 86_400_000,
        })
        expect(eligibility).toHaveBeenCalledWith('sha256:broken', {
            maxAgeMs: 86_400_000,
        })
        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenCalledTimes(1)
        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenCalledWith(
            {
                imageId: 'sha256:stale',
                forceScan: false,
                maxCacheAgeMs: 86_400_000,
            },
            { waitForCompletion: true }
        )

        await Effect.runPromise(service.onModuleDestroy())
    })

    it('does not re-enqueue an in-flight image during a policy pass', async () => {
        const deferred: { resolveScan: (() => void) | null } = {
            resolveScan: null,
        }
        const {
            service,
            dockerImagesApplicationService,
            dockerImageSecurityRepository,
        } = createServiceHarness({
            listImagesImpl: () =>
                Promise.resolve({
                    data: [{ id: 'sha256:busy' }],
                    meta: {
                        total: 1,
                        limit: 500,
                        offset: 0,
                        hasMore: false,
                    },
                }),
        })
        const eligibility = vi.fn(() =>
            Promise.resolve({
                shouldScan: true,
                imageIdentifierNormalized: 'sha256:busy',
                imageGeneration: 1,
            })
        )
        ;(
            dockerImageSecurityRepository as {
                ensureImageAutoScanEligibility: unknown
            }
        ).ensureImageAutoScanEligibility = eligibility
        ;(
            dockerImagesApplicationService as {
                ensureImageSecurityScan: ReturnType<typeof vi.fn>
            }
        ).ensureImageSecurityScan = vi.fn().mockImplementationOnce(
            () =>
                new Promise<{
                    started: boolean
                    reason: string
                    imageId: string
                }>((resolve) => {
                    deferred.resolveScan = () => {
                        resolve({
                            started: true,
                            reason: 'started' as const,
                            imageId: 'sha256:busy',
                        })
                    }
                })
        ) as ReturnType<typeof vi.fn>

        const first = await service.runRescanPolicyPass({
            rescanMaxAgeHours: 24,
        })
        await flushAsyncWork()
        const second = await service.runRescanPolicyPass({
            rescanMaxAgeHours: 24,
        })

        expect(first).toEqual({ checked: 1, queued: 1 })
        expect(second).toEqual({ checked: 1, queued: 0 })
        // First pass eligibility + the job's own eligibility check; the second pass
        // saw the image in flight and did not check or enqueue it again.
        expect(eligibility).toHaveBeenCalledTimes(2)
        expect(
            dockerImagesApplicationService.ensureImageSecurityScan
        ).toHaveBeenCalledTimes(1)

        deferred.resolveScan?.()
        await flushAsyncWork()
        await Effect.runPromise(service.onModuleDestroy())
    })
})
