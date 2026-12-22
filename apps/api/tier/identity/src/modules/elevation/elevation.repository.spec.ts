import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { authzGrants } from '@deployer/schema/global/identity/authz'
import { accessElevations } from '@deployer/schema/global/identity/elevation'
import { organizationMember } from '@deployer/schema/global/identity/organization'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    ElevationRepository,
    type ElevationGrantRow,
    type ElevationRow,
} from './elevation.repository'

type Row = Record<string, unknown>

type Write = {
    readonly op: 'insert' | 'update'
    readonly table: object
    readonly values: Row
}

type FakeConfig = {
    readonly select?: (table: object, condition: unknown) => Row[]
    readonly insert?: (table: object) => Row[]
    readonly update?: (table: object, set: Row, condition: unknown) => Row[]
}

function conditionValues(condition: unknown, acc: unknown[] = []): unknown[] {
    if (condition === null || typeof condition !== 'object') return acc
    const node = condition as {
        constructor?: { name?: string }
        queryChunks?: unknown[]
        value?: unknown
    }
    if (Array.isArray(node.queryChunks)) {
        for (const chunk of node.queryChunks) conditionValues(chunk, acc)
    }
    if (
        node.constructor?.name === 'Param' &&
        (typeof node.value === 'string' ||
            typeof node.value === 'number' ||
            node.value instanceof Date)
    ) {
        acc.push(node.value)
    }
    return acc
}

function makeDb(config: FakeConfig = {}) {
    const writes: Write[] = []
    const selects: { table: object; condition: unknown }[] = []
    const db = {
        select(_fields?: unknown) {
            let table: object | undefined
            let condition: unknown
            const query = {
                from(next: object) {
                    table = next
                    return query
                },
                where(next: unknown) {
                    condition = next
                    return query
                },
                orderBy() {
                    return query
                },
                limit() {
                    return query
                },
                then(
                    resolve: (value: Row[]) => unknown,
                    reject?: (reason: unknown) => unknown
                ) {
                    const resolvedTable = table ?? {}
                    selects.push({ table: resolvedTable, condition })
                    const rows = config.select?.(resolvedTable, condition) ?? []
                    return Promise.resolve(rows).then(resolve, reject)
                },
            }
            return query
        },
        insert(table: object) {
            return {
                values(values: Row) {
                    writes.push({ op: 'insert', table, values })
                    const result = {
                        returning: () =>
                            Promise.resolve(config.insert?.(table) ?? []),
                        onConflictDoUpdate: () => Promise.resolve(undefined),
                        then(
                            resolve: (value: unknown) => unknown,
                            reject?: (reason: unknown) => unknown
                        ) {
                            return Promise.resolve(undefined).then(
                                resolve,
                                reject
                            )
                        },
                    }
                    return result
                },
            }
        },
        update(table: object) {
            return {
                set(set: Row) {
                    return {
                        where(condition: unknown) {
                            writes.push({ op: 'update', table, values: set })
                            const after = {
                                returning: () =>
                                    Promise.resolve(
                                        config.update?.(
                                            table,
                                            set,
                                            condition
                                        ) ?? []
                                    ),
                                then(
                                    resolve: (value: unknown) => unknown,
                                    reject?: (reason: unknown) => unknown
                                ) {
                                    return Promise.resolve(
                                        config.update?.(
                                            table,
                                            set,
                                            condition
                                        ) ?? []
                                    ).then(resolve, reject)
                                },
                            }
                            return after
                        },
                    }
                },
            }
        },
        transaction: async <A>(run: (tx: unknown) => Promise<A>) => run(db),
    }
    return { db, writes, selects }
}

const NOW = new Date('2026-12-22T10:00:00.000Z')

