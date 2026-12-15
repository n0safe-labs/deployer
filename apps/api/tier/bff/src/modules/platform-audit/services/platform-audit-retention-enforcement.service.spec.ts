import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    RetentionPolicyRow,
    RetentionEnforcementRunRow,
} from '@deployer/schema/global/platform/retention'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { PlatformAuditEnforcementFailedError } from '../platform-audit.enforcement-failed.error'
import {
    PlatformAuditRetentionRepository,
    type RetentionRunRecord,
} from '../repositories/platform-audit-retention.repository'
import { PlatformAuditRepository } from '../repositories/platform-audit.repository'

import {
    PlatformAuditRetentionEnforcement,
    readPlatformAuditEnforcementIntervalMs,
    PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_DEFAULT_MS,
    PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_ENV,
    PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_MIN_MS,
} from './platform-audit-retention-enforcement.service'
import {
    PlatformAuditService,
    type PlatformAuditEventInput,
} from './platform-audit.service'

const NOW = new Date('2026-12-09T12:00:00.000Z')
const ACTOR = { userId: 'admin-1', label: 'Ada Lovelace' }

const policyRow = (
    patch: Partial<RetentionPolicyRow> = {}
): RetentionPolicyRow => ({
    id: '11111111-1111-4111-8111-111111111111',
    scope: 'platform_audit',
    enabled: true,
    retentionDays: 30,
    retentionHours: null,
    maxRows: null,
    updatedBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...patch,
})

const runRow = (
    patch: Partial<RetentionEnforcementRunRow> = {}
): RetentionEnforcementRunRow => ({
    id: 1,
    scope: 'platform_audit',
    trigger: 'manual',
    status: 'succeeded',
    cutoff: NOW,
    eligible: 0,
    deleted: 0,
    blockedByHold: 0,
    checkpointId: null,
    error: null,
    notChecked: [],
    startedAt: NOW,
    finishedAt: NOW,
    ...patch,
})

function doubles() {
    const runs: RetentionRunRecord[] = []
    const auditRows: PlatformAuditEventInput[] = []
    const pruned: Array<{ scope: string; cutoff: Date }> = []
    const policies = new Map<string, RetentionPolicyRow | null>()
    let nextRun = 1

    const retention = {
        policy: vi.fn(
            (
                scope: RetentionPolicyRow['scope']
            ): Effect.Effect<RetentionPolicyRow | null, StorageFailure> => {
                if (policies.has(scope)) {
                    return Effect.succeed(policies.get(scope) ?? null)
                }
                return Effect.succeed(
                    scope === 'platform_audit' ? policyRow() : null
                )
            }
        ),
        pruneScope: vi.fn(
            (input: {
                readonly scope:
                    | 'metric_samples'
                    | 'metric_rollups'
                    | 'docker_activity'
                    | 'request_events'
                    | 'log_drain_deliveries'
                readonly cutoff: Date
            }): Effect.Effect<{ deleted: number }, StorageFailure> => {
                pruned.push({ scope: input.scope, cutoff: input.cutoff })
                return Effect.succeed({ deleted: 3 })
            }
        ),
        recordRun: vi.fn((input: RetentionRunRecord) => {
            runs.push(input)
            const row = runRow({
                id: nextRun,
                scope: input.scope,
                trigger: input.trigger,
                status: input.status,
                cutoff: input.cutoff,
                eligible: input.eligible,
                deleted: input.deleted,
                blockedByHold: input.blockedByHold,
                checkpointId: input.checkpointId,
                error: input.error,
                notChecked: [...(input.notChecked ?? [])],
                startedAt: input.startedAt,
                finishedAt: input.finishedAt,
            })
            nextRun += 1
            return Effect.succeed(row)
        }),
    }

    const audit = {
        prune: vi.fn(),
        recordQuietly: vi.fn((input: PlatformAuditEventInput) => {
            auditRows.push(input)
            return Effect.void
        }),
    }

    const provide = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | PlatformAuditRepository
            | PlatformAuditRetentionRepository
            | PlatformAuditService
            | DatabasePort
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    PlatformAuditRetentionRepository,
                    retention as unknown as PlatformAuditRetentionRepository['Service']
                ),
                Effect.provideService(
                    PlatformAuditService,
                    audit as unknown as PlatformAuditService['Service']
                ),
                Effect.provideService(
                    PlatformAuditRepository,
                    {} as unknown as PlatformAuditRepository['Service']
                ),
                Effect.provideService(DatabasePort, {
                    db: null as never,
                })
            )
        )

    return {
        runs,
        auditRows,
        retention,
        audit,
        pruneScope: retention.pruneScope,
        policies,
        pruned,
        provide,
    }
}

