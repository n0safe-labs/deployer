import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'
import { ScreenReadService } from '@/shared/screen-read/services/screen-read.service'

import { AttentionClientsPort } from '../../attention.clients.port'
import { AttentionStateService } from '../attention-state/attention-state.service'

import { AttentionService } from './attention.service'

import type { AttentionRow } from '../../attention-item.model'
import type { AttentionItemRepositoryShape } from '../../repositories/attention-item.repository'

const row = (severity: 'blocking' | 'action'): AttentionRow => ({
    userId: null,
    conditionId: 'incident:service:svc-1',
    fingerprint: 'incident:service:svc-1@1',
    kind: 'incident',
    sourceType: 'incident',
    sourceId: 'service:svc-1',
    projectId: null,
    serviceId: 'svc-1',
    severity,
    title: 'Service down — svc-1',
    detail: '1 notification channel',
    href: '/inbox/incidents/service%3Asvc-1%401',
    ownerCapability: 'audit:read',
    firstSeenAt: '2026-12-13T08:00:00.000Z',
    lastSeenAt: '2026-12-13T08:00:00.000Z',
    seenAt: null,
    snoozedUntil: null,
    ownerUserId: null,
    snoozedByUserId: null,
    snoozeReason: null,
    dismissedAt: null,
    resolvedAt: null,
})

/** A client whose every procedure (and nested `.crud`) fails. */
const failingClient: unknown = new Proxy(
    function failingSource(): Effect.Effect<never, Error> {
        return Effect.fail(new Error('source is down'))
    },
    { get: () => failingClient }
)
const failingClients = {
    effectFor: () => failingClient,
} as unknown as AttentionClientsPort['Service']

function run(
    service: AttentionService['Service'],
    state: AttentionStateService['Service']
) {
    return service
        .snooze(
            'user-1',
            'incident:service:svc-1@1',
            '2099-01-01T00:00:00.000Z'
        )
        .pipe(
            Effect.provideService(AttentionClientsPort, failingClients),
            Effect.provideService(AttentionStateService, state),
            Effect.provideService(DatabasePort, {} as never)
        )
}

