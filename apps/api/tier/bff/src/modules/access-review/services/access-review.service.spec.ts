import { Effect, Result } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import type {
    AccessReviewCampaignRow,
    AccessReviewItemRow,
    AccessReviewReminderRow,
} from '@deployer/schema/global/identity/access-review'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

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
    type NewAccessReviewReminder,
    type ProjectCollaboratorAccessRow,
    type ProjectGroupGrantAccessRow,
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
    groupName: null,
    effect: 'allow' as const,
    source: 'authz',
    lastUsedAt: null,
    revocable: true,
    revokeBlockedReason: null,
}

const PLATFORM_ROLE_REASON =
    'This holder keeps the role through the platform role on their account; change it on the person screen. The review cannot revoke it.'

function campaignRow(
    overrides: Partial<AccessReviewCampaignRow> = {}
): AccessReviewCampaignRow {
    return {
        id: 'campaign-1',
        organizationId: 'org-1',
        name: 'Q4 owners',
        scope: 'organization',
        projectId: null,
        roleId: null,
        roleName: null,
        status: 'active',
        recurrence: 'none',
        dueAt: new Date('2026-12-20T00:00:00.000Z'),
        reviewerUserIds: ['u-admin'],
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
    reminders: AccessReviewReminderRow[]
}

/** A small in-memory store: enough to exercise the state machine without a database. */
function makeRepository(initial: {
    campaign: AccessReviewCampaignRow
    items?: readonly AccessReviewItemRow[]
    collaborators?: readonly ProjectCollaboratorAccessRow[]
    groupGrants?: readonly ProjectGroupGrantAccessRow[]
}) {
    const state: RepoState = {
        campaigns: [initial.campaign],
        items: [...(initial.items ?? [])],
        events: [],
        reminders: [],
    }
    let nextId = state.campaigns.length + 1
    let nextReminderId = 1
    const repository: AccessReviewRepositoryShape = {
        insertCampaign: vi.fn((row: NewAccessReviewCampaign) =>
            Effect.sync(() => {
                const inserted = campaignRow({
                    id: `campaign-${String(nextId)}`,
                    organizationId: row.organizationId,
                    name: row.name,
                    scope: row.scope,
                    projectId: row.projectId,
                    roleId: row.roleId,
                    roleName: row.roleName,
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
        listProjectCollaborators: vi.fn((_projectId: string) =>
            Effect.sync(() => {
                return [...(initial.collaborators ?? [])]
            })
        ),
        listProjectGroupGrants: vi.fn((_projectId: string) =>
            Effect.sync(() => {
                return [...(initial.groupGrants ?? [])]
            })
        ),
        insertReminder: vi.fn((row: NewAccessReviewReminder) =>
            Effect.sync(() => {
                const inserted: AccessReviewReminderRow = {
                    id: `reminder-${String(nextReminderId)}`,
                    campaignId: row.campaignId,
                    requestedBy: row.requestedBy,
                    status: row.status,
                    dependency: row.dependency,
                    reason: row.reason,
                    createdAt: new Date('2026-12-10T12:00:00.000Z'),
                }
                nextReminderId += 1
                state.reminders.push(inserted)
                return inserted
            })
        ),
        listReminders: vi.fn((campaignId: string) =>
            Effect.sync(() =>
                state.reminders.filter((row) => row.campaignId === campaignId)
            )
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
    roleId?: string
    roleName: string
    roleLabel: string
    scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    scopeId: string | null
    effect: 'allow' | 'deny'
    createdAt: Date
}

interface RoleFixture {
    id: string
    name: string
    label?: string
    isSystem?: boolean
    source?: string
}

interface DirectoryUserFixture {
    id: string
    name: string
    email: string
    role?: string
}

type UserListInputFixture = {
    readonly query: {
        readonly limit: number
        readonly offset: number
        readonly filter?: unknown
    }
}

function makeIdentity(
    options: {
        members?: readonly MemberFixture[]
        assignments?: readonly AssignmentFixture[]
        roles?: readonly RoleFixture[]
        platformUsers?: readonly DirectoryUserFixture[]
        userList?: (
            input: UserListInputFixture
        ) => Effect.Effect<unknown, unknown>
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
        {
            userId: 'u-admin',
            name: 'Admin Reviewer',
            email: 'admin@example.com',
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
    const roleListMock = vi.fn(() =>
        Effect.succeed({ data: options.roles ?? [] })
    )
    const assignmentsMock = vi.fn(() =>
        Effect.succeed({ data: options.assignments ?? [] })
    )
    /** Platform holders by default: the configured users, paged by offset/limit honestly. */
    const userListMock = vi.fn(
        options.userList ??
            ((input: UserListInputFixture) => {
                const all = options.platformUsers ?? []
                const page = all.slice(
                    input.query.offset,
                    input.query.offset + input.query.limit
                )
                return Effect.succeed({
                    data: page,
                    meta: {
                        hasMore: input.query.offset + page.length < all.length,
                    },
                })
            })
    )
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
            list: roleListMock,
            assignments: assignmentsMock,
            unassign: unassignMock,
        },
        user: {
            list: userListMock,
        },
    }
    return {
        service: { effect } as unknown as IdentityReadsPort['Service'],
        remove: removeMock,
        unassign: unassignMock,
        roleList: roleListMock,
        assignments: assignmentsMock,
        userList: userListMock,
    }
}

/** The grouped usage read, answered from a fixed map (absent id = no recorded activity). */
function makeLatestActivity(byActor: ReadonlyMap<string, Date> = new Map()) {
    const latestActivityByActor = vi.fn((userIds: readonly string[]) =>
        Effect.succeed(
            new Map(
                userIds.flatMap((id) => {
                    const at = byActor.get(id)
                    return at === undefined ? [] : [[id, at] as const]
                })
            )
        )
    )
    return {
        service: {
            latestActivityByActor,
        } as unknown as PlatformAuditRepository['Service'],
        latestActivityByActor,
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
    collaborators?: readonly ProjectCollaboratorAccessRow[]
    groupGrants?: readonly ProjectGroupGrantAccessRow[]
    identity?: ReturnType<typeof makeIdentity>
    audit?: ReturnType<typeof makeAudit>
    latestActivity?: ReadonlyMap<string, Date>
    auditRepository?: ReturnType<typeof makeLatestActivity>
}) {
    const store = makeRepository(input)
    const identity = input.identity ?? makeIdentity()
    const audit = input.audit ?? makeAudit()
    const auditRepository =
        input.auditRepository ??
        makeLatestActivity(input.latestActivity ?? new Map())
    const service = provideTo(new AccessReviewService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(AccessReviewRepository, store.repository),
            Effect.provideService(IdentityReadsPort, identity.service),
            Effect.provideService(PlatformAuditService, audit.service),
            Effect.provideService(
                PlatformAuditRepository,
                auditRepository.service
            ),
            Effect.provideService(DatabasePort, {} as never)
        )
    )
    return { service, store, identity, audit, auditRepository }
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
                {
                    userId: 'u-admin',
                    name: 'Admin Reviewer',
                    email: 'admin@example.com',
                    role: 'admin',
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
                {
                    userId: 'u-admin',
                    name: 'Admin Reviewer',
                    email: 'admin@example.com',
                    role: 'admin',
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
            campaign: campaignRow({
                status: 'draft',
                startedAt: null,
                reviewerUserIds: ['u-1'],
            }),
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
        const identity = makeIdentity({ members: [] })
        const {
            service,
            store,
            identity: spies,
        } = makeService({
            campaign: campaignRow({ status: 'active' }),
            items: [itemRow()],
            identity,
        })
        const detail = await Effect.runPromise(
            service.start({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(detail.items).toHaveLength(1)
        expect(store.repository.insertItems).not.toHaveBeenCalled()
        expect(spies.remove).not.toHaveBeenCalled()
    })

    it('refuses to start a draft when no named reviewer is currently capable, writing nothing', async () => {
        const cases = [
            {
                campaign: campaignRow({
                    status: 'draft',
                    startedAt: null,
                    reviewerUserIds: ['u-member'],
                }),
                identity: makeIdentity({
                    members: [
                        {
                            userId: 'u-member',
                            name: 'Downgraded Member',
                            email: 'member@example.com',
                            role: 'member',
                            joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                        },
                    ],
                }),
            },
            {
                campaign: campaignRow({
                    status: 'draft',
                    startedAt: null,
                    reviewerUserIds: ['u-removed', 'u-member'],
                }),
                identity: makeIdentity({
                    members: [
                        {
                            userId: 'u-member',
                            name: 'Downgraded Member',
                            email: 'member@example.com',
                            role: 'member',
                            joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                        },
                    ],
                }),
            },
        ] as const
        for (const entry of cases) {
            const { service, store, identity } = makeService(entry)
            const outcome = await Effect.runPromise(
                Effect.result(
                    service.start(
                        { id: 'u-admin', label: 'Admin' },
                        'campaign-1'
                    )
                )
            )
            expect(Result.isFailure(outcome)).toBe(true)
            if (Result.isFailure(outcome)) {
                expect(outcome.failure._tag).toBe(
                    'AccessReviewReviewerCapabilityError'
                )
                if (
                    outcome.failure._tag ===
                    'AccessReviewReviewerCapabilityError'
                ) {
                    expect(outcome.failure.kind).toBe('forbidden')
                    expect(outcome.failure.publicMessage()).toContain(
                        'No named reviewer can currently review'
                    )
                }
            }
            expect(store.repository.insertItems).not.toHaveBeenCalled()
            expect(store.repository.updateCampaign).not.toHaveBeenCalled()
            expect(store.repository.insertEvent).not.toHaveBeenCalled()
            expect(store.state.items).toHaveLength(0)
            expect(store.state.campaigns[0]?.status).toBe('draft')
            expect(store.state.campaigns[0]?.startedAt).toBeNull()
            expect(identity.assignments).not.toHaveBeenCalled()
            expect(identity.roleList).not.toHaveBeenCalled()
            expect(identity.userList).not.toHaveBeenCalled()
        }
    })
})

describe('AccessReviewService list', () => {
    it('counts each campaign from its own items', async () => {
        const { service } = makeService({
            campaign: campaignRow({
                dueAt: new Date('2099-01-01T00:00:00.000Z'),
            }),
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

describe('AccessReviewService role-scoped campaigns', () => {
    const roleCampaign = (
        overrides: Partial<AccessReviewCampaignRow> = {}
    ): AccessReviewCampaignRow =>
        campaignRow({
            scope: 'role',
            projectId: null,
            roleId: 'role-1',
            roleName: 'release-manager',
            ...overrides,
        })

    it('resolves the role at create and persists its id, slug and a null project', async () => {
        const identity = makeIdentity({
            roles: [
                {
                    id: 'role-1',
                    name: 'release-manager',
                    label: 'Release manager',
                    isSystem: false,
                },
            ],
        })
        const { service, store } = makeService({
            campaign: campaignRow(),
            identity,
        })
        const detail = await Effect.runPromise(
            service.create(
                { id: 'u-admin', label: 'Admin' },
                {
                    name: 'Release managers',
                    scope: 'role',
                    roleId: 'role-1',
                    recurrence: 'none',
                    reviewerUserIds: ['u-1'],
                }
            )
        )
        expect(identity.roleList).toHaveBeenCalledWith({ query: {} })
        expect(detail.campaign).toMatchObject({
            scope: 'role',
            projectId: null,
            roleId: 'role-1',
            roleName: 'release-manager',
            status: 'draft',
        })
        const inserted = store.state.campaigns.find(
            (row) => row.id !== 'campaign-1'
        )
        expect(inserted).toMatchObject({
            scope: 'role',
            projectId: null,
            roleId: 'role-1',
            roleName: 'release-manager',
        })
    })

    it('refuses an unknown role at create, before writing anything', async () => {
        const identity = makeIdentity({
            roles: [{ id: 'role-1', name: 'release-manager', isSystem: false }],
        })
        const { service, store } = makeService({
            campaign: campaignRow(),
            identity,
        })
        const outcome = await Effect.runPromise(
            Effect.result(
                service.create(
                    { id: 'u-admin', label: 'Admin' },
                    {
                        name: 'Ghost role',
                        scope: 'role',
                        roleId: 'ghost-role',
                        recurrence: 'none',
                        reviewerUserIds: ['u-1'],
                    }
                )
            )
        )
        expect(Result.isFailure(outcome)).toBe(true)
        if (Result.isFailure(outcome)) {
            expect(outcome.failure._tag).toBe('AccessReviewNotFoundError')
        }
        expect(store.repository.insertCampaign).not.toHaveBeenCalled()
        expect(store.state.campaigns).toHaveLength(1)
    })

    it('snapshots a custom role from its assignments, with usage and revocable rows', async () => {
        const identity = makeIdentity({
            roles: [
                {
                    id: 'role-1',
                    name: 'release-manager',
                    label: 'Release manager',
                    isSystem: false,
                },
            ],
            members: [
                {
                    userId: 'u-2',
                    name: 'Grace Hopper',
                    email: 'grace@example.com',
                    role: 'member',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
                {
                    userId: 'u-3',
                    name: 'Alan Turing',
                    email: 'alan@example.com',
                    role: 'member',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
                {
                    userId: 'u-admin',
                    name: 'Admin Reviewer',
                    email: 'admin@example.com',
                    role: 'admin',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
            assignments: [
                {
                    id: 'grant-1',
                    subjectType: 'user',
                    subjectId: 'u-2',
                    roleId: 'role-1',
                    roleName: 'release-manager',
                    roleLabel: 'Release manager',
                    scope: 'global',
                    scopeId: null,
                    effect: 'allow',
                    createdAt: new Date('2026-01-01T00:00:00.000Z'),
                },
                {
                    id: 'grant-2',
                    subjectType: 'user',
                    subjectId: 'u-3',
                    roleId: 'role-1',
                    roleName: 'release-manager',
                    roleLabel: 'Release manager',
                    scope: 'global',
                    scopeId: null,
                    effect: 'allow',
                    createdAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
        })
        const { service, auditRepository } = makeService({
            campaign: roleCampaign({ status: 'draft', startedAt: null }),
            identity,
            latestActivity: new Map([
                ['u-2', new Date('2026-12-05T10:00:00.000Z')],
            ]),
        })
        const detail = await Effect.runPromise(
            service.start({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(identity.assignments).toHaveBeenCalledWith({
            query: { roleId: 'role-1' },
        })
        // `user.role` holders are always enumerated now: a custom authz role can never
        // appear there, so the (empty) read adds no items — but it is still asked, because
        // a legacy platform role's catalogue row cannot be trusted to say so up front.
        expect(identity.userList).toHaveBeenCalledWith({
            query: {
                limit: 100,
                offset: 0,
                filter: {
                    role: { operator: 'eq', value: 'release-manager' },
                },
            },
        })
        expect(auditRepository.latestActivityByActor).toHaveBeenCalledWith([
            'u-2',
            'u-3',
        ])
        expect(detail.items).toHaveLength(2)
        const grace = detail.items.find((item) => item.subjectUserId === 'u-2')
        const alan = detail.items.find((item) => item.subjectUserId === 'u-3')
        expect(grace?.grantSnapshot).toMatchObject({
            kind: 'role_grant',
            scope: 'platform',
            source: 'authz',
            lastUsedAt: '2026-12-05T10:00:00.000Z',
            revocable: true,
            revokeBlockedReason: null,
        })
        // No audit row is "no recorded activity", never a guessed date.
        expect(alan?.grantSnapshot.lastUsedAt).toBeNull()
        expect(alan?.grantSnapshot.revocable).toBe(true)
    })

    it('snapshots user.role holders of a non-system legacy platform role', async () => {
        // The defect this pins: a legacy `roles` row has `isSystem: false`, yet accounts
        // can hold it through `user.role`. The snapshot must still freeze those holders;
        // gating enumeration on `isSystem` silently listed none of them.
        const identity = makeIdentity({
            roles: [
                {
                    id: 'role-legacy',
                    name: 'operator',
                    label: 'Operator',
                    isSystem: false,
                },
            ],
            members: [
                {
                    userId: 'u-admin',
                    name: 'Admin Reviewer',
                    email: 'admin@example.com',
                    role: 'admin',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
            assignments: [],
            platformUsers: [
                {
                    id: 'u-9',
                    name: 'Legacy Holder',
                    email: 'legacy@example.com',
                    role: 'operator',
                },
            ],
        })
        const { service } = makeService({
            campaign: roleCampaign({
                status: 'draft',
                startedAt: null,
                roleId: 'role-legacy',
                roleName: 'operator',
            }),
            identity,
        })
        const detail = await Effect.runPromise(
            service.start({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(identity.userList).toHaveBeenCalledWith({
            query: {
                limit: 100,
                offset: 0,
                filter: { role: { operator: 'eq', value: 'operator' } },
            },
        })
        expect(detail.items).toHaveLength(1)
        expect(detail.items[0]?.grantKind).toBe('platform_role')
        expect(detail.items[0]?.subjectUserId).toBe('u-9')
        expect(detail.items[0]?.grantSnapshot).toMatchObject({
            kind: 'platform_role',
            role: 'operator',
            roleLabel: 'Operator',
            name: 'Legacy Holder',
            email: 'legacy@example.com',
            scope: 'platform',
            source: 'user.role',
            revocable: false,
            revokeBlockedReason: PLATFORM_ROLE_REASON,
        })
        expect(detail.items[0]?.grantRef).toEqual({
            organizationId: 'org-1',
            role: 'operator',
            scopeType: 'platform',
            scopeId: null,
            grantId: null,
        })
    })

    it('still enumerates user.role holders by the campaign role name when the role row is gone', async () => {
        const identity = makeIdentity({
            roles: [],
            members: [
                {
                    userId: 'u-admin',
                    name: 'Admin Reviewer',
                    email: 'admin@example.com',
                    role: 'admin',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
            assignments: [],
            platformUsers: [
                {
                    id: 'u-10',
                    name: 'Gone Role Holder',
                    email: 'gone@example.com',
                    role: 'legacy-operator',
                },
            ],
        })
        const { service } = makeService({
            campaign: roleCampaign({
                status: 'draft',
                startedAt: null,
                roleId: 'role-gone',
                roleName: 'legacy-operator',
            }),
            identity,
        })
        const detail = await Effect.runPromise(
            service.start({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(identity.userList).toHaveBeenCalledWith({
            query: {
                limit: 100,
                offset: 0,
                filter: {
                    role: { operator: 'eq', value: 'legacy-operator' },
                },
            },
        })
        expect(detail.items).toHaveLength(1)
        expect(detail.items[0]?.grantKind).toBe('platform_role')
        expect(detail.items[0]?.grantSnapshot.role).toBe('legacy-operator')
    })

    it('also freezes platform-role holders of a system role, paged, without double-counting', async () => {
        const identity = makeIdentity({
            roles: [
                { id: 'role-1', name: 'admin', label: 'Admin', isSystem: true },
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
                    role: 'admin',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
                {
                    userId: 'u-admin',
                    name: 'Admin Reviewer',
                    email: 'admin@example.com',
                    role: 'admin',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
            assignments: [
                {
                    id: 'grant-1',
                    subjectType: 'user',
                    subjectId: 'u-1',
                    roleId: 'role-1',
                    roleName: 'admin',
                    roleLabel: 'Admin',
                    scope: 'global',
                    scopeId: null,
                    effect: 'allow',
                    createdAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
            userList: (input) =>
                Effect.succeed(
                    input.query.offset === 0
                        ? {
                              data: [
                                  {
                                      id: 'u-1',
                                      name: 'Ada Lovelace',
                                      email: 'ada@example.com',
                                      role: 'admin',
                                  },
                              ],
                              meta: { hasMore: true },
                          }
                        : {
                              data: [
                                  {
                                      id: 'u-2',
                                      name: 'Grace Hopper',
                                      email: 'grace@example.com',
                                      role: 'admin',
                                  },
                              ],
                              meta: { hasMore: false },
                          }
                ),
        })
        const { service } = makeService({
            campaign: roleCampaign({
                status: 'draft',
                startedAt: null,
                roleName: 'admin',
            }),
            identity,
            latestActivity: new Map([
                ['u-2', new Date('2026-12-06T09:00:00.000Z')],
            ]),
        })
        const detail = await Effect.runPromise(
            service.start({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(identity.userList).toHaveBeenNthCalledWith(1, {
            query: {
                limit: 100,
                offset: 0,
                filter: { role: { operator: 'eq', value: 'admin' } },
            },
        })
        expect(identity.userList).toHaveBeenNthCalledWith(2, {
            query: {
                limit: 100,
                offset: 1,
                filter: { role: { operator: 'eq', value: 'admin' } },
            },
        })
        // Ada holds the role both ways: two legitimate rows, distinct keys, no dedupe.
        expect(detail.items).toHaveLength(3)
        expect(new Set(detail.items.map((item) => item.grantKey)).size).toBe(3)
        const platformItems = detail.items.filter(
            (item) => item.grantKind === 'platform_role'
        )
        expect(platformItems.map((item) => item.subjectUserId).sort()).toEqual([
            'u-1',
            'u-2',
        ])
        for (const item of platformItems) {
            expect(item.grantRef).toEqual({
                organizationId: 'org-1',
                role: 'admin',
                scopeType: 'platform',
                scopeId: null,
                grantId: null,
            })
            expect(item.grantSnapshot).toMatchObject({
                kind: 'platform_role',
                role: 'admin',
                scope: 'platform',
                source: 'user.role',
                revocable: false,
                revokeBlockedReason: PLATFORM_ROLE_REASON,
            })
        }
        const gracePlatform = platformItems.find(
            (item) => item.subjectUserId === 'u-2'
        )
        expect(gracePlatform?.grantSnapshot.lastUsedAt).toBe(
            '2026-12-06T09:00:00.000Z'
        )
        const adaGrant = detail.items.find(
            (item) => item.grantKind === 'role_grant'
        )
        expect(adaGrant?.grantSnapshot.revocable).toBe(true)
        expect(adaGrant?.grantSnapshot.lastUsedAt).toBeNull()
    })

    it('refuses a platform-holder listing that never ends, instead of paging forever', async () => {
        const identity = makeIdentity({
            roles: [
                { id: 'role-1', name: 'admin', label: 'Admin', isSystem: true },
            ],
            userList: () =>
                Effect.succeed({
                    data: [
                        {
                            id: 'u-1',
                            name: 'Ada Lovelace',
                            email: 'ada@example.com',
                            role: 'admin',
                        },
                    ],
                    meta: { hasMore: true },
                }),
        })
        const { service, store } = makeService({
            campaign: roleCampaign({
                status: 'draft',
                startedAt: null,
                roleName: 'admin',
            }),
            identity,
        })
        const outcome = await Effect.runPromise(
            Effect.result(
                service.start({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
            )
        )
        expect(Result.isFailure(outcome)).toBe(true)
        if (Result.isFailure(outcome)) {
            expect(outcome.failure._tag).toBe(
                'AccessReviewIdentityUnavailableError'
            )
        }
        expect(identity.userList).toHaveBeenCalledTimes(100)
        expect(store.state.items).toHaveLength(0)
        expect(store.state.campaigns[0]?.status).toBe('draft')
    })

    it('refuses a role-scope revoke with no reason, and records one when given', async () => {
        const { service, store } = makeService({
            campaign: roleCampaign(),
            items: [itemRow({ decision: null })],
        })
        for (const note of [undefined, '   '] as const) {
            const outcome = await Effect.runPromise(
                Effect.result(
                    service.decide(
                        { id: 'u-admin', label: 'Admin' },
                        'campaign-1',
                        'item-1',
                        { decision: 'revoke', note }
                    )
                )
            )
            expect(Result.isFailure(outcome)).toBe(true)
            if (Result.isFailure(outcome)) {
                expect(outcome.failure._tag).toBe(
                    'AccessReviewReasonRequiredError'
                )
            }
            expect(store.state.items[0]?.decision).toBeNull()
        }
        const decided = await Effect.runPromise(
            service.decide(
                { id: 'u-admin', label: 'Admin' },
                'campaign-1',
                'item-1',
                { decision: 'revoke', note: 'Left the release team' }
            )
        )
        expect(decided.decision).toBe('revoke')
        expect(decided.note).toBe('Left the release team')
    })

    it('still allows an organization-scope revoke without a note', async () => {
        const { service } = makeService({
            campaign: campaignRow(),
            items: [itemRow({ decision: null })],
        })
        const decided = await Effect.runPromise(
            service.decide(
                { id: 'u-admin', label: 'Admin' },
                'campaign-1',
                'item-1',
                { decision: 'revoke' }
            )
        )
        expect(decided.decision).toBe('revoke')
        expect(decided.note).toBeNull()
    })
})

describe('AccessReviewService reviewer directory and create validation', () => {
    it('returns the active organization directory sorted by name with role labels', async () => {
        const identity = makeIdentity({
            members: [
                {
                    userId: 'u-2',
                    name: 'Grace Hopper',
                    email: 'grace@example.com',
                    role: 'owner',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
                {
                    userId: 'u-1',
                    name: 'Ada Lovelace',
                    email: 'ada@example.com',
                    role: 'admin',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
        })
        const { service } = makeService({ campaign: campaignRow(), identity })
        const answer = await Effect.runPromise(service.reviewers())
        expect(answer).toEqual({
            organizationId: 'org-1',
            reviewers: [
                {
                    id: 'u-1',
                    name: 'Ada Lovelace',
                    email: 'ada@example.com',
                    role: 'admin',
                    roleLabel: 'Admin',
                    canReview: true,
                    reviewBlockedReason: null,
                },
                {
                    id: 'u-2',
                    name: 'Grace Hopper',
                    email: 'grace@example.com',
                    role: 'owner',
                    roleLabel: 'Owner',
                    canReview: true,
                    reviewBlockedReason: null,
                },
            ],
        })
    })

    it('answers an explicit null organization and empty list without an active org', async () => {
        const identity = makeIdentity({ organizations: [] })
        const { service } = makeService({ campaign: campaignRow(), identity })
        const answer = await Effect.runPromise(service.reviewers())
        expect(answer).toEqual({ organizationId: null, reviewers: [] })
    })

    it('refuses create with no reviewer, unknown reviewer, and dedupes valid ids', async () => {
        const identity = makeIdentity()
        const { service, store } = makeService({
            campaign: campaignRow(),
            identity,
        })
        const empty = await Effect.runPromise(
            Effect.result(
                service.create(
                    { id: 'u-admin', label: 'Admin' },
                    {
                        name: 'No reviewers',
                        scope: 'organization',
                        recurrence: 'none',
                        reviewerUserIds: [],
                    }
                )
            )
        )
        expect(Result.isFailure(empty)).toBe(true)
        if (Result.isFailure(empty)) {
            expect(empty.failure._tag).toBe('AccessReviewReviewerRequiredError')
        }

        const unknown = await Effect.runPromise(
            Effect.result(
                service.create(
                    { id: 'u-admin', label: 'Admin' },
                    {
                        name: 'Ghost reviewer',
                        scope: 'organization',
                        recurrence: 'none',
                        reviewerUserIds: ['u-1', 'u-ghost'],
                    }
                )
            )
        )
        expect(Result.isFailure(unknown)).toBe(true)
        if (Result.isFailure(unknown)) {
            expect(unknown.failure._tag).toBe(
                'AccessReviewUnknownReviewerError'
            )
        }
        expect(store.repository.insertCampaign).not.toHaveBeenCalled()

        const detail = await Effect.runPromise(
            service.create(
                { id: 'u-admin', label: 'Admin' },
                {
                    name: 'Deduped reviewers',
                    scope: 'organization',
                    recurrence: 'none',
                    reviewerUserIds: ['u-1', 'u-1'],
                }
            )
        )
        expect(detail.campaign.reviewerUserIds).toEqual(['u-1'])
        const created = store.state.events.find(
            (event) => event.kind === 'campaign-created'
        )
        expect(created?.detail).toMatchObject({
            reviewerUserIds: ['u-1'],
        })
    })
})

describe('AccessReviewService platform_role revokes', () => {
    const platformItem = (
        overrides: Partial<AccessReviewItemRow> = {}
    ): AccessReviewItemRow =>
        itemRow({
            grantKind: 'platform_role',
            grantRef: {
                organizationId: 'org-1',
                role: 'admin',
                scopeType: 'platform',
                scopeId: null,
                grantId: null,
            },
            grantSnapshot: {
                ...grantSnapshot,
                kind: 'platform_role',
                role: 'admin',
                roleLabel: 'Admin',
                scope: 'platform',
                source: 'user.role',
                revocable: false,
                revokeBlockedReason: PLATFORM_ROLE_REASON,
            },
            decision: 'revoke',
            note: 'no longer an administrator',
            ...overrides,
        })

    const roleCampaignRow = (): AccessReviewCampaignRow =>
        campaignRow({
            scope: 'role',
            projectId: null,
            roleId: 'role-1',
            roleName: 'admin',
        })

    it('writes the blocked reason, calls no identity write, and stays partial', async () => {
        const identity = makeIdentity()
        const { service, store, audit } = makeService({
            campaign: roleCampaignRow(),
            items: [platformItem()],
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
                error: PLATFORM_ROLE_REASON,
            },
        ])
        expect(store.state.items[0]?.applyError).toBe(PLATFORM_ROLE_REASON)
        expect(store.state.items[0]?.appliedAt).toBeNull()
        expect(result.campaign.status).toBe('active')
        expect(identity.unassign).not.toHaveBeenCalled()
        expect(identity.remove).not.toHaveBeenCalled()
        expect(audit.recordQuietly).not.toHaveBeenCalled()
    })

    it('falls back to the plain block when the snapshot froze no reason', async () => {
        const identity = makeIdentity()
        const { service, store } = makeService({
            campaign: roleCampaignRow(),
            items: [
                platformItem({
                    grantSnapshot: {
                        ...grantSnapshot,
                        kind: 'platform_role',
                        role: 'admin',
                        roleLabel: 'Admin',
                        scope: 'platform',
                        source: 'user.role',
                        revocable: false,
                        revokeBlockedReason: null,
                    },
                }),
            ],
            identity,
        })
        const result = await Effect.runPromise(
            service.complete({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )
        expect(result.outcome).toBe('partial')
        expect(store.state.items[0]?.applyError).toBe(
            'the platform role cannot be revoked from a review'
        )
        expect(identity.unassign).not.toHaveBeenCalled()
        expect(identity.remove).not.toHaveBeenCalled()
    })
})

describe('AccessReviewService reviewer gate', () => {
    it('refuses decide, complete, retry and cancel for a non-reviewer before state checks', async () => {
        const { service, store } = makeService({
            campaign: campaignRow({ reviewerUserIds: ['u-other'] }),
            items: [itemRow({ decision: null })],
        })
        const actor = { id: 'u-admin', label: 'Admin' }
        const decideOutcome = await Effect.runPromise(
            Effect.result(
                service.decide(actor, 'campaign-1', 'item-1', {
                    decision: 'keep',
                })
            )
        )
        expect(Result.isFailure(decideOutcome)).toBe(true)
        if (Result.isFailure(decideOutcome)) {
            expect(decideOutcome.failure._tag).toBe(
                'AccessReviewNotReviewerError'
            )
        }
        const completeOutcome = await Effect.runPromise(
            Effect.result(service.complete(actor, 'campaign-1'))
        )
        expect(Result.isFailure(completeOutcome)).toBe(true)
        if (Result.isFailure(completeOutcome)) {
            expect(completeOutcome.failure._tag).toBe(
                'AccessReviewNotReviewerError'
            )
        }
        const retryOutcome = await Effect.runPromise(
            Effect.result(service.retry(actor, 'campaign-1'))
        )
        expect(Result.isFailure(retryOutcome)).toBe(true)
        if (Result.isFailure(retryOutcome)) {
            expect(retryOutcome.failure._tag).toBe(
                'AccessReviewNotReviewerError'
            )
        }
        const cancelOutcome = await Effect.runPromise(
            Effect.result(service.cancel(actor, 'campaign-1'))
        )
        expect(Result.isFailure(cancelOutcome)).toBe(true)
        if (Result.isFailure(cancelOutcome)) {
            expect(cancelOutcome.failure._tag).toBe(
                'AccessReviewNotReviewerError'
            )
        }
        expect(store.repository.findItems).not.toHaveBeenCalled()
        expect(store.repository.findItem).not.toHaveBeenCalled()
        expect(store.repository.setDecision).not.toHaveBeenCalled()
        expect(store.state.campaigns[0]?.status).toBe('active')
        expect(store.state.items[0]?.decision).toBeNull()
    })
})

describe('AccessReviewService project snapshots', () => {
    it('freezes collaborators and group grants, dedupes the 0108 mirror and labels role subjects', async () => {
        const identity = makeIdentity({
            members: [
                {
                    userId: 'u-admin',
                    name: 'Admin Reviewer',
                    email: 'admin@example.com',
                    role: 'admin',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
            assignments: [],
        })
        const { service, store, auditRepository } = makeService({
            campaign: campaignRow({
                scope: 'project',
                projectId: 'project-1',
                status: 'draft',
                startedAt: null,
            }),
            identity,
            collaborators: [
                {
                    id: 'collab-1',
                    userId: 'u-1',
                    role: 'maintainer',
                    name: 'Ada Lovelace',
                    email: 'ada@example.com',
                },
            ],
            groupGrants: [
                {
                    id: 'gg-root-mirror',
                    groupId: 'group-root',
                    groupName: 'Payments',
                    rootGroup: true,
                    subjectType: 'user',
                    subjectId: 'u-1',
                    role: 'maintainer',
                    name: 'Ada Lovelace',
                    email: 'ada@example.com',
                },
                {
                    id: 'gg-sub',
                    groupId: 'group-sub',
                    groupName: 'API',
                    rootGroup: false,
                    subjectType: 'user',
                    subjectId: 'u-2',
                    role: 'developer',
                    name: 'Grace Hopper',
                    email: 'grace@example.com',
                },
                {
                    id: 'gg-role',
                    groupId: 'group-root',
                    groupName: 'Payments',
                    rootGroup: true,
                    subjectType: 'role',
                    subjectId: 'owner',
                    role: 'maintainer',
                    name: null,
                    email: null,
                },
            ],
            latestActivity: new Map([
                ['u-1', new Date('2026-12-05T10:00:00.000Z')],
                ['u-2', new Date('2026-12-06T09:00:00.000Z')],
            ]),
        })

        const detail = await Effect.runPromise(
            service.start({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )

        expect(store.repository.listProjectCollaborators).toHaveBeenCalledWith(
            'project-1'
        )
        expect(store.repository.listProjectGroupGrants).toHaveBeenCalledWith(
            'project-1'
        )
        expect(detail.items).toHaveLength(3)
        expect(
            detail.items.some(
                (item) => item.grantRef.grantId === 'gg-root-mirror'
            )
        ).toBe(false)

        const collaborator = detail.items.find(
            (item) => item.grantKind === 'project_collaborator'
        )
        expect(collaborator?.subjectUserId).toBe('u-1')
        expect(collaborator?.grantRef).toEqual({
            organizationId: 'org-1',
            role: 'maintainer',
            scopeType: 'project',
            scopeId: 'project-1',
            grantId: 'collab-1',
        })
        expect(collaborator?.grantSnapshot).toMatchObject({
            kind: 'project_collaborator',
            role: 'maintainer',
            roleLabel: 'Maintainer',
            name: 'Ada Lovelace',
            email: 'ada@example.com',
            scope: 'project',
            scopeId: 'project-1',
            effect: 'allow',
            source: 'project_collaborator',
            groupName: null,
            lastUsedAt: '2026-12-05T10:00:00.000Z',
            revocable: true,
            revokeBlockedReason: null,
        })

        const subgroup = detail.items.find(
            (item) => item.grantRef.grantId === 'gg-sub'
        )
        expect(subgroup?.grantKind).toBe('group_grant')
        expect(subgroup?.subjectUserId).toBe('u-2')
        expect(subgroup?.grantRef).toEqual({
            organizationId: 'org-1',
            role: 'developer',
            scopeType: 'group',
            scopeId: 'group-sub',
            grantId: 'gg-sub',
        })
        expect(subgroup?.grantSnapshot).toMatchObject({
            kind: 'group_grant',
            role: 'developer',
            roleLabel: 'Developer',
            name: 'Grace Hopper',
            email: 'grace@example.com',
            scope: 'group',
            scopeId: 'group-sub',
            source: 'group',
            groupName: 'API',
            lastUsedAt: '2026-12-06T09:00:00.000Z',
            revocable: true,
            revokeBlockedReason: null,
        })

        const roleGrant = detail.items.find(
            (item) => item.grantRef.grantId === 'gg-role'
        )
        expect(roleGrant?.subjectUserId).toBe('role:owner')
        expect(roleGrant?.subjectLabel).toBe('Role owner')
        expect(roleGrant?.grantRef).toEqual({
            organizationId: 'org-1',
            role: 'maintainer',
            scopeType: 'group',
            scopeId: 'group-root',
            grantId: 'gg-role',
        })
        expect(roleGrant?.grantSnapshot).toMatchObject({
            kind: 'group_grant',
            role: 'maintainer',
            roleLabel: 'Maintainer',
            name: 'Role owner',
            email: null,
            scope: 'group',
            scopeId: 'group-root',
            source: 'group',
            groupName: 'Payments',
            lastUsedAt: null,
            revocable: true,
            revokeBlockedReason: null,
        })
        expect(auditRepository.latestActivityByActor).toHaveBeenCalledWith([
            'u-1',
            'u-2',
        ])
    })
})

describe('AccessReviewService new grant kinds apply', () => {
    const projectCampaign = (): AccessReviewCampaignRow =>
        campaignRow({ scope: 'project', projectId: 'project-1' })

    const collaboratorItem = (
        overrides: Partial<AccessReviewItemRow> = {}
    ): AccessReviewItemRow =>
        itemRow({
            id: 'item-collab',
            grantKey: 'collab',
            subjectUserId: 'u-1',
            subjectLabel: 'Ada Lovelace',
            grantKind: 'project_collaborator',
            grantRef: {
                organizationId: 'org-1',
                role: 'maintainer',
                scopeType: 'project',
                scopeId: 'project-1',
                grantId: 'collab-1',
            },
            grantSnapshot: {
                ...grantSnapshot,
                kind: 'project_collaborator',
                role: 'maintainer',
                roleLabel: 'Maintainer',
                scope: 'project',
                scopeId: 'project-1',
                source: 'project_collaborator',
            },
            decision: 'revoke',
            ...overrides,
        })

    const groupItem = (
        overrides: Partial<AccessReviewItemRow> = {}
    ): AccessReviewItemRow =>
        itemRow({
            id: 'item-group',
            grantKey: 'group',
            subjectUserId: 'role:owner',
            subjectLabel: 'Role owner',
            grantKind: 'group_grant',
            grantRef: {
                organizationId: 'org-1',
                role: 'maintainer',
                scopeType: 'group',
                scopeId: 'group-root',
                grantId: 'gg-role',
            },
            grantSnapshot: {
                ...grantSnapshot,
                kind: 'group_grant',
                role: 'maintainer',
                roleLabel: 'Maintainer',
                name: 'Role owner',
                email: null,
                scope: 'group',
                scopeId: 'group-root',
                source: 'group',
                groupName: 'Payments',
            },
            decision: 'revoke',
            ...overrides,
        })

    it('revokes project collaborator and group grant items through identity unassign', async () => {
        const identity = makeIdentity()
        const { service, store, audit } = makeService({
            campaign: projectCampaign(),
            items: [collaboratorItem(), groupItem()],
            identity,
        })

        const result = await Effect.runPromise(
            service.complete({ id: 'u-admin', label: 'Admin' }, 'campaign-1')
        )

        expect(result.outcome).toBe('completed')
        expect(result.revoked).toBe(2)
        expect(identity.unassign).toHaveBeenCalledWith({
            params: { id: 'collab-1' },
        })
        expect(identity.unassign).toHaveBeenCalledWith({
            params: { id: 'gg-role' },
        })
        expect(store.state.items.every((item) => item.appliedAt !== null)).toBe(
            true
        )
        expect(
            store.state.events.filter((event) => event.kind === 'applied')
        ).toHaveLength(2)
        expect(audit.recordQuietly).toHaveBeenCalledTimes(1)
    })

    it('fails a new-kind revoke with no grant id as partial with a manual path', async () => {
        for (const [kind, screen] of [
            ['project_collaborator', 'project'],
            ['group_grant', 'group'],
        ] as const) {
            const identity = makeIdentity()
            const item =
                kind === 'project_collaborator'
                    ? collaboratorItem({
                          grantRef: {
                              ...collaboratorItem().grantRef,
                              grantId: null,
                          },
                      })
                    : groupItem({
                          grantRef: {
                              ...groupItem().grantRef,
                              grantId: null,
                          },
                      })
            const { service, store, audit } = makeService({
                campaign: projectCampaign(),
                items: [item],
                identity,
            })

            const result = await Effect.runPromise(
                service.complete(
                    { id: 'u-admin', label: 'Admin' },
                    'campaign-1'
                )
            )

            expect(result.outcome).toBe('partial')
            expect(result.failed[0]?.error).toContain('no identity revoke path')
            expect(result.failed[0]?.error).toContain(
                `remove it on the ${screen} screen`
            )
            expect(store.state.items[0]?.appliedAt).toBeNull()
            expect(store.state.items[0]?.applyError).toContain(
                'no identity revoke path'
            )
            expect(identity.unassign).not.toHaveBeenCalled()
            expect(store.state.events.map((event) => event.kind)).toContain(
                'apply-failed'
            )
            expect(store.state.campaigns[0]?.status).toBe('active')
            expect(audit.recordQuietly).not.toHaveBeenCalled()
        }
    })
})

describe('AccessReviewService legacy snapshots', () => {
    it('fills missing lastUsedAt, revocable, revokeBlockedReason and groupName', async () => {
        const legacySnapshot = {
            kind: 'role_grant',
            role: 'admin',
            roleLabel: 'Admin',
            name: 'Ada Lovelace',
            email: 'ada@example.com',
            scope: 'platform',
            scopeId: null,
            effect: 'allow',
            source: 'authz',
        }
        const { service } = makeService({
            campaign: campaignRow(),
            items: [
                itemRow({
                    decision: 'keep',
                    grantSnapshot: legacySnapshot,
                }),
            ],
        })
        const detail = await Effect.runPromise(service.get('campaign-1'))
        expect(detail.items[0]?.grantSnapshot).toMatchObject({
            lastUsedAt: null,
            revocable: true,
            revokeBlockedReason: null,
            groupName: null,
        })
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

describe('AccessReviewService reviewer capabilities', () => {
    it('reports owner/admin as reviewer-capable and member/viewer as blocked with a reason', async () => {
        const identity = makeIdentity({
            members: [
                {
                    userId: 'u-owner',
                    name: 'Owner',
                    email: 'owner@example.com',
                    role: 'owner',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
                {
                    userId: 'u-member',
                    name: 'Member',
                    email: 'member@example.com',
                    role: 'member',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
                {
                    userId: 'u-viewer',
                    name: 'Viewer',
                    email: 'viewer@example.com',
                    role: 'viewer',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
        })
        const { service } = makeService({ campaign: campaignRow(), identity })
        const answer = await Effect.runPromise(service.reviewers())
        expect(answer.reviewers).toEqual([
            {
                id: 'u-member',
                name: 'Member',
                email: 'member@example.com',
                role: 'member',
                roleLabel: 'Member',
                canReview: false,
                reviewBlockedReason:
                    'Reviewers need an organization owner or admin role.',
            },
            {
                id: 'u-owner',
                name: 'Owner',
                email: 'owner@example.com',
                role: 'owner',
                roleLabel: 'Owner',
                canReview: true,
                reviewBlockedReason: null,
            },
            {
                id: 'u-viewer',
                name: 'Viewer',
                email: 'viewer@example.com',
                role: 'viewer',
                roleLabel: 'Viewer',
                canReview: false,
                reviewBlockedReason:
                    'Reviewers need an organization owner or admin role.',
            },
        ])
    })

    it('refuses decide, complete, retry, cancel and remind when the reviewer role is no longer capable', async () => {
        const identity = makeIdentity({
            members: [
                {
                    userId: 'u-member',
                    name: 'Member',
                    email: 'member@example.com',
                    role: 'member',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
        })
        const campaign = campaignRow({ reviewerUserIds: ['u-member'] })
        const { service, store } = makeService({
            campaign,
            items: [itemRow({ decision: null })],
            identity,
        })
        const actor = { id: 'u-member', label: 'Member' }
        const outcome = await Effect.runPromise(
            Effect.result(
                service.decide(actor, 'campaign-1', 'item-1', {
                    decision: 'keep',
                })
            )
        )
        expect(Result.isFailure(outcome)).toBe(true)
        if (Result.isFailure(outcome)) {
            expect(outcome.failure._tag).toBe(
                'AccessReviewReviewerCapabilityError'
            )
            expect(outcome.failure.kind).toBe('forbidden')
        }
        const actions: readonly (() => Effect.Effect<unknown, unknown>)[] = [
            () => service.complete(actor, 'campaign-1'),
            () => service.retry(actor, 'campaign-1'),
            () => service.cancel(actor, 'campaign-1'),
            () => service.remind(actor, 'campaign-1', {}),
        ]
        for (const action of actions) {
            const result = await Effect.runPromise(Effect.result(action()))
            expect(Result.isFailure(result)).toBe(true)
            if (Result.isFailure(result)) {
                expect(result.failure).toMatchObject({
                    _tag: 'AccessReviewReviewerCapabilityError',
                })
            }
        }
        expect(store.repository.setDecision).not.toHaveBeenCalled()
        expect(store.repository.findItems).not.toHaveBeenCalled()
        expect(store.repository.insertReminder).not.toHaveBeenCalled()
        expect(store.state.campaigns[0]?.status).toBe('active')
        expect(store.state.items[0]?.decision).toBeNull()
        expect(store.state.reminders).toHaveLength(0)
    })
})

describe('AccessReviewService reminders', () => {
    it('persists a refused reminder and fails with the typed mail dependency refusal', async () => {
        const { service, store } = makeService({
            campaign: campaignRow(),
            identity: makeIdentity(),
        })
        const empty = await Effect.runPromise(service.reminders('campaign-1'))
        expect(empty).toEqual({ items: [] })

        const outcome = await Effect.runPromise(
            Effect.result(
                service.remind(
                    { id: 'u-admin', label: 'Admin' },
                    'campaign-1',
                    { message: 'Please finish the review' }
                )
            )
        )
        expect(Result.isFailure(outcome)).toBe(true)
        if (Result.isFailure(outcome)) {
            expect(outcome.failure._tag).toBe(
                'AccessReviewReminderUnavailableError'
            )
            if (
                outcome.failure._tag === 'AccessReviewReminderUnavailableError'
            ) {
                expect(outcome.failure.kind).toBe('dependency_missing')
                expect(outcome.failure.dependency).toBe(
                    'mail_transport_missing'
                )
                expect(outcome.failure.reminderId).toBe('reminder-1')
                expect(outcome.failure.reason).toContain(
                    'mail_transport_missing'
                )
                expect(outcome.failure.publicMessage()).toBe(
                    outcome.failure.reason
                )
            }
        }
        expect(store.state.reminders).toHaveLength(1)
        const persisted = store.state.reminders[0]
        expect(persisted).toMatchObject({
            campaignId: 'campaign-1',
            requestedBy: 'u-admin',
            status: 'refused',
            dependency: 'mail_transport_missing',
        })
        expect(persisted?.status).not.toBe('sent')
        expect(persisted?.reason).toContain('no mail transport')
        expect(store.state.events).toHaveLength(0)

        const listed = await Effect.runPromise(service.reminders('campaign-1'))
        expect(listed.items).toEqual([
            {
                id: 'reminder-1',
                campaignId: 'campaign-1',
                requestedBy: 'u-admin',
                status: 'refused',
                dependency: 'mail_transport_missing',
                reason: persisted?.reason,
                createdAt: '2026-12-10T12:00:00.000Z',
            },
        ])
    })

    it('refuses a reminder from a non-reviewer and from a campaign that is not active, without persisting', async () => {
        const nonReviewerStore = makeService({
            campaign: campaignRow({ reviewerUserIds: ['u-other'] }),
            identity: makeIdentity(),
        })
        const nonReviewer = await Effect.runPromise(
            Effect.result(
                nonReviewerStore.service.remind(
                    { id: 'u-admin', label: 'Admin' },
                    'campaign-1',
                    {}
                )
            )
        )
        expect(Result.isFailure(nonReviewer)).toBe(true)
        if (Result.isFailure(nonReviewer)) {
            expect(nonReviewer.failure._tag).toBe(
                'AccessReviewNotReviewerError'
            )
        }
        expect(nonReviewerStore.store.state.reminders).toHaveLength(0)
        expect(
            nonReviewerStore.store.repository.insertReminder
        ).not.toHaveBeenCalled()

        const draftStore = makeService({
            campaign: campaignRow({ status: 'draft' }),
            identity: makeIdentity(),
        })
        const draft = await Effect.runPromise(
            Effect.result(
                draftStore.service.remind(
                    { id: 'u-admin', label: 'Admin' },
                    'campaign-1',
                    {}
                )
            )
        )
        expect(Result.isFailure(draft)).toBe(true)
        if (Result.isFailure(draft)) {
            expect(draft.failure._tag).toBe('AccessReviewStateError')
        }
        expect(draftStore.store.state.reminders).toHaveLength(0)
        expect(
            draftStore.store.repository.insertReminder
        ).not.toHaveBeenCalled()
    })

    it('answers not-found for reminder reads and requests on another organization campaign', async () => {
        const identity = makeIdentity({
            organizations: [
                { id: 'org-1', name: 'Acme' },
                { id: 'org-2', name: 'Other' },
            ],
            activeOrganizationId: 'org-2',
        })
        const { service, store } = makeService({
            campaign: campaignRow({ organizationId: 'org-1' }),
            identity,
        })
        const listed = await Effect.runPromise(
            Effect.result(service.reminders('campaign-1'))
        )
        expect(Result.isFailure(listed)).toBe(true)
        if (Result.isFailure(listed)) {
            expect(listed.failure._tag).toBe('AccessReviewNotFoundError')
        }
        const reminded = await Effect.runPromise(
            Effect.result(
                service.remind(
                    { id: 'u-admin', label: 'Admin' },
                    'campaign-1',
                    {}
                )
            )
        )
        expect(Result.isFailure(reminded)).toBe(true)
        if (Result.isFailure(reminded)) {
            expect(reminded.failure._tag).toBe('AccessReviewNotFoundError')
        }
        expect(store.state.reminders).toHaveLength(0)
        expect(store.repository.listReminders).not.toHaveBeenCalled()
        expect(store.repository.insertReminder).not.toHaveBeenCalled()
    })
})

describe('AccessReviewService project/group revoke rank refusals', () => {
    it('surfaces an identity rank refusal as applyError and keeps the campaign active', async () => {
        const identity = makeIdentity({
            unassign: () =>
                Effect.fail(
                    new Error(
                        'cannot revoke a project or group role above your rank'
                    )
                ),
        })
        const { service, store, audit } = makeService({
            campaign: campaignRow({ scope: 'project', projectId: 'project-1' }),
            items: [
                itemRow({
                    id: 'item-collab',
                    grantKey: 'collab',
                    subjectUserId: 'u-1',
                    grantKind: 'project_collaborator',
                    grantRef: {
                        organizationId: 'org-1',
                        role: 'maintainer',
                        scopeType: 'project',
                        scopeId: 'project-1',
                        grantId: 'collab-1',
                    },
                    grantSnapshot: {
                        ...grantSnapshot,
                        kind: 'project_collaborator',
                        role: 'maintainer',
                        roleLabel: 'Maintainer',
                        scope: 'project',
                        scopeId: 'project-1',
                        source: 'project_collaborator',
                    },
                    decision: 'revoke',
                }),
                itemRow({
                    id: 'item-group',
                    grantKey: 'group',
                    subjectUserId: 'u-2',
                    subjectLabel: 'Grace Hopper',
                    grantKind: 'group_grant',
                    grantRef: {
                        organizationId: 'org-1',
                        role: 'maintainer',
                        scopeType: 'group',
                        scopeId: 'group-root',
                        grantId: 'gg-1',
                    },
                    grantSnapshot: {
                        ...grantSnapshot,
                        kind: 'group_grant',
                        role: 'maintainer',
                        roleLabel: 'Maintainer',
                        name: 'Grace Hopper',
                        scope: 'group',
                        scopeId: 'group-root',
                        source: 'group',
                        groupName: 'Payments',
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
        expect(result.failed).toHaveLength(2)
        expect(
            result.failed.every((failure) =>
                failure.error.includes('above your rank')
            )
        ).toBe(true)
        expect(result.campaign.status).toBe('active')
        expect(
            store.state.items.every(
                (item) =>
                    item.appliedAt === null &&
                    item.applyError?.includes('above your rank') === true
            )
        ).toBe(true)
        expect(store.state.campaigns[0]?.status).toBe('active')
        expect(
            store.state.events.filter((event) => event.kind === 'apply-failed')
        ).toHaveLength(2)
        expect(identity.unassign).toHaveBeenCalledWith({
            params: { id: 'collab-1' },
        })
        expect(identity.unassign).toHaveBeenCalledWith({
            params: { id: 'gg-1' },
        })
        expect(audit.recordQuietly).not.toHaveBeenCalled()
    })
})
