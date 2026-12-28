import { Effect, Result } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    IdentityAccessReviewCampaignRow as AccessReviewCampaignRow,
    IdentityAccessReviewItemRow as AccessReviewItemRow,
} from '@deployer/identity-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'
import { PlatformAuditRepository } from '@/modules/platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '@/modules/platform-audit/services/platform-audit.service'

import {
    AccessReviewRepository,
    type AccessReviewCampaignPatch,
    type AccessReviewRepositoryShape,
    type NewAccessReviewCampaign,
    type NewAccessReviewEvent,
    type NewAccessReviewItem,
} from '../repositories/access-review.repository'

import { AccessReviewService } from './access-review.service'

const grantRef = {
    organizationId: 'org-1',
    role: 'admin',
    scopeType: 'platform' as const,
    scopeId: null,
    grantId: 'grant-1',
}

const grantSnapshot = {
    kind: 'role_grant' as const,
    role: 'admin',
    roleLabel: 'Admin',
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    scope: 'platform' as const,
    scopeId: null,
    effect: 'allow' as const,
    source: 'authz',
}

function campaignRow(
    overrides: Partial<AccessReviewCampaignRow> = {}
): AccessReviewCampaignRow {
    return {
        id: 'campaign-1',
        organizationId: 'org-1',
        name: 'Q4 owners',
        scope: 'organization',
        projectId: null,
        status: 'active',
        recurrence: 'none',
        dueAt: new Date('2026-12-20T00:00:00.000Z'),
        reviewerUserIds: [],
        createdBy: 'u-admin',
        startedAt: new Date('2026-12-01T00:00:00.000Z'),
        completedAt: null,
        previousCampaignId: null,
        nextDueAt: null,
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
        updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        ...overrides,
    }
}

function itemRow(
    overrides: Partial<AccessReviewItemRow> = {}
): AccessReviewItemRow {
    return {
        id: 'item-1',
        campaignId: 'campaign-1',
        subjectUserId: 'u-1',
        subjectLabel: 'Ada Lovelace',
        grantKind: 'role_grant',
        grantRef: { ...grantRef },
        grantSnapshot: { ...grantSnapshot },
        grantKey: 'key-1',
        decision: 'keep',
        decidedBy: 'u-admin',
        decidedAt: new Date('2026-12-09T00:00:00.000Z'),
        note: null,
        appliedAt: null,
        applyError: null,
        createdAt: new Date('2026-12-02T00:00:00.000Z'),
        ...overrides,
    }
}

interface RepoState {
    campaigns: AccessReviewCampaignRow[]
    items: AccessReviewItemRow[]
    events: NewAccessReviewEvent[]
}

