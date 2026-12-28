import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { OrchestratorUpgradePreflight } from '@deployer/orchestrator-contracts'
import { PlatformDatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformUpgradeRepository } from './platform-upgrade.repository'

const dialect = new PgDialect()
const whereSql = (fragment: unknown) => dialect.sqlToQuery(fragment as never)

const PREFLIGHT: OrchestratorUpgradePreflight = {
    ready: true,
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    checks: [],
    checkedAt: '2026-02-01T00:00:00.000Z',
}

const row = {
    id: '11111111-1111-4111-8111-111111111111',
    planId: 'upgrade-plan-1',
    operationId: 'upgrade-op-1',
    status: 'planned' as const,
    channel: 'stable' as const,
    currentVersion: '1.0.0',
    targetVersion: '2.0.0',
    imageSource: 'registry' as const,
    preflight: { ...PREFLIGHT, checks: [] },
    steps: [
        {
            id: 'planned' as const,
            label: 'Plan recorded',
            state: 'done' as const,
            detail: null,
            startedAt: null,
            finishedAt: null,
        },
    ],
    attempts: 1,
    detail: null,
    createdBy: 'user-1',
    createdAt: new Date('2026-02-01T00:00:00.000Z'),
    updatedAt: new Date('2026-02-01T00:00:00.000Z'),
    backupId: null,
    backupVerifiedAt: null,
}

function makeSelectDb(rows: readonly unknown[]) {
    const where: unknown[] = []
    const limits: number[] = []
    const chain = {
        select: () => chain,
        from: () => chain,
        where: (fragment: unknown) => {
            where.push(fragment)
            return chain
        },
        orderBy: () => chain,
        limit: (value: number) => {
            limits.push(value)
            return Effect.succeed(rows)
        },
    }
    return { db: chain, where, limits }
}

const runWithDb = <A>(
    effect: Effect.Effect<A, unknown, PlatformDatabasePort>,
    db: unknown
) =>
    Effect.runPromise(
        effect.pipe(
            Effect.provideService(PlatformDatabasePort, { db } as never)
        )
    )

const repository = new PlatformUpgradeRepository.live()

describe('PlatformUpgradeRepository reads', () => {
    it('finds a run by plan id', async () => {
        const { db, where } = makeSelectDb([row])

        const found = await runWithDb(
            repository.findByPlan('upgrade-plan-1'),
            db
        )

        expect(found?.planId).toBe('upgrade-plan-1')
        expect(found?.steps[0]).not.toHaveProperty('startedAt')
        expect(whereSql(where[0]).sql).toMatch(/plan_id/)
        expect(whereSql(where[0]).params).toContain('upgrade-plan-1')
    })

    it('finds a run by operation id', async () => {
        const { db, where } = makeSelectDb([row])

        const found = await runWithDb(
            repository.findByOperation('upgrade-op-1'),
            db
        )

        expect(found?.operationId).toBe('upgrade-op-1')
        expect(whereSql(where[0]).sql).toMatch(/operation_id/)
    })

    it('bounds the history read with the requested limit', async () => {
        const { db, limits } = makeSelectDb([row])

        const found = await runWithDb(repository.list(5), db)

        expect(found.runs).toHaveLength(1)
        expect(limits).toEqual([5])
    })

    it('answers null when no run matches', async () => {
        const { db } = makeSelectDb([])
        await expect(
            runWithDb(repository.findByPlan('missing'), db)
        ).resolves.toBeNull()
    })

    it('reads the applied migration journal', async () => {
        const db = {
            execute: () =>
                Effect.succeed({
                    rows: [{ applied: '3', latest: '1700000000000' }],
                }),
        }

        const journal = await runWithDb(
            repository.readAppliedMigrations(),
            db
        )

        expect(journal).toEqual({
            ok: true,
            applied: 3,
            latestMillis: 1_700_000_000_000,
        })
    })

    it('reports a missing migration journal as a reason', async () => {
        const db = {
            execute: () =>
                Effect.fail(new Error('relation does not exist')),
        }

        const journal = await runWithDb(
            repository.readAppliedMigrations(),
            db
        )

        expect(journal).toEqual({
            ok: false,
            reason: 'relation does not exist',
        })
    })
})

describe('PlatformUpgradeRepository writes', () => {
    it('stamps a server updatedAt on every patch and scopes it by plan id', async () => {
        const where: unknown[] = []
        let set: Record<string, unknown> = {}
        const chain = {
            update: () => chain,
            set: (value: Record<string, unknown>) => {
                set = value
                return chain
            },
            where: (fragment: unknown) => {
                where.push(fragment)
                return chain
            },
            returning: () => Effect.succeed([row]),
        }

        await runWithDb(
            repository.updateByPlan({
                planId: 'upgrade-plan-1',
                patch: { status: 'failed' },
            }),
            chain
        )

        expect(set.status).toBe('failed')
        expect(set.updatedAt).toBeInstanceOf(Date)
        const query = whereSql(where[0])
        expect(query.sql).toMatch(/plan_id/)
        expect(query.params).toContain('upgrade-plan-1')
    })

    it('increments attempts in the database on a retry', async () => {
        let set: Record<string, unknown> = {}
        const chain = {
            update: () => chain,
            set: (value: Record<string, unknown>) => {
                set = value
                return chain
            },
            where: () => chain,
            returning: () => Effect.succeed([row]),
        }

        await runWithDb(
            repository.updateByPlan({
                planId: 'upgrade-plan-1',
                patch: { incrementAttempts: true },
            }),
            chain
        )

        const query = dialect.sqlToQuery(set.attempts as never)
        expect(query.sql).toMatch(/attempts[\s\S]*\+/)
    })

    it('upserts a planned run on the plan id and writes server timestamps', async () => {
        let values: Record<string, unknown> = {}
        let conflict: { target?: unknown; set?: Record<string, unknown> } = {}
        const chain = {
            insert: () => chain,
            values: (value: Record<string, unknown>) => {
                values = value
                return chain
            },
            onConflictDoUpdate: (config: {
                target?: unknown
                set?: Record<string, unknown>
            }) => {
                conflict = config
                return chain
            },
            returning: () => Effect.succeed([row]),
        }

        await runWithDb(
            repository.upsertFromPlan({
                planId: 'upgrade-plan-1',
                operationId: null,
                status: 'planned',
                channel: 'stable',
                currentVersion: '1.0.0',
                targetVersion: '2.0.0',
                imageSource: 'registry',
                preflight: PREFLIGHT,
                steps: [
                    {
                        id: 'planned',
                        label: 'Plan recorded',
                        state: 'done',
                        detail: null,
                    },
                ],
                createdBy: 'user-1',
            }),
            chain
        )

        expect(values.createdAt).toBeInstanceOf(Date)
        expect(values.updatedAt).toBeInstanceOf(Date)
        expect(values.planId).toBe('upgrade-plan-1')
        expect(conflict.set?.updatedAt).toBeInstanceOf(Date)
    })
})
