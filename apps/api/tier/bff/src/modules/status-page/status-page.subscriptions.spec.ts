import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { AttentionClientsPort } from '../attention/attention.clients.port'
import { IncidentRepository } from '../inbox/repositories/incident.repository'
import { IncidentService } from '../inbox/services/incident/incident.service'

import { StatusPageWebhookDelivery } from './services/status-page-webhook.service'
import { StatusPageService } from './services/status-page.service'
import {
    StatusPageChecksPort,
    StatusPageClientsPort,
    StatusPageEmailPort,
    StatusPageProjectPort,
    StatusPageStorePort,
    type StatusPageIncidentRecord,
    type StatusPageStoreReads,
    type StatusPageSubscriberRecord,
} from './status-page.port'
import {
    generateSubscriptionToken,
    hashSubscriptionToken,
    tokenMatchesHash,
} from './status-page.tokens'

const ROOT = '11111111-1111-4111-8111-111111111111'
const PAGE_ID = '22222222-2222-4222-8222-222222222222'
const SLUG = 'acme'

type SentMail = { to: string; subject: string; text: string }

function memoryStore(seedSubscribers: StatusPageSubscriberRecord[] = []) {
    const page = {
        id: PAGE_ID,
        organizationId: 'org-1',
        rootGroupId: ROOT,
        slug: SLUG,
        title: 'Acme status',
        message: '',
        description: '',
        isEnabled: true,
        updatedAt: new Date('2026-12-08T11:00:00.000Z'),
    }
    const subscribers: StatusPageSubscriberRecord[] = [...seedSubscribers]
    const incidents: StatusPageIncidentRecord[] = []
    const deliveries: unknown[] = []
    let seq = 0
    const nextId = (): string => {
        seq += 1
        return `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`
    }

    const store: StatusPageStoreReads = {
        findPublishedBySlug: (slug) =>
            Effect.succeed(slug === SLUG ? { page, components: [] } : null),
        findByRootGroupId: (rootGroupId) =>
            Effect.succeed(rootGroupId === ROOT ? page : null),
        ensurePageForRoot: () => Effect.succeed(page),
        listOpenIncidents: () =>
            Effect.succeed(
                incidents.filter((incident) => incident.status !== 'resolved')
            ),
        listIncidents: () =>
            Effect.succeed(
                incidents.map((incident) => ({ ...incident, updates: [] }))
            ),
        createIncident: (input) =>
            Effect.succeed({
                id: nextId(),
                statusPageId: input.statusPageId,
                incidentKey: input.incidentKey,
                title: input.title,
                status: input.status,
                severity: input.severity,
                openedAt: new Date(),
            }),
        findIncidentById: (id) =>
            Effect.succeed(incidents.find((row) => row.id === id) ?? null),
        findIncidentByKey: (_pageId, key) =>
            Effect.succeed(
                incidents.find((row) => row.incidentKey === key) ?? null
            ),
        addIncidentUpdate: (input) =>
            Effect.succeed({
                id: nextId(),
                statusPageId: input.statusPageId,
                incidentId: input.incidentId,
                incidentKey: input.incidentKey,
                kind: input.kind,
                body: input.body,
                authorUserId: input.authorUserId,
                createdAt: new Date(),
            }),
        listIncidentUpdates: () => Effect.succeed([]),
        createSubscriber: (input) =>
            Effect.sync(() => {
                const row: StatusPageSubscriberRecord = {
                    id: nextId(),
                    statusPageId: input.statusPageId,
                    channel: input.channel,
                    address: input.address,
                    status: 'pending',
                    confirmTokenHash: input.confirmTokenHash,
                    unsubscribeTokenHash: input.unsubscribeTokenHash,
                    confirmExpiresAt: input.confirmExpiresAt,
                    confirmedAt: null,
                    unsubscribedAt: null,
                    createdAt: new Date(),
                    updatedAt: new Date(),
                }
                subscribers.push(row)
                return row
            }),
        findSubscriberByConfirmHash: (hash) =>
            Effect.succeed(
                subscribers.find((row) => row.confirmTokenHash === hash) ?? null
            ),
        findSubscriberByUnsubscribeHash: (hash) =>
            Effect.succeed(
                subscribers.find((row) => row.unsubscribeTokenHash === hash) ??
                    null
            ),
        setSubscriberStatus: (id, patch) =>
            Effect.sync(() => {
                const row = subscribers.find((candidate) => candidate.id === id)
                if (row === undefined) throw new Error('missing subscriber')
                const updated: StatusPageSubscriberRecord = {
                    ...row,
                    status: patch.status,
                    confirmedAt: patch.confirmedAt ?? row.confirmedAt,
                    unsubscribedAt: patch.unsubscribedAt ?? row.unsubscribedAt,
                }
                subscribers[
                    subscribers.findIndex((candidate) => candidate.id === id)
                ] = updated
                return updated
            }),
        listConfirmedSubscribers: () =>
            Effect.succeed(
                subscribers.filter((row) => row.status === 'confirmed')
            ),
        recordDelivery: (input) =>
            Effect.sync(() => {
                deliveries.push(input)
                return {
                    id: nextId(),
                    subscriberId: input.subscriberId,
                    incidentUpdateId: input.incidentUpdateId,
                    attempt: input.attempt,
                    responseStatus: input.responseStatus,
                    error: input.error,
                    deliveredAt: input.deliveredAt,
                }
            }),
        countDeliveries: (subscriberId, incidentUpdateId) =>
            Effect.succeed(
                deliveries.filter(
                    (row) =>
                        (row as { subscriberId: string }).subscriberId ===
                            subscriberId &&
                        (row as { incidentUpdateId: string | null })
                            .incidentUpdateId === incidentUpdateId
                ).length
            ),
    }
    return { store, page, subscribers, incidents, deliveries }
}

