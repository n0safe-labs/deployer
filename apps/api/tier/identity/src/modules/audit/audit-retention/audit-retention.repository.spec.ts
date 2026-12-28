import { PgDialect } from 'drizzle-orm/pg-core'
import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { AUTH_AUDIT_RETENTION_LOCK_KEY } from '@deployer/identity-contracts'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { PlatformControlStore } from '@deployer/shared/core/modules/platform-control/platform-control.store'

import { AuditRetentionRepository } from './audit-retention.repository'

import type {
    LegalHoldRow,
    PlatformControlStoreShape,
    RetentionPolicyRow,
    RetentionRunRow,
} from '@deployer/shared/core/modules/platform-control/platform-control.store'

const NOW = new Date('2026-12-14T10:00:00.000Z')
const CUTOFF = new Date('2026-11-14T10:00:00.000Z')
const HOLD_ID = '11111111-1111-4111-8111-111111111111'
const RELEASED_AT = new Date('2026-12-14T11:00:00.000Z')

const dialect = new PgDialect()
const queryOf = (fragment: unknown) => dialect.sqlToQuery(fragment as never)

const makeStore = (
    overrides: Partial<PlatformControlStoreShape>
): PlatformControlStoreShape =>
    ({ remote: false, ...overrides }) as unknown as PlatformControlStoreShape

const provideStore =
    (store: PlatformControlStoreShape) =>
    <A, E>(effect: Effect.Effect<A, E, PlatformControlStore>) =>
        effect.pipe(Effect.provideService(PlatformControlStore, store))

const providePruneServices =
    (database: unknown, store: PlatformControlStoreShape) =>
    <A, E>(
        effect: Effect.Effect<A, E, DatabasePort | PlatformControlStore>
    ) =>
        effect.pipe(
            Effect.provideService(DatabasePort, { db: database } as never),
            Effect.provideService(PlatformControlStore, store)
        )

const expectNoPlatformTableSql = (fragments: readonly unknown[]) => {
    for (const fragment of fragments) {
        const { sql } = queryOf(fragment)
        expect(sql).not.toMatch(
            /audit_legal_holds|retention_policies|retention_enforcement_runs/i
        )
    }
}

function makePruneDb(options: {
    readonly skipIfLocked: boolean
    readonly acquired?: boolean
    readonly selectCounts?: readonly number[]
    readonly deleteRows?: readonly { readonly id: number }[]
}) {
    const executeCalls: unknown[] = []
    const selectWheres: unknown[] = []
    const deleteCalls: {
        readonly table: unknown
        readonly where: unknown
        readonly returning: unknown
    }[] = []
    const events: string[] = []
    let selectIndex = 0

    const tx = {
        execute: vi.fn((statement: unknown, mode?: 'objects' | 'raw') => {
            executeCalls.push(statement)
            events.push('execute')
            const query = queryOf(statement)
            if (query.sql.includes('pg_try_advisory_xact_lock')) {
                const rows = [{ locked: options.acquired ?? true }]
                return Effect.succeed(mode === 'objects' ? rows : { rows })
            }
            return Effect.succeed(mode === 'objects' ? [] : { rows: [] })
        }),
        select: vi.fn((selection?: unknown) => {
            const isIdSelection =
                typeof selection === 'object' &&
                selection !== null &&
                'id' in selection
            const from = () => ({
                where: (fragment: unknown) => {
                    selectWheres.push(fragment)
                    events.push('select')
                    let rows: readonly unknown[]
                    if (isIdSelection) {
                        rows = options.deleteRows ?? []
                    } else {
                        const value = options.selectCounts?.[selectIndex] ?? 0
                        selectIndex += 1
                        rows = [{ value }]
                    }
                    const result = Effect.succeed(rows) as Effect.Effect<unknown> &
                        Record<string, unknown>
                    Object.assign(result, {
                        orderBy: () => result,
                        limit: () => result,
                    })
                    return result
                },
            })
            return { from }
        }),
        delete: vi.fn((table: unknown) => ({
            where: (fragment: unknown) => {
                events.push('delete')
                return {
                    returning: (returning: unknown) => {
                        deleteCalls.push({ table, where: fragment, returning })
                        return Effect.succeed(options.deleteRows ?? [])
                    },
                }
            },
        })),
    }

    const transaction = vi.fn(
        (run: (tx: unknown) => Effect.Effect<unknown>) =>
            Effect.suspend(() => {
                events.push('transaction')
                const program = run(tx)
                if (!Effect.isEffect(program)) {
                    return Effect.die(
                        new Error('transaction callback must return an Effect')
                    )
                }
                return program
            })
    )

    return {
        db: { transaction },
        transaction,
        executeCalls,
        selectWheres,
        deleteCalls,
        events,
    }
}