/** A small in-memory store: enough to exercise the state machine without a database. */
function makeRepository(initial: {
    campaign: AccessReviewCampaignRow
    items?: readonly AccessReviewItemRow[]
}) {
    const state: RepoState = {
        campaigns: [initial.campaign],
        items: [...(initial.items ?? [])],
        events: [],
    }
    let nextId = state.campaigns.length + 1
    const repository: AccessReviewRepositoryShape = {
        insertCampaign: vi.fn((row: NewAccessReviewCampaign) =>
            Effect.sync(() => {
                const inserted = campaignRow({
                    id: `campaign-${String(nextId)}`,
                    organizationId: row.organizationId,
                    name: row.name,
                    scope: row.scope,
                    projectId: row.projectId,
                    status: row.status,
                    recurrence: row.recurrence,
                    dueAt: row.dueAt,
                    reviewerUserIds: [...row.reviewerUserIds],
                    createdBy: row.createdBy,
                    previousCampaignId: row.previousCampaignId,
                    nextDueAt: row.nextDueAt,
                    startedAt: null,
                    completedAt: null,
                })
                nextId += 1
                state.campaigns.push(inserted)
                return inserted
            })
        ),
        findCampaign: vi.fn((id: string) =>
            Effect.sync(
                () => state.campaigns.find((row) => row.id === id) ?? null
            )
        ),
        findCampaignByPrevious: vi.fn((previousCampaignId: string) =>
            Effect.sync(
                () =>
                    state.campaigns.find(
                        (row) => row.previousCampaignId === previousCampaignId
                    ) ?? null
            )
        ),
        listCampaigns: vi.fn(() =>
            Effect.succeed({
                rows: state.campaigns,
                hasMore: false,
            })
        ),
        updateCampaign: vi.fn((id: string, patch: AccessReviewCampaignPatch) =>
            Effect.sync(() => {
                const index = state.campaigns.findIndex((row) => row.id === id)
                const current = state.campaigns[index]
                if (current === undefined) return null
                const next: AccessReviewCampaignRow = {
                    ...current,
                    ...patch,
                    updatedAt: patch.updatedAt ?? new Date(),
                }
                state.campaigns[index] = next
                return next
            })
        ),
        insertItems: vi.fn(
            (campaignId: string, rows: readonly NewAccessReviewItem[]) =>
                Effect.sync(() => {
                    for (const row of rows) {
                        state.items.push(
                            itemRow({
                                id: `item-${String(state.items.length + 1)}`,
                                campaignId,
                                subjectUserId: row.subjectUserId,
                                subjectLabel: row.subjectLabel,
                                grantKind: row.grantKind,
                                grantRef: { ...row.grantRef },
                                grantSnapshot: { ...row.grantSnapshot },
                                grantKey: row.grantKey,
                                decision: null,
                                decidedBy: null,
                                decidedAt: null,
                                note: null,
                                appliedAt: null,
                                applyError: null,
                            })
                        )
                    }
                    return rows.length
                })
        ),
        findItems: vi.fn((campaignId: string) =>
            Effect.sync(() =>
                state.items.filter((row) => row.campaignId === campaignId)
            )
        ),
        findItem: vi.fn((campaignId: string, itemId: string) =>
            Effect.sync(
                () =>
                    state.items.find(
                        (row) =>
                            row.campaignId === campaignId && row.id === itemId
                    ) ?? null
            )
        ),
        setDecision: vi.fn(
            (input: {
                campaignId: string
                itemId: string
                decision: 'keep' | 'revoke' | 'flag'
                decidedBy: string
                decidedAt: Date
                note: string | null
            }) =>
                Effect.sync(() => {
                    const index = state.items.findIndex(
                        (row) =>
                            row.campaignId === input.campaignId &&
                            row.id === input.itemId
                    )
                    const current = state.items[index]
                    if (current === undefined) return null
                    const next: AccessReviewItemRow = {
                        ...current,
                        decision: input.decision,
                        decidedBy: input.decidedBy,
                        decidedAt: input.decidedAt,
                        note: input.note,
                    }
                    state.items[index] = next
                    return next
                })
        ),
        markApplied: vi.fn((itemId: string, appliedAt: Date) =>
            Effect.sync(() => {
                const index = state.items.findIndex((row) => row.id === itemId)
                const current = state.items[index]
                if (current === undefined) return
                state.items[index] = {
                    ...current,
                    appliedAt,
                    applyError: null,
                }
            })
        ),
        markFailed: vi.fn((itemId: string, error: string) =>
            Effect.sync(() => {
                const index = state.items.findIndex((row) => row.id === itemId)
                const current = state.items[index]
                if (current === undefined) return
                state.items[index] = {
                    ...current,
                    appliedAt: null,
                    applyError: error,
                }
            })
        ),
        itemFactsFor: vi.fn((campaignIds: readonly string[]) =>
            Effect.succeed(
                state.items
                    .filter((row) => campaignIds.includes(row.campaignId))
                    .map((row) => ({
                        campaignId: row.campaignId,
                        decision: row.decision,
                        appliedAt: row.appliedAt,
                        applyError: row.applyError,
                    }))
            )
        ),
        insertEvent: vi.fn((event: NewAccessReviewEvent) =>
            Effect.sync(() => {
                state.events.push(event)
            })
        ),
    }
    return { repository, state }
}

