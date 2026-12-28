import { PgDialect } from 'drizzle-orm/pg-core'
import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    notificationIncidentEscalations,
    notificationIncidents,
} from '@deployer/schema/global/platform/notifications'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { IncidentWriteRepository } from './incident-write.repository'

const INCIDENT_A = '11111111-1111-4111-8111-111111111111'
const INCIDENT_B = '22222222-2222-4222-8222-222222222222'
const AT = new Date('2026-12-14T10:00:00.000Z')

const dialect = new PgDialect()
const whereSql = (fragment: unknown) => dialect.sqlToQuery(fragment as never)

type FakeUpdateCalls = {
    table: unknown
    set: unknown
    where: unknown
    returning: unknown
}

function makeFakeUpdateDb(options: {
    readonly rows?: readonly { readonly id: string }[]
    readonly reject?: Error
} = {}) {
    const calls: FakeUpdateCalls = {
        table: undefined,
        set: undefined,
        where: undefined,
        returning: undefined,
    }
    const chain = {
        set: (value: unknown) => {
            calls.set = value
            return chain
        },
        where: (value: unknown) => {
            calls.where = value
            return chain
        },
        returning: (value: unknown) => {
            calls.returning = value
            if (options.reject !== undefined) {
                return Effect.fail(options.reject)
            }
            return Effect.succeed(options.rows ?? [])
        },
    }
    const update = vi.fn((table: unknown) => {
        calls.table = table
        return chain
    })
    return {
        db: { update },
        calls,
        update,
    }
}

const provideDb = (db: unknown) => <A, E>(
    effect: Effect.Effect<A, E, DatabasePort>
) => effect.pipe(Effect.provideService(DatabasePort, { db } as never))

describe('IncidentWriteRepository.resolveIncidentRows', () => {
    it('resolves only open rows and returns the updated count', async () => {
        const fake = makeFakeUpdateDb({
            rows: [{ id: INCIDENT_A }, { id: INCIDENT_B }],
        })

        const result = await Effect.runPromise(
            new IncidentWriteRepository.live()
                .resolveIncidentRows([INCIDENT_A, INCIDENT_B])
                .pipe(provideDb(fake.db))
        )

        expect(result).toEqual({ updated: 2 })
        expect(fake.calls.table).toBe(notificationIncidents)
        expect(fake.calls.set).toEqual({
            state: 'resolved',
            updatedAt: expect.any(Date),
        })
        expect(Object.keys(fake.calls.set as object).sort()).toEqual([
            'state',
            'updatedAt',
        ])
        expect(fake.calls.returning).toBeDefined()
        const where = whereSql(fake.calls.where)
        expect(where.sql).toMatch(/notification_incidents[\s\S]*\bid\b[\s\S]*\bin\b/i)
        expect(where.sql).toMatch(/state[\s\S]*=/i)
        expect(where.params).toEqual([INCIDENT_A, INCIDENT_B, 'open'])
    })

    it('returns zero when no open row matched', async () => {
        const fake = makeFakeUpdateDb({ rows: [] })

        const result = await Effect.runPromise(
            new IncidentWriteRepository.live()
                .resolveIncidentRows([INCIDENT_A])
                .pipe(provideDb(fake.db))
        )

        expect(result).toEqual({ updated: 0 })
    })

    it('maps a database rejection to StorageFailure', async () => {
        const fake = makeFakeUpdateDb({ reject: new Error('db down') })

        const exit = await Effect.runPromiseExit(
            new IncidentWriteRepository.live()
                .resolveIncidentRows([INCIDENT_A])
                .pipe(provideDb(fake.db))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
    })
})

describe('IncidentWriteRepository.acknowledgeIncidentEscalations', () => {
    it('acknowledges only active escalations with the exact fields', async () => {
        const fake = makeFakeUpdateDb({
            rows: [{ id: INCIDENT_A }],
        })

        const result = await Effect.runPromise(
            new IncidentWriteRepository.live()
                .acknowledgeIncidentEscalations('service:1', 'user-1', AT)
                .pipe(provideDb(fake.db))
        )

        expect(result).toEqual({ updated: 1 })
        expect(fake.calls.table).toBe(notificationIncidentEscalations)
        expect(fake.calls.set).toEqual({
            status: 'acknowledged',
            acknowledgedAt: AT,
            acknowledgedBy: 'user-1',
            nextDueAt: null,
            updatedAt: AT,
        })
        expect(fake.calls.returning).toBeDefined()
        const where = whereSql(fake.calls.where)
        expect(where.sql).toMatch(/resource_key[\s\S]*=/i)
        expect(where.sql).toMatch(/status[\s\S]*=/i)
        expect(where.params).toEqual(['service:1', 'active'])
    })

    it('returns zero when no active escalation matched', async () => {
        const fake = makeFakeUpdateDb({ rows: [] })

        const result = await Effect.runPromise(
            new IncidentWriteRepository.live()
                .acknowledgeIncidentEscalations('service:1', 'user-1', AT)
                .pipe(provideDb(fake.db))
        )

        expect(result).toEqual({ updated: 0 })
    })

    it('maps a database rejection to StorageFailure', async () => {
        const fake = makeFakeUpdateDb({ reject: new Error('db down') })

        const exit = await Effect.runPromiseExit(
            new IncidentWriteRepository.live()
                .acknowledgeIncidentEscalations('service:1', 'user-1', AT)
                .pipe(provideDb(fake.db))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
    })
})

describe('IncidentWriteRepository.resolveIncidentEscalations', () => {
    it('resolves active and acknowledged escalations with the exact fields', async () => {
        const fake = makeFakeUpdateDb({
            rows: [{ id: INCIDENT_A }, { id: INCIDENT_B }],
        })

        const result = await Effect.runPromise(
            new IncidentWriteRepository.live()
                .resolveIncidentEscalations('service:1', AT)
                .pipe(provideDb(fake.db))
        )

        expect(result).toEqual({ updated: 2 })
        expect(fake.calls.table).toBe(notificationIncidentEscalations)
        expect(fake.calls.set).toEqual({
            status: 'resolved',
            resolvedAt: AT,
            nextDueAt: null,
            updatedAt: AT,
        })
        expect(fake.calls.returning).toBeDefined()
        const where = whereSql(fake.calls.where)
        expect(where.sql).toMatch(/resource_key[\s\S]*=/i)
        expect(where.sql).toMatch(/status[\s\S]*\bin\b/i)
        expect(where.params).toEqual([
            'service:1',
            'active',
            'acknowledged',
        ])
    })

    it('returns zero when no escalation was eligible', async () => {
        const fake = makeFakeUpdateDb({ rows: [] })

        const result = await Effect.runPromise(
            new IncidentWriteRepository.live()
                .resolveIncidentEscalations('service:1', AT)
                .pipe(provideDb(fake.db))
        )

        expect(result).toEqual({ updated: 0 })
    })

    it('maps a database rejection to StorageFailure', async () => {
        const fake = makeFakeUpdateDb({ reject: new Error('db down') })

        const exit = await Effect.runPromiseExit(
            new IncidentWriteRepository.live()
                .resolveIncidentEscalations('service:1', AT)
                .pipe(provideDb(fake.db))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
    })
})
