import { Context, Effect } from 'effect'

import type {
    AccessReviewExtensionAssignment,
    AccessReviewExtensionAssignmentCreated,
    AccessReviewExtensionAssignmentCreate,
    AccessReviewExtensionAssignments,
    AccessReviewExtensionLockReason,
    AccessReviewExtensionReminderSettings,
    AccessReviewExtensionReminderSettingsUpdate,
    AccessReviewExtensionReviewerCampaign,
    AccessReviewExtensionReviewerDecisionBody,
    AccessReviewExtensionReviewerItem,
    AccessReviewExtensionReviewerSession,
} from '@deployer/bff-contracts/modules/access-review/access-review'
import type {
    AccessReviewCampaignRow,
    AccessReviewItemRow,
} from '@deployer/schema/global/identity/access-review'
import type { AccessReviewReviewerAssignmentRow } from '@deployer/schema/global/identity/access-review-extension'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    AccessReviewAppliedError,
    AccessReviewDueLockedError,
    AccessReviewExtensionInvalidError,
    AccessReviewIdentityUnavailableError,
    AccessReviewItemNotFoundError,
    AccessReviewLastOwnerError,
    AccessReviewNoOrganizationError,
    AccessReviewNotFoundError,
    AccessReviewNotReviewerError,
    AccessReviewReasonRequiredError,
    AccessReviewReviewerAssignmentNotFoundError,
    AccessReviewReviewerAssignmentScopeError,
    AccessReviewReviewerCapabilityError,
    AccessReviewReviewerNotNamedError,
    AccessReviewReviewerTokenExpiredError,
    AccessReviewReviewerTokenInvalidError,
    AccessReviewReviewerTokenRevokedError,
    AccessReviewSelfReviewError,
    AccessReviewSelfRevokeError,
    AccessReviewStateError,
    AccessReviewUnknownReviewerError,
} from '../access-review.errors'
import { countsOf, toCampaign, toItem } from '../access-review.mapper'
import { AccessReviewExtensionRepository } from '../repositories/access-review-extension.repository'
import { AccessReviewRepository } from '../repositories/access-review.repository'

import {
    effectiveReminderSettings,
    generateReviewerAssignmentToken,
    hashReviewerAssignmentToken,
    redactAssignmentToken,
    reviewerLockReasonOf,
    tokenHashEquals,
    validateReminderSettingsUpdate,
    validateReviewerTtlHours,
} from './access-review-extension.rules'
import {
    activeOrganization,
    campaignBelongsToOrganization,
    readReviewerDirectory,
    recordReviewDecision,
    type AccessReviewActor,
} from './access-review.service'

function toAssignment(
    row: AccessReviewReviewerAssignmentRow,
    now: Date
): AccessReviewExtensionAssignment {
    return redactAssignmentToken(row, now)
}

function toReviewerCampaign(
    campaign: AccessReviewCampaignRow,
    items: readonly AccessReviewItemRow[],
    now: Date
): AccessReviewExtensionReviewerCampaign {
    const counts = countsOf(items)
    const full = toCampaign(campaign, counts, now)
    return {
        id: full.id,
        name: full.name,
        scope: full.scope,
        projectId: full.projectId,
        roleId: full.roleId,
        roleName: full.roleName,
        status: full.status,
        recurrence: full.recurrence,
        dueAt: full.dueAt,
        startedAt: full.startedAt,
        completedAt: full.completedAt,
        createdAt: full.createdAt,
        updatedAt: full.updatedAt,
        overdue: full.overdue,
        counts: full.counts,
    }
}

