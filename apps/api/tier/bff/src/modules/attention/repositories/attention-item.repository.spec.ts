import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    AttentionItemRepository,
    toAttentionRow,
} from './attention-item.repository'

import type { AttentionSharedWrite } from '../attention-item.model'

const write = (
    overrides: Partial<AttentionSharedWrite> = {}
): AttentionSharedWrite => ({
    conditionId: 'deployment:svc-1',
    fingerprint: 'deployment:svc-1:failed:run-1',
    kind: 'deployment',
    sourceType: 'deployment',
    sourceId: 'svc-1',
    projectId: null,
    serviceId: 'svc-1',
    severity: 'blocking',
    title: 'api — last deployment failed',
    detail: 'image pull failed',
    href: '/releases?run=run-1',
    ownerCapability: 'deployment:create',
    firstSeenAt: '2026-12-13T09:00:00.000Z',
    lastSeenAt: '2026-12-13T10:00:00.000Z',
    resolvedAt: null,
    ...overrides,
})

const run = <A, E>(
    effect: Effect.Effect<A, E, DatabasePort>,
    db: unknown
): Promise<A> =>
    Effect.runPromise(
        effect.pipe(Effect.provideService(DatabasePort, { db } as never))
    )

describe('toAttentionRow', () => {
    it('converts every timestamp to ISO and leaves absent state null', () => {
        const row = toAttentionRow({
            id: 'row-1',
            userId: null,
            conditionId: 'deployment:svc-1',
            fingerprint: 'fp-1',
            kind: 'deployment',
            sourceType: 'deployment',
            sourceId: 'svc-1',
            projectId: null,
            serviceId: 'svc-1',
            severity: 'blocking',
            title: 'title',
            detail: 'detail',
            href: '/releases?run=run-1',
            ownerCapability: 'deployment:create',
            firstSeenAt: new Date('2026-12-13T09:00:00.000Z'),
            lastSeenAt: new Date('2026-12-13T10:00:00.000Z'),
            seenAt: null,
            snoozedUntil: new Date('2026-12-13T18:00:00.000Z'),
            ownerUserId: 'user-2',
            snoozedByUserId: 'user-3',
            snoozeReason: 'waiting on vendor',
            dismissedAt: null,
            resolvedAt: null,
            createdAt: new Date('2026-12-13T09:00:00.000Z'),
            updatedAt: new Date('2026-12-13T10:00:00.000Z'),
        })

        expect(row.firstSeenAt).toBe('2026-12-13T09:00:00.000Z')
        expect(row.lastSeenAt).toBe('2026-12-13T10:00:00.000Z')
        expect(row.seenAt).toBeNull()
        expect(row.snoozedUntil).toBe('2026-12-13T18:00:00.000Z')
        expect(row.ownerUserId).toBe('user-2')
        expect(row.snoozedByUserId).toBe('user-3')
        expect(row.snoozeReason).toBe('waiting on vendor')
    })

    it('leaves absent owner and snooze actor null', () => {
        const row = toAttentionRow({
            id: 'row-1',
            userId: null,
            conditionId: 'deployment:svc-1',
            fingerprint: 'fp-1',
            kind: 'deployment',
            sourceType: 'deployment',
            sourceId: 'svc-1',
            projectId: null,
            serviceId: 'svc-1',
            severity: 'blocking',
            title: 'title',
            detail: 'detail',
            href: '/releases?run=run-1',
            ownerCapability: 'deployment:create',
            firstSeenAt: new Date('2026-12-13T09:00:00.000Z'),
            lastSeenAt: new Date('2026-12-13T10:00:00.000Z'),
            seenAt: null,
            snoozedUntil: null,
            ownerUserId: null,
            snoozedByUserId: null,
            snoozeReason: null,
            dismissedAt: null,
            resolvedAt: null,
            createdAt: new Date('2026-12-13T09:00:00.000Z'),
            updatedAt: new Date('2026-12-13T10:00:00.000Z'),
        })

        expect(row.ownerUserId).toBeNull()
        expect(row.snoozedByUserId).toBeNull()
        expect(row.snoozeReason).toBeNull()
    })
})

describe('AttentionItemRepository writes', () => {
    it('does not touch the database for an empty sync', async () => {
        const repository = new AttentionItemRepository.live()
        let called = false
        const db = {
            insert: () => {
                called = true
                return {}
            },
        }

        await expect(
            run(repository.upsertShared([], { reopen: true }), db)
        ).resolves.toBe(0)
        expect(called).toBe(false)
    })

    it('inserts shared rows with a null user and Date timestamps', async () => {
        const repository = new AttentionItemRepository.live()
        const inserted: Record<string, unknown>[] = []
        const db = {
            insert: () => ({
                values: (values: Record<string, unknown>[]) => {
                    inserted.push(...values)
                    return {
                        onConflictDoUpdate: () => ({
                            returning: () => Promise.resolve([{ id: 'row-1' }]),
                        }),
                    }
                },
            }),
        }

        const written = await run(
            repository.upsertShared([write()], { reopen: true }),
            db
        )

        expect(written).toBe(1)
        expect(inserted[0]).toMatchObject({
            userId: null,
            fingerprint: 'deployment:svc-1:failed:run-1',
        })
        expect(inserted[0]?.firstSeenAt).toBeInstanceOf(Date)
        expect(inserted[0]?.lastSeenAt).toBeInstanceOf(Date)
    })

    it('assigns the shared row when one matches and reports missing otherwise', async () => {
        const repository = new AttentionItemRepository.live()
        const updates: unknown[] = []
        const dbFor = (hits: number) => ({
            update: () => ({
                set: (value: unknown) => {
                    updates.push(value)
                    return {
                        where: () => ({
                            returning: () =>
                                Promise.resolve(
                                    Array.from({ length: hits }, () => ({
                                        id: 'row-1',
                                    }))
                                ),
                        }),
                    }
                },
            }),
        })

        await expect(
            run(repository.assignOwner('user-1', 'fp-1', 'user-2'), dbFor(1))
        ).resolves.toBe('shared')
        expect(updates).toEqual([
            expect.objectContaining({ ownerUserId: 'user-2' }),
        ])

        await expect(
            run(repository.assignOwner('user-1', 'fp-1', null), dbFor(0))
        ).resolves.toBe('missing')
    })

    it('reports missing from setSnooze when neither row exists', async () => {
        const repository = new AttentionItemRepository.live()
        const db = {
            select: () => ({
                from: () => ({
                    where: () => ({
                        limit: () => Promise.resolve([]),
                    }),
                }),
            }),
        }

        await expect(
            run(
                repository.setSnooze('user-1', 'fp-1', {
                    until: '2026-12-14T10:00:00.000Z',
                    byUserId: 'user-1',
                    reason: 'waiting on vendor',
                }),
                db
            )
        ).resolves.toBe('missing')
    })

    it('finds nothing on findOwnRow when the personal row is absent', async () => {
        const repository = new AttentionItemRepository.live()
        const db = {
            select: () => ({
                from: () => ({
                    where: () => ({
                        limit: () => Promise.resolve([]),
                    }),
                }),
            }),
        }

        await expect(
            run(repository.findOwnRow('user-1', 'fp-1'), db)
        ).resolves.toBeNull()
    })

    it('resolves nothing when there is no source family to sweep', async () => {
        const repository = new AttentionItemRepository.live()

        await expect(
            run(repository.resolveAbsent(['fp-1'], [], new Date()), {})
        ).resolves.toBe(0)
    })
})