interface MemberFixture {
    userId: string
    name: string
    email: string
    role: string
    joinedAt: Date
}

interface AssignmentFixture {
    id: string
    subjectType: 'user' | 'organization'
    subjectId: string
    roleName: string
    roleLabel: string
    scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    scopeId: string | null
    effect: 'allow' | 'deny'
    createdAt: Date
}

function makeIdentity(
    options: {
        members?: readonly MemberFixture[]
        assignments?: readonly AssignmentFixture[]
        remove?: () => Effect.Effect<unknown, unknown>
        unassign?: () => Effect.Effect<unknown, unknown>
        organizations?: readonly { id: string; name: string }[]
        activeOrganizationId?: string | null
    } = {}
) {
    const members = options.members ?? [
        {
            userId: 'u-1',
            name: 'Ada Lovelace',
            email: 'ada@example.com',
            role: 'admin',
            joinedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
    ]
    const remove =
        options.remove ?? (() => Effect.succeed({ removed: true as const }))
    const unassign =
        options.unassign ?? (() => Effect.succeed({ revoked: true as const }))
    const removeMock = vi.fn(remove)
    const unassignMock = vi.fn(unassign)
    const effect = {
        organization: {
            list: vi.fn(() =>
                Effect.succeed({
                    data: options.organizations ?? [
                        { id: 'org-1', name: 'Acme' },
                    ],
                    activeOrganizationId:
                        options.activeOrganizationId === undefined
                            ? 'org-1'
                            : options.activeOrganizationId,
                })
            ),
            get: vi.fn(() =>
                Effect.succeed({ id: 'org-1', name: 'Acme', slug: 'acme' })
            ),
            members: {
                list: vi.fn(() => Effect.succeed({ data: members })),
                remove: removeMock,
            },
        },
        role: {
            assignments: vi.fn(() =>
                Effect.succeed({ data: options.assignments ?? [] })
            ),
            unassign: unassignMock,
        },
    }
    return {
        service: { effect } as unknown as IdentityReadsPort['Service'],
        remove: removeMock,
        unassign: unassignMock,
    }
}

function makeAudit() {
    const recordQuietly = vi.fn(() => Effect.void)
    return {
        service: {
            recordQuietly,
        } as unknown as PlatformAuditService['Service'],
        recordQuietly,
    }
}

function makeService(input: {
    campaign: AccessReviewCampaignRow
    items?: readonly AccessReviewItemRow[]
    identity?: ReturnType<typeof makeIdentity>
    audit?: ReturnType<typeof makeAudit>
}) {
    const store = makeRepository(input)
    const identity = input.identity ?? makeIdentity()
    const audit = input.audit ?? makeAudit()
    const service = provideTo(new AccessReviewService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(AccessReviewRepository, store.repository),
            Effect.provideService(IdentityReadsPort, identity.service),
            Effect.provideService(PlatformAuditService, audit.service),
            Effect.provideService(PlatformAuditRepository, {} as never),
            Effect.provideService(ServiceClients, {} as never),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never)
        )
    )
    return { service, store, identity, audit }
}

