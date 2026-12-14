import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AttentionItemRepository } from '../../repositories/attention-item.repository'

import { AttentionInboxConsumer } from './attention-inbox.consumer'

import type {
    AttentionRow,
    AttentionSharedWrite,
} from '../../attention-item.model'
import type { AttentionItemRepositoryShape } from '../../repositories/attention-item.repository'

const OCCURRED = '2026-12-13T10:00:00.000Z'

const event = (
    overrides: Partial<CoreDomainEventEnvelope> = {}
): CoreDomainEventEnvelope => ({
    eventId: '11111111-1111-4111-8111-111111111111',
    aggregateType: 'deployment',
    aggregateId: 'run-1',
    eventType: 'deployment.status.updated',
    version: '1',
    occurredAt: OCCURRED,
    payload: { deploymentId: 'run-1', serviceId: 'svc-1', status: 'failed' },
    ...overrides,
})

/**
 * A shared-row store that applies the two consumer operations the way the table
 * does: an upsert keeps the existing row when a redelivery must not reopen it,
 * and a recovery stamps `resolved_at` on every open row of the source.
 */
function makeRepository() {
    const rows = new Map<string, AttentionRow>()

    const applyWrite = (write: AttentionSharedWrite, reopen: boolean): void => {
        const existing = rows.get(write.fingerprint)
        if (existing !== undefined && !reopen) {
            rows.set(write.fingerprint, {
                ...existing,
                lastSeenAt:
                    Date.parse(write.lastSeenAt) >
                    Date.parse(existing.lastSeenAt)
                        ? write.lastSeenAt
                        : existing.lastSeenAt,
            })
            return
        }
        rows.set(write.fingerprint, {
            ...write,
            userId: null,
            ownerUserId: write.ownerUserId ?? null,
            snoozedByUserId: null,
            snoozeReason: null,
            seenAt: null,
            snoozedUntil: null,
            dismissedAt: null,
        })
    }

    const repository: AttentionItemRepositoryShape = {
        listShared: () =>
            Effect.succeed(
                [...rows.values()].filter((row) => row.resolvedAt === null)
            ),
        listUserRows: () => Effect.succeed([]),
        findShared: (fingerprint) =>
            Effect.succeed(rows.get(fingerprint) ?? null),
        upsertShared: (writes, options) =>
            Effect.sync(() => {
                for (const write of writes) {
                    applyWrite(write, options.reopen)
                }
                return writes.length
            }),
        upsertUserRows: () => Effect.void,
        updateUserState: () => Effect.void,
        resolveAbsent: () => Effect.succeed(0),
        resolveSource: (sourceType, sourceId, at) =>
            Effect.sync(() => {
                let resolved = 0
                for (const [fingerprint, row] of rows) {
                    if (
                        row.sourceType === sourceType &&
                        row.sourceId === sourceId &&
                        row.resolvedAt === null
                    ) {
                        rows.set(fingerprint, {
                            ...row,
                            resolvedAt: at.toISOString(),
                        })
                        resolved += 1
                    }
                }
                return resolved
            }),
        listAccessReviewSignals: () => Effect.succeed([]),
        listFailedDeliveries: () => Effect.succeed([]),
        findOwnRow: () => Effect.succeed(null),
        assignOwner: () => Effect.succeed('missing' as const),
        setSnooze: () => Effect.succeed('missing' as const),
    }

    return { repository, rows }
}

function handle(
    eventInput: CoreDomainEventEnvelope,
    repository: AttentionItemRepositoryShape
): Promise<void> {
    const consumer = new AttentionInboxConsumer.live()
    return Effect.runPromise(
        consumer
            .handle(eventInput)
            .pipe(
                Effect.provideService(AttentionItemRepository, repository),
                Effect.provideService(DatabasePort, {} as never)
            )
    )
}

describe('AttentionInboxConsumer', () => {
    it('upserts a shared row on a deployment failure', async () => {
        const { repository, rows } = makeRepository()

        await handle(event(), repository)

        expect(rows.size).toBe(1)
        const [row] = [...rows.values()]
        expect(row).toMatchObject({
            kind: 'deployment',
            sourceType: 'deployment',
            sourceId: 'svc-1',
            serviceId: 'svc-1',
            severity: 'blocking',
            resolvedAt: null,
            fingerprint: 'deployment:svc-1:failed:run-1',
            href: '/releases?run=run-1',
        })
        expect(row?.title).toContain('last deployment failed')
    })

    it('resolves the deployment row on a later success', async () => {
        const { repository, rows } = makeRepository()
        await handle(event(), repository)

        await handle(
            event({
                eventId: '22222222-2222-4222-8222-222222222222',
                occurredAt: '2026-12-13T11:00:00.000Z',
                payload: {
                    deploymentId: 'run-2',
                    serviceId: 'svc-1',
                    status: 'success',
                },
            }),
            repository
        )

        const [row] = [...rows.values()]
        expect(row?.resolvedAt).toBe('2026-12-13T11:00:00.000Z')
    })

    it('stays resolved when an already-delivered failure is replayed after recovery', async () => {
        const { repository, rows } = makeRepository()
        await handle(event(), repository)
        await handle(
            event({
                eventId: '22222222-2222-4222-8222-222222222222',
                occurredAt: '2026-12-13T11:00:00.000Z',
                payload: {
                    deploymentId: 'run-2',
                    serviceId: 'svc-1',
                    status: 'success',
                },
            }),
            repository
        )

        await handle(event(), repository)

        expect(rows.size).toBe(1)
        expect([...rows.values()][0]?.resolvedAt).toBe(
            '2026-12-13T11:00:00.000Z'
        )
    })

    it('treats a repeated failure as idempotent and keeps the first-seen age', async () => {
        const { repository, rows } = makeRepository()
        await handle(event(), repository)
        const firstSeen = [...rows.values()][0]?.firstSeenAt

        await handle(event(), repository)

        expect(rows.size).toBe(1)
        expect([...rows.values()][0]?.firstSeenAt).toBe(firstSeen)
    })

    it('upserts a service row on service.down and resolves it on service.up', async () => {
        const { repository, rows } = makeRepository()

        await handle(
            event({
                aggregateType: 'service',
                aggregateId: 'svc-9',
                eventType: 'service.down',
                payload: {
                    serviceId: 'svc-9',
                    projectId: 'project-1',
                    status: 'unhealthy',
                },
            }),
            repository
        )

        const row = [...rows.values()][0]
        expect(row).toMatchObject({
            kind: 'service',
            sourceType: 'service',
            sourceId: 'svc-9',
            projectId: 'project-1',
            severity: 'blocking',
            fingerprint: `service:svc-9:down:${OCCURRED}`,
        })

        await handle(
            event({
                aggregateType: 'service',
                aggregateId: 'svc-9',
                eventType: 'service.up',
                occurredAt: '2026-12-13T12:00:00.000Z',
                payload: { serviceId: 'svc-9', status: 'healthy' },
            }),
            repository
        )

        expect([...rows.values()][0]?.resolvedAt).toBe(
            '2026-12-13T12:00:00.000Z'
        )
    })

    it('ignores an envelope it does not own', async () => {
        const { repository, rows } = makeRepository()

        await handle(
            event({
                eventType: 'deployment.status.updated',
                payload: { status: 'building' },
            }),
            repository
        )

        expect(rows.size).toBe(0)
    })
})
