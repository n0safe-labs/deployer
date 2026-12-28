import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { AttentionItem } from '@deployer/bff-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { IncidentRepository } from '../../../inbox/repositories/incident.repository'
import { AttentionClientsPort } from '../../attention.clients.port'
import {
    AttentionItemRepository,
    type AttentionItemRepositoryShape,
} from '../../repositories/attention-item.repository'

import { AttentionInboxService } from './attention-inbox.service'
import { AttentionService } from '../attention/attention.service'

import type {
    AttentionRow,
    AttentionSharedWrite,
} from '../../attention-item.model'

const NOW = new Date('2026-12-13T12:00:00.000Z')

const deployment = (): AttentionItem => ({
    id: 'deployment:svc-1',
    fingerprint: 'deployment:svc-1:failed:run-1',
    kind: 'deployment',
    severity: 'blocking',
    title: 'api — last deployment failed',
    detail: 'production · image pull failed',
    href: '/releases?run=run-1',
    owner: { capability: 'deployment:create' },
    createdAt: '2026-12-13T09:00:00.000Z',
    seenAt: null,
    snoozedUntil: null,
})

/** The override row a quiet write would have copied from the deployment row. */
const userRow = (overrides: Partial<AttentionRow> = {}): AttentionRow => ({
    userId: 'user-1',
    conditionId: 'deployment:svc-1',
    fingerprint: 'deployment:svc-1:failed:run-1',
    kind: 'deployment',
    sourceType: 'deployment',
    sourceId: 'svc-1',
    projectId: null,
    serviceId: 'svc-1',
    severity: 'blocking',
    title: 'api — last deployment failed',
    detail: 'production · image pull failed',
    href: '/releases?run=run-1',
    ownerCapability: 'deployment:create',
    firstSeenAt: '2026-12-13T09:00:00.000Z',
    lastSeenAt: '2026-12-13T09:00:00.000Z',
    seenAt: null,
    snoozedUntil: null,
    dismissedAt: null,
    resolvedAt: null,
    ...overrides,
})

function makeRepository(input: {
    shared?: readonly AttentionRow[]
    userRows?: readonly AttentionRow[]
    reviews?: readonly {
        campaignId: string
        name: string
        dueAt: string | null
        pending: number
        total: number
    }[]
    deliveries?: readonly {
        id: string
        channelId: string
        channelName: string | null
        resourceKey: string | null
        error: string | null
        statusCode: number | null
        createdAt: string
    }[]
}) {
    const shared = new Map<string, AttentionRow>(
        (input.shared ?? []).map((row) => [row.fingerprint, row])
    )
    const userRows = [...(input.userRows ?? [])]

    const apply = (write: AttentionSharedWrite, reopen: boolean): void => {
        const existing = shared.get(write.fingerprint)
        shared.set(write.fingerprint, {
            ...write,
            userId: null,
            seenAt: null,
            snoozedUntil: null,
            dismissedAt: null,
            lastSeenAt:
                existing !== undefined &&
                Date.parse(existing.lastSeenAt) > Date.parse(write.lastSeenAt)
                    ? existing.lastSeenAt
                    : write.lastSeenAt,
        })
        if (!reopen && existing?.resolvedAt != null) {
            const current = shared.get(write.fingerprint)
            if (current !== undefined) {
                shared.set(write.fingerprint, {
                    ...current,
                    resolvedAt: existing.resolvedAt,
                })
            }
        }
    }

    const repository: AttentionItemRepositoryShape = {
        listShared: () =>
            Effect.succeed(
                [...shared.values()].filter((row) => row.resolvedAt === null)
            ),
        listUserRows: () => Effect.succeed(userRows),
        findShared: (fingerprint) =>
            Effect.succeed(shared.get(fingerprint) ?? null),
        upsertShared: (writes, options) =>
            Effect.sync(() => {
                for (const write of writes) apply(write, options.reopen)
                return writes.length
            }),
        upsertUserRows: () => Effect.void,
        updateUserState: () => Effect.void,
        resolveAbsent: (fingerprints) =>
            Effect.sync(() => {
                const keep = new Set(fingerprints)
                let resolved = 0
                for (const [fingerprint, row] of shared) {
                    if (row.resolvedAt !== null || keep.has(fingerprint))
                        continue
                    shared.set(fingerprint, {
                        ...row,
                        resolvedAt: NOW.toISOString(),
                    })
                    resolved += 1
                }
                return resolved
            }),
        resolveSource: () => Effect.succeed(0),
        listAccessReviewSignals: () =>
            Effect.succeed([...(input.reviews ?? [])]),
        listFailedDeliveries: () =>
            Effect.succeed([...(input.deliveries ?? [])]),
    }
    return { repository, shared, userRows }
}