describe('the platform audit enforcement worker', () => {
    it('records a succeeded run and writes the enforced audit row', async () => {
        const { runs, auditRows, audit, provide } = doubles()
        audit.prune.mockReturnValue(
            Effect.succeed({
                dryRun: false,
                retentionDays: 30,
                cutoff: NOW.toISOString(),
                deleted: 5,
                eligible: 5,
                blockedByHold: 0,
                truncated: false,
                skippedByLock: false,
                checkpoint: {
                    id: 42,
                    createdAt: NOW.toISOString(),
                    cutoff: NOW.toISOString(),
                    lastPrunedId: 55,
                    lastPrunedHash: 'hash',
                    prunedCount: 5,
                    checkpointHash: 'checkpoint-hash',
                    previousCheckpointHash: null,
                },
                generatedAt: NOW.toISOString(),
            })
        )

        const run = await provide(
            new PlatformAuditRetentionEnforcement.live({
                now: () => NOW,
            }).enforce({ trigger: 'manual', actor: ACTOR })
        )

        expect(run).toMatchObject({
            scope: 'platform_audit',
            trigger: 'manual',
            status: 'succeeded',
            deleted: 5,
            blockedByHold: 0,
            checkpointId: 42,
        })
        expect(runs).toHaveLength(1)
        expect(runs[0]).toMatchObject({
            status: 'succeeded',
            deleted: 5,
            checkpointId: 42,
        })
        expect(auditRows.at(-1)).toMatchObject({
            action: 'retention.enforced',
            actorUserId: 'admin-1',
        })
    })

    it('marks a hold-blocked run partial', async () => {
        const { runs, audit, provide } = doubles()
        audit.prune.mockReturnValue(
            Effect.succeed({
                dryRun: false,
                retentionDays: 30,
                cutoff: NOW.toISOString(),
                deleted: 2,
                eligible: 7,
                blockedByHold: 5,
                truncated: false,
                skippedByLock: false,
                checkpoint: null,
                generatedAt: NOW.toISOString(),
            })
        )

        const run = await provide(
            new PlatformAuditRetentionEnforcement.live({
                now: () => NOW,
            }).enforce({ trigger: 'manual', actor: ACTOR })
        )

        expect(run).toMatchObject({
            status: 'partial',
            deleted: 2,
            blockedByHold: 5,
        })
        expect(runs[0]?.status).toBe('partial')
    })

    it('records a failed run and the audit row before returning a typed error', async () => {
        const { runs, auditRows, audit, provide } = doubles()
        audit.prune.mockReturnValue(
            Effect.fail(new Error('the prune transaction failed'))
        )

        await expect(
            provide(
                new PlatformAuditRetentionEnforcement.live({
                    now: () => NOW,
                }).enforce({ trigger: 'manual', actor: ACTOR })
            )
        ).rejects.toBeInstanceOf(PlatformAuditEnforcementFailedError)

        expect(runs.at(-1)).toMatchObject({
            status: 'failed',
            error: 'the prune transaction failed',
        })
        expect(auditRows.at(-1)).toMatchObject({
            action: 'retention.enforcement-failed',
        })
    })

    it('records a failed run when the policy row cannot be read', async () => {
        const { runs, auditRows, retention, provide } = doubles()
        retention.policy.mockReturnValue(
            Effect.fail(
                new StorageFailure({
                    cause: new Error('policy read failed'),
                })
            )
        )

        await expect(
            provide(
                new PlatformAuditRetentionEnforcement.live({
                    now: () => NOW,
                }).enforce({ trigger: 'manual', actor: ACTOR })
            )
        ).rejects.toBeInstanceOf(PlatformAuditEnforcementFailedError)

        expect(runs.at(-1)).toMatchObject({
            status: 'failed',
            error: 'The store is unavailable.',
        })
        expect(auditRows.at(-1)?.action).toBe('retention.enforcement-failed')
    })

    it('returns null and writes nothing when a scheduled tick loses the lock', async () => {
        const { runs, audit, provide } = doubles()
        audit.prune.mockReturnValue(
            Effect.succeed({
                dryRun: false,
                retentionDays: 30,
                cutoff: NOW.toISOString(),
                deleted: 0,
                eligible: 0,
                blockedByHold: 0,
                truncated: false,
                skippedByLock: true,
                checkpoint: null,
                generatedAt: NOW.toISOString(),
            })
        )

        const run = await provide(
            new PlatformAuditRetentionEnforcement.live({
                now: () => NOW,
            }).enforce({ trigger: 'scheduled', actor: ACTOR })
        )

        expect(run).toBeNull()
        expect(runs).toHaveLength(0)
        expect(audit.recordQuietly).not.toHaveBeenCalled()
    })

    it('records a disabled policy as a successful no-op', async () => {
        const { runs, audit, retention, provide } = doubles()
        retention.policy.mockReturnValue(
            Effect.succeed(policyRow({ enabled: false }))
        )

        const run = await provide(
            new PlatformAuditRetentionEnforcement.live({
                now: () => NOW,
            }).enforce({ trigger: 'scheduled', actor: ACTOR })
        )

        expect(run).toMatchObject({ status: 'succeeded', deleted: 0 })
        expect(runs[0]).toMatchObject({
            status: 'succeeded',
            cutoff: null,
            deleted: 0,
        })
        expect(audit.prune).not.toHaveBeenCalled()
    })

    it('records an unusable stored policy as failed without attempting a prune', async () => {
        const { runs, audit, retention, provide } = doubles()
        retention.policy.mockReturnValue(
            Effect.succeed(policyRow({ retentionDays: 6 }))
        )

        await expect(
            provide(
                new PlatformAuditRetentionEnforcement.live({
                    now: () => NOW,
                }).enforce({ trigger: 'scheduled', actor: ACTOR })
            )
        ).rejects.toBeInstanceOf(PlatformAuditEnforcementFailedError)

        expect(runs[0]).toMatchObject({ status: 'failed' })
        expect(runs[0]?.error).toContain('at least 7 days')
        expect(audit.prune).not.toHaveBeenCalled()
    })
})