const holdRow = (
    overrides: Partial<LegalHoldRow> = {}
): LegalHoldRow => ({
    id: HOLD_ID,
    scope: 'auth_audit',
    actorUserId: 'user-1',
    resourceType: null,
    resourceId: null,
    projectId: null,
    windowFrom: null,
    windowTo: null,
    reason: 'litigation hold',
    createdBy: 'admin-1',
    releasedBy: null,
    releasedAt: null,
    createdAt: NOW,
    ...overrides,
})

const policyRow = (
    overrides: Partial<RetentionPolicyRow> = {}
): RetentionPolicyRow => ({
    id: '22222222-2222-4222-8222-222222222222',
    scope: 'auth_audit',
    enabled: true,
    retentionDays: 30,
    maxRows: null,
    updatedBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const runPrune = (
    database: unknown,
    store: PlatformControlStoreShape,
    input: {
        readonly cutoff: Date
        readonly rowCap: number
        readonly skipIfLocked: boolean
    }
) =>
    Effect.runPromise(
        new AuditRetentionRepository.live()
            .prune(input)
            .pipe(providePruneServices(database, store))
    )

describe('audit retention lock keys', () => {
    it('exports the exact shared advisory-lock key', () => {
        expect(AUTH_AUDIT_RETENTION_LOCK_KEY).toBe(
            'auth_audit_retention_enforcement'
        )
    })
})

describe('AuditRetentionRepository.prune locks', () => {
    it('takes the auth try-lock on the identity transaction before reading active holds and deleting', async () => {
        const fake = makePruneDb({
            skipIfLocked: true,
            acquired: true,
            selectCounts: [5, 2],
            deleteRows: [{ id: 1 }, { id: 2 }, { id: 3 }],
        })
        const listActiveLegalHolds = vi.fn(() => Effect.succeed([]))
        const store = makeStore({ listActiveLegalHolds })

        const outcome = await runPrune(fake.db, store, {
            cutoff: CUTOFF,
            rowCap: 10,
            skipIfLocked: true,
        })

        expect(outcome).toEqual({
            skippedByLock: false,
            cutoff: CUTOFF,
            eligible: 5,
            deleted: 3,
            blockedByHold: 2,
            truncated: false,
        })
        expect(listActiveLegalHolds).toHaveBeenCalledWith('auth_audit')
        expect(fake.transaction).toHaveBeenCalledTimes(1)
        expect(fake.executeCalls).toHaveLength(1)

        const tryLock = queryOf(fake.executeCalls[0])
        expect(tryLock.sql).toMatch(/pg_try_advisory_xact_lock/i)
        expect(tryLock.sql).toMatch(/hashtext\(/i)
        expect(tryLock.params).toEqual([AUTH_AUDIT_RETENTION_LOCK_KEY])

        expect(fake.events.slice(0, 3)).toEqual([
            'transaction',
            'execute',
            'select',
        ])
        expect(fake.events.indexOf('select')).toBeGreaterThan(1)
        expect(fake.events.indexOf('delete')).toBeGreaterThan(
            fake.events.indexOf('select')
        )

        expect(fake.selectWheres).toHaveLength(3)
        const heldCountQuery = queryOf(fake.selectWheres[1])
        expect(heldCountQuery.sql).not.toMatch(/audit_legal_holds/i)

        expect(fake.deleteCalls).toHaveLength(1)
        const deleteQuery = queryOf(fake.deleteCalls[0]?.where)
        expect(fake.deleteCalls[0]?.returning).toBeDefined()
        expect(deleteQuery.sql).toMatch(/auth_audit_events/i)
        expect(deleteQuery.params).toEqual(expect.arrayContaining([1, 2, 3]))
        expectNoPlatformTableSql([
            ...fake.executeCalls,
            ...fake.selectWheres,
            ...fake.deleteCalls.map((call) => call.where),
        ])
    })

    it('uses the blocking retention lock when skipIfLocked is false', async () => {
        const fake = makePruneDb({
            skipIfLocked: false,
            selectCounts: [1, 0],
            deleteRows: [{ id: 1 }],
        })
        const listActiveLegalHolds = vi.fn(() => Effect.succeed([]))
        const store = makeStore({ listActiveLegalHolds })

        const outcome = await runPrune(fake.db, store, {
            cutoff: CUTOFF,
            rowCap: 10,
            skipIfLocked: false,
        })

        expect(outcome).toMatchObject({
            skippedByLock: false,
            eligible: 1,
            blockedByHold: 0,
            deleted: 1,
            truncated: false,
        })
        expect(fake.executeCalls).toHaveLength(1)
        const retentionLock = queryOf(fake.executeCalls[0])
        expect(retentionLock.sql).toMatch(/pg_advisory_xact_lock/i)
        expect(retentionLock.sql).not.toMatch(/pg_try_advisory_xact_lock/i)
        expect(retentionLock.params).toEqual([
            AUTH_AUDIT_RETENTION_LOCK_KEY,
        ])
        expect(listActiveLegalHolds).toHaveBeenCalledWith('auth_audit')
    })

    it('skips entirely when the try-lock is not acquired', async () => {
        const fake = makePruneDb({
            skipIfLocked: true,
            acquired: false,
            selectCounts: [5, 2],
            deleteRows: [{ id: 1 }],
        })
        const listActiveLegalHolds = vi.fn(() => Effect.succeed([]))
        const store = makeStore({ listActiveLegalHolds })

        const outcome = await runPrune(fake.db, store, {
            cutoff: CUTOFF,
            rowCap: 10,
            skipIfLocked: true,
        })

        expect(outcome).toEqual({
            skippedByLock: true,
            cutoff: CUTOFF,
            eligible: 0,
            deleted: 0,
            blockedByHold: 0,
            truncated: false,
        })
        expect(fake.executeCalls).toHaveLength(1)
        expect(fake.selectWheres).toHaveLength(0)
        expect(fake.deleteCalls).toHaveLength(0)
        expect(listActiveLegalHolds).not.toHaveBeenCalled()
    })

    it('marks a held prune truncated when the deletable count exceeds rowCap', async () => {
        const fake = makePruneDb({
            skipIfLocked: true,
            acquired: true,
            selectCounts: [5, 2],
            deleteRows: [{ id: 1 }, { id: 2 }],
        })
        const store = makeStore({
            listActiveLegalHolds: vi.fn(() => Effect.succeed([])),
        })

        const outcome = await runPrune(fake.db, store, {
            cutoff: CUTOFF,
            rowCap: 2,
            skipIfLocked: true,
        })

        expect(outcome).toEqual({
            skippedByLock: false,
            cutoff: CUTOFF,
            eligible: 5,
            deleted: 2,
            blockedByHold: 2,
            truncated: true,
        })
        const deleteQuery = queryOf(fake.deleteCalls[0]?.where)
        expect(deleteQuery.params).toEqual(expect.arrayContaining([1, 2]))
        expect(queryOf(fake.selectWheres[0]).params).toEqual(
            expect.arrayContaining([CUTOFF.toISOString()])
        )
    })

    it('fetches active holds through PlatformControlStore and keeps platform tables off DatabasePort', async () => {
        const fake = makePruneDb({
            skipIfLocked: true,
            acquired: true,
            selectCounts: [5, 2],
            deleteRows: [{ id: 1 }, { id: 2 }],
        })
        const listActiveLegalHolds = vi.fn(() =>
            Effect.succeed([
                holdRow({
                    actorUserId: 'user-1',
                    resourceType: 'service',
                    resourceId: 'service:1',
                    projectId: 'project-1',
                    windowFrom: new Date('2026-01-01T00:00:00.000Z'),
                    windowTo: new Date('2026-02-01T00:00:00.000Z'),
                }),
            ])
        )
        const store = makeStore({ listActiveLegalHolds })

        const outcome = await runPrune(fake.db, store, {
            cutoff: CUTOFF,
            rowCap: 10,
            skipIfLocked: true,
        })

        expect(outcome).toMatchObject({
            eligible: 5,
            blockedByHold: 2,
            deleted: 2,
        })
        expect(listActiveLegalHolds).toHaveBeenCalledWith('auth_audit')
        expect(fake.transaction).toHaveBeenCalledTimes(1)
        expect(fake.executeCalls).toHaveLength(1)
        expect(fake.selectWheres).toHaveLength(3)
        const heldCountQuery = queryOf(fake.selectWheres[1])
        expect(heldCountQuery.sql).toMatch(/actor_id/i)
        expect(heldCountQuery.sql).toMatch(/resourceType/)
        expect(heldCountQuery.sql).not.toMatch(/audit_legal_holds/i)
        expect(heldCountQuery.params).toEqual(
            expect.arrayContaining([
                'user-1',
                'service',
                'service:1',
                'project-1',
            ])
        )
        const doomedQuery = queryOf(fake.selectWheres[2])
        expect(doomedQuery.sql).toMatch(/not/i)
        expect(doomedQuery.sql).not.toMatch(/audit_legal_holds/i)
        expectNoPlatformTableSql([
            ...fake.executeCalls,
            ...fake.selectWheres,
            ...fake.deleteCalls.map((call) => call.where),
        ])
    })

    it('propagates a platform store refusal without touching auth rows', async () => {
        const fake = makePruneDb({
            skipIfLocked: true,
            acquired: true,
            selectCounts: [5, 2],
            deleteRows: [{ id: 1 }],
        })
        const refusal = new StorageFailure({
            cause: new Error('orchestrator refused the hold query'),
        })
        const listActiveLegalHolds = vi.fn(() => Effect.fail(refusal))
        const store = makeStore({ listActiveLegalHolds })

        const exit = await Effect.runPromiseExit(
            new AuditRetentionRepository.live()
                .prune({
                    cutoff: CUTOFF,
                    rowCap: 10,
                    skipIfLocked: true,
                })
                .pipe(providePruneServices(fake.db, store))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBe(refusal)
        expect(fake.selectWheres).toHaveLength(0)
        expect(fake.deleteCalls).toHaveLength(0)
    })
})

describe('AuditRetentionRepository platform store access', () => {
    it('reads the retention policy through PlatformControlStore', async () => {
        const getRetentionPolicy = vi.fn(() =>
            Effect.succeed(policyRow())
        )
        const store = makeStore({ getRetentionPolicy })

        const result = await Effect.runPromise(
            new AuditRetentionRepository.live()
                .policy()
                .pipe(provideStore(store))
        )

        expect(result).toEqual({ enabled: true, retentionDays: 30 })
        expect(getRetentionPolicy).toHaveBeenCalledWith('auth_audit')
    })

    it('returns null when the retention policy is absent', async () => {
        const getRetentionPolicy = vi.fn(() => Effect.succeed(null))
        const store = makeStore({ getRetentionPolicy })

        const result = await Effect.runPromise(
            new AuditRetentionRepository.live()
                .policy()
                .pipe(provideStore(store))
        )

        expect(result).toBeNull()
        expect(getRetentionPolicy).toHaveBeenCalledWith('auth_audit')
    })

    it('propagates a platform store refusal for the retention policy', async () => {
        const failure = new StorageFailure({
            cause: new Error('store refused'),
        })
        const store = makeStore({
            getRetentionPolicy: vi.fn(() => Effect.fail(failure)),
        })

        const exit = await Effect.runPromiseExit(
            new AuditRetentionRepository.live()
                .policy()
                .pipe(provideStore(store))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBe(failure)
    })

    it('reads active auth_audit holds through PlatformControlStore', async () => {
        const row = holdRow()
        const listActiveLegalHolds = vi.fn(() => Effect.succeed([row]))
        const store = makeStore({ listActiveLegalHolds })

        const result = await Effect.runPromise(
            new AuditRetentionRepository.live()
                .activeAuthAuditHolds()
                .pipe(provideStore(store))
        )

        expect(result).toEqual([row])
        expect(listActiveLegalHolds).toHaveBeenCalledWith('auth_audit')
    })

    it('propagates a platform store refusal for active holds', async () => {
        const failure = new StorageFailure({
            cause: new Error('store refused'),
        })
        const store = makeStore({
            listActiveLegalHolds: vi.fn(() => Effect.fail(failure)),
        })

        const exit = await Effect.runPromiseExit(
            new AuditRetentionRepository.live()
                .activeAuthAuditHolds()
                .pipe(provideStore(store))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBe(failure)
    })

    it('records an enforcement run through PlatformControlStore', async () => {
        const run: RetentionRunRow = {
            id: 7,
            scope: 'auth_audit',
            trigger: 'scheduled',
            status: 'succeeded',
            cutoff: CUTOFF,
            eligible: 1,
            deleted: 1,
            blockedByHold: 0,
            checkpointId: null,
            error: null,
            startedAt: NOW,
            finishedAt: NOW,
        }
        const recordRetentionRun = vi.fn(() => Effect.succeed(run))
        const store = makeStore({ recordRetentionRun })
        const input = {
            trigger: 'scheduled' as const,
            status: 'succeeded' as const,
            cutoff: CUTOFF,
            eligible: 1,
            deleted: 1,
            blockedByHold: 0,
            error: null,
            startedAt: NOW,
            finishedAt: NOW,
        }

        const result = await Effect.runPromise(
            new AuditRetentionRepository.live()
                .recordRun(input)
                .pipe(provideStore(store))
        )

        expect(result).toEqual(run)
        expect(recordRetentionRun).toHaveBeenCalledWith({
            ...input,
            scope: 'auth_audit',
            checkpointId: null,
        })
    })

    it('propagates a platform store refusal when recording a run', async () => {
        const failure = new StorageFailure({
            cause: new Error('store refused'),
        })
        const store = makeStore({
            recordRetentionRun: vi.fn(() => Effect.fail(failure)),
        })

        const exit = await Effect.runPromiseExit(
            new AuditRetentionRepository.live()
                .recordRun({
                    trigger: 'scheduled',
                    status: 'failed',
                    cutoff: null,
                    eligible: null,
                    deleted: null,
                    blockedByHold: null,
                    error: 'boom',
                    startedAt: NOW,
                    finishedAt: NOW,
                })
                .pipe(provideStore(store))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBe(failure)
    })
})

describe('AuditRetentionRepository.createAuthAuditHold', () => {
    it('calls PlatformControlStore.createLegalHold with the exact auth_audit hold fields', async () => {
        const createdAt = new Date('2026-12-14T10:00:00.000Z')
        const row = holdRow({
            actorUserId: 'user-1',
            resourceType: 'service',
            resourceId: 'service:1',
            projectId: 'project-1',
            windowFrom: new Date('2026-01-01T00:00:00.000Z'),
            windowTo: new Date('2026-01-02T00:00:00.000Z'),
            createdAt,
        })
        const createLegalHold = vi.fn(() => Effect.succeed(row))
        const store = makeStore({ createLegalHold })

        const result = await Effect.runPromise(
            new AuditRetentionRepository.live()
                .createAuthAuditHold({
                    scope: 'auth_audit',
                    actorUserId: 'user-1',
                    resourceType: 'service',
                    resourceId: 'service:1',
                    projectId: 'project-1',
                    windowFrom: '2026-01-01T00:00:00.000Z',
                    windowTo: '2026-01-02T00:00:00.000Z',
                    reason: 'litigation hold',
                    createdBy: 'admin-1',
                })
                .pipe(provideStore(store))
        )

        expect(result).toEqual(row)
        expect(createLegalHold).toHaveBeenCalledTimes(1)
        expect(createLegalHold).toHaveBeenCalledWith({
            scope: 'auth_audit',
            actorUserId: 'user-1',
            resourceType: 'service',
            resourceId: 'service:1',
            projectId: 'project-1',
            windowFrom: new Date('2026-01-01T00:00:00.000Z'),
            windowTo: new Date('2026-01-02T00:00:00.000Z'),
            reason: 'litigation hold',
            createdBy: 'admin-1',
        })
    })

    it('passes omitted optional selectors and windows as undefined', async () => {
        const row = holdRow()
        const createLegalHold = vi.fn(() => Effect.succeed(row))
        const store = makeStore({ createLegalHold })

        await Effect.runPromise(
            new AuditRetentionRepository.live()
                .createAuthAuditHold({
                    scope: 'auth_audit',
                    actorUserId: 'user-1',
                    reason: 'litigation hold',
                    createdBy: 'admin-1',
                })
                .pipe(provideStore(store))
        )

        expect(createLegalHold).toHaveBeenCalledWith({
            scope: 'auth_audit',
            actorUserId: 'user-1',
            resourceType: undefined,
            resourceId: undefined,
            projectId: undefined,
            windowFrom: undefined,
            windowTo: undefined,
            reason: 'litigation hold',
            createdBy: 'admin-1',
        })
    })

    it('preserves StorageFailure when PlatformControlStore refuses the insert', async () => {
        const failure = new StorageFailure({
            cause: new Error('db down'),
        })
        const createLegalHold = vi.fn(() => Effect.fail(failure))
        const store = makeStore({ createLegalHold })

        const exit = await Effect.runPromiseExit(
            new AuditRetentionRepository.live()
                .createAuthAuditHold({
                    scope: 'auth_audit',
                    actorUserId: 'user-1',
                    reason: 'litigation hold',
                    createdBy: 'admin-1',
                })
                .pipe(provideStore(store))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBe(failure)
    })
})

describe('AuditRetentionRepository.releaseAuthAuditHold', () => {
    it('calls PlatformControlStore.releaseLegalHold with id, auth_audit scope and release fields', async () => {
        const row = holdRow({
            releasedBy: 'admin-2',
            releasedAt: RELEASED_AT,
        })
        const releaseLegalHold = vi.fn(() => Effect.succeed(row))
        const store = makeStore({ releaseLegalHold })

        const result = await Effect.runPromise(
            new AuditRetentionRepository.live()
                .releaseAuthAuditHold({
                    id: HOLD_ID,
                    releasedBy: 'admin-2',
                    releasedAt: RELEASED_AT,
                })
                .pipe(provideStore(store))
        )

        expect(result).toEqual(row)
        expect(releaseLegalHold).toHaveBeenCalledTimes(1)
        expect(releaseLegalHold).toHaveBeenCalledWith({
            id: HOLD_ID,
            scope: 'auth_audit',
            releasedBy: 'admin-2',
            releasedAt: RELEASED_AT,
        })
    })

    it('returns null when no active auth_audit hold matched', async () => {
        const releaseLegalHold = vi.fn(() => Effect.succeed(null))
        const store = makeStore({ releaseLegalHold })

        const result = await Effect.runPromise(
            new AuditRetentionRepository.live()
                .releaseAuthAuditHold({
                    id: HOLD_ID,
                    releasedBy: 'admin-2',
                    releasedAt: RELEASED_AT,
                })
                .pipe(provideStore(store))
        )

        expect(result).toBeNull()
        expect(releaseLegalHold).toHaveBeenCalledWith({
            id: HOLD_ID,
            scope: 'auth_audit',
            releasedBy: 'admin-2',
            releasedAt: RELEASED_AT,
        })
    })

    it('preserves StorageFailure when PlatformControlStore refuses the release', async () => {
        const failure = new StorageFailure({
            cause: new Error('db down'),
        })
        const releaseLegalHold = vi.fn(() => Effect.fail(failure))
        const store = makeStore({ releaseLegalHold })

        const exit = await Effect.runPromiseExit(
            new AuditRetentionRepository.live()
                .releaseAuthAuditHold({
                    id: HOLD_ID,
                    releasedBy: 'admin-2',
                    releasedAt: RELEASED_AT,
                })
                .pipe(provideStore(store))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBe(failure)
    })
})
