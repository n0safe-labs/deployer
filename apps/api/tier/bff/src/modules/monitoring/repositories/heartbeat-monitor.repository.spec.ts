import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import {
    currentOrganizationId,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import { HeartbeatMonitorRepository } from './heartbeat-monitor.repository'
import {
    boundedHeartbeatEventDetail,
    heartbeatPingPruneSql,
} from './heartbeat-monitor.repository'

const dialect = new PgDialect()
const compiled = (condition: unknown) => dialect.sqlToQuery(condition as never)

const ROW = {
    id: '11111111-1111-4111-8111-111111111111',
    organizationId: currentOrganizationId(),
    projectId: null,
    serviceId: null,
    name: 'Backup job',
    description: '',
    expectedIntervalSeconds: 60,
    graceSeconds: 30,
    tokenHash: 'a'.repeat(64),
    state: 'unknown',
    status: 'active',
    pausedAt: null,
    revokedAt: null,
    lastPingAt: null,
    lastStateChangedAt: null,
    createdBy: null,
    updatedBy: null,
    createdAt: new Date('2026-12-16T12:00:00.000Z'),
    updatedAt: new Date('2026-12-16T12:00:00.000Z'),
}

describe('HeartbeatMonitorRepository tenant scoping', () => {
    it('scopes list and findById by currentOrganizationId()', async () => {
        const where = vi.fn((_condition: unknown) => ({
            orderBy: () => Promise.resolve([ROW]),
            limit: () => Promise.resolve([ROW]),
        }))
        const db = {
            select: () => ({ from: () => ({ where }) }),
        }
        const repository = new HeartbeatMonitorRepository.live()
        await runWithTenant('org-a', () =>
            Effect.runPromise(
                repository
                    .list()
                    .pipe(Effect.provideService(DatabasePort, { db } as never))
            )
        )
        const listQuery = compiled(where.mock.calls[0]?.[0])
        expect(listQuery.sql).toContain(
            '"heartbeat_monitors"."organization_id" ='
        )
        expect(listQuery.params).toContain('org-a')

        where.mockClear()
        await runWithTenant('org-b', () =>
            Effect.runPromise(
                repository
                    .findById(ROW.id)
                    .pipe(Effect.provideService(DatabasePort, { db } as never))
            )
        )
        const findQuery = compiled(where.mock.calls[0]?.[0])
        expect(findQuery.sql).toContain(
            '"heartbeat_monitors"."organization_id" ='
        )
        expect(findQuery.sql).toContain('"heartbeat_monitors"."id" =')
        expect(findQuery.params).toContain('org-b')
        expect(findQuery.params).toContain(ROW.id)
    })

    it('scopes delete by organization and returns false when no row matched', async () => {
        const returning = vi.fn(() => Promise.resolve([]))
        const where = vi.fn((_condition: unknown) => ({ returning }))
        const db = { delete: () => ({ where }) }
        const repository = new HeartbeatMonitorRepository.live()
        const removed = await runWithTenant('org-a', () =>
            Effect.runPromise(
                repository
                    .remove(ROW.id)
                    .pipe(Effect.provideService(DatabasePort, { db } as never))
            )
        )
        expect(removed).toBe(false)
        const query = compiled(where.mock.calls[0]?.[0])
        expect(query.sql).toContain('"heartbeat_monitors"."organization_id" =')
        expect(query.params).toContain('org-a')
        expect(query.params).toContain(ROW.id)
    })

    it('looks up public ping tokens by hash across tenants', async () => {
        const where = vi.fn((_condition: unknown) => ({
            limit: () => Promise.resolve([ROW]),
        }))
        const db = { select: () => ({ from: () => ({ where }) }) }
        const repository = new HeartbeatMonitorRepository.live()
        const found = await runWithTenant('org-b', () =>
            Effect.runPromise(
                repository
                    .findByTokenHash(ROW.tokenHash)
                    .pipe(Effect.provideService(DatabasePort, { db } as never))
            )
        )
        expect(found?.organizationId).toBe(currentOrganizationId())
        const query = compiled(where.mock.calls[0]?.[0])
        expect(query.sql).toContain('"heartbeat_monitors"."token_hash" =')
        expect(query.sql).not.toContain('"organization_id"')
    })

    it('verifies project and service ownership in the current organization only', async () => {
        const projectId = '33333333-3333-4333-8333-333333333333'
        const serviceId = '44444444-4444-4444-8444-444444444444'
        const where = vi.fn((_condition: unknown) => ({
            limit: () => Promise.resolve([]),
        }))
        const db = { select: () => ({ from: () => ({ where }) }) }
        const repository = new HeartbeatMonitorRepository.live()
        const ownership = await runWithTenant('org-a', () =>
            Effect.runPromise(
                repository
                    .checkScopeOwnership({ projectId, serviceId })
                    .pipe(Effect.provideService(DatabasePort, { db } as never))
            )
        )
        expect(ownership).toEqual({
            projectExists: false,
            serviceExists: false,
        })
        expect(where).toHaveBeenCalledTimes(2)
        for (const call of where.mock.calls) {
            const query = compiled(call[0])
            expect(query.sql).toContain('"organization_id" =')
            expect(query.params).toContain('org-a')
        }
        const projectQuery = compiled(where.mock.calls[0]?.[0])
        const serviceQuery = compiled(where.mock.calls[1]?.[0])
        expect(projectQuery.sql).toContain('"projects"."id" =')
        expect(serviceQuery.sql).toContain('"services"."id" =')
    })

    it('bounds event detail by UTF-8 bytes and truncates without splitting code points', () => {
        const small = { text: '😀'.repeat(100), note: 'ok' }
        expect(boundedHeartbeatEventDetail(small)).toEqual(small)

        // 1400 CJK chars fit the old UTF-16 length bound but are > 4096 UTF-8 bytes.
        const multibyte = { text: '中'.repeat(1_400) }
        const bounded = boundedHeartbeatEventDetail(multibyte)
        expect(bounded.truncated).toBe(true)
        const bytes = Buffer.byteLength(JSON.stringify(bounded), 'utf8')
        expect(bytes).toBeLessThanOrEqual(4_096)
        const preview = bounded.preview
        if (typeof preview !== 'string') {
            throw new Error('expected preview string')
        }
        expect(preview.length).toBeGreaterThan(0)
        expect(Buffer.from(preview, 'utf8').toString('utf8')).toBe(preview)
        expect(() => encodeURIComponent(preview)).not.toThrow()

        const emoji = boundedHeartbeatEventDetail({
            text: '😀'.repeat(2_000),
        })
        expect(emoji.truncated).toBe(true)
        expect(
            Buffer.byteLength(JSON.stringify(emoji), 'utf8')
        ).toBeLessThanOrEqual(4_096)
        const emojiPreview = emoji.preview
        if (typeof emojiPreview !== 'string') {
            throw new Error('expected preview string')
        }
        expect(Buffer.from(emojiPreview, 'utf8').toString('utf8')).toBe(
            emojiPreview
        )
        expect(() => encodeURIComponent(emojiPreview)).not.toThrow()
    })

    it('builds deterministic keep-last-N ping pruning SQL', () => {
        const query = compiled(heartbeatPingPruneSql(ROW.id, 500))
        expect(query.sql).toContain('DELETE FROM "heartbeat_pings"')
        expect(query.sql).toContain('"monitor_id" =')
        expect(query.sql).toContain('NOT IN')
        expect(query.sql).toContain('ORDER BY "received_at" DESC, "id" DESC')
        expect(query.sql).toContain('LIMIT $')
        expect(query.params).toEqual([ROW.id, ROW.id, 500])
    })
})

function recordPingDb(input: {
    readonly recentCount: number
    readonly updated: Record<string, unknown>
}) {
    let selectCall = 0
    const execute = vi.fn((_query: unknown) => Promise.resolve(undefined))
    const monitorUpdateReturning = vi.fn(() => Promise.resolve([input.updated]))
    const set = vi.fn(() => ({
        where: () => ({ returning: monitorUpdateReturning }),
    }))
    const update = vi.fn(() => ({ set }))
    const pingInsertReturning = vi.fn(() => Promise.resolve([{ id: 7 }]))
    const eventInsertReturning = vi.fn(() =>
        Promise.resolve([{ id: 'event-1' }])
    )
    const insert = vi.fn((_table: unknown) => ({
        values: () => ({
            returning: pingInsertReturning,
            onConflictDoNothing: () => ({
                returning: eventInsertReturning,
            }),
        }),
    }))
    const tx = {
        select: vi.fn(() => {
            selectCall += 1
            if (selectCall === 1) {
                return {
                    from: () => ({
                        where: () => ({
                            limit: () => ({
                                for: () => Promise.resolve([ROW]),
                            }),
                        }),
                    }),
                }
            }
            return {
                from: () => ({
                    where: () =>
                        Promise.resolve([{ count: input.recentCount }]),
                }),
            }
        }),
        update,
        insert,
        execute,
    }
    const db = {
        transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx),
    }
    return { db, execute, update, insert, tx }
}

