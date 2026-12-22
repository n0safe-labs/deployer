import { Effect } from 'effect'
import { vi } from 'vitest'

import type {
    AccessReviewCampaignRow,
    AccessReviewItemRow,
    AccessReviewReminderRow,
} from '@deployer/schema/global/identity/access-review'
import type {
    AccessReviewReminderSettingsRow,
    AccessReviewReminderStateRow,
    AccessReviewReviewerAssignmentRow,
} from '@deployer/schema/global/identity/access-review-extension'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'
import { PlatformAuditRepository } from '@/modules/platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '@/modules/platform-audit/services/platform-audit.service'

import type {
    AccessReviewExtensionRepositoryShape,
    ClaimReminderLeaseInput,
    ManualReminderStateInput,
    NewReviewerAssignment,
    RecordReminderAttemptInput,
    ReminderSettingsUpsert,
} from '../repositories/access-review-extension.repository'
import type {
    AccessReviewRepositoryShape,
    NewAccessReviewEvent,
} from '../repositories/access-review.repository'

export type MemberFixture = {
    readonly userId: string
    readonly name: string
    readonly email: string
    readonly role: string
    readonly joinedAt: Date
}

export const GRANT_REF = {
    organizationId: 'org-1',
    role: 'admin',
    scopeType: 'platform' as const,
    scopeId: null,
    grantId: 'grant-1',
}