function treePort(rootIds: readonly string[]) {
    return {
        effect: {
            group: {
                tree: () =>
                    Effect.succeed({
                        groups: rootIds.map((id) => ({
                            id,
                            parentId: null,
                            name: 'Root',
                            reserved: false,
                        })),
                        services: [],
                        settings: [],
                    }),
            },
        },
    } as never
}

function projectPort() {
    return {
        read: () => Effect.succeed(null),
        slugTaken: () => Effect.succeed(false),
    }
}

const run = <A>(effect: Effect.Effect<A, unknown>) =>
    Effect.runPromise(effect as Effect.Effect<A>)

describe('subscription tokens', () => {
    it('stores only the SHA-256 hash and compares it in constant time', () => {
        const token = generateSubscriptionToken()
        const hash = hashSubscriptionToken(token)
        expect(hash).not.toBe(token)
        expect(hash).toMatch(/^[0-9a-f]{64}$/)
        expect(tokenMatchesHash(token, hash)).toBe(true)
        expect(tokenMatchesHash(`${token}x`, hash)).toBe(false)
        expect(tokenMatchesHash(token, 'short')).toBe(false)
    })
})

describe('subscribe → confirm → unsubscribe', () => {
    it('hashes both tokens, emails the links once, and spends each exactly once', async () => {
        const { store, subscribers } = memoryStore()
        const sent: SentMail[] = []
        const service = new StatusPageService.live()
        const program = service
            .subscribe(SLUG, { channel: 'email', address: 'ops@example.com' })
            .pipe(
                Effect.provideService(StatusPageStorePort, store),
                Effect.provideService(StatusPageProjectPort, projectPort()),
                Effect.provideService(StatusPageEmailPort, {
                    send: (mail: SentMail) =>
                        Effect.sync(() => {
                            sent.push(mail)
                        }),
                }),
                Effect.provideService(DatabasePort, { db: {} as never })
            )
        const answer = await run(program)
        expect(answer).toEqual({ subscribed: true, status: 'pending' })
        expect(subscribers).toHaveLength(1)
        expect(subscribers[0]?.status).toBe('pending')

        const confirmToken = /confirm\?token=([A-Za-z0-9_-]+)/.exec(
            sent[0]?.text ?? ''
        )?.[1]
        const unsubscribeToken = /unsubscribe\?token=([A-Za-z0-9_-]+)/.exec(
            sent[0]?.text ?? ''
        )?.[1]
        expect(confirmToken).toBeTruthy()
        expect(unsubscribeToken).toBeTruthy()
        // Only hashes reached the store.
        expect(subscribers[0]?.confirmTokenHash).not.toBe(confirmToken)
        expect(subscribers[0]?.confirmTokenHash).toBe(
            hashSubscriptionToken(confirmToken ?? '')
        )

        const withPorts = <A>(
            effect: Effect.Effect<
                A,
                unknown,
                StatusPageStorePort | DatabasePort
            >
        ) =>
            run(
                effect.pipe(
                    Effect.provideService(StatusPageStorePort, store),
                    Effect.provideService(DatabasePort, { db: {} as never })
                )
            )

        await withPorts(service.confirmSubscription(confirmToken ?? ''))
        expect(subscribers[0]?.status).toBe('confirmed')

        // A spent token refuses, and so does a wrong one — same typed error.
        await expect(
            withPorts(service.confirmSubscription(confirmToken ?? ''))
        ).rejects.toBeTruthy()
        await expect(
            withPorts(service.confirmSubscription('a-wrong-token-value'))
        ).rejects.toBeTruthy()

        await withPorts(service.unsubscribe(unsubscribeToken ?? ''))
        expect(subscribers[0]?.status).toBe('unsubscribed')
    })

    it('refuses an expired confirmation link', async () => {
        const token = generateSubscriptionToken()
        const expired: StatusPageSubscriberRecord = {
            id: '33333333-3333-4333-8333-333333333333',
            statusPageId: PAGE_ID,
            channel: 'email',
            address: 'old@example.com',
            status: 'pending',
            confirmTokenHash: hashSubscriptionToken(token),
            unsubscribeTokenHash: hashSubscriptionToken(
                generateSubscriptionToken()
            ),
            confirmExpiresAt: new Date(Date.now() - 1000),
            confirmedAt: null,
            unsubscribedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
        }
        const { store } = memoryStore([expired])
        const service = new StatusPageService.live()
        await expect(
            run(
                service
                    .confirmSubscription(token)
                    .pipe(
                        Effect.provideService(StatusPageStorePort, store),
                        Effect.provideService(DatabasePort, { db: {} as never })
                    ) as Effect.Effect<unknown, unknown>
            )
        ).rejects.toBeTruthy()
    })

    it('refuses a malformed webhook address at subscribe time', async () => {
        const { store } = memoryStore()
        const service = new StatusPageService.live()
        await expect(
            run(
                service
                    .subscribe(SLUG, {
                        channel: 'webhook',
                        address: 'http://hooks.example.com/x',
                    })
                    .pipe(
                        Effect.provideService(StatusPageStorePort, store),
                        Effect.provideService(
                            StatusPageProjectPort,
                            projectPort()
                        ),
                        Effect.provideService(DatabasePort, {
                            db: {} as never,
                        })
                    ) as Effect.Effect<unknown, unknown>
            )
        ).rejects.toBeTruthy()
    })
})

