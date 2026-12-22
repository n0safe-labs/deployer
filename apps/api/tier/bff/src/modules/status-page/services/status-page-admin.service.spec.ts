import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    StatusPageAdminDeliveryUnavailableError,
    StatusPageAdminInvalidInputError,
    StatusPageAdminInvalidStateError,
    StatusPageAdminSubscriberNotFoundError,
    StatusPageAdminSubscriberSuppressedError,
} from '../status-page-admin.errors'
import {
    StatusPageAdminStorePort,
    type StatusPageAdminDeliveryRecord,
    type StatusPageAdminEventRecord,
    type StatusPageAdminPageRecord,
    type StatusPageAdminStoreReads,
    type StatusPageAdminSubscriberListInput,
    type StatusPageAdminSubscriberPatch,
    type StatusPageAdminSubscriberRecord,
    type StatusPageAdminSuppressionRecord,
} from '../status-page-admin.port'
import {
    maskSubscriberAddress,
    sanitizeAdminErrorReason,
    subscriberAddressHash,
} from '../status-page-admin.rules'
import {
    StatusPageRootNotFoundError,
    StatusPageSubscriptionTokenError,
} from '../status-page.errors'
import {
    StatusPageEmailPort,
    StatusPageProjectPort,
    StatusPageStorePort,
    type StatusPageIncidentRecord,
    type StatusPageStoreReads,
    type StatusPageSubscriberRecord,
} from '../status-page.port'
import {
    generateSubscriptionToken,
    hashSubscriptionToken,
} from '../status-page.tokens'

import { StatusPageAdminService } from './status-page-admin.service'
import { StatusPageService } from './status-page.service'

const ROOT = '11111111-1111-4111-8111-111111111111'
const OTHER_ROOT = '99999999-9999-4999-8999-999999999999'
const PAGE_ID = '22222222-2222-4222-8222-222222222222'
const OTHER_PAGE_ID = '88888888-8888-4888-8888-888888888888'
const SLUG = 'acme'
const OTHER_SLUG = 'other'
const ORG = 'org-a'
const ACTOR = { userId: 'user-1', label: 'Ada Admin' }

type SavedMail = {
    readonly to: string
    readonly subject: string
    readonly text: string
}

function page(
    overrides: Partial<StatusPageAdminPageRecord> = {}
): StatusPageAdminPageRecord {
    return {
        id: PAGE_ID,
        organizationId: ORG,
        rootGroupId: ROOT,
        slug: SLUG,
        title: 'Acme status',
        ...overrides,
    }
}

function fullPage(record: StatusPageAdminPageRecord) {
    return {
        ...record,
        message: '',
        description: '',
        isEnabled: true,
        updatedAt: new Date('2026-12-16T11:00:00.000Z'),
    }
}

function subscriber(
    overrides: Partial<StatusPageSubscriberRecord> = {}
): StatusPageSubscriberRecord {
    const confirmToken = generateSubscriptionToken()
    const unsubscribeToken = generateSubscriptionToken()
    return {
        id: '44444444-4444-4444-8444-444444444444',
        statusPageId: PAGE_ID,
        channel: 'email',
        address: 'ops@example.com',
        status: 'pending',
        confirmTokenHash: hashSubscriptionToken(confirmToken),
        unsubscribeTokenHash: hashSubscriptionToken(unsubscribeToken),
        confirmExpiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
        confirmedAt: null,
        unsubscribedAt: null,
        createdAt: new Date('2026-12-16T10:00:00.000Z'),
        updatedAt: new Date('2026-12-16T10:00:00.000Z'),
        ...overrides,
    }
}

