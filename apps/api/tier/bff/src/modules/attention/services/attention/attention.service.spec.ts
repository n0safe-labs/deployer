import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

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
