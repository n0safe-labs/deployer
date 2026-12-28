import { Effect, Fiber, Logger } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PlatformControlStore } from '@deployer/shared/core/modules/platform-control/platform-control.store'

import type { PlatformControlStoreShape } from '@deployer/shared/core/modules/platform-control/platform-control.store'

import {
    AUTH_AUDIT_RETENTION_MAX_DAYS,
    AUTH_AUDIT_RETENTION_MIN_DAYS,
    resolveAuthAuditRetention,
} from './audit-retention'
import { AuthAuditRetentionScheduler } from '../audit-retention-scheduler.service'
import {
    AuditRetentionRepository,
    type AuditRetentionRepositoryShape,
    type AuthAuditRunRecord,
} from './audit-retention.repository'

const NOW = new Date('2026-12-09T12:00:00.000Z')

describe('the auth audit retention resolver', () => {
    it('is disabled when the row is absent or parked', () => {
        expect(resolveAuthAuditRetention(null, NOW)).toMatchObject({
            enabled: false,
            usable: false,
            days: null,
        })
        expect(
            resolveAuthAuditRetention(
                { enabled: false, retentionDays: 365 },
                NOW
            )
        ).toMatchObject({ enabled: false, usable: false, days: null })
    })

    it('accepts both bounds and computes the cutoff', () => {
        const low = resolveAuthAuditRetention(
            { enabled: true, retentionDays: AUTH_AUDIT_RETENTION_MIN_DAYS },
            NOW
        )
        expect(low).toMatchObject({ enabled: true, usable: true })
        expect(low.cutoff?.toISOString()).toBe('2026-12-02T12:00:00.000Z')

        expect(
            resolveAuthAuditRetention(
                {
                    enabled: true,
                    retentionDays: AUTH_AUDIT_RETENTION_MAX_DAYS,
                },
                NOW
            )
        ).toMatchObject({ usable: true })
    })

    it('reports an out-of-bounds stored value', () => {
        const tooSmall = resolveAuthAuditRetention(
            { enabled: true, retentionDays: 6 },
            NOW
        )
        expect(tooSmall).toMatchObject({ usable: false, days: null })
        expect(tooSmall.configurationError).toContain('at least 7 days')
    })
})

function captureLogs() {
    const logs: { readonly level: string; readonly message: string }[] = []
    const logger = Logger.make<unknown, undefined>(({ logLevel, message }) => {
        const parts = Array.isArray(message) ? message : [message]
        logs.push({
            level: String(logLevel),
            message: parts.map(String).join(' '),
        })
    })
    return { logs, logger }
}

function harness(
    policy: { enabled: boolean; retentionDays: number } | null,
    prune: AuditRetentionRepositoryShape['prune']
) {
    const runs: AuthAuditRunRecord[] = []
    const { logs, logger } = captureLogs()
    const repository = {
        policy: vi.fn(() => Effect.succeed(policy)),
        prune,
        recordRun: vi.fn((input: AuthAuditRunRecord) => {
            runs.push(input)
            return Effect.succeed({
                id: runs.length,
                scope: 'auth_audit' as const,
                trigger: input.trigger,
                status: input.status,
                cutoff: input.cutoff,
                eligible: input.eligible,
                deleted: input.deleted,
                blockedByHold: input.blockedByHold,
                checkpointId: null,
                error: input.error,
                startedAt: input.startedAt,
                finishedAt: input.finishedAt,
            })
        }),
    }
    const run = () =>
        Effect.runPromise(
            new AuthAuditRetentionScheduler.live({ now: () => NOW })
                .enforceOnce()
                .pipe(
                    Effect.provideService(
                        AuditRetentionRepository,
                        repository as unknown as AuditRetentionRepository['Service']
                    ),
                    Effect.provideService(DatabasePort, {
                        db: null as never,
                    }),
                    Effect.provideService(
                        PlatformControlStore,
                        {} as PlatformControlStoreShape
                    ),
                    Effect.provide(Logger.layer([logger]))
                )
        )
    return { runs, repository, run, logs, logger }
}