function memoryStore(
    seed: {
        pages?: readonly StatusPageAdminPageRecord[]
        subscribers?: readonly StatusPageSubscriberRecord[]
        suppressions?: readonly StatusPageAdminSuppressionRecord[]
        incidents?: readonly StatusPageIncidentRecord[]
    } = {}
) {
    const pages: StatusPageAdminPageRecord[] = [...(seed.pages ?? [page()])]
    const subscribers: StatusPageSubscriberRecord[] = [
        ...(seed.subscribers ?? []),
    ]
    const suppressions: StatusPageAdminSuppressionRecord[] = [
        ...(seed.suppressions ?? []),
    ]
    const incidents: StatusPageIncidentRecord[] = [...(seed.incidents ?? [])]
    const deliveries: {
        id: string
        subscriberId: string
        incidentUpdateId: string | null
        attempt: number
        responseStatus: number | null
        error: string | null
        deliveredAt: Date | null
        createdAt: Date
    }[] = []
    const events: StatusPageAdminEventRecord[] = []
    let seq = 100
    const nextId = (): string => {
        seq += 1
        return `00000000-0000-4000-8000-${String(seq).padStart(12, '0')}`
    }
    const pageById = (id: string) => pages.find((row) => row.id === id) ?? null
    const adminSubscriber = (
        row: StatusPageSubscriberRecord
    ): StatusPageAdminSubscriberRecord => ({
        id: row.id,
        statusPageId: row.statusPageId,
        channel: row.channel,
        address: row.address,
        status: row.status,
        confirmExpiresAt: row.confirmExpiresAt,
        confirmedAt: row.confirmedAt,
        unsubscribedAt: row.unsubscribedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    })
    const toDelivery = (
        row: (typeof deliveries)[number]
    ): StatusPageAdminDeliveryRecord => ({
        ...row,
    })

    const store: StatusPageStoreReads & StatusPageAdminStoreReads = {
        // StatusPageStoreReads (public flow shared with the admin tests)
        findPublishedBySlug: (slug) => {
            const found = pages.find((row) => row.slug === slug)
            return Effect.succeed(
                found === undefined || slug !== SLUG
                    ? null
                    : { page: fullPage(found), components: [] }
            )
        },
        findByRootGroupId: (rootGroupId) => {
            const found = pages.find((row) => row.rootGroupId === rootGroupId)
            return Effect.succeed(found === undefined ? null : fullPage(found))
        },
        ensurePageForRoot: (input) => {
            const existing = pages.find(
                (row) => row.rootGroupId === input.rootGroupId
            )
            if (existing !== undefined)
                return Effect.succeed(fullPage(existing))
            const created = page({
                id: nextId(),
                organizationId: input.organizationId,
                rootGroupId: input.rootGroupId,
                slug: input.slug,
                title: input.title,
            })
            pages.push(created)
            return Effect.succeed(fullPage(created))
        },
        listOpenIncidents: (statusPageId) =>
            Effect.succeed(
                incidents.filter(
                    (incident) =>
                        incident.statusPageId === statusPageId &&
                        incident.status !== 'resolved'
                )
            ),
        listIncidents: (statusPageId) =>
            Effect.succeed(
                incidents
                    .filter(
                        (incident) => incident.statusPageId === statusPageId
                    )
                    .map((incident) => ({ ...incident, updates: [] }))
            ),
        createIncident: (input) => {
            const row: StatusPageIncidentRecord = {
                id: nextId(),
                statusPageId: input.statusPageId,
                incidentKey: input.incidentKey,
                title: input.title,
                status: input.status,
                severity: input.severity,
                openedAt: new Date(),
            }
            incidents.push(row)
            return Effect.succeed(row)
        },
        findIncidentById: (id) =>
            Effect.succeed(incidents.find((row) => row.id === id) ?? null),
        findIncidentByKey: (pageId, key) =>
            Effect.succeed(
                incidents.find(
                    (row) =>
                        row.statusPageId === pageId && row.incidentKey === key
                ) ?? null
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
        createSubscriber: (input) => {
            const row = subscriber({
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
            })
            subscribers.push(row)
            return Effect.succeed(row)
        },
        findSubscriberByConfirmHash: (hash) =>
            Effect.succeed(
                subscribers.find((row) => row.confirmTokenHash === hash) ?? null
            ),
        findSubscriberByUnsubscribeHash: (hash) =>
            Effect.succeed(
                subscribers.find((row) => row.unsubscribeTokenHash === hash) ??
                    null
            ),
        setSubscriberStatus: (id, patch) => {
            const index = subscribers.findIndex((row) => row.id === id)
            if (index === -1) return Effect.die(new Error('missing subscriber'))
            const row = subscribers[index]
            if (row === undefined) {
                return Effect.die(new Error('missing subscriber'))
            }
            const updated: StatusPageSubscriberRecord = {
                ...row,
                status: patch.status,
                ...(patch.confirmedAt === undefined
                    ? {}
                    : { confirmedAt: patch.confirmedAt }),
                ...(patch.unsubscribedAt === undefined
                    ? {}
                    : { unsubscribedAt: patch.unsubscribedAt }),
                updatedAt: new Date(),
            }
            subscribers[index] = updated
            return Effect.succeed(updated)
        },
        listConfirmedSubscribers: (statusPageId) =>
            Effect.succeed(
                subscribers.filter(
                    (row) =>
                        row.statusPageId === statusPageId &&
                        row.status === 'confirmed'
                )
            ),
        recordDelivery: (input) => {
            const row = {
                id: nextId(),
                subscriberId: input.subscriberId,
                incidentUpdateId: input.incidentUpdateId,
                attempt: input.attempt,
                responseStatus: input.responseStatus,
                error: input.error,
                deliveredAt: input.deliveredAt,
                createdAt: new Date(),
            }
            deliveries.push(row)
            return Effect.succeed(row)
        },
        countDeliveries: (subscriberId, incidentUpdateId) =>
            Effect.succeed(
                deliveries.filter(
                    (row) =>
                        row.subscriberId === subscriberId &&
                        row.incidentUpdateId === incidentUpdateId
                ).length
            ),

        // StatusPageAdminStoreReads
        findPageByRootGroupId: (rootGroupId) =>
            Effect.succeed(
                pages.find((row) => row.rootGroupId === rootGroupId) ?? null
            ),
        listSubscribers: (input: StatusPageAdminSubscriberListInput) => {
            const needle = input.queryText?.trim().toLowerCase() ?? ''
            const filtered = subscribers
                .filter(
                    (row) =>
                        row.statusPageId === input.pageId &&
                        (input.status === undefined ||
                            row.status === input.status) &&
                        (input.channel === undefined ||
                            row.channel === input.channel) &&
                        (needle === '' ||
                            row.address.toLowerCase().includes(needle))
                )
                .sort(
                    (a, b) =>
                        b.createdAt.getTime() - a.createdAt.getTime() ||
                        b.id.localeCompare(a.id)
                )
            return Effect.succeed({
                items: filtered
                    .slice(input.offset, input.offset + input.limit)
                    .map(adminSubscriber),
                total: filtered.length,
            })
        },
        findSubscriberForPage: (pageId, subscriberId) => {
            const found = subscribers.find(
                (row) => row.statusPageId === pageId && row.id === subscriberId
            )
            return Effect.succeed(
                found === undefined ? null : adminSubscriber(found)
            )
        },
        listSuppressions: (pageId, hashes) => {
            const wanted = new Set(hashes)
            return Effect.succeed(
                suppressions.filter(
                    (row) =>
                        row.statusPageId === pageId &&
                        wanted.has(row.addressHash)
                )
            )
        },
        findSuppression: (pageId, channel, addressHash) =>
            Effect.succeed(
                suppressions.find(
                    (row) =>
                        row.statusPageId === pageId &&
                        row.channel === channel &&
                        row.addressHash === addressHash
                ) ?? null
            ),
        upsertSuppression: (input) => {
            const existing = suppressions.find(
                (row) =>
                    row.statusPageId === input.pageId &&
                    row.channel === input.channel &&
                    row.addressHash === input.addressHash
            )
            if (existing !== undefined) {
                const updated: StatusPageAdminSuppressionRecord = {
                    ...existing,
                    addressHint: input.addressHint,
                    reason: input.reason,
                    createdBy: input.createdBy,
                    updatedAt: new Date(),
                }
                suppressions[suppressions.indexOf(existing)] = updated
                return Effect.succeed(updated)
            }
            const created: StatusPageAdminSuppressionRecord = {
                id: nextId(),
                statusPageId: input.pageId,
                channel: input.channel,
                addressHash: input.addressHash,
                addressHint: input.addressHint,
                reason: input.reason,
                createdBy: input.createdBy,
                createdAt: new Date(),
                updatedAt: new Date(),
            }
            suppressions.push(created)
            return Effect.succeed(created)
        },
        deleteSuppression: (pageId, channel, addressHash) => {
            const index = suppressions.findIndex(
                (row) =>
                    row.statusPageId === pageId &&
                    row.channel === channel &&
                    row.addressHash === addressHash
            )
            if (index === -1) return Effect.succeed(false)
            suppressions.splice(index, 1)
            return Effect.succeed(true)
        },
        patchSubscriber: (input: StatusPageAdminSubscriberPatch) => {
            const index = subscribers.findIndex(
                (row) =>
                    row.statusPageId === input.pageId &&
                    row.id === input.subscriberId
            )
            if (index === -1) {
                return Effect.die(new Error('missing subscriber'))
            }
            const row = subscribers[index]
            if (row === undefined) {
                return Effect.die(new Error('missing subscriber'))
            }
            const updated: StatusPageSubscriberRecord = {
                ...row,
                status: input.status,
                ...(input.confirmedAt === undefined
                    ? {}
                    : { confirmedAt: input.confirmedAt }),
                ...(input.unsubscribedAt === undefined
                    ? {}
                    : { unsubscribedAt: input.unsubscribedAt }),
                ...(input.confirmTokenHash === undefined
                    ? {}
                    : { confirmTokenHash: input.confirmTokenHash }),
                ...(input.confirmExpiresAt === undefined
                    ? {}
                    : { confirmExpiresAt: input.confirmExpiresAt }),
                updatedAt: new Date(),
            }
            subscribers[index] = updated
            return Effect.succeed(adminSubscriber(updated))
        },
        recordConfirmationDelivery: (input) => {
            const row = {
                id: nextId(),
                subscriberId: input.subscriberId,
                incidentUpdateId: null,
                attempt: input.attempt,
                responseStatus: null,
                error: input.error,
                deliveredAt: input.deliveredAt,
                createdAt: new Date(),
            }
            deliveries.push(row)
            return Effect.succeed(toDelivery(row))
        },
        countConfirmationDeliveries: (subscriberId) =>
            Effect.succeed(
                deliveries.filter(
                    (row) =>
                        row.subscriberId === subscriberId &&
                        row.incidentUpdateId === null
                ).length
            ),
        latestDelivery: (subscriberId) => {
            const found = deliveries
                .filter((row) => row.subscriberId === subscriberId)
                .sort(
                    (a, b) =>
                        a.createdAt.getTime() - b.createdAt.getTime() ||
                        a.id.localeCompare(b.id)
                )
                .at(-1)
            return Effect.succeed(
                found === undefined ? null : toDelivery(found)
            )
        },
        recordAdminEvent: (input) => {
            const row: StatusPageAdminEventRecord = {
                id: nextId(),
                statusPageId: input.pageId,
                subscriberId: input.subscriberId,
                action: input.action,
                actorUserId: input.actorUserId,
                detail: input.detail,
                createdAt: new Date(),
            }
            events.push(row)
            return Effect.succeed(row)
        },
    }

    return {
        store,
        pages,
        subscribers,
        suppressions,
        deliveries,
        events,
        incidents,
        pageById,
    }
}

function treePort(roots: readonly string[]) {
    return {
        effect: {
            group: {
                tree: () =>
                    Effect.succeed({
                        groups: roots.map((id) => ({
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

type HarnessOptions = {
    readonly treeRoots?: readonly string[]
    readonly tenant?: string
    readonly email?: boolean
}

function makeHarness(
    seed: Parameters<typeof memoryStore>[0] = {},
    options: HarnessOptions = {}
) {
    const memory = memoryStore(seed)
    const sent: SavedMail[] = []
    const email = {
        send: vi.fn((mail: SavedMail): Effect.Effect<void, unknown> =>
            Effect.sync(() => {
                sent.push(mail)
            })
        ),
    }
    const auditCalls: Record<string, unknown>[] = []
    const audit = {
        recordQuietly: vi.fn((input: Record<string, unknown>) => {
            auditCalls.push(input)
            return Effect.void
        }),
    }
    const service = new StatusPageAdminService.live()
    const publicService = new StatusPageService.live()
    const treeRoots = options.treeRoots ?? [ROOT]
    const tenant = options.tenant ?? ORG
    const withEmail = options.email ?? true

    const provide = <A, E, R>(effect: Effect.Effect<A, E, R>): Promise<A> => {
        const program = effect.pipe(
            Effect.provideService(ProjectReadsPort, treePort(treeRoots)),
            Effect.provideService(StatusPageAdminStorePort, memory.store),
            Effect.provideService(StatusPageStorePort, memory.store),
            Effect.provideService(StatusPageProjectPort, projectPort()),
            Effect.provideService(PlatformAuditService, audit as never),
            Effect.provideService(PlatformAuditRepository, {} as never),
            Effect.provideService(DatabasePort, { db: {} } as never)
        )
        const withOptional = withEmail
            ? program.pipe(
                  Effect.provideService(StatusPageEmailPort, email as never)
              )
            : program
        return runWithTenant(tenant, () =>
            Effect.runPromise(withOptional as Effect.Effect<A, E>)
        )
    }

    const failureOf = async <A, E, R>(
        effect: Effect.Effect<A, E, R>
    ): Promise<unknown> => {
        const outcome = await provide(Effect.result(effect))
        if (outcome._tag !== 'Failure') {
            throw new Error('expected a typed failure')
        }
        return outcome.failure
    }

    return {
        memory,
        sent,
        email,
        audit,
        auditCalls,
        service,
        publicService,
        provide,
        failureOf,
    }
}

function confirmTokenFromMail(mail: SavedMail | undefined): string {
    const token = /confirm\?token=([A-Za-z0-9_-]+)/.exec(mail?.text ?? '')?.[1]
    if (token === undefined) throw new Error('no confirm token in mail')
    return token
}

describe('status-page subscriber admin service', () => {
    it('lists masked subscribers with bounded pagination, filters and suppression facts', async () => {
        const pendingEmail = subscriber({
            id: '44444444-4444-4444-8444-444444444444',
            address: 'ops@example.com',
            confirmTokenHash: 'confirm-hash-secret-1',
            unsubscribeTokenHash: 'unsub-hash-secret-1',
            createdAt: new Date('2026-12-16T10:00:00.000Z'),
        })
        const webhook = subscriber({
            id: '55555555-5555-4555-8555-555555555555',
            channel: 'webhook',
            address: 'https://hooks.example.com/path?secret=1',
            confirmTokenHash: 'confirm-hash-secret-2',
            unsubscribeTokenHash: 'unsub-hash-secret-2',
            createdAt: new Date('2026-12-16T11:00:00.000Z'),
        })
        const emailHash = subscriberAddressHash('email', 'ops@example.com')
        const harness = makeHarness({
            subscribers: [pendingEmail, webhook],
            suppressions: [
                {
                    id: '66666666-6666-4666-8666-666666666666',
                    statusPageId: PAGE_ID,
                    channel: 'email',
                    addressHash: emailHash,
                    addressHint: maskSubscriberAddress(
                        'email',
                        'ops@example.com'
                    ),
                    reason: 'hard bounce',
                    createdBy: 'user-9',
                    createdAt: new Date('2026-12-16T12:00:00.000Z'),
                    updatedAt: new Date('2026-12-16T12:00:00.000Z'),
                },
            ],
        })

        const listed = await harness.provide(
            harness.service.listSubscribers({
                rootId: ROOT,
                limit: 1,
                offset: 0,
            })
        )
        expect(listed.total).toBe(2)
        expect(listed.hasMore).toBe(true)
        expect(listed.items).toHaveLength(1)
        expect(listed.items[0]?.maskedAddress).toBe('https://hooks.example.com')
        expect(listed.items[0]?.addressHash).toMatch(/^[0-9a-f]{64}$/)
        expect(JSON.stringify(listed)).not.toContain('hooks.example.com/path')
        expect(JSON.stringify(listed)).not.toContain('secret=1')
        expect(JSON.stringify(listed)).not.toContain('confirm-hash-secret')
        expect(JSON.stringify(listed)).not.toContain('unsub-hash-secret')

        const second = await harness.provide(
            harness.service.listSubscribers({
                rootId: ROOT,
                limit: 1,
                offset: 1,
            })
        )
        expect(second.hasMore).toBe(false)
        expect(second.items[0]).toMatchObject({
            maskedAddress: 'o***@example.com',
            addressHash: emailHash,
            suppression: {
                suppressed: true,
                reason: 'hard bounce',
                createdBy: 'user-9',
            },
        })
        expect(JSON.stringify(second)).not.toContain('ops@example.com')

        const filtered = await harness.provide(
            harness.service.listSubscribers({
                rootId: ROOT,
                status: 'pending',
                channel: 'email',
                query: 'OPS',
                limit: 25,
                offset: 0,
            })
        )
        expect(filtered.items.map((row) => row.id)).toEqual([pendingEmail.id])
        expect(filtered.items[0]?.suppression.suppressed).toBe(true)
    })

    it('returns masked detail and sanitises the stored delivery error', async () => {
        const row = subscriber({
            id: '44444444-4444-4444-8444-444444444444',
            address: 'ops@example.com',
        })
        const harness = makeHarness({ subscribers: [row] })
        await harness.provide(
            harness.memory.store.recordDelivery({
                subscriberId: row.id,
                incidentUpdateId: null,
                attempt: 1,
                responseStatus: null,
                error: 'failed for ops@example.com token=abc123 password=hunter2',
                deliveredAt: null,
            })
        )
        const detail = await harness.provide(
            harness.service.getSubscriber(ROOT, row.id)
        )
        expect(detail.maskedAddress).toBe('o***@example.com')
        expect(detail.lastDelivery).toMatchObject({
            attempt: 1,
            delivered: false,
            deliveredAt: null,
        })
        expect(detail.lastDelivery?.error).not.toContain('ops@example.com')
        expect(detail.lastDelivery?.error).not.toContain('abc123')
        expect(detail.lastDelivery?.error).not.toContain('hunter2')
        expect(JSON.stringify(detail)).not.toContain('ops@example.com')
    })

    it('refuses another tenant root, page and subscriber with typed not-found errors', async () => {
        const own = subscriber({ id: '44444444-4444-4444-8444-444444444444' })
        const foreign = subscriber({
            id: '55555555-5555-4555-8555-555555555555',
            statusPageId: OTHER_PAGE_ID,
            address: 'foreign@example.com',
        })
        const harness = makeHarness({
            pages: [
                page(),
                page({
                    id: OTHER_PAGE_ID,
                    rootGroupId: OTHER_ROOT,
                    slug: OTHER_SLUG,
                    organizationId: 'org-b',
                }),
            ],
            subscribers: [own, foreign],
        })

        const unknownRoot = await harness.failureOf(
            harness.service.listSubscribers({
                rootId: OTHER_ROOT,
                limit: 25,
                offset: 0,
            })
        )
        expect(unknownRoot).toBeInstanceOf(StatusPageRootNotFoundError)

        // Root is in this caller's tree, but the page row belongs to another tenant.
        const sharedTreeHarness = makeHarness(
            {
                pages: [
                    page(),
                    page({
                        id: OTHER_PAGE_ID,
                        rootGroupId: OTHER_ROOT,
                        slug: OTHER_SLUG,
                        organizationId: 'org-b',
                    }),
                ],
                subscribers: [own, foreign],
            },
            { treeRoots: [ROOT, OTHER_ROOT] }
        )
        const crossTenantRoot = await sharedTreeHarness.failureOf(
            sharedTreeHarness.service.listSubscribers({
                rootId: OTHER_ROOT,
                limit: 25,
                offset: 0,
            })
        )
        expect(crossTenantRoot).toBeInstanceOf(StatusPageRootNotFoundError)

        const crossPage = await harness.failureOf(
            harness.service.getSubscriber(ROOT, foreign.id)
        )
        expect(crossPage).toBeInstanceOf(StatusPageAdminSubscriberNotFoundError)

        const crossPageWrite = await harness.failureOf(
            harness.service.verifySubscriber(ROOT, foreign.id, ACTOR)
        )
        expect(crossPageWrite).toBeInstanceOf(
            StatusPageAdminSubscriberNotFoundError
        )
        expect(harness.memory.events).toHaveLength(0)
        expect(harness.auditCalls).toHaveLength(0)
    })

    it('verifies a pending or unsubscribed subscriber, records an event and audit row, and refuses suppressed addresses', async () => {
        const pending = subscriber({
            id: '44444444-4444-4444-8444-444444444444',
            address: 'ops@example.com',
        })
        const harness = makeHarness({ subscribers: [pending] })
        const verified = await harness.provide(
            harness.service.verifySubscriber(ROOT, pending.id, ACTOR)
        )
        expect(verified.status).toBe('confirmed')
        expect(verified.confirmedAt).toBeTruthy()
        expect(harness.memory.subscribers[0]?.status).toBe('confirmed')
        expect(harness.memory.events.at(-1)).toMatchObject({
            action: 'verify',
            actorUserId: 'user-1',
            detail: { previousStatus: 'pending' },
        })
        expect(harness.auditCalls.at(-1)).toMatchObject({
            actorUserId: 'user-1',
            action: 'status-page.subscriber.verify',
            resourceType: 'status_page_subscriber',
            resourceId: pending.id,
            metadata: {
                method: 'POST',
                path: `/status-page/admin/subscribers/${pending.id}/verify`,
                status: 200,
            },
        })
        expect(JSON.stringify(harness.auditCalls)).not.toContain(
            'ops@example.com'
        )

        await harness.provide(
            harness.service.suppressSubscriber(
                ROOT,
                pending.id,
                { reason: 'complaint' },
                ACTOR
            )
        )
        const refused = await harness.failureOf(
            harness.service.verifySubscriber(ROOT, pending.id, ACTOR)
        )
        expect(refused).toBeInstanceOf(StatusPageAdminSubscriberSuppressedError)
        expect(
            (
                refused as StatusPageAdminSubscriberSuppressedError
            ).publicMessage()
        ).toContain('suppressed')
    })

    it('removes to unsubscribed while preserving delivery evidence and invalidating the confirm token', async () => {
        const confirmToken = generateSubscriptionToken()
        const pending = subscriber({
            id: '44444444-4444-4444-8444-444444444444',
            confirmTokenHash: hashSubscriptionToken(confirmToken),
        })
        const harness = makeHarness({ subscribers: [pending] })
        await harness.provide(
            harness.memory.store.recordDelivery({
                subscriberId: pending.id,
                incidentUpdateId: null,
                attempt: 1,
                responseStatus: null,
                error: null,
                deliveredAt: new Date('2026-12-16T09:00:00.000Z'),
            })
        )
        const removed = await harness.provide(
            harness.service.removeSubscriber(ROOT, pending.id, ACTOR)
        )
        expect(removed.status).toBe('unsubscribed')
        expect(removed.unsubscribedAt).toBeTruthy()
        expect(harness.memory.deliveries).toHaveLength(1)
        expect(harness.memory.events.at(-1)?.action).toBe('remove')
        expect(harness.auditCalls.at(-1)).toMatchObject({
            action: 'status-page.subscriber.remove',
        })

        const confirmRefused = await harness.failureOf(
            harness.publicService.confirmSubscription(confirmToken)
        )
        expect(confirmRefused).toBeInstanceOf(StatusPageSubscriptionTokenError)
    })

    it('resends confirmation, rotates the confirm token only after delivery and invalidates old tokens', async () => {
        const oldToken = generateSubscriptionToken()
        const oldExpiry = new Date(Date.now() + 1_000)
        const confirmed = subscriber({
            id: '44444444-4444-4444-8444-444444444444',
            address: 'ops@example.com',
            status: 'confirmed',
            confirmedAt: new Date('2026-12-15T09:00:00.000Z'),
            confirmTokenHash: hashSubscriptionToken(oldToken),
            confirmExpiresAt: oldExpiry,
        })
        const harness = makeHarness({ subscribers: [confirmed] })

        const resent = await harness.provide(
            harness.service.resendConfirmation(ROOT, confirmed.id, ACTOR)
        )
        expect(resent.status).toBe('pending')
        expect(resent.confirmedAt).toBeNull()
        expect(resent.maskedAddress).toBe('o***@example.com')
        const newToken = confirmTokenFromMail(harness.sent.at(-1))
        expect(newToken).not.toBe(oldToken)
        const updatedRow = harness.memory.subscribers[0]
        if (updatedRow === undefined) throw new Error('missing subscriber row')
        expect(updatedRow.status).toBe('pending')
        expect(updatedRow.confirmedAt).toBeNull()
        expect(updatedRow.confirmTokenHash).toBe(
            hashSubscriptionToken(newToken)
        )
        expect(updatedRow.confirmTokenHash).not.toBe(
            hashSubscriptionToken(oldToken)
        )
        expect(updatedRow.confirmExpiresAt.getTime()).toBeGreaterThan(
            oldExpiry.getTime()
        )
        expect(harness.memory.events.at(-1)).toMatchObject({
            action: 'resend_confirmation',
            detail: { outcome: 'delivered', attempt: 1 },
        })
        expect(harness.memory.deliveries.at(-1)).toMatchObject({
            error: null,
        })
        expect(harness.memory.deliveries.at(-1)?.deliveredAt).toBeInstanceOf(
            Date
        )
        expect(JSON.stringify(resent)).not.toContain(newToken)
        expect(JSON.stringify(harness.memory.events)).not.toContain(newToken)
        expect(JSON.stringify(harness.auditCalls)).not.toContain(newToken)

        const oldRefused = await harness.failureOf(
            harness.publicService.confirmSubscription(oldToken)
        )
        expect(oldRefused).toBeInstanceOf(StatusPageSubscriptionTokenError)
        const confirmedNow = await harness.provide(
            harness.publicService.confirmSubscription(newToken)
        )
        expect(confirmedNow).toEqual({ confirmed: true })
        const replay = await harness.failureOf(
            harness.publicService.confirmSubscription(newToken)
        )
        expect(replay).toBeInstanceOf(StatusPageSubscriptionTokenError)
    })

    it('refuses SMTP failure with a typed dependency error, persists the failed attempt, and leaves the old token usable', async () => {
        const oldToken = generateSubscriptionToken()
        const oldExpiry = new Date(Date.now() + 60_000)
        const pending = subscriber({
            id: '44444444-4444-4444-8444-444444444444',
            confirmTokenHash: hashSubscriptionToken(oldToken),
            confirmExpiresAt: oldExpiry,
        })
        const harness = makeHarness({ subscribers: [pending] })
        harness.email.send.mockImplementation(() =>
            Effect.fail(new Error('smtp_unconfigured: SMTP_HOST is not set'))
        )

        const failure = await harness.failureOf(
            harness.service.resendConfirmation(ROOT, pending.id, ACTOR)
        )
        expect(failure).toBeInstanceOf(StatusPageAdminDeliveryUnavailableError)
        const message = (
            failure as StatusPageAdminDeliveryUnavailableError
        ).publicMessage()
        expect(message).toContain('status_page_confirmation_unavailable')
        expect(message).toContain('dependency smtp')
        expect(message).toContain('SMTP_HOST')
        expect(message).toContain('Manual path:')
        expect(failure).toMatchObject({ dependency: 'smtp' })

        const row = harness.memory.subscribers[0]
        if (row === undefined) throw new Error('missing subscriber row')
        expect(row.status).toBe('pending')
        expect(row.confirmTokenHash).toBe(hashSubscriptionToken(oldToken))
        expect(row.confirmExpiresAt.getTime()).toBe(oldExpiry.getTime())
        expect(harness.memory.deliveries.at(-1)).toMatchObject({
            error: 'smtp_unconfigured: SMTP_HOST is not set',
            deliveredAt: null,
        })
        expect(harness.memory.events.at(-1)).toMatchObject({
            action: 'resend_confirmation',
            detail: {
                outcome: 'refused',
                dependency: 'smtp',
            },
        })
        expect(harness.auditCalls.at(-1)).toMatchObject({
            action: 'status-page.subscriber.resend',
            metadata: { status: 424 },
        })
        expect(JSON.stringify(harness.auditCalls)).not.toContain(oldToken)

        // The old token was not rotated, so it still confirms.
        const confirmed = await harness.provide(
            harness.publicService.confirmSubscription(oldToken)
        )
        expect(confirmed).toEqual({ confirmed: true })
    })

    it('refuses resend when the email port is absent or the subscriber is a webhook', async () => {
        const pending = subscriber({
            id: '44444444-4444-4444-8444-444444444444',
        })
        const webhook = subscriber({
            id: '55555555-5555-4555-8555-555555555555',
            channel: 'webhook',
            address: 'https://hooks.example.com/x',
        })
        const harness = makeHarness({ subscribers: [pending, webhook] })
        const noEmail = makeHarness(
            { subscribers: [pending] },
            { email: false }
        )
        const absent = await noEmail.failureOf(
            noEmail.service.resendConfirmation(ROOT, pending.id, ACTOR)
        )
        expect(absent).toBeInstanceOf(StatusPageAdminDeliveryUnavailableError)
        expect(
            (absent as StatusPageAdminDeliveryUnavailableError).publicMessage()
        ).toContain('email delivery is not wired')

        const webhookFailure = await harness.failureOf(
            harness.service.resendConfirmation(ROOT, webhook.id, ACTOR)
        )
        expect(webhookFailure).toBeInstanceOf(StatusPageAdminInvalidStateError)
        expect(harness.sent).toHaveLength(0)
    })

    it('suppresses and unsuppresses with redacted rows, ledger events and audit rows', async () => {
        const pending = subscriber({
            id: '44444444-4444-4444-8444-444444444444',
            address: 'ops@example.com',
        })
        const harness = makeHarness({ subscribers: [pending] })
        const suppressed = await harness.provide(
            harness.service.suppressSubscriber(
                ROOT,
                pending.id,
                { reason: 'hard bounce' },
                ACTOR
            )
        )
        expect(suppressed.suppression).toMatchObject({
            suppressed: true,
            reason: 'hard bounce',
            createdBy: 'user-1',
        })
        expect(harness.memory.suppressions).toHaveLength(1)
        expect(harness.memory.suppressions[0]).toMatchObject({
            addressHash: subscriberAddressHash('email', 'ops@example.com'),
            addressHint: 'o***@example.com',
            reason: 'hard bounce',
            createdBy: 'user-1',
        })
        expect(JSON.stringify(harness.memory.suppressions)).not.toContain(
            'ops@example.com'
        )
        expect(harness.memory.events.at(-1)).toMatchObject({
            action: 'suppress',
            detail: { alreadySuppressed: false, reason: 'hard bounce' },
        })
        expect(harness.auditCalls.at(-1)).toMatchObject({
            action: 'status-page.subscriber.suppress',
            metadata: { status: 200, reason: 'hard bounce' },
        })

        const lifted = await harness.provide(
            harness.service.unsuppressSubscriber(ROOT, pending.id, ACTOR)
        )
        expect(lifted.suppression.suppressed).toBe(false)
        expect(harness.memory.suppressions).toHaveLength(0)
        expect(harness.memory.events.at(-1)?.action).toBe('unsuppress')
        expect(harness.auditCalls.at(-1)).toMatchObject({
            action: 'status-page.subscriber.unsuppress',
        })

        const secondLift = await harness.failureOf(
            harness.service.unsuppressSubscriber(ROOT, pending.id, ACTOR)
        )
        expect(secondLift).toBeInstanceOf(StatusPageAdminInvalidStateError)
    })

    it('refuses public subscribe, confirm and incident notification for suppressed addresses while public subscribe stays intact', async () => {
        const suppressedAddress = subscriber({
            id: '44444444-4444-4444-8444-444444444444',
            address: 'blocked@example.com',
            status: 'pending',
        })
        const confirmToken = generateSubscriptionToken()
        const suppressedPending = subscriber({
            id: '55555555-5555-4555-8555-555555555555',
            address: 'pending-blocked@example.com',
            confirmTokenHash: hashSubscriptionToken(confirmToken),
        })
        const harness = makeHarness({
            subscribers: [suppressedAddress, suppressedPending],
        })
        await harness.provide(
            harness.service.suppressSubscriber(
                ROOT,
                suppressedAddress.id,
                { reason: 'complaint' },
                ACTOR
            )
        )
        await harness.provide(
            harness.service.suppressSubscriber(
                ROOT,
                suppressedPending.id,
                { reason: 'complaint' },
                ACTOR
            )
        )
        const before = harness.memory.subscribers.length
        const subscribeRefused = await harness.failureOf(
            harness.publicService.subscribe(SLUG, {
                channel: 'email',
                address: 'blocked@example.com',
            })
        )
        expect(subscribeRefused).toBeInstanceOf(
            StatusPageAdminSubscriberSuppressedError
        )
        expect(
            (
                subscribeRefused as StatusPageAdminSubscriberSuppressedError
            ).publicMessage()
        ).toContain('status_page_subscriber_suppressed')
        expect(harness.memory.subscribers).toHaveLength(before)

        const confirmRefused = await harness.failureOf(
            harness.publicService.confirmSubscription(confirmToken)
        )
        expect(confirmRefused).toBeInstanceOf(StatusPageSubscriptionTokenError)

        // An ordinary address still subscribes and gets its confirmation mail.
        const subscribed = await harness.provide(
            harness.publicService.subscribe(SLUG, {
                channel: 'email',
                address: 'fresh@example.com',
            })
        )
        expect(subscribed).toEqual({ subscribed: true, status: 'pending' })
        expect(harness.memory.subscribers).toHaveLength(before + 1)
        expect(harness.sent.at(-1)?.to).toBe('fresh@example.com')

        // Suppressed confirmed subscribers are skipped on incident updates.
        const normal = subscriber({
            id: '66666666-6666-4666-8666-666666666666',
            address: 'normal@example.com',
            status: 'confirmed',
        })
        const blocked = subscriber({
            id: '77777777-7777-4777-8777-777777777777',
            address: 'blocked-incident@example.com',
            status: 'confirmed',
        })
        const incidentHarness = makeHarness({
            subscribers: [normal, blocked],
            suppressions: [
                {
                    id: '12121212-1212-4212-8212-121212121212',
                    statusPageId: PAGE_ID,
                    channel: 'email',
                    addressHash: subscriberAddressHash(
                        'email',
                        blocked.address
                    ),
                    addressHint: maskSubscriberAddress(
                        'email',
                        blocked.address
                    ),
                    reason: 'suppressed',
                    createdBy: 'user-1',
                    createdAt: new Date(),
                    updatedAt: new Date(),
                },
            ],
            incidents: [
                {
                    id: '13131313-1313-4313-8313-131313131313',
                    statusPageId: PAGE_ID,
                    incidentKey: 'manual:seed',
                    title: 'Seeded outage',
                    status: 'investigating',
                    severity: 'action',
                    openedAt: new Date(),
                },
            ],
        })
        await incidentHarness.provide(
            incidentHarness.publicService.createIncidentUpdate(
                {
                    rootId: ROOT,
                    incidentKey: 'manual:seed',
                    kind: 'note',
                    body: 'Still watching.',
                },
                'user-1'
            )
        )
        expect(incidentHarness.sent.map((mail) => mail.to)).toEqual([
            'normal@example.com',
        ])
    })

    it('refuses an expired confirmation token and issues a fresh usable token on resend', async () => {
        const oldToken = generateSubscriptionToken()
        const pending = subscriber({
            id: '44444444-4444-4444-8444-444444444444',
            confirmTokenHash: hashSubscriptionToken(oldToken),
            confirmExpiresAt: new Date(Date.now() - 1_000),
        })
        const harness = makeHarness({ subscribers: [pending] })
        const expired = await harness.failureOf(
            harness.publicService.confirmSubscription(oldToken)
        )
        expect(expired).toBeInstanceOf(StatusPageSubscriptionTokenError)

        await harness.provide(
            harness.service.resendConfirmation(ROOT, pending.id, ACTOR)
        )
        const newToken = confirmTokenFromMail(harness.sent.at(-1))
        const pendingRow = harness.memory.subscribers[0]
        if (pendingRow === undefined) {
            throw new Error('missing subscriber row')
        }
        expect(pendingRow.confirmExpiresAt.getTime()).toBeGreaterThan(
            Date.now()
        )
        const confirmed = await harness.provide(
            harness.publicService.confirmSubscription(newToken)
        )
        expect(confirmed).toEqual({ confirmed: true })
    })

    it('rejects malformed or out-of-bounds inputs before touching storage', async () => {
        const harness = makeHarness()
        const badLimit = await harness.failureOf(
            harness.service.listSubscribers({
                rootId: ROOT,
                limit: 0,
                offset: 0,
            })
        )
        expect(badLimit).toBeInstanceOf(StatusPageAdminInvalidInputError)

        const badStatus = await harness.failureOf(
            harness.service.listSubscribers({
                rootId: ROOT,
                status: 'bounced' as never,
                limit: 25,
                offset: 0,
            })
        )
        expect(badStatus).toBeInstanceOf(StatusPageAdminInvalidInputError)

        const badReason = await harness.failureOf(
            harness.service.suppressSubscriber(
                ROOT,
                '44444444-4444-4444-8444-444444444444',
                { reason: 'x'.repeat(501) },
                ACTOR
            )
        )
        expect(badReason).toBeInstanceOf(StatusPageAdminInvalidInputError)
    })

    it('sanitises transport reasons and masks addresses in helpers', () => {
        expect(maskSubscriberAddress('email', 'alice@example.com')).toBe(
            'a***@example.com'
        )
        expect(
            maskSubscriberAddress(
                'webhook',
                'https://user:pass@hooks.example.com/path?token=abc'
            )
        ).toBe('https://hooks.example.com')
        expect(
            sanitizeAdminErrorReason('token=abc ops@example.com')
        ).not.toContain('abc')
        expect(
            sanitizeAdminErrorReason('token=abc ops@example.com')
        ).not.toContain('ops@example.com')
        expect(sanitizeAdminErrorReason('   ')).toBe('delivery failed')
    })
})

describe('status-page admin controller declarations', () => {
    const source = readFileSync(
        fileURLToPath(
            new URL(
                '../controllers/status-page-admin.controller.ts',
                import.meta.url
            )
        ),
        'utf8'
    )

    it('declares auth and exactly one access middleware per procedure', () => {
        expect(source.match(/\.use\(requireAuth\(\)\)/g)).toHaveLength(7)
        expect(source.match(/\.use\(accessDelegated\(/g)).toHaveLength(7)
        expect(source.match(/@Implement\(/g)).toHaveLength(7)
        expect(source).not.toMatch(
            /\.use\(access(?:Required|Deferred|Public)\b/
        )
    })
})