describe('AccessReviewService completion', () => {
    it('refuses to complete while an item has no decision', async () => {
        const { service, store, identity } = makeService({
            campaign: campaignRow(),
            items: [itemRow({ decision: null })],
        })
        const outcome = await Effect.runPromise(
            Effect.result(
                service.complete(
                    { id: 'u-admin', label: 'Admin' },
                    'campaign-1'
                )
            )
        )
        expect(Result.isFailure(outcome)).toBe(true)
        if (Result.isFailure(outcome)) {
            expect(outcome.failure._tag).toBe('AccessReviewUndecidedError')
        }
        expect(identity.remove).not.toHaveBeenCalled()
        expect(store.state.campaigns[0]?.status).toBe('active')
    })

    it('persists a failed revoke, keeps the campaign active and returns the failing item', async () => {
        const identity = makeIdentity({
            remove: () =>
                Effect.fail(new Error('identity refused the removal')),
        })
        const { service, store, audit } = makeService({
            campaign: campaignRow(),
            items: [
                itemRow({
                    grantKind: 'organization_member',
                    grantRef: {
                        organizationId: 'org-1',
                        role: 'admin',
                        scopeType: 'organization',
                        scopeId: null,
                        grantId: null,
                    },
                    grantSnapshot: {
                        ...grantSnapshot,
                        kind: 'organization_member',
                        role: 'admin',
                        scope: 'organization',
                        source: 'membership',
                    },
                    decision: 'revoke',
                }),
            ],
            identity,
        })
        const result = await Effect.runPromise(
            service.complete({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(result.outcome).toBe('partial')
        expect(result.failed).toEqual([
            {
                itemId: 'item-1',
                subjectLabel: 'Ada Lovelace',
                error: 'identity refused the removal',
            },
        ])
        expect(result.campaign.status).toBe('active')
        expect(store.state.items[0]?.applyError).toBe(
            'identity refused the removal'
        )
        expect(store.state.campaigns[0]?.status).toBe('active')
        expect(store.state.events.map((event) => event.kind)).toContain(
            'apply-failed'
        )
        expect(audit.recordQuietly).not.toHaveBeenCalled()
    })

    it('retries only the revokes that have not applied', async () => {
        const identity = makeIdentity()
        const {
            service,
            store,
            identity: spies,
        } = makeService({
            campaign: campaignRow(),
            items: [
                itemRow({
                    id: 'item-applied',
                    grantKey: 'applied',
                    decision: 'revoke',
                    appliedAt: new Date('2026-12-09T00:00:00.000Z'),
                }),
                itemRow({
                    id: 'item-pending',
                    grantKey: 'pending',
                    decision: 'revoke',
                    grantRef: { ...grantRef, grantId: 'grant-2' },
                }),
                itemRow({
                    id: 'item-kept',
                    grantKey: 'kept',
                    decision: 'keep',
                }),
            ],
            identity,
        })
        const result = await Effect.runPromise(
            service.retry({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(result.outcome).toBe('completed')
        expect(spies.unassign).toHaveBeenCalledTimes(1)
        expect(spies.unassign).toHaveBeenCalledWith({
            params: { id: 'grant-2' },
        })
        expect(store.state.campaigns[0]?.status).toBe('completed')
    })

    it('creates exactly one successor for a recurring campaign, with the clamped due date', async () => {
        const { service, store } = makeService({
            campaign: campaignRow({
                recurrence: 'monthly',
                dueAt: new Date('2026-01-31T09:00:00.000Z'),
            }),
            items: [itemRow({ decision: 'keep' })],
        })
        const first = await Effect.runPromise(
            service.complete({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(first.outcome).toBe('completed')
        expect(first.nextCampaignId).not.toBeNull()
        const inserted = store.state.campaigns.find(
            (row) => row.previousCampaignId === 'campaign-1'
        )
        expect(inserted?.dueAt?.toISOString()).toBe('2026-02-28T09:00:00.000Z')
        expect(inserted?.status).toBe('draft')

        const second = await Effect.runPromise(
            service.complete({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(second.nextCampaignId).toBe(inserted?.id ?? null)
        expect(
            store.state.campaigns.filter(
                (row) => row.previousCampaignId === 'campaign-1'
            )
        ).toHaveLength(1)
    })

    it('refuses to remove the last owner as a typed failure on the item', async () => {
        const identity = makeIdentity({
            members: [
                {
                    userId: 'u-1',
                    name: 'Ada Lovelace',
                    email: 'ada@example.com',
                    role: 'owner',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
        })
        const { service, store } = makeService({
            campaign: campaignRow(),
            items: [
                itemRow({
                    grantKind: 'organization_member',
                    grantRef: {
                        organizationId: 'org-1',
                        role: 'owner',
                        scopeType: 'organization',
                        scopeId: null,
                        grantId: null,
                    },
                    grantSnapshot: {
                        ...grantSnapshot,
                        kind: 'organization_member',
                        role: 'owner',
                        scope: 'organization',
                        source: 'membership',
                    },
                    decision: 'revoke',
                }),
            ],
            identity,
        })
        const result = await Effect.runPromise(
            service.complete({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(result.outcome).toBe('partial')
        expect(result.failed[0]?.error).toContain('last owner')
        expect(store.state.items[0]?.applyError).toContain('last owner')
        expect(identity.remove).not.toHaveBeenCalled()
    })
})

describe('AccessReviewService organization scope', () => {
    it('answers not-found for a campaign in another organization', async () => {
        const identity = makeIdentity({
            organizations: [
                { id: 'org-1', name: 'Acme' },
                { id: 'org-2', name: 'Other' },
            ],
            activeOrganizationId: 'org-2',
        })
        const { service } = makeService({
            campaign: campaignRow({ organizationId: 'org-1' }),
            items: [itemRow()],
            identity,
        })
        const outcome = await Effect.runPromise(
            Effect.result(service.get('campaign-1'))
        )
        expect(Result.isFailure(outcome)).toBe(true)
        if (Result.isFailure(outcome)) {
            expect(outcome.failure._tag).toBe('AccessReviewNotFoundError')
        }
    })
})

describe('AccessReviewService decisions', () => {
    it('refuses a reviewer revoking their own grant', async () => {
        const { service, store } = makeService({
            campaign: campaignRow(),
            items: [itemRow({ subjectUserId: 'u-admin' })],
        })
        const outcome = await Effect.runPromise(
            Effect.result(
                service.decide(
                    { id: 'u-admin', label: 'Admin' },
                    'campaign-1',
                    'item-1',
                    { decision: 'revoke' }
                )
            )
        )
        expect(Result.isFailure(outcome)).toBe(true)
        if (Result.isFailure(outcome)) {
            expect(outcome.failure._tag).toBe('AccessReviewSelfRevokeError')
        }
        expect(store.state.items[0]?.decision).toBe('keep')
    })

    it('refuses to decide a revoke for the last owner', async () => {
        const identity = makeIdentity({
            members: [
                {
                    userId: 'u-1',
                    name: 'Ada Lovelace',
                    email: 'ada@example.com',
                    role: 'owner',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
        })
        const { service, store } = makeService({
            campaign: campaignRow(),
            items: [
                itemRow({
                    grantKind: 'organization_member',
                    grantRef: {
                        organizationId: 'org-1',
                        role: 'owner',
                        scopeType: 'organization',
                        scopeId: null,
                        grantId: null,
                    },
                    grantSnapshot: {
                        ...grantSnapshot,
                        kind: 'organization_member',
                        role: 'owner',
                        scope: 'organization',
                        source: 'membership',
                    },
                    decision: null,
                }),
            ],
            identity,
        })
        const outcome = await Effect.runPromise(
            Effect.result(
                service.decide(
                    { id: 'u-admin', label: 'Admin' },
                    'campaign-1',
                    'item-1',
                    { decision: 'revoke' }
                )
            )
        )
        expect(Result.isFailure(outcome)).toBe(true)
        if (Result.isFailure(outcome)) {
            expect(outcome.failure._tag).toBe('AccessReviewLastOwnerError')
        }
        expect(store.state.items[0]?.decision).toBeNull()
    })

    it('records a decision and its event', async () => {
        const { service, store } = makeService({
            campaign: campaignRow(),
            items: [itemRow({ decision: null })],
        })
        const item = await Effect.runPromise(
            service.decide(
                { id: 'u-admin', label: 'Admin' },
                'campaign-1',
                'item-1',
                { decision: 'flag', note: 'Ask the manager' }
            )
        )
        expect(item.decision).toBe('flag')
        expect(item.note).toBe('Ask the manager')
        expect(store.state.items[0]?.decidedBy).toBe('u-admin')
        expect(
            store.state.events.find(
                (event) => event.kind === 'decision-recorded'
            )?.detail
        ).toMatchObject({ decision: 'flag', previous: null })
    })
})

describe('AccessReviewService start', () => {
    it('snapshots members and platform role grants once, deterministically', async () => {
        const identity = makeIdentity({
            assignments: [
                {
                    id: 'grant-1',
                    subjectType: 'user',
                    subjectId: 'u-2',
                    roleName: 'release-manager',
                    roleLabel: 'Release manager',
                    scope: 'global',
                    scopeId: null,
                    effect: 'allow',
                    createdAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
            members: [
                {
                    userId: 'u-1',
                    name: 'Ada Lovelace',
                    email: 'ada@example.com',
                    role: 'admin',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
                {
                    userId: 'u-2',
                    name: 'Grace Hopper',
                    email: 'grace@example.com',
                    role: 'member',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
        })
        const { service, store } = makeService({
            campaign: campaignRow({ status: 'draft', startedAt: null }),
            identity,
        })
        const detail = await Effect.runPromise(
            service.start({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(detail.campaign.status).toBe('active')
        expect(detail.items).toHaveLength(3)
        expect(detail.items.map((row) => row.subjectLabel)).toEqual([
            'Ada Lovelace',
            'Grace Hopper',
            'Grace Hopper',
        ])
        expect(detail.items.map((row) => row.grantKind)).toEqual(
            expect.arrayContaining([
                'organization_member',
                'organization_member',
                'role_grant',
            ])
        )
        expect(store.state.campaigns[0]?.startedAt).not.toBeNull()
    })

    it('returns the existing snapshot when start is retried while active', async () => {
        const { service, store, identity } = makeService({
            campaign: campaignRow({ status: 'active' }),
            items: [itemRow()],
        })
        const detail = await Effect.runPromise(
            service.start({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(detail.items).toHaveLength(1)
        expect(store.repository.insertItems).not.toHaveBeenCalled()
        expect(identity.remove).not.toHaveBeenCalled()
    })
})

describe('AccessReviewService list', () => {
    it('counts each campaign from its own items', async () => {
        const { service } = makeService({
            campaign: campaignRow(),
            items: [
                itemRow({ id: 'i-1', decision: 'keep' }),
                itemRow({ id: 'i-2', decision: null }),
                itemRow({
                    id: 'i-3',
                    decision: 'revoke',
                    appliedAt: new Date('2026-12-10T00:00:00.000Z'),
                }),
            ],
        })
        const page = await Effect.runPromise(service.list({ limit: 25 }))
        expect(page.items).toHaveLength(1)
        expect(page.items[0]?.counts).toMatchObject({
            total: 3,
            decided: 2,
            keep: 1,
            revoke: 1,
            undecided: 1,
            applied: 1,
        })
        expect(page.items[0]?.overdue).toBe(false)
    })
})

describe('AccessReviewService export', () => {
    it('returns a stable hash over the canonical evidence body', async () => {
        const { service } = makeService({
            campaign: campaignRow(),
            items: [itemRow()],
        })
        const first = await Effect.runPromise(
            service.export('campaign-1', 'json')
        )
        const second = await Effect.runPromise(
            service.export('campaign-1', 'json')
        )
        expect(first.contentHash).toBe(second.contentHash)
        expect(first.contentHash).toMatch(/^[a-f0-9]{64}$/)
        expect(first.content).toContain('"campaign"')
        expect(first.content).toContain('"items"')
        expect(first.content).toContain(first.contentHash)
    })
})