describe('AttentionService blocking refusal', () => {
    it('refuses to quiet a blocking v2 row that only the store knows', async () => {
        const snooze = vi.fn(() => Effect.void)
        const state = { snooze } as unknown as AttentionStateService['Service']
        const repository = {
            findShared: () => Effect.succeed(row('blocking')),
        } as unknown as AttentionItemRepositoryShape
        const service = new AttentionService.live(new Map(), repository)

        await expect(
            Effect.runPromise(run(service, state))
        ).rejects.toMatchObject({ _tag: 'AttentionRowBlockingError' })
        expect(snooze).not.toHaveBeenCalled()
    })

    it('rejects a past snoozeWithReason on the server clock without writing', async () => {
        const snoozeWithReason = vi.fn(() => Effect.succeed('shared' as const))
        const state = {
            snoozeWithReason,
        } as unknown as AttentionStateService['Service']
        const repository = {
            findShared: () => Effect.succeed(row('action')),
            findOwnRow: () => Effect.succeed(null),
        } as unknown as AttentionItemRepositoryShape
        const service = new AttentionService.live(new Map(), repository)

        const attempt = service
            .snoozeWithReason(
                'user-1',
                'incident:service:svc-1@1',
                '2020-01-01T00:00:00.000Z',
                'waiting on vendor'
            )
            .pipe(
                Effect.provideService(AttentionClientsPort, failingClients),
                Effect.provideService(AttentionStateService, state),
                Effect.provideService(ScreenReadService, {} as never),
                Effect.provideService(IdentityReadsPort, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            )

        await expect(Effect.runPromise(attempt)).rejects.toMatchObject({
            _tag: 'AttentionSnoozeInvalidError',
        })
        expect(snoozeWithReason).not.toHaveBeenCalled()
    })

    it('clamps snoozeWithReason to a day and records who/why', async () => {
        const before = Date.now()
        const snoozeWithReason = vi.fn(() => Effect.succeed('shared' as const))
        const state = {
            snoozeWithReason,
        } as unknown as AttentionStateService['Service']
        const repository = {
            findShared: () => Effect.succeed(row('action')),
            findOwnRow: () => Effect.succeed(null),
        } as unknown as AttentionItemRepositoryShape
        const service = new AttentionService.live(new Map(), repository)
        const attempt = service
            .snoozeWithReason(
                'user-1',
                'incident:service:svc-1@1',
                '2099-01-01T00:00:00.000Z',
                'waiting on vendor'
            )
            .pipe(
                Effect.provideService(AttentionClientsPort, failingClients),
                Effect.provideService(AttentionStateService, state),
                Effect.provideService(ScreenReadService, {} as never),
                Effect.provideService(IdentityReadsPort, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            )

        const result = await Effect.runPromise(attempt)
        expect(result.ok).toBe(true)
        const untilMs = Date.parse(result.until)
        expect(untilMs).toBeGreaterThanOrEqual(before)
        expect(untilMs).toBeLessThanOrEqual(before + 24 * 60 * 60 * 1000 + 5000)
        expect(snoozeWithReason).toHaveBeenCalledWith(
            'user-1',
            'incident:service:svc-1@1',
            {
                until: result.until,
                byUserId: 'user-1',
                reason: 'waiting on vendor',
            }
        )
    })

    it('refuses snoozeWithReason for a blocking row and for a missing row', async () => {
        const state = {
            snoozeWithReason: () => Effect.succeed('missing' as const),
        } as unknown as AttentionStateService['Service']
        const runIt = (
            service: AttentionService['Service'],
            fp: string
        ): Promise<unknown> =>
            Effect.runPromise(
                service
                    .snoozeWithReason(
                        'user-1',
                        fp,
                        '2099-01-01T00:00:00.000Z',
                        'waiting on vendor'
                    )
                    .pipe(
                        Effect.provideService(
                            AttentionClientsPort,
                            failingClients
                        ),
                        Effect.provideService(AttentionStateService, state),
                        Effect.provideService(ScreenReadService, {} as never),
                        Effect.provideService(IdentityReadsPort, {} as never),
                        Effect.provideService(DatabasePort, {} as never)
                    )
            )
        const blockingRepo = {
            findShared: () => Effect.succeed(row('blocking')),
            findOwnRow: () => Effect.succeed(null),
        } as unknown as AttentionItemRepositoryShape
        await expect(
            runIt(
                new AttentionService.live(new Map(), blockingRepo),
                'incident:service:svc-1@1'
            )
        ).rejects.toMatchObject({ _tag: 'AttentionRowBlockingError' })

        const missingRepo = {
            findShared: () => Effect.succeed(null),
            findOwnRow: () => Effect.succeed(null),
        } as unknown as AttentionItemRepositoryShape
        await expect(
            runIt(new AttentionService.live(new Map(), missingRepo), 'nope')
        ).rejects.toMatchObject({ _tag: 'AttentionRowNotFoundError' })
    })

    it('assign verifies the assignee by id and never invents a name', async () => {
        const assign = vi.fn(() => Effect.succeed('shared' as const))
        const state = { assign } as unknown as AttentionStateService['Service']
        const reads = (users: readonly { id: string; name: string }[]) =>
            ({
                listUsers: () => Effect.succeed({ data: [...users] }),
            }) as unknown as ScreenReadService['Service']
        const attempt = (
            screen: unknown,
            owner: string | null
        ): Promise<{ ownerName: string | null }> =>
            Effect.runPromise(
                new AttentionService.live(
                    new Map(),
                    {} as AttentionItemRepositoryShape
                )
                    .assign('user-1', 'incident:service:svc-1@1', owner)
                    .pipe(
                        Effect.provideService(AttentionStateService, state),
                        Effect.provideService(
                            ScreenReadService,
                            screen as never
                        ),
                        Effect.provideService(IdentityReadsPort, {} as never),
                        Effect.provideService(DatabasePort, {} as never)
                    )
            )

        await expect(
            attempt(reads([{ id: 'user-2', name: 'Bee' }]), 'user-2')
        ).resolves.toEqual({
            fingerprint: 'incident:service:svc-1@1',
            ownerUserId: 'user-2',
            ownerName: 'Bee',
        })
        await expect(attempt(reads([]), 'user-2')).rejects.toMatchObject({
            _tag: 'AttentionAssigneeInvalidError',
        })
        // Unassign needs no verification.
        await expect(attempt({}, null)).resolves.toMatchObject({
            ownerUserId: null,
            ownerName: null,
        })
        expect(assign).toHaveBeenCalledTimes(2)
    })

    it('assign refuses a missing (or someone else personal) row', async () => {
        const state = {
            assign: () => Effect.succeed('missing' as const),
        } as unknown as AttentionStateService['Service']
        const reads = {
            listUsers: () =>
                Effect.succeed({ data: [{ id: 'user-2', name: 'Bee' }] }),
        } as unknown as ScreenReadService['Service']
        const service = new AttentionService.live(
            new Map(),
            {} as AttentionItemRepositoryShape
        )
        await expect(
            Effect.runPromise(
                service
                    .assign('user-1', 'nope', 'user-2')
                    .pipe(
                        Effect.provideService(AttentionStateService, state),
                        Effect.provideService(ScreenReadService, reads),
                        Effect.provideService(IdentityReadsPort, {} as never),
                        Effect.provideService(DatabasePort, {} as never)
                    )
            )
        ).rejects.toMatchObject({ _tag: 'AttentionRowNotFoundError' })
    })

    it('allows an action row the store reports', async () => {
        const snooze = vi.fn(() => Effect.void)
        const state = { snooze } as unknown as AttentionStateService['Service']
        const repository = {
            findShared: () => Effect.succeed(row('action')),
        } as unknown as AttentionItemRepositoryShape
        const service = new AttentionService.live(new Map(), repository)

        await expect(
            Effect.runPromise(run(service, state))
        ).resolves.toBeUndefined()
        expect(snooze).toHaveBeenCalledWith(
            'user-1',
            'incident:service:svc-1@1',
            expect.any(String)
        )
    })
})