describe('BFF-owned retention scope enforcement', () => {
    it('prunes each store with the documented default when no row exists', async () => {
        const { runs, pruneScope, auditRows, provide } = doubles()
        const enforcement = new PlatformAuditRetentionEnforcement.live({
            now: () => NOW,
        })
        const run = await provide(
            enforcement.enforce({
                trigger: 'manual',
                actor: ACTOR,
                scope: 'docker_activity',
            })
        )
        expect(run).toMatchObject({
            scope: 'docker_activity',
            status: 'succeeded',
            deleted: 3,
            eligible: 3,
            notChecked: [],
        })
        expect(pruneScope).toHaveBeenCalledWith({
            scope: 'docker_activity',
            cutoff: new Date(NOW.getTime() - 7 * 24 * 60 * 60 * 1000),
        })
        expect(runs[0]).toMatchObject({
            scope: 'docker_activity',
            status: 'succeeded',
            deleted: 3,
        })
        expect(auditRows.at(-1)?.action).toBe('retention.enforced')
    })

    it('parks a disabled scope as a successful zero-delete run', async () => {
        const { runs, policies, pruneScope, provide } = doubles()
        policies.set(
            'metric_samples',
            policyRow({
                scope: 'metric_samples',
                enabled: false,
                retentionDays: 2,
                retentionHours: 24,
            })
        )
        const run = await provide(
            new PlatformAuditRetentionEnforcement.live({
                now: () => NOW,
            }).enforce({
                trigger: 'manual',
                actor: ACTOR,
                scope: 'metric_samples',
            })
        )
        expect(run).toMatchObject({
            scope: 'metric_samples',
            status: 'succeeded',
            cutoff: null,
            deleted: 0,
        })
        expect(pruneScope).not.toHaveBeenCalled()
        expect(runs[0]?.status).toBe('succeeded')
    })

    it('fails an out-of-bounds metric policy with a typed error and ledger row', async () => {
        const { runs, policies, pruneScope, provide } = doubles()
        policies.set(
            'metric_rollups',
            policyRow({
                scope: 'metric_rollups',
                retentionDays: 0,
            })
        )
        await expect(
            provide(
                new PlatformAuditRetentionEnforcement.live({
                    now: () => NOW,
                }).enforce({
                    trigger: 'manual',
                    actor: ACTOR,
                    scope: 'metric_rollups',
                })
            )
        ).rejects.toBeInstanceOf(PlatformAuditEnforcementFailedError)
        expect(pruneScope).not.toHaveBeenCalled()
        expect(runs.at(-1)).toMatchObject({
            scope: 'metric_rollups',
            status: 'failed',
            notChecked: [],
        })
        expect(runs.at(-1)?.error).toContain(
            'retention_policies.metric_rollups'
        )
    })

    it('records a missing target table as degraded with notChecked', async () => {
        const fixture = doubles()
        fixture.policies.set('metric_samples', null)
        fixture.pruneScope.mockReturnValue(
            Effect.fail(
                new StorageFailure({
                    cause: Object.assign(
                        new Error('relation "metric_samples" does not exist'),
                        { code: '42P01' }
                    ),
                })
            )
        )
        const run = await fixture.provide(
            new PlatformAuditRetentionEnforcement.live({
                now: () => NOW,
            }).enforce({
                trigger: 'manual',
                actor: ACTOR,
                scope: 'metric_samples',
            })
        )
        expect(run).toMatchObject({
            scope: 'metric_samples',
            status: 'degraded',
            deleted: null,
            notChecked: ['metric_samples:metric_samples'],
        })
        expect(run?.error).toContain('metric_samples')
        expect(run?.error).toContain('missing')
        expect(fixture.runs.at(-1)).toMatchObject({
            status: 'degraded',
            notChecked: ['metric_samples:metric_samples'],
        })
        expect(fixture.auditRows.at(-1)?.action).toBe(
            'retention.enforcement-degraded'
        )
    })

    it('enforceAll runs every BFF-owned scope and never the identity/runtime scopes', async () => {
        const fixture = doubles()
        fixture.audit.prune.mockReturnValue(
            Effect.succeed({
                dryRun: false,
                retentionDays: 30,
                cutoff: NOW.toISOString(),
                deleted: 1,
                eligible: 1,
                blockedByHold: 0,
                truncated: false,
                skippedByLock: false,
                checkpoint: null,
                generatedAt: NOW.toISOString(),
            })
        )
        const result = await fixture.provide(
            new PlatformAuditRetentionEnforcement.live({
                now: () => NOW,
            }).enforceAll({ trigger: 'manual', actor: ACTOR })
        )
        expect(result.runs.map((run) => run.scope)).toEqual([
            'platform_audit',
            'metric_samples',
            'metric_rollups',
            'docker_activity',
            'request_events',
            'log_drain_deliveries',
        ])
        expect(
            result.runs.some(
                (run) =>
                    run.scope === 'auth_audit' || run.scope === 'runtime_logs'
            )
        ).toBe(false)
        expect(fixture.runs).toHaveLength(6)
        expect(fixture.pruneScope).toHaveBeenCalledTimes(5)
    })

    it('enforceAll continues past a failed scope and returns its failed run', async () => {
        const fixture = doubles()
        fixture.audit.prune.mockReturnValue(
            Effect.succeed({
                dryRun: false,
                retentionDays: 30,
                cutoff: NOW.toISOString(),
                deleted: 0,
                eligible: 0,
                blockedByHold: 0,
                truncated: false,
                skippedByLock: false,
                checkpoint: null,
                generatedAt: NOW.toISOString(),
            })
        )
        fixture.policies.set(
            'metric_samples',
            policyRow({
                scope: 'metric_samples',
                retentionDays: 0,
            })
        )
        const result = await fixture.provide(
            new PlatformAuditRetentionEnforcement.live({
                now: () => NOW,
            }).enforceAll({ trigger: 'manual', actor: ACTOR })
        )
        expect(result.runs).toHaveLength(6)
        expect(
            result.runs.find((run) => run.scope === 'metric_samples')
        ).toMatchObject({ status: 'failed' })
    })
})

describe('the platform audit enforcement interval', () => {
    it('defaults to six hours when the variable is absent', () => {
        expect(readPlatformAuditEnforcementIntervalMs({})).toBe(
            PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_DEFAULT_MS
        )
    })

    it('raises a too-short value to the one-minute floor', () => {
        expect(
            readPlatformAuditEnforcementIntervalMs({
                [PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_ENV]: '500',
            })
        ).toBe(PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_MIN_MS)
    })

    it('falls back to the default on a malformed value', () => {
        expect(
            readPlatformAuditEnforcementIntervalMs({
                [PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_ENV]: 'soon',
            })
        ).toBe(PLATFORM_AUDIT_ENFORCEMENT_INTERVAL_DEFAULT_MS)
    })
})
