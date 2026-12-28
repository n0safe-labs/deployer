import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformDatabasePort } from '@deployer/shared/core/modules/database/storage'

import { PlatformBackupRepository } from './platform-backup.repository'

const scheduleRow = {
    id: 'default',
    enabled: true,
    intervalSeconds: 86_400,
    retentionKeep: 7,
    drillAfter: true,
    leaseOwner: null,
    leaseUntil: null,
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastBackupId: null,
    lastError: null,
    updatedBy: null,
    createdAt: new Date('2026-02-01T00:00:00.000Z'),
    updatedAt: new Date('2026-02-01T00:00:00.000Z'),
}

const runRow = {
    id: '11111111-1111-4111-8111-111111111111',
    scheduleId: 'default',
    trigger: 'scheduled' as const,
    status: 'running' as const,
    backupId: null,
    sizeBytes: null,
    sha256: null,
    drillStatus: 'not-requested' as const,
    drillMessage: null,
    pruned: 0,
    error: null,
    startedAt: new Date('2026-02-01T00:00:00.000Z'),
    finishedAt: null,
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

const repository = new PlatformBackupRepository.live()

describe('PlatformBackupRepository schedule', () => {
    it('answers null when the singleton row has not been seeded', async () => {
        const chain = {
            select: () => chain,
            from: () => chain,
            where: () => chain,
            limit: () => Effect.succeed([]),
        }

        await expect(
            runWithDb(repository.readSchedule(), chain)
        ).resolves.toBeNull()
    })

    it('stamps a server updatedAt on the schedule upsert', async () => {
        let values: Record<string, unknown> = {}
        let conflict: { set?: Record<string, unknown> } = {}
        const chain = {
            insert: () => chain,
            values: (value: Record<string, unknown>) => {
                values = value
                return chain
            },
            onConflictDoUpdate: (config: {
                set?: Record<string, unknown>
            }) => {
                conflict = config
                return chain
            },
            returning: () => Effect.succeed([scheduleRow]),
        }

        await runWithDb(
            repository.updateSchedule({
                enabled: true,
                intervalSeconds: 3_600,
                retentionKeep: 3,
                drillAfter: false,
                updatedBy: 'user-1',
            }),
            chain
        )

        expect(values.enabled).toBe(true)
        expect(values.updatedBy).toBe('user-1')
        expect(values.updatedAt).toBeInstanceOf(Date)
        expect(conflict.set?.updatedAt).toBeInstanceOf(Date)
    })

    it('reports whether the lease claim matched a row', async () => {
        const claimed = await runWithDb(
            repository.claimLease({ owner: 'worker-1', ttlMs: 60_000 }),
            { execute: () => Effect.succeed({ rows: [{ id: 'default' }] }) }
        )
        const skipped = await runWithDb(
            repository.claimLease({ owner: 'worker-2', ttlMs: 60_000 }),
            { execute: () => Effect.succeed({ rows: [] }) }
        )

        expect(claimed).toEqual({ claimed: true })
        expect(skipped).toEqual({ claimed: false })
    })
})

describe('PlatformBackupRepository runs', () => {
    it('inserts a running attempt row', async () => {
        let values: Record<string, unknown> = {}
        const chain = {
            insert: () => chain,
            values: (value: Record<string, unknown>) => {
                values = value
                return chain
            },
            returning: () => Effect.succeed([runRow]),
        }

        const written = await runWithDb(
            repository.startRun({
                trigger: 'scheduled',
                startedAt: new Date('2026-02-01T00:00:00.000Z'),
            }),
            chain
        )

        expect(values.trigger).toBe('scheduled')
        expect(values.status).toBe('running')
        expect(written.id).toBe(runRow.id)
    })

    it('bounds the ledger read and truncates long messages', async () => {
        const limits: number[] = []
        let set: Record<string, unknown> = {}
        const selectChain = {
            select: () => selectChain,
            from: () => selectChain,
            orderBy: () => selectChain,
            limit: (value: number) => {
                limits.push(value)
                return Effect.succeed([runRow])
            },
        }
        const updateChain = {
            update: () => updateChain,
            set: (value: Record<string, unknown>) => {
                set = value
                return updateChain
            },
            where: () => updateChain,
            returning: () => Effect.succeed([runRow]),
        }

        const listed = await runWithDb(repository.listRuns(999), selectChain)
        await runWithDb(
            repository.finishRun({
                id: runRow.id,
                status: 'failed',
                backupId: null,
                sizeBytes: null,
                sha256: null,
                drillStatus: 'failed',
                drillMessage: 'm'.repeat(2_000),
                pruned: 0,
                error: 'e'.repeat(2_000),
                finishedAt: new Date('2026-02-01T00:01:00.000Z'),
            }),
            updateChain
        )

        expect(listed.runs).toHaveLength(1)
        expect(limits).toEqual([50])
        expect((set.error as string).length).toBe(1_000)
        expect((set.drillMessage as string).length).toBe(1_000)
    })

    it('maps a missing finish row to null', async () => {
        const chain = {
            update: () => chain,
            set: () => chain,
            where: () => chain,
            returning: () => Effect.succeed([]),
        }

        await expect(
            runWithDb(
                repository.finishRun({
                    id: runRow.id,
                    status: 'completed',
                    backupId: null,
                    sizeBytes: null,
                    sha256: null,
                    drillStatus: 'not-requested',
                    drillMessage: null,
                    pruned: 0,
                    error: null,
                    finishedAt: new Date(),
                }),
                chain
            )
        ).resolves.toBeNull()
    })
})
