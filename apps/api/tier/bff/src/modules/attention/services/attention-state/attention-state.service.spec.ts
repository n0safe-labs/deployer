import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AttentionStateService } from './attention-state.service'

import type {
    AttentionRow,
    AttentionUserWrite,
} from '../../attention-item.model'
import type { AttentionItemRepositoryShape } from '../../repositories/attention-item.repository'

const row = (overrides: Partial<AttentionRow> = {}): AttentionRow => ({
    userId: null,
    conditionId: 'node:n1',
    fingerprint: 'node:n1:silent:2026-12-08T10:00:00.000Z',
    kind: 'node',
    sourceType: 'node',
    sourceId: 'n1',
    projectId: null,
    serviceId: null,
    severity: 'action',
    title: 'n1 not answering',
    detail: 'No report for 9 min',
    href: '/dashboard/nodes/n1',
    ownerCapability: 'node:operate',
    firstSeenAt: '2026-12-08T10:05:00.000Z',
    lastSeenAt: '2026-12-08T10:05:00.000Z',
    seenAt: null,
    snoozedUntil: null,
    ownerUserId: null,
    snoozedByUserId: null,
    snoozeReason: null,
    dismissedAt: null,
    resolvedAt: null,
    ...overrides,
})

function makeRepository(overrides: Partial<AttentionItemRepositoryShape> = {}) {
    const written: {
        rows: readonly AttentionUserWrite[]
        patch: Record<string, unknown>
    }[] = []
    const updates: {
        userId: string
        fingerprint: string
        patch: Record<string, unknown>
    }[] = []

    const repository: AttentionItemRepositoryShape = {
        listShared: () => Effect.succeed([]),
        listUserRows: () => Effect.succeed([]),
        findShared: () => Effect.succeed(null),
        findOwnRow: () => Effect.succeed(null),
        assignOwner: () => Effect.succeed('missing'),
        setSnooze: () => Effect.succeed('missing'),
        upsertShared: () => Effect.succeed(0),
        upsertUserRows: (rows, patch) => {
            written.push({ rows, patch: { ...patch } })
            return Effect.void
        },
        updateUserState: (userId, fingerprint, patch) => {
            updates.push({ userId, fingerprint, patch: { ...patch } })
            return Effect.void
        },
        resolveAbsent: () => Effect.succeed(0),
        resolveSource: () => Effect.succeed(0),
        listAccessReviewSignals: () => Effect.succeed([]),
        listFailedDeliveries: () => Effect.succeed([]),
        ...overrides,
    }
    return { repository, written, updates }
}

/** Run a state effect with its constructor-injected repository. */
function runState<A, E>(
    service: AttentionStateService['Service'],
    effect: (
        service: AttentionStateService['Service']
    ) => Effect.Effect<A, E, DatabasePort>
): Promise<A> {
    return Effect.runPromise(
        effect(service).pipe(Effect.provideService(DatabasePort, {} as never))
    )
}

