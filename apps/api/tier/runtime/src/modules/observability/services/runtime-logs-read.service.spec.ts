import { Effect, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeLogsRepositoryPort } from '../logs.ports'

import { RuntimeLogRetention } from './runtime-log-retention.service'
import { RuntimeLogsReadService } from './runtime-logs-read.service'

import type { RuntimeLogRetentionPolicy } from '../logs.parse'
import type { RuntimeLogsRepositoryShape } from '../logs.ports'

const NOW = new Date('2026-12-09T12:00:00.000Z')

const retentionPolicy = (
    patch: Partial<RuntimeLogRetentionPolicy> = {}
): RuntimeLogRetentionPolicy => ({
    enabled: true,
    days: 7,
    maxRows: 200_000,
    source: 'default',
    configurationError: null,
    ...patch,
})

function retention(
    policy: RuntimeLogRetentionPolicy = retentionPolicy()
): RuntimeLogRetention['Service'] {
    return { effective: () => Effect.succeed(policy) }
}

function repository(
    explore: RuntimeLogsRepositoryShape['explore']
): RuntimeLogsRepositoryShape {
    return {
        page: vi.fn(),
        explore,
        streamPage: vi.fn(),
        latestByContainer: vi.fn(),
        insertLogs: vi.fn(),
        insertLogsNew: vi.fn(),
        readRetentionPolicy: vi.fn(),
        prune: vi.fn(),
    }
}

describe('the cross-service log read', () => {
    it('maps the store page and pages backwards from the oldest line', async () => {
        const explore = vi.fn(() =>
            Promise.resolve({
                lines: [
                    {
                        id: 'line-1',
                        containerId: 'c-1',
                        containerName: 'api-1',
                        nodeId: 'node-a',
                        serviceId: '11111111-1111-4111-8111-111111111111',
                        projectId: '22222222-2222-4222-8222-222222222222',
                        deploymentId: null,
                        environment: 'production',
                        stream: 'stdout' as const,
                        level: 'info' as const,
                        message: 'hello',
                        occurredAt: new Date('2026-12-09T11:59:00.000Z'),
                    },
                ],
                truncated: true,
            })
        )

        const page = await Effect.runPromise(
            new RuntimeLogsReadService.live({ now: () => NOW })
                .explore({
                    serviceIds: ['11111111-1111-4111-8111-111111111111'],
                    limit: 1,
                })
                .pipe(
                    Effect.provideService(
                        RuntimeLogsRepositoryPort,
                        repository(explore)
                    ),
                    Effect.provideService(RuntimeLogRetention, retention())
                )
        )

        expect(page.nextCursor).toBe('2026-12-09T11:59:00.000Z')
        expect(page.retentionFrom).toBe('2026-12-02T12:00:00.000Z')
        expect(page.lines[0]).toMatchObject({
            id: 'line-1',
            nodeId: 'node-a',
            message: 'hello',
        })
    })

    it('reports no cursor when the page is the end', async () => {
        const page = await Effect.runPromise(
            new RuntimeLogsReadService.live({ now: () => NOW })
                .explore({
                    serviceIds: ['11111111-1111-4111-8111-111111111111'],
                    limit: 300,
                })
                .pipe(
                    Effect.provideService(
                        RuntimeLogsRepositoryPort,
                        repository(() =>
                            Promise.resolve({
                                lines: [],
                                truncated: false,
                            })
                        )
                    ),
                    Effect.provideService(RuntimeLogRetention, retention())
                )
        )

        expect(page.nextCursor).toBeNull()
        expect(page.truncated).toBe(false)
    })
})

describe('the fleet-wide durable log stream', () => {
    const SERVICE = '11111111-1111-4111-8111-111111111111'
    const line = (id: string, nodeId: string | null) => ({
        id,
        containerId: 'c-1',
        containerName: 'api-1',
        nodeId,
        serviceId: SERVICE,
        projectId: null,
        deploymentId: null,
        environment: 'production',
        stream: 'stdout' as const,
        level: 'info' as const,
        message: `line ${id}`,
        occurredAt: new Date('2026-12-15T10:00:00.000Z'),
    })

    it('emits persisted lines with node attribution and ends with emitted metadata when not following', async () => {
        const streamPage = vi.fn((query: { after?: Date }) =>
            Promise.resolve(
                query.after === undefined
                    ? [line('l1', 'node-a'), line('l2', null)]
                    : []
            )
        )
        const repo: RuntimeLogsRepositoryShape = {
            page: vi.fn(),
            explore: vi.fn(),
            streamPage,
            latestByContainer: vi.fn(),
            insertLogs: vi.fn(),
            insertLogsNew: vi.fn(),
            readRetentionPolicy: vi.fn(),
            prune: vi.fn(),
        }
        const events = await Effect.runPromise(
            Effect.flatMap(
                new RuntimeLogsReadService.live({ now: () => NOW }).stream({
                    serviceIds: [SERVICE],
                    follow: false,
                    limit: 300,
                }),
                (stream) => Stream.runCollect(stream)
            ).pipe(Effect.provideService(RuntimeLogsRepositoryPort, repo))
        )

        const list = [...events]
        expect(list).toHaveLength(3)
        expect(list[0]).toMatchObject({
            type: 'line',
            line: { id: 'l1', nodeId: 'node-a' },
        })
        expect(list[1]).toMatchObject({
            type: 'line',
            line: { id: 'l2', nodeId: null },
        })
        expect(list[2]).toEqual({
            type: 'end',
            emitted: 2,
            reason: 'caught-up',
        })
        expect(streamPage).toHaveBeenCalledTimes(2)
        expect(streamPage.mock.calls[1]?.[0]).toMatchObject({
            after: new Date('2026-12-15T10:00:00.000Z'),
            afterId: 'l2',
        })
    })

    it('fails the stream when the database read fails instead of emitting fake lines', async () => {
        const repo: RuntimeLogsRepositoryShape = {
            page: vi.fn(),
            explore: vi.fn(),
            streamPage: vi.fn(() => Promise.reject(new Error('db down'))),
            latestByContainer: vi.fn(),
            insertLogs: vi.fn(),
            insertLogsNew: vi.fn(),
            readRetentionPolicy: vi.fn(),
            prune: vi.fn(),
        }
        const exit = await Effect.runPromiseExit(
            Effect.flatMap(
                new RuntimeLogsReadService.live({ now: () => NOW }).stream({
                    serviceIds: [SERVICE],
                    follow: false,
                    limit: 300,
                }),
                (stream) => Stream.runCollect(stream)
            ).pipe(Effect.provideService(RuntimeLogsRepositoryPort, repo))
        )
        expect(exit._tag).toBe('Failure')
    })
})