export const GRANT_SNAPSHOT = {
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

export function campaignRow(
    overrides: Partial<AccessReviewCampaignRow> = {}
): AccessReviewCampaignRow {
    return {
        id: '11111111-1111-4111-8111-111111111111',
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

export function itemRow(
    overrides: Partial<AccessReviewItemRow> = {}
): AccessReviewItemRow {
    return {
        id: '22222222-2222-4222-8222-222222222222',
        campaignId: '11111111-1111-4111-8111-111111111111',
        subjectUserId: 'u-subject',
        subjectLabel: 'Ada Lovelace',
        grantKind: 'role_grant',
        grantRef: { ...GRANT_REF },
        grantSnapshot: { ...GRANT_SNAPSHOT },
        grantKey: 'grant-key-secret',
        decision: null,
        decidedBy: null,
        decidedAt: null,
        note: null,
        appliedAt: null,
        applyError: null,
        createdAt: new Date('2026-12-02T00:00:00.000Z'),
        ...overrides,
    }
}

export function defaultMembers(): MemberFixture[] {
    return [
        {
            userId: 'u-admin',
            name: 'Admin Reviewer',
            email: 'admin@example.com',
            role: 'admin',
            joinedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
        {
            userId: 'u-owner',
            name: 'Owner Reviewer',
            email: 'owner@example.com',
            role: 'owner',
            joinedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
        {
            userId: 'u-member',
            name: 'Plain Member',
            email: 'member@example.com',
            role: 'member',
            joinedAt: new Date('2026-01-01T00:00:00.000Z'),
        },
    ]
}

export type ExtensionStoreOptions = {
    readonly campaigns: readonly AccessReviewCampaignRow[]
    readonly items?: readonly AccessReviewItemRow[]
    readonly members?: readonly MemberFixture[]
    readonly activeOrganizationId?: string | null
    readonly organizations?: readonly {
        readonly id: string
        readonly name: string
    }[]
    readonly now?: () => Date
    readonly settings?: AccessReviewReminderSettingsRow | null
    readonly states?: readonly AccessReviewReminderStateRow[]
    readonly assignments?: readonly AccessReviewReviewerAssignmentRow[]
}

export function makeExtensionStore(options: ExtensionStoreOptions) {
    const now = options.now ?? (() => new Date('2026-12-16T12:00:00.000Z'))
    const campaigns = [...options.campaigns]
    const items = [...(options.items ?? [])]
    const events: NewAccessReviewEvent[] = []
    const reminders: AccessReviewReminderRow[] = []
    let settings: AccessReviewReminderSettingsRow | null =
        options.settings ?? null
    const states = new Map<string, AccessReviewReminderStateRow>(
        (options.states ?? []).map((row) => [row.campaignId, row])
    )
    const assignments = [...(options.assignments ?? [])]
    let reminderSeq = 1
    let assignmentSeq = 1

    const stateDefaults = (
        campaignId: string,
        organizationId: string
    ): AccessReviewReminderStateRow => ({
        campaignId,
        organizationId,
        lastAttemptAt: null,
        lastSentAt: null,
        lastStatus: null,
        lastDependency: null,
        attemptCount: 0,
        sentCount: 0,
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: now(),
    })

    const extensionRepository = {
        findReminderSettings: vi.fn((organizationId: string) =>
            Effect.sync(() =>
                settings !== null && settings.organizationId === organizationId
                    ? settings
                    : null
            )
        ),
        upsertReminderSettings: vi.fn((input: ReminderSettingsUpsert) =>
            Effect.sync(() => {
                settings = {
                    id: settings?.id ?? 'settings-1',
                    organizationId: input.organizationId,
                    enabled: input.enabled,
                    cadenceHours: input.cadenceHours,
                    maxRemindersPerCampaign: input.maxRemindersPerCampaign,
                    updatedBy: input.updatedBy,
                    createdAt: settings?.createdAt ?? input.now,
                    updatedAt: input.now,
                }
                return settings
            })
        ),
        listDueReminderCandidates: vi.fn(
            (input: { readonly now: Date; readonly limit: number }) =>
                Effect.sync(() => {
                    if (settings?.enabled !== true) return []
                    const activeSettings = settings
                    const due = campaigns
                        .filter(
                            (campaign) =>
                                campaign.status === 'active' &&
                                campaign.organizationId ===
                                    activeSettings.organizationId
                        )
                        .filter((campaign) => {
                            const state = states.get(campaign.id)
                            if (state === undefined) return true
                            if (
                                state.sentCount >=
                                activeSettings.maxRemindersPerCampaign
                            ) {
                                return false
                            }
                            if (
                                state.leaseExpiresAt !== null &&
                                state.leaseExpiresAt.getTime() >
                                    input.now.getTime()
                            ) {
                                return false
                            }
                            if (state.lastAttemptAt !== null) {
                                const cutoff =
                                    input.now.getTime() -
                                    activeSettings.cadenceHours * 60 * 60 * 1000
                                if (state.lastAttemptAt.getTime() > cutoff) {
                                    return false
                                }
                            }
                            return true
                        })
                        .slice(0, input.limit)
                    return due.map((campaign) => ({
                        campaign,
                        settings: activeSettings,
                    }))
                })
        ),
        claimReminderLease: vi.fn((input: ClaimReminderLeaseInput) =>
            Effect.sync(() => {
                const campaign = campaigns.find(
                    (row) =>
                        row.id === input.campaignId &&
                        row.organizationId === input.organizationId
                )
                if (campaign?.status !== 'active' || !settings?.enabled) {
                    return null
                }
                const state =
                    states.get(campaign.id) ??
                    stateDefaults(campaign.id, campaign.organizationId)
                states.set(campaign.id, state)
                if (
                    state.leaseOwner !== null &&
                    state.leaseExpiresAt !== null &&
                    state.leaseExpiresAt.getTime() > input.now.getTime()
                ) {
                    return null
                }
                if (state.sentCount >= settings.maxRemindersPerCampaign) {
                    return null
                }
                if (state.lastAttemptAt !== null) {
                    const cutoff =
                        input.now.getTime() -
                        settings.cadenceHours * 60 * 60 * 1000
                    if (state.lastAttemptAt.getTime() > cutoff) return null
                }
                const updated: AccessReviewReminderStateRow = {
                    ...state,
                    leaseOwner: input.leaseOwner,
                    leaseExpiresAt: input.leaseExpiresAt,
                    updatedAt: input.now,
                }
                states.set(campaign.id, updated)
                return updated
            })
        ),
        recordReminderAttempt: vi.fn((input: RecordReminderAttemptInput) =>
            Effect.sync(() => {
                const reminder: AccessReviewReminderRow = {
                    id: `reminder-${String(reminderSeq)}`,
                    campaignId: input.campaignId,
                    requestedBy: input.requestedBy,
                    status: input.status,
                    dependency: input.dependency,
                    reason: input.reason,
                    createdAt: input.now,
                }
                reminderSeq += 1
                reminders.push(reminder)
                const state = states.get(input.campaignId)
                if (state?.leaseOwner !== input.leaseOwner) {
                    return { reminder, state: null }
                }
                const updated: AccessReviewReminderStateRow = {
                    ...state,
                    lastAttemptAt: input.now,
                    lastSentAt:
                        input.status === 'sent' ? input.now : state.lastSentAt,
                    lastStatus: input.status,
                    lastDependency: input.dependency,
                    attemptCount: state.attemptCount + 1,
                    sentCount:
                        input.status === 'sent'
                            ? state.sentCount + 1
                            : state.sentCount,
                    leaseOwner: null,
                    leaseExpiresAt: null,
                    updatedAt: input.now,
                }
                states.set(input.campaignId, updated)
                return { reminder, state: updated }
            })
        ),
        touchManualReminderState: vi.fn((input: ManualReminderStateInput) =>
            Effect.sync(() => {
                const state =
                    states.get(input.campaignId) ??
                    stateDefaults(input.campaignId, input.organizationId)
                states.set(input.campaignId, {
                    ...state,
                    lastAttemptAt: input.now,
                    lastSentAt:
                        input.status === 'sent' ? input.now : state.lastSentAt,
                    lastStatus: input.status,
                    lastDependency: input.dependency,
                    attemptCount: state.attemptCount + 1,
                    sentCount:
                        input.status === 'sent'
                            ? state.sentCount + 1
                            : state.sentCount,
                    updatedAt: input.now,
                })
            })
        ),
        insertAssignment: vi.fn((input: NewReviewerAssignment) =>
            Effect.sync(() => {
                const row: AccessReviewReviewerAssignmentRow = {
                    id: `assignment-${String(assignmentSeq)}`,
                    campaignId: input.campaignId,
                    organizationId: input.organizationId,
                    reviewerUserId: input.reviewerUserId,
                    tokenHash: input.tokenHash,
                    expiresAt: input.expiresAt,
                    revokedAt: null,
                    revokedBy: null,
                    createdBy: input.createdBy,
                    createdAt: now(),
                }
                assignmentSeq += 1
                assignments.push(row)
                return row
            })
        ),
        findAssignmentById: vi.fn((id: string) =>
            Effect.sync(() => assignments.find((row) => row.id === id) ?? null)
        ),
        findAssignmentByTokenHash: vi.fn((tokenHash: string) =>
            Effect.sync(
                () =>
                    assignments.find((row) => row.tokenHash === tokenHash) ??
                    null
            )
        ),
        listAssignments: vi.fn((campaignId: string) =>
            Effect.sync(() =>
                assignments.filter((row) => row.campaignId === campaignId)
            )
        ),
        revokeAssignment: vi.fn(
            (input: {
                readonly id: string
                readonly revokedAt: Date
                readonly revokedBy: string
            }) =>
                Effect.sync(() => {
                    const index = assignments.findIndex(
                        (row) => row.id === input.id
                    )
                    const current = assignments[index]
                    if (current?.revokedAt !== null) {
                        return null
                    }
                    const updated: AccessReviewReviewerAssignmentRow = {
                        ...current,
                        revokedAt: input.revokedAt,
                        revokedBy: input.revokedBy,
                    }
                    assignments[index] = updated
                    return updated
                })
        ),
    } as unknown as AccessReviewExtensionRepositoryShape

    const accessRepository = {
        findCampaign: vi.fn((id: string) =>
            Effect.sync(() => campaigns.find((row) => row.id === id) ?? null)
        ),
        findItems: vi.fn((campaignId: string) =>
            Effect.sync(() =>
                items.filter((row) => row.campaignId === campaignId)
            )
        ),
        findItem: vi.fn((campaignId: string, itemId: string) =>
            Effect.sync(
                () =>
                    items.find(
                        (row) =>
                            row.campaignId === campaignId && row.id === itemId
                    ) ?? null
            )
        ),
        setDecision: vi.fn(
            (input: {
                readonly campaignId: string
                readonly itemId: string
                readonly decision: 'keep' | 'revoke' | 'flag'
                readonly decidedBy: string
                readonly decidedAt: Date
                readonly note: string | null
            }) =>
                Effect.sync(() => {
                    const index = items.findIndex(
                        (row) =>
                            row.campaignId === input.campaignId &&
                            row.id === input.itemId
                    )
                    const current = items[index]
                    if (current === undefined) return null
                    const updated: AccessReviewItemRow = {
                        ...current,
                        decision: input.decision,
                        decidedBy: input.decidedBy,
                        decidedAt: input.decidedAt,
                        note: input.note,
                    }
                    items[index] = updated
                    return updated
                })
        ),
        insertEvent: vi.fn((event: NewAccessReviewEvent) =>
            Effect.sync(() => {
                events.push(event)
            })
        ),
        insertReminder: vi.fn(
            (row: {
                readonly campaignId: string
                readonly requestedBy: string
                readonly status: 'sent' | 'refused'
                readonly dependency: string | null
                readonly reason: string
            }) =>
                Effect.sync(() => {
                    const inserted: AccessReviewReminderRow = {
                        id: `reminder-${String(reminderSeq)}`,
                        campaignId: row.campaignId,
                        requestedBy: row.requestedBy,
                        status: row.status,
                        dependency: row.dependency,
                        reason: row.reason,
                        createdAt: now(),
                    }
                    reminderSeq += 1
                    reminders.push(inserted)
                    return inserted
                })
        ),
        listReminders: vi.fn((campaignId: string) =>
            Effect.sync(() =>
                reminders.filter((row) => row.campaignId === campaignId)
            )
        ),
    } as unknown as AccessReviewRepositoryShape

    const auditRecords: unknown[] = []
    const audit = {
        recordQuietly: vi.fn((input: unknown) =>
            Effect.sync(() => {
                auditRecords.push(input)
            })
        ),
    }

    const members = options.members ?? defaultMembers()
    const organizations = options.organizations ?? [
        { id: 'org-1', name: 'Acme' },
    ]
    const activeOrganizationId =
        options.activeOrganizationId === undefined
            ? 'org-1'
            : options.activeOrganizationId
    const identity = {
        effect: {
            organization: {
                list: vi.fn(() =>
                    Effect.succeed({
                        data: organizations,
                        activeOrganizationId,
                    })
                ),
                get: vi.fn(
                    ({ params }: { params: { organizationId: string } }) =>
                        Effect.succeed({
                            id: params.organizationId,
                            name:
                                organizations.find(
                                    (row) => row.id === params.organizationId
                                )?.name ?? 'Org',
                            slug: 'org',
                        })
                ),
                members: {
                    list: vi.fn(() => Effect.succeed({ data: members })),
                    remove: vi.fn(() => Effect.void),
                },
            },
        },
    }

    const platformAuditRepository = {
        latestActivityByActor: vi.fn(() => Effect.succeed(new Map())),
    }

    return {
        now,
        campaigns,
        items,
        events,
        reminders,
        states,
        assignments,
        getSettings: () => settings,
        extensionRepository,
        accessRepository,
        identity: identity as unknown as IdentityReadsPort['Service'],
        audit: audit as unknown as PlatformAuditService['Service'],
        auditMock: audit,
        auditRecords,
        platformAuditRepository:
            platformAuditRepository as unknown as PlatformAuditRepository['Service'],
    }
}