describe('AttentionStateService is backed by attention_items', () => {
    it('maps the person rows into the watermark, snoozes and dismissals', async () => {
        const { repository } = makeRepository({
            listUserRows: () =>
                Effect.succeed([
                    row({
                        userId: 'user-1',
                        fingerprint: 'a',
                        seenAt: '2026-12-09T09:00:00.000Z',
                    }),
                    row({
                        userId: 'user-1',
                        fingerprint: 'b',
                        seenAt: '2026-12-09T10:00:00.000Z',
                        snoozedUntil: '2026-12-10T10:00:00.000Z',
                    }),
                    row({
                        userId: 'user-1',
                        fingerprint: 'c',
                        dismissedAt: '2026-12-09T11:00:00.000Z',
                    }),
                ]),
        })
        const service = new AttentionStateService.live(repository)

        await expect(
            runState(service, (self) => self.load('user-1'))
        ).resolves.toEqual({
            seenAt: '2026-12-09T10:00:00.000Z',
            snoozed: { b: '2026-12-10T10:00:00.000Z' },
            dismissed: ['c'],
        })
    })

    it('stamps every open shared row as seen and only moves that column', async () => {
        const { repository, written } = makeRepository({
            listShared: () =>
                Effect.succeed([row(), row({ fingerprint: 'x' })]),
        })
        const service = new AttentionStateService.live(repository)

        const seenAt = await runState(service, (self) =>
            self.markSeen('user-1')
        )

        expect(seenAt).toEqual(expect.any(String))
        expect(written).toHaveLength(1)
        expect(written[0]?.rows).toHaveLength(2)
        expect(written[0]?.rows[0]?.userId).toBe('user-1')
        expect(written[0]?.rows[0]?.seenAt).toBe(seenAt)
        expect(written[0]?.patch).toEqual({ seenAt })
    })

    it('snoozes the shared condition it found and ignores a stale fingerprint', async () => {
        const { repository, written } = makeRepository({
            findShared: (fingerprint) =>
                Effect.succeed(
                    fingerprint === 'live' ? row({ fingerprint: 'live' }) : null
                ),
        })
        const service = new AttentionStateService.live(repository)

        await runState(service, (self) =>
            self.snooze('user-1', 'stale', '2026-12-10T10:00:00.000Z')
        )
        expect(written).toEqual([])

        await runState(service, (self) =>
            self.snooze('user-1', 'live', '2026-12-10T10:00:00.000Z')
        )
        expect(written).toHaveLength(1)
        expect(written[0]?.rows[0]?.fingerprint).toBe('live')
        expect(written[0]?.patch).toEqual({
            snoozedUntil: '2026-12-10T10:00:00.000Z',
            snoozedByUserId: null,
            snoozeReason: null,
        })
    })

    it('copies the shared owner into a user write and delegates assign/snooze', async () => {
        const assigned: string[][] = []
        const snoozed: unknown[][] = []
        const { repository, written } = makeRepository({
            assignOwner: (userId, fingerprint, ownerUserId) =>
                Effect.sync(() => {
                    assigned.push([userId, fingerprint, ownerUserId ?? ''])
                    return 'shared' as const
                }),
            setSnooze: (userId, fingerprint, snooze) =>
                Effect.sync(() => {
                    snoozed.push([userId, fingerprint, snooze])
                    return 'personal' as const
                }),
            findShared: () =>
                Effect.succeed(
                    row({ fingerprint: 'live', ownerUserId: 'user-2' })
                ),
        })
        const service = new AttentionStateService.live(repository)

        await runState(service, (self) =>
            self.snooze('user-1', 'live', '2026-12-10T10:00:00.000Z')
        )
        const target = await runState(service, (self) =>
            self.assign('user-1', 'live', null)
        )
        const snoozeTarget = await runState(service, (self) =>
            self.snoozeWithReason('user-1', 'watch:own', {
                until: '2026-12-10T10:00:00.000Z',
                byUserId: 'user-1',
                reason: 'waiting on vendor',
            })
        )

        expect(written[0]?.rows[0]?.ownerUserId).toBe('user-2')
        expect(target).toBe('shared')
        expect(assigned).toEqual([['user-1', 'live', '']])
        expect(snoozeTarget).toBe('personal')
        expect(snoozed).toEqual([
            [
                'user-1',
                'watch:own',
                {
                    until: '2026-12-10T10:00:00.000Z',
                    byUserId: 'user-1',
                    reason: 'waiting on vendor',
                },
            ],
        ])
    })

    it('restores a fingerprint by clearing both quiet columns', async () => {
        const { repository, updates } = makeRepository()
        const service = new AttentionStateService.live(repository)

        await runState(service, (self) => self.restore('user-1', 'fp-1'))

        expect(updates).toEqual([
            {
                userId: 'user-1',
                fingerprint: 'fp-1',
                patch: {
                    snoozedUntil: null,
                    snoozedByUserId: null,
                    snoozeReason: null,
                    dismissedAt: null,
                },
            },
        ])
    })

    it('propagates a refused write instead of reporting success', async () => {
        const { repository } = makeRepository({
            listShared: () =>
                Effect.fail({
                    _tag: 'StorageFailure',
                    message: 'database is down',
                } as never),
        })
        const service = new AttentionStateService.live(repository)

        await expect(
            runState(service, (self) => self.markSeen('user-1'))
        ).rejects.toMatchObject({ _tag: 'StorageFailure' })
    })

    it('is a no-op that reports no row when the shared condition is gone', async () => {
        const { repository, written } = makeRepository()
        const service = new AttentionStateService.live(repository)

        await runState(service, (self) =>
            self.snooze('user-1', 'gone', '2026-12-10T10:00:00.000Z')
        )

        expect(written).toEqual([])
    })
})
