import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuthAuditRetentionScheduler } from '../audit-retention-scheduler.service'

import {
    AUTH_AUDIT_RETENTION_MAX_DAYS,
    AUTH_AUDIT_RETENTION_MIN_DAYS,
    resolveAuthAuditRetention,
    type StoredAuthAuditRetention,
} from './audit-retention'
import {
    AuditRetentionRepository,
    type AuditRetentionRepositoryShape,
    type AuthAuditRunRecord,
    type AuthAuditPruneOutcome,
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

    it('refuses a stored retentionHours value instead of deleting', () => {
        const withHours = resolveAuthAuditRetention(
            {
                enabled: true,
                retentionDays: 30,
                retentionHours: 24,
            },
            NOW
        )
        expect(withHours).toMatchObject({
            enabled: true,
            usable: false,
            days: null,
            cutoff: null,
            configurationError:
                'retention_policies.auth_audit.retention_hours is not supported.',
        })
        expect(
            resolveAuthAuditRetention(
                { enabled: true, retentionDays: 30, retentionHours: null },
                NOW
            )
        ).toMatchObject({ usable: true })
    })
})

function harness(
    policy: StoredAuthAuditRetention | null,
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
                notChecked: [],
                startedAt: input.startedAt,
                finishedAt: input.finishedAt,
            })
        }),
    }
    const scheduler = new AuthAuditRetentionScheduler.live({ now: () => NOW })
    const runEffect = <A>(
        effect: Effect.Effect<A, never, AuditRetentionRepository | DatabasePort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    AuditRetentionRepository,
                    repository as unknown as AuditRetentionRepository['Service']
                ),
                Effect.provideService(DatabasePort, {
                    db: null as never,
                })
            )
        )
    const run = () => runEffect(scheduler.enforceOnce())
    const enforce = (input: {
        trigger: 'scheduled' | 'manual' | 'dry_run'
        actorUserId?: string
    }) => runEffect(scheduler.enforce(input))
    return { runs, repository, run, enforce }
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

    it('returns the written ledger row for manual enforcement', async () => {
        const prune = vi.fn(
            (_input: Parameters<AuditRetentionRepositoryShape['prune']>[0]) =>
                Effect.succeed({
                    skippedByLock: false,
                    cutoff: NOW,
                    eligible: 5,
                    deleted: 2,
                    blockedByHold: 0,
                    truncated: true,
                })
        )
        const { runs, enforce } = harness(
            { enabled: true, retentionDays: 30 },
            prune
        )

        const row = await enforce({
            trigger: 'manual',
            actorUserId: 'admin-1',
        })

        expect(row).toMatchObject({
            id: 1,
            scope: 'auth_audit',
            trigger: 'manual',
            status: 'partial',
            deleted: 2,
        })
        expect(prune).toHaveBeenCalledWith(
            expect.objectContaining({
                cutoff: new Date('2026-11-09T12:00:00.000Z'),
                skipIfLocked: false,
            })
        )
        expect(prune.mock.calls[0]?.[0]).not.toHaveProperty('dryRun')
        expect(runs).toHaveLength(1)
    })

    it('records a dry run without deleting rows', async () => {
        const prune = vi.fn(
            (_input: Parameters<AuditRetentionRepositoryShape['prune']>[0]) =>
                Effect.succeed<AuthAuditPruneOutcome>({
                    skippedByLock: false,
                    cutoff: NOW,
                    eligible: 6,
                    deleted: 99,
                    blockedByHold: 2,
                    truncated: false,
                })
        )
        const { enforce } = harness({ enabled: true, retentionDays: 30 }, prune)

        const row = await enforce({
            trigger: 'dry_run',
            actorUserId: 'admin-1',
        })

        expect(prune).toHaveBeenCalledWith(
            expect.objectContaining({ dryRun: true, skipIfLocked: false })
        )
        expect(row).toMatchObject({
            trigger: 'dry_run',
            status: 'partial',
            eligible: 6,
            deleted: 0,
            blockedByHold: 2,
        })
    })

    it('returns a failed ledger row for a manual run without fabricating counts', async () => {
        const { enforce, runs } = harness(
            { enabled: true, retentionDays: 30 },
            () => Effect.fail(new Error('database unavailable'))
        )

        const row = await enforce({ trigger: 'manual' })

        expect(row).toMatchObject({
            trigger: 'manual',
            status: 'failed',
            eligible: null,
            deleted: null,
            blockedByHold: null,
            error: 'database unavailable',
        })
        expect(runs.at(-1)).toMatchObject({
            trigger: 'manual',
            status: 'failed',
        })
    })

    it('records a disabled policy on dry run as succeeded with deleted 0', async () => {
        const { enforce } = harness({ enabled: false, retentionDays: 30 }, () =>
            Effect.die(new Error('prune must not run'))
        )

        const row = await enforce({ trigger: 'dry_run' })

        expect(row).toMatchObject({
            trigger: 'dry_run',
            status: 'succeeded',
            cutoff: null,
            eligible: 0,
            deleted: 0,
            blockedByHold: 0,
        })
    })

    it('refuses retentionHours and does not prune', async () => {
        const { enforce, runs } = harness(
            { enabled: true, retentionDays: 30, retentionHours: 24 },
            () => Effect.die(new Error('prune must not run'))
        )

        const row = await enforce({ trigger: 'manual' })

        expect(row).toMatchObject({
            trigger: 'manual',
            status: 'failed',
            cutoff: null,
            eligible: null,
            deleted: null,
            blockedByHold: null,
            error: 'retention_policies.auth_audit.retention_hours is not supported.',
        })
        expect(runs.at(-1)).toMatchObject({
            trigger: 'manual',
            status: 'failed',
            error: 'retention_policies.auth_audit.retention_hours is not supported.',
        })
    })
})