const elevationRow = (overrides: Partial<ElevationRow> = {}): ElevationRow => ({
    id: 'e-1',
    organizationId: 'org-a',
    requesterId: 'u-1',
    actionType: 'access.elevation.grant',
    permissions: ['container:exec'],
    roleId: null,
    scopeType: 'project',
    scopeId: 'p-1',
    reason: 'incident 4711 needs a shell',
    breakGlass: false,
    status: 'pending',
    approvalRequestId: 'req-1',
    grantId: null,
    stepUpProofId: null,
    actionHash: 'a'.repeat(64),
    resourceHash: 'r'.repeat(64),
    ttlSec: 900,
    expiresAt: new Date(NOW.getTime() + 3_600_000),
    activatedAt: null,
    revokedAt: null,
    revokedBy: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const grantRow = (
    overrides: Partial<ElevationGrantRow> = {}
): ElevationGrantRow => ({
    id: 'grant-1',
    subjectType: 'user',
    subjectId: 'u-1',
    roleId: null,
    permissions: ['container:exec'],
    effect: 'allow',
    scopeType: 'project',
    scopeId: 'p-1',
    source: 'elevation',
    grantedBy: 'u-1',
    dedupeKey: 'elevation:e-1',
    notBefore: NOW,
    expiresAt: new Date(NOW.getTime() + 900_000),
    revokedAt: null,
    createdAt: NOW,
    ...overrides,
})

const withDb = <A, E>(effect: Effect.Effect<A, E, DatabasePort>, db: unknown) =>
    Effect.runPromise(
        effect.pipe(Effect.provideService(DatabasePort, { db } as never))
    )

describe('ElevationRepository', () => {
    it('creates a pending elevation row in the caller-supplied tenant', async () => {
        const row = elevationRow()
        const { db, writes } = makeDb({
            insert: (table) => (table === accessElevations ? [row] : []),
        })
        const created = await withDb(
            new ElevationRepository.live().create({
                id: row.id,
                organizationId: row.organizationId,
                requesterId: row.requesterId,
                actionType: 'access.elevation.grant',
                permissions: row.permissions,
                roleId: null,
                scopeType: 'project',
                scopeId: 'p-1',
                reason: row.reason,
                breakGlass: false,
                actionHash: row.actionHash,
                resourceHash: row.resourceHash,
                ttlSec: 900,
                expiresAt: row.expiresAt,
            }),
            db
        )
        expect(created).toEqual(row)
        const insert = writes.find((entry) => entry.op === 'insert')
        expect(insert?.table).toBe(accessElevations)
        expect(insert?.values).toMatchObject({
            id: 'e-1',
            organizationId: 'org-a',
            requesterId: 'u-1',
            actionType: 'access.elevation.grant',
            permissions: ['container:exec'],
            status: 'pending',
            breakGlass: false,
            ttlSec: 900,
        })
    })

    it('activates atomically: inserts a source=elevation grant capped by elevation expiry and marks active', async () => {
        const row = elevationRow({
            expiresAt: new Date(NOW.getTime() + 3_600_000),
            ttlSec: 900,
        })
        const activeRow = elevationRow({
            status: 'active',
            grantId: 'grant-1',
            activatedAt: NOW,
            stepUpProofId: 'proof-1',
            expiresAt: row.expiresAt,
        })
        const insertedGrant = grantRow({
            expiresAt: new Date(NOW.getTime() + 900_000),
        })
        const { db, writes } = makeDb({
            insert: (table) => (table === authzGrants ? [insertedGrant] : []),
            update: (table) => (table === accessElevations ? [activeRow] : []),
        })
        const activated = await withDb(
            new ElevationRepository.live().activate({
                elevation: row,
                actorId: 'u-1',
                stepUpProofId: 'proof-1',
                now: NOW,
            }),
            db
        )
        expect(activated.elevation.status).toBe('active')
        expect(activated.grant.id).toBe('grant-1')

        const grantInsert = writes.find(
            (entry) => entry.op === 'insert' && entry.table === authzGrants
        )
        expect(grantInsert?.values).toMatchObject({
            subjectType: 'user',
            subjectId: 'u-1',
            roleId: null,
            permissions: ['container:exec'],
            effect: 'allow',
            scopeType: 'project',
            scopeId: 'p-1',
            source: 'elevation',
            grantedBy: 'u-1',
            dedupeKey: 'elevation:e-1',
            notBefore: NOW,
            expiresAt: new Date(NOW.getTime() + 900_000),
        })
        const elevationUpdate = writes.find(
            (entry) => entry.op === 'update' && entry.table === accessElevations
        )
        expect(elevationUpdate?.values).toMatchObject({
            status: 'active',
            grantId: 'grant-1',
            activatedAt: NOW,
            stepUpProofId: 'proof-1',
        })
    })

    it('uses the elevation expiry when it is earlier than now + ttl and inserts role grants with null permissions', async () => {
        const earlier = new Date(NOW.getTime() + 120_000)
        const row = elevationRow({
            roleId: '11111111-1111-4111-8111-111111111111',
            permissions: [],
            ttlSec: 900,
            expiresAt: earlier,
        })
        const activeRow = elevationRow({
            ...row,
            status: 'active',
            grantId: 'grant-1',
            activatedAt: NOW,
        })
        const insertedGrant = grantRow({
            roleId: row.roleId,
            permissions: null,
            expiresAt: earlier,
        })
        const { db, writes } = makeDb({
            insert: (table) => (table === authzGrants ? [insertedGrant] : []),
            update: (table) => (table === accessElevations ? [activeRow] : []),
        })
        await withDb(
            new ElevationRepository.live().activate({
                elevation: row,
                actorId: 'u-1',
                stepUpProofId: null,
                now: NOW,
            }),
            db
        )
        const grantInsert = writes.find(
            (entry) => entry.op === 'insert' && entry.table === authzGrants
        )
        expect(grantInsert?.values).toMatchObject({
            roleId: '11111111-1111-4111-8111-111111111111',
            permissions: null,
            expiresAt: earlier,
        })
    })

    it('revokes the request and its linked grant in one transaction', async () => {
        const revoked = elevationRow({
            status: 'revoked',
            grantId: 'grant-1',
            revokedAt: NOW,
            revokedBy: 'u-1',
        })
        const { db, writes } = makeDb({
            update: (table) => (table === accessElevations ? [revoked] : []),
        })
        const result = await withDb(
            new ElevationRepository.live().revoke('e-1', 'org-a', 'u-1', NOW),
            db
        )
        expect(result).toEqual(revoked)
        const grantRevoke = writes.find(
            (entry) => entry.op === 'update' && entry.table === authzGrants
        )
        expect(grantRevoke?.values).toEqual({ revokedAt: NOW })
    })

    it('scopes findById and list to the active organization and optional requester', async () => {
        const row = elevationRow()
        const { db, selects } = makeDb({
            select: (table, condition) => {
                if (table !== accessElevations) return []
                const values = conditionValues(condition)
                if (!values.includes('org-a')) return []
                if (values.includes('u-other')) return []
                return [row]
            },
        })
        const repository = new ElevationRepository.live()
        expect(await withDb(repository.findById('e-1', 'org-a'), db)).toEqual(
            row
        )
        expect(await withDb(repository.findById('e-1', 'org-b'), db)).toBeNull()
        expect(
            await withDb(repository.list({ organizationId: 'org-a' }), db)
        ).toEqual([row])
        expect(
            await withDb(repository.list({ organizationId: 'org-b' }), db)
        ).toEqual([])
        expect(
            await withDb(
                repository.list({
                    organizationId: 'org-a',
                    requesterId: 'u-other',
                }),
                db
            )
        ).toEqual([])
        expect(selects.length).toBeGreaterThanOrEqual(4)
    })

    it('expires stale pending/active rows and reads organization membership', async () => {
        const expired = elevationRow({ status: 'expired' })
        const { db, writes } = makeDb({
            update: (table) => (table === accessElevations ? [expired] : []),
            select: (table) =>
                table === organizationMember ? [{ role: 'owner' }] : [],
        })
        const repository = new ElevationRepository.live()
        expect(await withDb(repository.expireStale(NOW, 'org-a'), db)).toEqual([
            expired,
        ])
        const update = writes.find(
            (entry) => entry.op === 'update' && entry.table === accessElevations
        )
        expect(update?.values).toMatchObject({ status: 'expired' })
        expect(
            await withDb(repository.membershipRoleOf('org-a', 'u-1'), db)
        ).toBe('owner')
    })
})
