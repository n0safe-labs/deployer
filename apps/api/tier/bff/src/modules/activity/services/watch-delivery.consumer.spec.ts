import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { NotificationControlRepository } from '@deployer/shared/core/modules/notifications/index'

import { AttentionItemRepository } from '../../attention/repositories/attention-item.repository'

import { WatchDeliveryConsumer } from './watch-delivery.consumer'

import type { AttentionUserWrite } from '../../attention/attention-item.model'
import type { AttentionItemRepositoryShape } from '../../attention/repositories/attention-item.repository'

const ACTIVITY_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OCCURRED = '2026-12-13T10:00:00.000Z'

const envelope = (
    overrides: Partial<CoreDomainEventEnvelope> = {}
): CoreDomainEventEnvelope => ({
    eventId: '11111111-1111-4111-8111-111111111111',
    aggregateType: 'project',
    aggregateId: 'project-1',
    eventType: 'project.activity.recorded',
    version: '1',
    occurredAt: OCCURRED,
    payload: {
        activityId: ACTIVITY_ID,
        projectId: 'project-1',
        kind: 'comment_posted',
        actorId: 'author-1',
        actorKind: 'user',
        resourceKind: 'service',
        resourceId: 'svc-1',
        resourceLabel: 'api',
        href: '/services/svc-1',
        detail: 'hi @watcher-1',
        createdAt: OCCURRED,
        // The actor is in the list on purpose: the consumer must exclude
        // them even against a hand-written envelope.
        recipientUserIds: ['watcher-1', 'author-1', 'quiet-1'],
        mentionUserIds: ['watcher-1'],
    },
    ...overrides,
})

/**
 * A per-user row store keyed by (user, fingerprint) — the same uniqueness
 * the table enforces — plus a preferences stub where `quiet-1` has master
 * notifications off.
 */
function world() {
    const rows = new Map<string, AttentionUserWrite>()

    const repository: AttentionItemRepositoryShape = {
        listShared: () => Effect.succeed([]),
        listUserRows: () => Effect.succeed([]),
        findShared: () => Effect.succeed(null),
        findOwnRow: () => Effect.succeed(null),
        assignOwner: () => Effect.succeed('missing' as const),
        setSnooze: () => Effect.succeed('missing' as const),
        upsertShared: () => Effect.succeed(0),
        upsertUserRows: (writes) =>
            Effect.sync(() => {
                for (const write of writes) {
                    rows.set(`${write.userId}:${write.fingerprint}`, write)
                }
            }),
        updateUserState: () => Effect.void,
        resolveAbsent: () => Effect.succeed(0),
        resolveSource: () => Effect.succeed(0),
        listAccessReviewSignals: () => Effect.succeed([]),
        listFailedDeliveries: () => Effect.succeed([]),
    }

    const control = {
        getPreferences: vi.fn((userId: string) =>
            Effect.succeed(
                userId === 'quiet-1'
                    ? ({ enabled: false } as never)
                    : ({ enabled: true } as never)
            )
        ),
    }

    const consumer = new WatchDeliveryConsumer.live()
    const handle = (eventInput: CoreDomainEventEnvelope) =>
        Effect.runPromise(
            consumer
                .handle(eventInput)
                .pipe(
                    Effect.provideService(AttentionItemRepository, repository),
                    Effect.provideService(
                        NotificationControlRepository,
                        control as never
                    ),
                    Effect.provideService(DatabasePort, {} as never)
                )
        )

    return { rows, control, handle }
}

describe('WatchDeliveryConsumer', () => {
    it('writes one per-user row per recipient, actor excluded, prefs-off skipped', async () => {
        const w = world()
        await w.handle(envelope())

        expect(w.rows.size).toBe(1)
        const row = [...w.rows.values()][0]
        expect(row).toMatchObject({
            userId: 'watcher-1',
            fingerprint: `watch:${ACTIVITY_ID}:watcher-1`,
            conditionId: `project-activity:${ACTIVITY_ID}`,
            severity: 'action',
            href: '/services/svc-1',
            projectId: 'project-1',
            serviceId: 'svc-1',
            ownerCapability: 'project:read',
            resolvedAt: null,
        })
        expect(row?.title).toContain('api')
        expect(row?.detail).toContain('@watcher-1')
    })

    it('is idempotent under redelivery: the fingerprint is the identity', async () => {
        const w = world()
        await w.handle(envelope())
        await w.handle(envelope())

        expect(w.rows.size).toBe(1)
    })

    it('ignores envelopes it does not own and malformed own payloads', async () => {
        const w = world()
        await w.handle(envelope({ eventType: 'deployment.status.updated' }))
        await w.handle(envelope({ payload: { nope: true } }))
        expect(w.rows.size).toBe(0)
    })
})