function toReviewerItem(
    row: AccessReviewItemRow,
    reviewerUserId: string
): AccessReviewExtensionReviewerItem {
    const item = toItem(row)
    return {
        id: item.id,
        campaignId: item.campaignId,
        subjectLabel: item.subjectLabel,
        grantKind: item.grantKind,
        role: item.grantSnapshot.role,
        roleLabel: item.grantSnapshot.roleLabel,
        scope: item.grantSnapshot.scope,
        scopeId: item.grantSnapshot.scopeId,
        groupName: item.grantSnapshot.groupName,
        effect: item.grantSnapshot.effect,
        source: item.grantSnapshot.source,
        lastUsedAt: item.grantSnapshot.lastUsedAt,
        revocable: item.grantSnapshot.revocable,
        revokeBlockedReason: item.grantSnapshot.revokeBlockedReason,
        decision: item.decision,
        decidedBy: item.decidedBy,
        decidedAt: item.decidedAt,
        note: item.note,
        appliedAt: item.appliedAt,
        applyError: item.applyError,
        createdAt: item.createdAt,
        selfReviewBlocked: row.subjectUserId === reviewerUserId,
    }
}

type ResolvedReviewer = {
    readonly assignment: AccessReviewReviewerAssignmentRow
    readonly campaign: AccessReviewCampaignRow
    readonly reviewer: {
        readonly id: string
        readonly name: string
        readonly email: string
    }
}

type TokenError =
    | StorageFailure
    | AccessReviewReviewerTokenInvalidError
    | AccessReviewReviewerTokenRevokedError
    | AccessReviewReviewerTokenExpiredError
    | AccessReviewNotReviewerError
    | AccessReviewReviewerCapabilityError
    | AccessReviewIdentityUnavailableError

export type AccessReviewExtensionServiceShape = {
    readonly getReminderSettings: () => Effect.Effect<
        AccessReviewExtensionReminderSettings,
        | StorageFailure
        | AccessReviewNoOrganizationError
        | AccessReviewIdentityUnavailableError,
        AccessReviewExtensionRepository | IdentityReadsPort | DatabasePort
    >
    readonly updateReminderSettings: (
        actor: AccessReviewActor,
        input: AccessReviewExtensionReminderSettingsUpdate
    ) => Effect.Effect<
        AccessReviewExtensionReminderSettings,
        | StorageFailure
        | AccessReviewNoOrganizationError
        | AccessReviewExtensionInvalidError
        | AccessReviewIdentityUnavailableError,
        | AccessReviewExtensionRepository
        | IdentityReadsPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly listAssignments: (
        campaignId: string
    ) => Effect.Effect<
        AccessReviewExtensionAssignments,
        | StorageFailure
        | AccessReviewNoOrganizationError
        | AccessReviewIdentityUnavailableError
        | AccessReviewNotFoundError,
        | AccessReviewExtensionRepository
        | AccessReviewRepository
        | IdentityReadsPort
        | DatabasePort
    >
    readonly createAssignment: (
        actor: AccessReviewActor,
        campaignId: string,
        input: AccessReviewExtensionAssignmentCreate
    ) => Effect.Effect<
        AccessReviewExtensionAssignmentCreated,
        | StorageFailure
        | AccessReviewNoOrganizationError
        | AccessReviewIdentityUnavailableError
        | AccessReviewNotFoundError
        | AccessReviewExtensionInvalidError
        | AccessReviewReviewerNotNamedError
        | AccessReviewUnknownReviewerError
        | AccessReviewReviewerCapabilityError,
        | AccessReviewExtensionRepository
        | AccessReviewRepository
        | IdentityReadsPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly revokeAssignment: (
        actor: AccessReviewActor,
        campaignId: string,
        assignmentId: string
    ) => Effect.Effect<
        AccessReviewExtensionAssignment,
        | StorageFailure
        | AccessReviewNoOrganizationError
        | AccessReviewIdentityUnavailableError
        | AccessReviewNotFoundError
        | AccessReviewReviewerAssignmentNotFoundError,
        | AccessReviewExtensionRepository
        | AccessReviewRepository
        | IdentityReadsPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly reviewerSession: (
        token: string
    ) => Effect.Effect<
        AccessReviewExtensionReviewerSession,
        TokenError,
        | AccessReviewExtensionRepository
        | AccessReviewRepository
        | IdentityReadsPort
        | DatabasePort
    >
    readonly reviewerDecide: (
        token: string,
        campaignId: string,
        itemId: string,
        input: Omit<AccessReviewExtensionReviewerDecisionBody, 'token'>
    ) => Effect.Effect<
        AccessReviewExtensionReviewerItem,
        | TokenError
        | AccessReviewReviewerAssignmentScopeError
        | AccessReviewStateError
        | AccessReviewDueLockedError
        | AccessReviewItemNotFoundError
        | AccessReviewAppliedError
        | AccessReviewSelfReviewError
        | AccessReviewSelfRevokeError
        | AccessReviewLastOwnerError
        | AccessReviewReasonRequiredError,
        | AccessReviewExtensionRepository
        | AccessReviewRepository
        | IdentityReadsPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
}

