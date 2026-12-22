import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { GuardrailRepositoryFailure } from './guardrail.errors'
import {
    GuardrailRepository,
    type NewGuardrailDecisionRow,
} from './guardrail.repository'

const NOW = new Date('2026-12-22T00:00:00.000Z')

const dbPolicy = (overrides: Record<string, unknown> = {}) => ({
    id: 'policy-1',
    mode: 'enforce',
    effect: 'deny',
    priority: 100,
    match: { permission: 'deployment:create' },
    condition: { environmentKind: { _eq: 'production' } },
    requirements: { reason: 'blocked' },
    limit: null,
    builtin: false,
    enabled: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
})

const dbDecision = (overrides: Record<string, unknown> = {}) => ({
    id: 7,
    at: NOW,
    actorKind: 'user',
    actorId: 'sha256:0123456789abcdef',
    actorRole: 'admin',
    permission: 'deployment:create',
    resource: 'deployment',
    action: 'create',
    scopeKind: 'project',
    scopeId: 'p-1',
    decision: 'deny',
    mode: 'enforce',
    enforced: true,
    wouldStatus: 403,
    reason: 'blocked',
    undeclared: false,
    correlationId: 'corr-1',
    ...overrides,
})

/** Pull bound scalar parameters out of a Drizzle SQL condition (tests only). */
function conditionValues(
    condition: unknown,
    acc: (string | number)[] = []
): (string | number)[] {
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
        (typeof node.value === 'string' || typeof node.value === 'number')
    ) {
        acc.push(node.value)
    }
    return acc
}

const withDb = <A, E>(
    effect: Effect.Effect<A, E, DatabasePort>,
    db: unknown
): Promise<A> =>
    Effect.runPromise(
        effect.pipe(Effect.provideService(DatabasePort, { db } as never))
    )

const flipWithDb = <A, E>(
    effect: Effect.Effect<A, E, DatabasePort>,
    db: unknown
): Promise<E> =>
    Effect.runPromise(
        Effect.flip(effect).pipe(
            Effect.provideService(DatabasePort, { db } as never)
        )
    )