describe('incident writes verify the root in the caller tree', () => {
    it('refuses a root the caller cannot read (validate oracle closed)', async () => {
        const service = new StatusPageService.live()
        const { store } = memoryStore()
        await expect(
            run(
                service
                    .validate({ rootId: ROOT, slug: 'taken', enabled: true })
                    .pipe(
                        Effect.provideService(
                            ProjectReadsPort,
                            treePort(['99999999-9999-4999-8999-999999999999'])
                        ),
                        Effect.provideService(
                            StatusPageProjectPort,
                            projectPort()
                        ),
                        Effect.provideService(StatusPageStorePort, store),
                        Effect.provideService(DatabasePort, {
                            db: {} as never,
                        })
                    ) as Effect.Effect<unknown, unknown>
            )
        ).rejects.toBeTruthy()

        const ok = await run(
            service
                .validate({ rootId: ROOT, slug: 'mine', enabled: true })
                .pipe(
                    Effect.provideService(ProjectReadsPort, treePort([ROOT])),
                    Effect.provideService(StatusPageProjectPort, projectPort()),
                    Effect.provideService(StatusPageStorePort, {
                        ...store,
                        findPublishedBySlug: () => Effect.succeed(null),
                    }),
                    Effect.provideService(DatabasePort, { db: {} as never })
                ) as Effect.Effect<{ ok: true }, unknown>
        )
        expect(ok).toEqual({ ok: true })
    })

    it('creates an incident only on a root in the tree, then notifies subscribers', async () => {
        const confirmed: StatusPageSubscriberRecord = {
            id: '44444444-4444-4444-8444-444444444444',
            statusPageId: PAGE_ID,
            channel: 'email',
            address: 'ops@example.com',
            status: 'confirmed',
            confirmTokenHash: 'x',
            unsubscribeTokenHash: 'y',
            confirmExpiresAt: new Date(Date.now() + 1000),
            confirmedAt: new Date(),
            unsubscribedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
        }
        const { store, incidents, deliveries } = memoryStore([confirmed])
        incidents.push({
            id: '55555555-5555-4555-8555-555555555555',
            statusPageId: PAGE_ID,
            incidentKey: 'manual:seed',
            title: 'Seeded outage',
            status: 'investigating',
            severity: 'action',
            openedAt: new Date(),
        })
        const sent: SentMail[] = []
        const service = new StatusPageService.live()
        const created = await run(
            service
                .createIncident(
                    {
                        rootId: ROOT,
                        title: 'API degraded',
                        severity: 'blocking',
                        status: 'investigating',
                    },
                    'user-1'
                )
                .pipe(
                    Effect.provideService(ProjectReadsPort, treePort([ROOT])),
                    Effect.provideService(StatusPageStorePort, store),
                    Effect.provideService(DatabasePort, { db: {} as never })
                ) as Effect.Effect<{ id: string }, unknown>
        )
        expect(created.id).toBeTruthy()

        const update = await run(
            service
                .createIncidentUpdate(
                    {
                        rootId: ROOT,
                        incidentKey: 'manual:seed',
                        kind: 'identified',
                        body: 'Found the bad deploy.',
                    },
                    'user-1'
                )
                .pipe(
                    Effect.provideService(ProjectReadsPort, treePort([ROOT])),
                    Effect.provideService(StatusPageStorePort, store),
                    Effect.provideService(StatusPageEmailPort, {
                        send: (mail: SentMail) =>
                            Effect.sync(() => {
                                sent.push(mail)
                            }),
                    }),
                    Effect.provideService(DatabasePort, { db: {} as never })
                ) as Effect.Effect<{ body: string }, unknown>
        )
        expect(update.body).toBe('Found the bad deploy.')
        expect(sent).toHaveLength(1)
        expect(deliveries).toHaveLength(1)
        expect((deliveries[0] as { attempt: number }).attempt).toBe(1)
    })
})