const incidentRepository = () =>
    ({
        listRows: () =>
            Effect.succeed({
                rows: [
                    {
                        id: 'incident-row-1',
                        channelId: 'channel-1',
                        resourceKey: 'service:svc-1',
                        eventType: 'service.down',
                        state: 'open',
                        createdAt: '2026-12-13T08:00:00.000Z',
                        updatedAt: '2026-12-13T08:00:00.000Z',
                        notifyCount: 1,
                    },
                ],
                truncated: false,
            }),
    }) as unknown as IncidentRepository['Service']

const attentionService = (items: readonly AttentionItem[]) =>
    ({
        conditions: () =>
            Effect.succeed({
                items: [...items],
                sections: [{ name: 'deployments', ok: true }],
            }),
        list: () => Effect.never,
        markSeen: () => Effect.never,
        snooze: () => Effect.never,
        dismiss: () => Effect.never,
        restore: () => Effect.never,
    }) as unknown as AttentionService['Service']

function run<A, E>(
    effect: Effect.Effect<A, E, unknown>,
    input: {
        items?: readonly AttentionItem[]
        repository: AttentionItemRepositoryShape
    }
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(
                AttentionService,
                attentionService(input.items ?? [deployment()])
            ),
            Effect.provideService(AttentionClientsPort, {} as never),
            Effect.provideService(IncidentRepository, incidentRepository()),
            Effect.provideService(AttentionItemRepository, input.repository),
            Effect.provideService(ServiceClients, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never),
            Effect.provideService(ServiceClients, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never)
        ) as Effect.Effect<A>
    )
}

describe('AttentionInboxService', () => {
    it('merges the derived families with incidents, access reviews and failed deliveries', async () => {
        const { repository } = makeRepository({
            reviews: [
                {
                    campaignId: 'campaign-1',
                    name: 'Q4 owners',
                    dueAt: '2026-12-13T09:00:00.000Z',
                    pending: 3,
                    total: 5,
                },
            ],
            deliveries: [
                {
                    id: 'delivery-1',
                    channelId: 'channel-1',
                    channelName: 'Ops Slack',
                    resourceKey: 'service:svc-1',
                    error: 'timeout',
                    statusCode: null,
                    createdAt: '2026-12-13T10:00:00.000Z',
                },
            ],
        })
        const service = new AttentionInboxService.live()

        const page = await run(service.list('user-1', { state: 'open' }), {
            repository,
        })

        expect(page.meta.total).toBe(4)
        expect(page.items.map((item) => item.kind).sort()).toEqual([
            'access_review',
            'delivery_failure',
            'deployment',
            'incident',
        ])
        expect(page.notChecked).toEqual([])
        const incident = page.items.find((item) => item.kind === 'incident')
        expect(incident?.to).toContain('/inbox/incidents/')
        expect(incident?.source).toBe('incidents')
    })

    it('hides an actively snoozed row from open and shows it under snoozed', async () => {
        const { repository } = makeRepository({
            userRows: [userRow({ snoozedUntil: '2099-01-01T00:00:00.000Z' })],
        })
        const service = new AttentionInboxService.live()

        const open = await run(service.list('user-1', { state: 'open' }), {
            repository,
        })
        expect(open.items.map((item) => item.fingerprint)).not.toContain(
            'deployment:svc-1:failed:run-1'
        )

        const quiet = await run(service.list('user-1', { state: 'snoozed' }), {
            repository,
        })
        expect(quiet.items.map((item) => item.fingerprint)).toContain(
            'deployment:svc-1:failed:run-1'
        )
    })

    it('counts unseen work in the bell and keeps a seen row out of it', async () => {
        const { repository } = makeRepository({
            userRows: [
                userRow({
                    seenAt: '2026-12-13T09:30:00.000Z',
                    lastSeenAt: '2026-12-13T09:30:00.000Z',
                }),
            ],
        })
        const service = new AttentionInboxService.live()

        const bell = await run(service.bell('user-1'), { repository })

        // The deployment row is seen; the incident is not.
        expect(bell.blocking).toBe(2)
        expect(bell.byKind.deployment).toBe(1)
        expect(bell.unseen).toBe(bell.byKind.incident ?? 0)
        expect(bell.unseen).toBe(1)
        expect(bell.generatedAt).toEqual(expect.any(String))
    })
})