describe('HeartbeatMonitorRepository ping throttle and retention', () => {
    it('refuses a ping at the persisted rate limit without updating state or inserting', async () => {
        const dbState = recordPingDb({ recentCount: 120, updated: ROW })
        const repository = new HeartbeatMonitorRepository.live()
        const result = await Effect.runPromise(
            repository
                .recordPing({
                    tokenHash: ROW.tokenHash,
                    receivedAt: new Date('2026-12-16T12:00:00.000Z'),
                    source: null,
                    userAgent: null,
                })
                .pipe(
                    Effect.provideService(DatabasePort, {
                        db: dbState.db,
                    } as never)
                )
        )
        expect(result).toEqual({ kind: 'rate_limited' })
        expect(dbState.update).not.toHaveBeenCalled()
        expect(dbState.insert).not.toHaveBeenCalled()
        expect(dbState.execute).not.toHaveBeenCalled()
    })

    it('prunes old pings and inserts the ping + event for an accepted ping', async () => {
        const dbState = recordPingDb({ recentCount: 1, updated: ROW })
        const repository = new HeartbeatMonitorRepository.live()
        const result = await Effect.runPromise(
            repository
                .recordPing({
                    tokenHash: ROW.tokenHash,
                    receivedAt: new Date('2026-12-16T12:00:00.000Z'),
                    source: '127.0.0.x',
                    userAgent: 'cron/1.0',
                })
                .pipe(
                    Effect.provideService(DatabasePort, {
                        db: dbState.db,
                    } as never)
                )
        )
        expect(result).toMatchObject({
            kind: 'ok',
            pingId: 7,
            eventId: 'event-1',
        })
        expect(dbState.update).toHaveBeenCalledTimes(1)
        expect(dbState.execute).toHaveBeenCalledTimes(1)
        const executeSql = compiled(dbState.execute.mock.calls[0]?.[0])
        expect(executeSql.sql).toContain('DELETE FROM "heartbeat_pings"')
        expect(executeSql.params[0]).toBe(ROW.id)
    })
})