describe('GuardrailRepository', () => {
    const repository = new GuardrailRepository.live()

    it('lists policies ordered by priority and id', async () => {
        const orderBy = vi.fn(() => Promise.resolve([dbPolicy()]))
        const db = {
            select: vi.fn(() => ({
                from: vi.fn(() => ({ orderBy })),
            })),
        }
        const rows = await withDb(repository.list(), db)
        expect(orderBy).toHaveBeenCalledTimes(1)
        expect(rows).toEqual([
            expect.objectContaining({
                id: 'policy-1',
                mode: 'enforce',
                effect: 'deny',
                builtin: false,
                createdAt: NOW,
            }),
        ])
    })

    it('finds by id and returns null when absent', async () => {
        const makeDb = (rows: unknown[]) => ({
            select: vi.fn(() => ({
                from: vi.fn(() => ({
                    where: vi.fn(() => ({
                        limit: vi.fn(() => Promise.resolve(rows)),
                    })),
                })),
            })),
        })
        const found = await withDb(
            repository.findById('policy-1'),
            makeDb([dbPolicy()])
        )
        expect(found).toMatchObject({ id: 'policy-1', priority: 100 })

        const missing = await withDb(repository.findById('missing'), makeDb([]))
        expect(missing).toBeNull()
    })

    it('creates a policy and defaults null/absent fields', async () => {
        const values = vi.fn((input: Record<string, unknown>) =>
            Promise.resolve([dbPolicy({ ...input, id: 'created-1' })])
        )
        const db = {
            insert: vi.fn(() => ({
                values: vi.fn((input: Record<string, unknown>) => {
                    void values(input)
                    return {
                        returning: vi.fn(() =>
                            Promise.resolve([
                                dbPolicy({ ...input, id: 'created-1' }),
                            ])
                        ),
                    }
                }),
            })),
        }
        const row = await withDb(
            repository.create({
                mode: 'shadow',
                effect: 'deny',
                priority: 5,
                match: { permission: 'deployment:create' },
                condition: null,
                requirements: { reason: 'blocked' },
                limit: null,
                enabled: true,
            }),
            db
        )
        expect(values).toHaveBeenCalledWith(
            expect.objectContaining({
                mode: 'shadow',
                priority: 5,
                builtin: false,
                condition: null,
                limit: null,
            })
        )
        expect(row.id).toBe('created-1')
    })

    it('updates only provided fields plus updatedAt and returns null when missing', async () => {
        const set = vi.fn((changes: Record<string, unknown>) => ({
            where: vi.fn(() => ({
                returning: vi.fn(() =>
                    Promise.resolve([dbPolicy({ ...changes })])
                ),
            })),
        }))
        const db = { update: vi.fn(() => ({ set })) }
        const row = await withDb(
            repository.update('policy-1', { priority: 12, enabled: false }),
            db
        )
        expect(set).toHaveBeenCalledWith(
            expect.objectContaining({
                priority: 12,
                enabled: false,
                updatedAt: expect.any(Date),
            })
        )
        expect(set.mock.calls[0]?.[0]).not.toHaveProperty('mode')
        expect(row).toMatchObject({ priority: 12, enabled: false })

        const missingDb = {
            update: vi.fn(() => ({
                set: vi.fn(() => ({
                    where: vi.fn(() => ({
                        returning: vi.fn(() => Promise.resolve([])),
                    })),
                })),
            })),
        }
        expect(
            await withDb(
                repository.update('missing', { priority: 1 }),
                missingDb
            )
        ).toBeNull()
    })

    it('deletes a policy and reports whether a row was removed', async () => {
        const makeDb = (rows: unknown[]) => ({
            delete: vi.fn(() => ({
                where: vi.fn(() => ({
                    returning: vi.fn(() => Promise.resolve(rows)),
                })),
            })),
        })
        expect(
            await withDb(
                repository.delete('policy-1'),
                makeDb([{ id: 'policy-1' }])
            )
        ).toBe(true)
        expect(await withDb(repository.delete('missing'), makeDb([]))).toBe(
            false
        )
    })

    it('appends decisions and prunes rows older than the newest 5000 in one transaction', async () => {
        const inserted: NewGuardrailDecisionRow[] = []
        const deleteWhere = vi.fn((_condition: unknown) => Promise.resolve())
        const tx = {
            insert: vi.fn(() => ({
                values: vi.fn((entries: NewGuardrailDecisionRow[]) => {
                    inserted.push(...entries)
                    return Promise.resolve()
                }),
            })),
            select: vi.fn(() => ({
                from: vi.fn(() => Promise.resolve([{ value: 6_000 }])),
            })),
            delete: vi.fn(() => ({ where: deleteWhere })),
        }
        const db = {
            transaction: vi.fn((callback: (tx: unknown) => Promise<void>) =>
                callback(tx)
            ),
        }
        const entry: NewGuardrailDecisionRow = {
            actorKind: 'user',
            actorId: 'sha256:0123456789abcdef',
            actorRole: 'admin',
            permission: 'deployment:create',
            resource: 'deployment',
            action: 'create',
            scopeKind: 'project',
            scopeId: 'p-1',
            decision: 'deny',
            mode: 'enforce',
            enforced: true,
            wouldStatus: 403,
            reason: 'blocked',
            undeclared: false,
            correlationId: null,
        }
        await withDb(repository.appendDecisions([entry]), db)
        expect(db.transaction).toHaveBeenCalledTimes(1)
        expect(inserted).toEqual([entry])
        expect(deleteWhere).toHaveBeenCalledTimes(1)
        expect(conditionValues(deleteWhere.mock.calls[0]?.[0])).toContain(1_000)
    })

    it('does not prune while the table is inside the retention window', async () => {
        const deleteWhere = vi.fn((_condition: unknown) => Promise.resolve())
        const tx = {
            insert: vi.fn(() => ({
                values: vi.fn(() => Promise.resolve()),
            })),
            select: vi.fn(() => ({
                from: vi.fn(() => Promise.resolve([{ value: 5_000 }])),
            })),
            delete: vi.fn(() => ({ where: deleteWhere })),
        }
        const db = {
            transaction: vi.fn((callback: (tx: unknown) => Promise<void>) =>
                callback(tx)
            ),
        }
        await withDb(
            repository.appendDecisions([
                {
                    actorKind: 'user',
                    actorId: 'sha256:0123456789abcdef',
                    actorRole: null,
                    permission: 'deployment:create',
                    resource: 'deployment',
                    action: 'create',
                    scopeKind: 'platform',
                    scopeId: null,
                    decision: 'allow',
                    mode: 'shadow',
                    enforced: false,
                    wouldStatus: 200,
                    reason: 'allowed',
                    undeclared: false,
                    correlationId: null,
                },
            ]),
            db
        )
        expect(deleteWhere).not.toHaveBeenCalled()
    })

    it('reads recent decisions newest first with the requested bound', async () => {
        const limit = vi.fn(() => Promise.resolve([dbDecision()]))
        const orderBy = vi.fn(() => ({ limit }))
        const db = {
            select: vi.fn(() => ({
                from: vi.fn(() => ({ orderBy })),
            })),
        }
        const rows = await withDb(repository.recentDecisions(25), db)
        expect(limit).toHaveBeenCalledWith(25)
        expect(rows[0]).toMatchObject({
            id: 7,
            at: NOW,
            actorId: 'sha256:0123456789abcdef',
            decision: 'deny',
            mode: 'enforce',
            enforced: true,
            wouldStatus: 403,
        })
    })

    it('maps driver failures to GuardrailRepositoryFailure', async () => {
        const db = {
            select: vi.fn(() => {
                throw new Error('postgres down')
            }),
        }
        const failure = await flipWithDb(repository.list(), db)
        expect(failure).toBeInstanceOf(GuardrailRepositoryFailure)
        expect(failure.publicMessage()).toContain('unavailable')
    })
})