export type AccessReviewExtensionServiceOptions = {
    /** Injected so a spec controls token expiry and due-lock policy. */
    readonly now?: () => Date
}

export class AccessReviewExtensionService extends Context.Service<
    AccessReviewExtensionService,
    AccessReviewExtensionServiceShape
>()('bff/AccessReviewExtensionService') {
    static readonly live = class AccessReviewExtensionServiceImpl implements AccessReviewExtensionServiceShape {
        constructor(
            private readonly options: AccessReviewExtensionServiceOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private resolveToken(
            token: string
        ): Effect.Effect<
            ResolvedReviewer,
            TokenError,
            | AccessReviewExtensionRepository
            | AccessReviewRepository
            | IdentityReadsPort
            | DatabasePort
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AccessReviewExtensionRepository
                const accessRepository = yield* AccessReviewRepository
                const hash = hashReviewerAssignmentToken(token)
                const assignment =
                    yield* repository.findAssignmentByTokenHash(hash)
                if (
                    assignment === null ||
                    !tokenHashEquals(assignment.tokenHash, hash)
                ) {
                    return yield* Effect.fail(
                        new AccessReviewReviewerTokenInvalidError({})
                    )
                }
                if (assignment.revokedAt !== null) {
                    return yield* Effect.fail(
                        new AccessReviewReviewerTokenRevokedError({})
                    )
                }
                const now = this.now()
                if (assignment.expiresAt.getTime() <= now.getTime()) {
                    return yield* Effect.fail(
                        new AccessReviewReviewerTokenExpiredError({})
                    )
                }
                const campaign = yield* accessRepository.findCampaign(
                    assignment.campaignId
                )
                if (campaign?.organizationId !== assignment.organizationId) {
                    return yield* Effect.fail(
                        new AccessReviewReviewerTokenInvalidError({})
                    )
                }
                if (
                    !campaign.reviewerUserIds.includes(
                        assignment.reviewerUserId
                    )
                ) {
                    return yield* Effect.fail(
                        new AccessReviewNotReviewerError({})
                    )
                }
                const directory = yield* readReviewerDirectory(
                    campaign.organizationId
                )
                const reviewer = directory.find(
                    (member) => member.id === assignment.reviewerUserId
                )
                if (reviewer === undefined) {
                    return yield* Effect.fail(
                        new AccessReviewReviewerCapabilityError({
                            reason: 'This reviewer is no longer a member of the organization.',
                        })
                    )
                }
                if (!reviewer.canReview) {
                    return yield* Effect.fail(
                        new AccessReviewReviewerCapabilityError({
                            reason:
                                reviewer.reviewBlockedReason ??
                                'Reviewers need an organization owner or admin role.',
                        })
                    )
                }
                return {
                    assignment,
                    campaign,
                    reviewer: {
                        id: reviewer.id,
                        name: reviewer.name,
                        email: reviewer.email,
                    },
                } satisfies ResolvedReviewer
            })
        }

        getReminderSettings = () =>
            Effect.gen({ self: this }, function* () {
                const repository = yield* AccessReviewExtensionRepository
                const organization = yield* activeOrganization()
                if (organization === null) {
                    return yield* Effect.fail(
                        new AccessReviewNoOrganizationError({})
                    )
                }
                const row = yield* repository.findReminderSettings(
                    organization.id
                )
                return effectiveReminderSettings(organization.id, row)
            })

        updateReminderSettings = (
            actor: AccessReviewActor,
            input: AccessReviewExtensionReminderSettingsUpdate
        ) =>
            Effect.gen({ self: this }, function* () {
                const repository = yield* AccessReviewExtensionRepository
                const audit = yield* PlatformAuditService
                const organization = yield* activeOrganization()
                if (organization === null) {
                    return yield* Effect.fail(
                        new AccessReviewNoOrganizationError({})
                    )
                }
                const invalid = validateReminderSettingsUpdate(input)
                if (invalid !== null) {
                    return yield* Effect.fail(
                        new AccessReviewExtensionInvalidError({
                            reason: invalid,
                        })
                    )
                }
                const now = this.now()
                const row = yield* repository.upsertReminderSettings({
                    organizationId: organization.id,
                    enabled: input.enabled,
                    cadenceHours: input.cadenceHours,
                    maxRemindersPerCampaign: input.maxRemindersPerCampaign,
                    updatedBy: actor.id,
                    now,
                })
                yield* audit.recordQuietly({
                    actorUserId: actor.id,
                    actorLabel: actor.label,
                    action: 'access-review.reminder-settings.update',
                    resourceType: 'access_review_reminder_settings',
                    resourceId: organization.id,
                    summary: `Updated access review reminder settings (enabled=${String(input.enabled)}, cadenceHours=${String(input.cadenceHours)}, maxRemindersPerCampaign=${String(input.maxRemindersPerCampaign)}).`,
                    metadata: requestAuditMetadata(
                        'PUT',
                        '/access/review-reminder-settings',
                        200,
                        ['enabled', 'cadenceHours', 'maxRemindersPerCampaign']
                    ),
                    occurredAt: now,
                })
                return effectiveReminderSettings(organization.id, row)
            })

        private campaignForActiveOrganization(
            campaignId: string
        ): Effect.Effect<
            {
                readonly campaign: AccessReviewCampaignRow
                readonly organizationId: string
            },
            | StorageFailure
            | AccessReviewNoOrganizationError
            | AccessReviewIdentityUnavailableError
            | AccessReviewNotFoundError,
            AccessReviewRepository | IdentityReadsPort | DatabasePort
        > {
            return Effect.gen(function* () {
                const repository = yield* AccessReviewRepository
                const organization = yield* activeOrganization()
                if (organization === null) {
                    return yield* Effect.fail(
                        new AccessReviewNoOrganizationError({})
                    )
                }
                const campaign = yield* repository.findCampaign(campaignId)
                if (!campaignBelongsToOrganization(campaign, organization)) {
                    return yield* Effect.fail(
                        new AccessReviewNotFoundError({ campaignId })
                    )
                }
                return { campaign, organizationId: organization.id }
            })
        }

        listAssignments = (campaignId: string) =>
            Effect.gen({ self: this }, function* () {
                const repository = yield* AccessReviewExtensionRepository
                const owned =
                    yield* this.campaignForActiveOrganization(campaignId)
                const rows = yield* repository.listAssignments(
                    owned.campaign.id
                )
                const now = this.now()
                return {
                    items: rows.map((row) => toAssignment(row, now)),
                } satisfies AccessReviewExtensionAssignments
            })

        createAssignment = (
            actor: AccessReviewActor,
            campaignId: string,
            input: AccessReviewExtensionAssignmentCreate
        ) =>
            Effect.gen({ self: this }, function* () {
                const repository = yield* AccessReviewExtensionRepository
                const audit = yield* PlatformAuditService
                const owned =
                    yield* this.campaignForActiveOrganization(campaignId)
                const { campaign, organizationId } = owned
                if (!campaign.reviewerUserIds.includes(input.reviewerUserId)) {
                    return yield* Effect.fail(
                        new AccessReviewReviewerNotNamedError({
                            reviewerUserId: input.reviewerUserId,
                        })
                    )
                }
                const directory = yield* readReviewerDirectory(organizationId)
                const member = directory.find(
                    (entry) => entry.id === input.reviewerUserId
                )
                if (member === undefined) {
                    return yield* Effect.fail(
                        new AccessReviewUnknownReviewerError({
                            reviewerIds: [input.reviewerUserId],
                        })
                    )
                }
                if (!member.canReview) {
                    return yield* Effect.fail(
                        new AccessReviewReviewerCapabilityError({
                            reason:
                                member.reviewBlockedReason ??
                                'Reviewers need an organization owner or admin role.',
                        })
                    )
                }
                const expiresInHours = input.expiresInHours ?? 48
                const invalid = validateReviewerTtlHours(expiresInHours)
                if (invalid !== null) {
                    return yield* Effect.fail(
                        new AccessReviewExtensionInvalidError({
                            reason: invalid,
                        })
                    )
                }
                const now = this.now()
                const expiresAt = new Date(
                    now.getTime() + expiresInHours * 60 * 60 * 1000
                )
                const token = generateReviewerAssignmentToken()
                const row = yield* repository.insertAssignment({
                    campaignId: campaign.id,
                    organizationId: campaign.organizationId,
                    reviewerUserId: input.reviewerUserId,
                    tokenHash: hashReviewerAssignmentToken(token),
                    expiresAt,
                    createdBy: actor.id,
                })
                yield* audit.recordQuietly({
                    actorUserId: actor.id,
                    actorLabel: actor.label,
                    action: 'access-review.reviewer-assignment.create',
                    resourceType: 'access_review',
                    resourceId: campaign.id,
                    summary: `Created scoped reviewer access for ${member.name} on access review '${campaign.name}' (expires ${expiresAt.toISOString()}).`,
                    metadata: requestAuditMetadata(
                        'POST',
                        `/access/review/${campaign.id}/assignments`,
                        200,
                        ['reviewerUserId', 'expiresInHours']
                    ),
                    occurredAt: now,
                })
                return {
                    assignment: toAssignment(row, now),
                    token,
                } satisfies AccessReviewExtensionAssignmentCreated
            })

        revokeAssignment = (
            actor: AccessReviewActor,
            campaignId: string,
            assignmentId: string
        ) =>
            Effect.gen({ self: this }, function* () {
                const repository = yield* AccessReviewExtensionRepository
                const audit = yield* PlatformAuditService
                const owned =
                    yield* this.campaignForActiveOrganization(campaignId)
                const { campaign } = owned
                const existing =
                    yield* repository.findAssignmentById(assignmentId)
                if (
                    existing?.campaignId !== campaign.id ||
                    existing.organizationId !== campaign.organizationId
                ) {
                    return yield* Effect.fail(
                        new AccessReviewReviewerAssignmentNotFoundError({
                            assignmentId,
                        })
                    )
                }
                const now = this.now()
                const revoked =
                    existing.revokedAt === null
                        ? yield* repository.revokeAssignment({
                              id: existing.id,
                              revokedAt: now,
                              revokedBy: actor.id,
                          })
                        : existing
                const row = revoked ?? existing
                yield* audit.recordQuietly({
                    actorUserId: actor.id,
                    actorLabel: actor.label,
                    action: 'access-review.reviewer-assignment.revoke',
                    resourceType: 'access_review',
                    resourceId: campaign.id,
                    summary: `Revoked scoped reviewer access ${existing.id} on access review '${campaign.name}'.`,
                    metadata: requestAuditMetadata(
                        'POST',
                        `/access/review/${campaign.id}/assignments/${existing.id}/revoke`,
                        200
                    ),
                    occurredAt: now,
                })
                return toAssignment(row, now)
            })

        reviewerSession = (token: string) =>
            Effect.gen({ self: this }, function* () {
                const resolved = yield* this.resolveToken(token)
                const accessRepository = yield* AccessReviewRepository
                const items = yield* accessRepository.findItems(
                    resolved.campaign.id
                )
                const now = this.now()
                const lockReason = reviewerLockReasonOf(
                    {
                        status: resolved.campaign.status,
                        dueAt: resolved.campaign.dueAt?.toISOString() ?? null,
                    },
                    now
                )
                return {
                    assignmentId: resolved.assignment.id,
                    expiresAt: resolved.assignment.expiresAt.toISOString(),
                    reviewer: resolved.reviewer,
                    campaign: toReviewerCampaign(resolved.campaign, items, now),
                    items: items.map((item) =>
                        toReviewerItem(item, resolved.reviewer.id)
                    ),
                    locked: lockReason !== null,
                    lockReason:
                        lockReason satisfies AccessReviewExtensionLockReason | null,
                } satisfies AccessReviewExtensionReviewerSession
            })

        reviewerDecide = (
            token: string,
            campaignId: string,
            itemId: string,
            input: Omit<AccessReviewExtensionReviewerDecisionBody, 'token'>
        ) =>
            Effect.gen({ self: this }, function* () {
                const resolved = yield* this.resolveToken(token)
                if (resolved.assignment.campaignId !== campaignId) {
                    return yield* Effect.fail(
                        new AccessReviewReviewerAssignmentScopeError({})
                    )
                }
                const accessRepository = yield* AccessReviewRepository
                const audit = yield* PlatformAuditService
                const { campaign, assignment, reviewer } = resolved
                if (campaign.status !== 'active') {
                    return yield* Effect.fail(
                        new AccessReviewStateError({
                            status: campaign.status,
                            action: 'accept decisions',
                        })
                    )
                }
                const now = this.now()
                const lockReason = reviewerLockReasonOf(
                    {
                        status: campaign.status,
                        dueAt: campaign.dueAt?.toISOString() ?? null,
                    },
                    now
                )
                if (lockReason === 'due_passed' && campaign.dueAt !== null) {
                    return yield* Effect.fail(
                        new AccessReviewDueLockedError({
                            dueAt: campaign.dueAt.toISOString(),
                        })
                    )
                }
                const item = yield* accessRepository.findItem(
                    campaign.id,
                    itemId
                )
                if (item === null) {
                    return yield* Effect.fail(
                        new AccessReviewItemNotFoundError({ itemId })
                    )
                }
                const updated = yield* recordReviewDecision({
                    actor: {
                        id: reviewer.id,
                        label: reviewer.name || reviewer.email || reviewer.id,
                    },
                    campaign,
                    item,
                    body: {
                        decision: input.decision,
                        note: input.note ?? null,
                    },
                    mode: 'reviewer-token',
                    assignmentId: assignment.id,
                })
                yield* audit.recordQuietly({
                    actorUserId: reviewer.id,
                    actorLabel: reviewer.name || reviewer.email || reviewer.id,
                    action: 'access-review.reviewer-decision',
                    resourceType: 'access_review',
                    resourceId: campaign.id,
                    summary: `Scoped reviewer recorded ${input.decision} on an item in access review '${campaign.name}'.`,
                    metadata: requestAuditMetadata(
                        'POST',
                        `/access/reviewer-access/campaigns/${campaign.id}/items/${itemId}/decision`,
                        200,
                        ['decision']
                    ),
                    occurredAt: now,
                })
                return toReviewerItem(
                    {
                        ...item,
                        decision: updated.decision,
                        decidedBy: updated.decidedBy,
                        decidedAt:
                            updated.decidedAt === null
                                ? null
                                : new Date(updated.decidedAt),
                        note: updated.note,
                        appliedAt:
                            updated.appliedAt === null
                                ? null
                                : new Date(updated.appliedAt),
                        applyError: updated.applyError,
                    },
                    reviewer.id
                )
            })
    }
}
