import { Effect } from 'effect'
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
        page: vi.fn(() => Effect.die('unused')),
        explore,
        latestByContainer: vi.fn(() => Effect.die('unused')),
        insertLogs: vi.fn(() => Effect.die('unused')),
        readRetentionPolicy: vi.fn(() => Effect.die('unused')),
        prune: vi.fn(() => Effect.die('unused')),
    }
}

describe('the cross-service log read', () => {
    it('maps the store page and pages backwards from the oldest line', async () => {
        const explore = vi.fn(() =>
            Effect.succeed({
                lines: [
                    {
                        id: 'line-1',
                        containerId: 'c-1',
                        containerName: 'api-1',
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
                            Effect.succeed({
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