describe('preview bounds components to the root subtree', () => {
    it('excludes a sibling root’s service', async () => {
        const siblingRoot = '66666666-6666-4666-8666-666666666666'
        const childGroup = '77777777-7777-4777-8777-777777777777'
        const tree = {
            effect: {
                group: {
                    tree: () =>
                        Effect.succeed({
                            groups: [
                                {
                                    id: ROOT,
                                    parentId: null,
                                    name: 'Mine',
                                    reserved: false,
                                },
                                {
                                    id: childGroup,
                                    parentId: ROOT,
                                    name: 'Child',
                                    reserved: false,
                                },
                                {
                                    id: siblingRoot,
                                    parentId: null,
                                    name: 'Sibling',
                                    reserved: false,
                                },
                            ],
                            services: [
                                {
                                    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                                    groupId: childGroup,
                                    name: 'Mine web',
                                },
                                {
                                    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                                    groupId: siblingRoot,
                                    name: 'Sibling web',
                                },
                            ],
                            settings: [],
                        }),
                },
            },
        }
        const service = new StatusPageService.live()
        const view = await run(
            service.preview({}).pipe(
                Effect.provideService(ProjectReadsPort, tree as never),
                Effect.provideService(StatusPageChecksPort, {
                    publicView: () => Effect.die(new Error('unused')),
                    list: () =>
                        Effect.succeed({
                            services: [],
                            generatedAt: '2026-12-08T12:00:00.000Z',
                        }),
                    refresh: () => Effect.die(new Error('unused')),
                    setEnabled: () => Effect.die(new Error('unused')),
                }),
                Effect.provideService(StatusPageClientsPort, {} as never),
                Effect.provideService(IncidentService, {
                    list: () =>
                        Effect.succeed({
                            items: [],
                            meta: {
                                total: 0,
                                limit: 100,
                                offset: 0,
                                hasMore: false,
                            },
                            notChecked: [],
                            generatedAt: '2026-12-08T12:00:00.000Z',
                        }),
                } as never),
                Effect.provideService(IncidentRepository, {} as never),
                Effect.provideService(AttentionClientsPort, {} as never),
                Effect.provideService(DatabasePort, { db: {} as never })
            ) as Effect.Effect<
                { view: { services: { name: string }[] } },
                unknown
            >
        )
        expect(view.view.services.map((row) => row.name)).toEqual(['Mine web'])
    })
})

