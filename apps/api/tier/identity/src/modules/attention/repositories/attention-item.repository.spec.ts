import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { IdentityAttentionSharedWrite } from '@deployer/identity-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    AttentionItemRepository,
    toAttentionRow,
} from './attention-item.repository'

const write = (
    overrides: Partial<IdentityAttentionSharedWrite> = {}
): IdentityAttentionSharedWrite => ({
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
            dismissedAt: null,
            resolvedAt: null,
            createdAt: new Date('2026-12-13T09:00:00.000Z'),
            updatedAt: new Date('2026-12-13T10:00:00.000Z'),
        })

        expect(row.firstSeenAt).toBe('2026-12-13T09:00:00.000Z')
        expect(row.lastSeenAt).toBe('2026-12-13T10:00:00.000Z')
        expect(row.seenAt).toBeNull()
        expect(row.snoozedUntil).toBe('2026-12-13T18:00:00.000Z')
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
            run(
                repository.upsertShared({ rows: [], reopen: true }),
                db
            )
        ).resolves.toEqual({ written: 0 })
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
                            returning: () => Effect.succeed([{ id: 'row-1' }]),
                        }),
                    }
                },
            }),
        }

        const written = await run(
            repository.upsertShared({ rows: [write()], reopen: true }),
            db
        )

        expect(written).toEqual({ written: 1 })
        expect(inserted[0]).toMatchObject({
            userId: null,
            fingerprint: 'deployment:svc-1:failed:run-1',
        })
        expect(inserted[0]?.firstSeenAt).toBeInstanceOf(Date)
        expect(inserted[0]?.lastSeenAt).toBeInstanceOf(Date)
    })

    it('resolves nothing when there is no source family to sweep', async () => {
        const repository = new AttentionItemRepository.live()

        await expect(
            run(
                repository.resolveAbsent({
                    fingerprints: ['fp-1'],
                    sourceTypes: [],
                    at: new Date(),
                }),
                {}
            )
        ).resolves.toEqual({ resolved: 0 })
    })
})
