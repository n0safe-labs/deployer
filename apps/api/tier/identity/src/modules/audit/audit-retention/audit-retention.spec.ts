import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuthAuditRetentionScheduler } from '../audit-retention-scheduler.service'

import {
    AUTH_AUDIT_RETENTION_MAX_DAYS,
    AUTH_AUDIT_RETENTION_MIN_DAYS,
    resolveAuthAuditRetention,
} from './audit-retention'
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

function harness(
    policy: { enabled: boolean; retentionDays: number } | null,
    prune: AuditRetentionRepositoryShape['prune']
) {
    const runs: AuthAuditRunRecord[] = []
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
                    })
                )
        )
    return { runs, repository, run }
}

describe('the auth audit retention scheduler', () => {
    it('records a succeeded run with the prune counts', async () => {
        const { runs, run } = harness(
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
    })

    it('records a failed run instead of throwing', async () => {
        const { runs, run } = harness(
            { enabled: true, retentionDays: 30 },
            () => Effect.fail(new Error('database unavailable'))
        )

        await expect(run()).resolves.toBeUndefined()

        expect(runs.at(-1)).toMatchObject({
            status: 'failed',
            error: 'database unavailable',
        })
    })

    it('writes no run when another replica holds the lock', async () => {
        const { runs, run } = harness(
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
    })

    it('records a disabled policy as a successful no-op', async () => {
        const { runs, run } = harness(
            { enabled: false, retentionDays: 30 },
            () => Effect.die(new Error('prune must not run'))
        )

        await run()

        expect(runs[0]).toMatchObject({
            status: 'succeeded',
            cutoff: null,
            deleted: 0,
        })
    })
})