describe('the auth audit retention scheduler', () => {
    it('records a succeeded run with the prune counts', async () => {
        const { runs, run, logs } = harness(
            { enabled: true, retentionDays: 30 },
            () =>
                Effect.succeed({
                    skippedByLock: false,
                    cutoff: NOW,
                    eligible: 4,
                    deleted: 3,
                    blockedByHold: 1,
                    truncated: false,
                })
        )

        await run()

        expect(runs).toHaveLength(1)
        expect(runs[0]).toMatchObject({
            status: 'partial',
            eligible: 4,
            deleted: 3,
            blockedByHold: 1,
        })
        const summaries = logs.filter((entry) =>
            entry.message.includes('Auth audit retention run completed')
        )
        expect(summaries).toHaveLength(1)
        expect(summaries[0]?.level).toBe('Info')
        expect(summaries[0]?.message).toContain('status: partial')
        expect(summaries[0]?.message).toContain('eligible: 4')
        expect(summaries[0]?.message).toContain('deleted: 3')
        expect(summaries[0]?.message).toContain('blockedByHold: 1')
        expect(summaries[0]?.message).toContain('durationMs:')
    })

    it('records a failed run instead of throwing and warns with the cause', async () => {
        const { runs, run, logs } = harness(
            { enabled: true, retentionDays: 30 },
            () => Effect.fail(new Error('database unavailable'))
        )

        await expect(run()).resolves.toBeUndefined()

        expect(runs.at(-1)).toMatchObject({
            status: 'failed',
            error: 'database unavailable',
        })
        const warns = logs.filter((entry) => entry.level === 'Warn')
        expect(warns).toHaveLength(1)
        expect(warns[0]?.message).toContain('Auth audit retention failed')
        expect(warns[0]?.message).toContain('database unavailable')
        expect(
            logs.filter((entry) =>
                entry.message.includes('run completed')
            )
        ).toEqual([])
    })

    it('writes no run and stays quiet when another replica holds the lock', async () => {
        const { runs, run, logs } = harness(
            { enabled: true, retentionDays: 30 },
            () =>
                Effect.succeed({
                    skippedByLock: true,
                    cutoff: NOW,
                    eligible: 0,
                    deleted: 0,
                    blockedByHold: 0,
                    truncated: false,
                })
        )

        await run()

        expect(runs).toHaveLength(0)
        expect(logs).toEqual([])
    })

    it('records a disabled policy as a successful no-op and logs its summary', async () => {
        const { runs, run, logs } = harness(
            { enabled: false, retentionDays: 30 },
            () => Effect.die(new Error('prune must not run'))
        )

        await run()

        expect(runs[0]).toMatchObject({
            status: 'succeeded',
            cutoff: null,
            deleted: 0,
        })
        const summaries = logs.filter((entry) =>
            entry.message.includes('Auth audit retention run completed')
        )
        expect(summaries).toHaveLength(1)
        expect(summaries[0]?.message).toContain('status: succeeded')
        expect(summaries[0]?.message).toContain('disabled: true')
        expect(summaries[0]?.message).toContain('eligible: 0')
        expect(summaries[0]?.message).toContain('deleted: 0')
        expect(summaries[0]?.message).toContain('blockedByHold: 0')
        expect(summaries[0]?.message).toContain('durationMs:')
        expect(logs.filter((entry) => entry.level === 'Warn')).toEqual([])
    })

    it('logs the loop start once with its interval', async () => {
        const { logs, logger } = captureLogs()
        const repository = {
            policy: vi.fn(() => Effect.never),
            prune: vi.fn(() => Effect.never),
            recordRun: vi.fn(() => Effect.never),
        }
        const scheduler = new AuthAuditRetentionScheduler.live({
            now: () => NOW,
            intervalMs: 5,
        })
        const fiber = Effect.runFork(
            scheduler.run().pipe(
                Effect.provideService(
                    AuditRetentionRepository,
                    repository as unknown as AuditRetentionRepository['Service']
                ),
                Effect.provideService(DatabasePort, {
                    db: null as never,
                }),
                Effect.provideService(
                    PlatformControlStore,
                    {} as PlatformControlStoreShape
                ),
                Effect.provide(Logger.layer([logger]))
            ) as unknown as Effect.Effect<void, unknown, never>
        )
        await new Promise((resolve) => setTimeout(resolve, 20))
        await Effect.runPromise(Fiber.interrupt(fiber))

        const starts = logs.filter((entry) =>
            entry.message.includes(
                'Auth audit retention scheduler started'
            )
        )
        expect(starts).toHaveLength(1)
        expect(starts[0]?.level).toBe('Info')
        expect(starts[0]?.message).toContain('intervalMs: 5')
    })
})