describe('guarded webhook delivery', () => {
    const publicResolver = () =>
        Promise.resolve([{ address: '93.184.216.34', family: 4 }])
    const fetchOk = vi.fn(() =>
        Promise.resolve({
            status: 200,
            text: () => Promise.resolve('ok'),
        })
    )

    it('refuses a hostname that resolves to a private address, before fetching', async () => {
        const fetchImpl = vi.fn(fetchOk)
        const delivery = new StatusPageWebhookDelivery.live({
            fetchImpl: fetchImpl,
            resolveImpl: () =>
                Promise.resolve([{ address: '10.0.0.5', family: 4 }]),
        })
        const outcome = await run(
            delivery.deliver({
                url: 'https://hooks.example.com/x',
                body: '{}',
            })
        )
        expect(outcome.delivered).toBe(false)
        expect(fetchImpl).not.toHaveBeenCalled()
    })

    it('refuses http, credentials, localhost and the metadata literal', async () => {
        const delivery = new StatusPageWebhookDelivery.live({
            fetchImpl: fetchOk,
            resolveImpl: publicResolver,
        })
        for (const url of [
            'http://hooks.example.com/x',
            'https://user:pass@hooks.example.com/x',
            'https://localhost/x',
            'https://app.local/x',
            'https://169.254.169.254/latest/meta-data/',
            'https://127.0.0.1/x',
        ]) {
            const outcome = await run(delivery.deliver({ url, body: '{}' }))
            expect(outcome.delivered, url).toBe(false)
        }
    })

    it('refuses a redirect instead of following it to an internal target', async () => {
        const fetchImpl = vi.fn(() =>
            Promise.resolve({
                status: 302,
                text: () => Promise.resolve(''),
            })
        )
        const delivery = new StatusPageWebhookDelivery.live({
            fetchImpl: fetchImpl,
            resolveImpl: publicResolver,
        })
        const outcome = await run(
            delivery.deliver({
                url: 'https://hooks.example.com/x',
                body: '{}',
            })
        )
        expect(outcome).toMatchObject({
            delivered: false,
            responseStatus: 302,
        })
        expect(fetchImpl).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ redirect: 'manual' })
        )
    })

    it('signs timestamp.body with HMAC when a secret is configured', async () => {
        const seen: { headers?: Record<string, string> } = {}
        const fetchImpl = vi.fn(
            (_url: string, init: { headers: Record<string, string> }) => {
                seen.headers = init.headers
                return Promise.resolve({
                    status: 204,
                    text: () => Promise.resolve(''),
                })
            }
        )
        const delivery = new StatusPageWebhookDelivery.live({
            fetchImpl: fetchImpl,
            resolveImpl: publicResolver,
        })
        const outcome = await run(
            delivery.deliver({
                url: 'https://hooks.example.com/x',
                body: '{"a":1}',
                signingSecret: 'shh',
            })
        )
        expect(outcome.delivered).toBe(true)
        expect(seen.headers?.['x-status-page-signature']).toMatch(
            /^sha256=[0-9a-f]{64}$/
        )
        expect(seen.headers?.['x-status-page-timestamp']).toBeTruthy()
    })
})
