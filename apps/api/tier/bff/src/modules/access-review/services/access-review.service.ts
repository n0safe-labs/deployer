import { Context, Effect, Option, Result } from 'effect'

import { accessReviewGrantRefSchema } from '@deployer/bff-contracts'
import type {
    AccessReviewApplyResult,
    AccessReviewCampaign,
    AccessReviewCreateBody,
    AccessReviewDecisionBody,
    AccessReviewDetail,
    AccessReviewExport,
    AccessReviewFailedRevoke,
    AccessReviewGrantRef,
    AccessReviewGrantSnapshot,
    AccessReviewListQuery,
    AccessReviewPage,
    AccessReviewReminder,
    AccessReviewReminderRequest,
    AccessReviewReminders,
    AccessReviewReviewer,
    AccessReviewReviewers,
} from '@deployer/bff-contracts'
import type {
    AccessReviewCampaignRow,
    AccessReviewItemRow,
} from '@deployer/schema/global/identity/access-review'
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
    AccessReviewIdentityUnavailableError,
    AccessReviewItemNotFoundError,
    AccessReviewLastOwnerError,
    AccessReviewNoOrganizationError,
    AccessReviewNotFoundError,
    AccessReviewNotReviewerError,
    AccessReviewReasonRequiredError,
    AccessReviewReminderUnavailableError,
    AccessReviewReviewerCapabilityError,
    AccessReviewReviewerRequiredError,
    AccessReviewSelfReviewError,
    AccessReviewSelfRevokeError,
    AccessReviewStateError,
    AccessReviewUndecidedError,
    AccessReviewUnknownReviewerError,
} from '../access-review.errors'
import {
    countsOf,
    toCampaign,
    toDetail,
    toItem,
    toReminder,
} from '../access-review.mapper'
import {
    REMINDER_MANUAL_PATH,
    REMINDER_NO_RECIPIENTS_DEPENDENCY,
    AccessReviewMailPort,
} from '../access-review.ports'
import { AccessReviewExtensionRepository } from '../repositories/access-review-extension.repository'
import {
    AccessReviewRepository,
    type NewAccessReviewItem,
} from '../repositories/access-review.repository'

import {
    buildAccessReviewReminderEmail,
    reminderRecipientsOf,
} from './access-review-extension.rules'
import {
    compareReviewItems,
    exportCampaignOf,
    grantKeyOf,
    nextOccurrence,
    prettyCanonicalJson,
    REMINDER_MAIL_TRANSPORT_DEPENDENCY,
    REMINDER_MAIL_TRANSPORT_REASON,
    REVIEWER_CAPABILITY_REASON,
    reviewerCapabilityOf,
    reviewCounts,
    reviewExportCsv,
    reviewExportFilename,
    reviewExportHash,
} from './access-review.rules'

/** Who is acting. The controller reads it from the verified session, never from the body. */
export type AccessReviewActor = {
    readonly id: string
    readonly label: string
}

type DateLike = Date | string

/**
 * True when a loaded campaign belongs to the caller's active organization.
 *
 * Kept as a predicate so each caller narrows the campaign once, and so the
 * null checks stay separate from the property comparison (a mixed
 * `a === null || a.x !== b.y` chain is not an optional chain).
 */
export function campaignBelongsToOrganization(
    campaign: AccessReviewCampaignRow | null,
    organization: { readonly id: string } | null
): campaign is AccessReviewCampaignRow {
    if (campaign === null || organization === null) return false
    return campaign.organizationId === organization.id
}

/** One organization the caller can enter, and the tenant the session is in. */
interface OrganizationListAnswer {
    readonly data: readonly {
        readonly id: string
        readonly name: string
    }[]
    readonly activeOrganizationId: string | null
}

export interface OrganizationMemberRow {
    readonly userId: string
    readonly name: string
    readonly email: string
    readonly role: string
    readonly joinedAt: DateLike
}

interface RoleAssignmentRow {
    readonly id: string
    readonly subjectType: 'user' | 'organization'
    readonly subjectId: string
    readonly roleId?: string | undefined
    readonly roleName: string
    readonly roleLabel: string
    readonly scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    readonly scopeId: string | null
    readonly effect: 'allow' | 'deny'
    readonly createdAt: DateLike
}

/** The catalogue fields a role-scoped snapshot reads (identity, name and display label). */
interface RoleCatalogueRow {
    readonly id: string
    readonly name: string
    readonly label?: string | undefined
    readonly isSystem?: boolean | undefined
    /** Present only on some catalogue shapes; a system role is one that is not `custom`. */
    readonly source?: string | undefined
}

/** One account as the identity user list returns it (the fields a snapshot copies). */
interface PlatformUserRow {
    readonly id: string
    readonly name: string
    readonly email: string
}

/** Why a platform-role holder cannot be revoked from a review, in the reviewer's words. */
const PLATFORM_ROLE_REVOKE_BLOCKED =
    'This holder keeps the role through the platform role on their account; change it on the person screen. The review cannot revoke it.'

/** The most user-list pages a role snapshot will walk before refusing (100 holders a page). */
const MAX_PLATFORM_ROLE_PAGES = 100

/** A grant candidate before it is written; `grantKey` is computed from the exact ref. */
type GrantCandidate = NewAccessReviewItem & {
    readonly sortKey: {
        readonly subjectLabel: string
        readonly grantKey: string
    }
}

/**
 * The access-review screen's service.
 *
 * ── WHY THE SNAPSHOT HAPPENS AT START, NOT AT CREATE ────────────────────────
 * A draft is a plan. Freezing grants when the form is submitted would review access that may have
 * changed before anyone clicks Start, and a recurring draft created months in advance would be
 * stale on arrival. `start` reads identity once, writes the items, and opens the campaign; a
 * retried start inserts nothing twice because of the unique `(campaign_id, grant_key)` index.
 *
 * ── WHY APPLY IS NOT A TRANSACTION ──────────────────────────────────────────
 * The revocation lives in identity, a different service and a different process. A local
 * transaction cannot roll it back, so the item records the outcome and a partial run leaves the
 * campaign OPEN. This is the whole honesty rule: a campaign is completed only when every revoke
 * identity accepted, otherwise the response lists the failures and `retry` re-attempts them.
 *
 * ── WHY THE LAST-OWNER AND SELF-REVOKE GUARDS ARE CHECKED HERE AND BY IDENTITY ──
 * Identity is the authority and refuses both. The BFF checks first so the refusal becomes a typed
 * message on the item (and the decision step never records an impossible revoke), instead of a
 * raw remote error the reviewer cannot act on.
 */
export type AccessReviewServiceShape = {
    readonly list: (
        filter: AccessReviewListQuery
    ) => Effect.Effect<
        AccessReviewPage,
        StorageFailure | AccessReviewIdentityUnavailableError,
        AccessReviewRepository | IdentityReadsPort | DatabasePort
    >

    readonly get: (
        id: string
    ) => Effect.Effect<
        AccessReviewDetail,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewIdentityUnavailableError,
        AccessReviewRepository | IdentityReadsPort | DatabasePort
    >

    readonly create: (
        actor: AccessReviewActor,
        input: AccessReviewCreateBody
    ) => Effect.Effect<
        AccessReviewDetail,
        | StorageFailure
        | AccessReviewIdentityUnavailableError
        | AccessReviewNotFoundError
        | AccessReviewNoOrganizationError
        | AccessReviewReviewerRequiredError
        | AccessReviewUnknownReviewerError,
        AccessReviewRepository | IdentityReadsPort | DatabasePort
    >

    readonly reviewers: () => Effect.Effect<
        AccessReviewReviewers,
        AccessReviewIdentityUnavailableError,
        IdentityReadsPort
    >

    readonly start: (
        actor: AccessReviewActor,
        id: string
    ) => Effect.Effect<
        AccessReviewDetail,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewReviewerCapabilityError
        | AccessReviewStateError
        | AccessReviewIdentityUnavailableError,
        | AccessReviewRepository
        | IdentityReadsPort
        | PlatformAuditRepository
        | DatabasePort
    >

    readonly decide: (
        actor: AccessReviewActor,
        id: string,
        itemId: string,
        input: AccessReviewDecisionBody
    ) => Effect.Effect<
        ReturnType<typeof toItem>,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewItemNotFoundError
        | AccessReviewStateError
        | AccessReviewAppliedError
        | AccessReviewSelfRevokeError
        | AccessReviewSelfReviewError
        | AccessReviewLastOwnerError
        | AccessReviewReasonRequiredError
        | AccessReviewNotReviewerError
        | AccessReviewReviewerCapabilityError
        | AccessReviewIdentityUnavailableError,
        AccessReviewRepository | IdentityReadsPort | DatabasePort
    >

    readonly complete: (
        actor: AccessReviewActor,
        id: string
    ) => Effect.Effect<
        AccessReviewApplyResult,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewNotReviewerError
        | AccessReviewReviewerCapabilityError
        | AccessReviewStateError
        | AccessReviewUndecidedError
        | AccessReviewIdentityUnavailableError,
        | AccessReviewRepository
        | IdentityReadsPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >

    readonly retry: (
        actor: AccessReviewActor,
        id: string
    ) => Effect.Effect<
        AccessReviewApplyResult,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewNotReviewerError
        | AccessReviewReviewerCapabilityError
        | AccessReviewStateError
        | AccessReviewUndecidedError
        | AccessReviewIdentityUnavailableError,
        | AccessReviewRepository
        | IdentityReadsPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >

    readonly cancel: (
        actor: AccessReviewActor,
        id: string
    ) => Effect.Effect<
        AccessReviewCampaign,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewNotReviewerError
        | AccessReviewReviewerCapabilityError
        | AccessReviewStateError
        | AccessReviewIdentityUnavailableError,
        AccessReviewRepository | IdentityReadsPort | DatabasePort
    >

    readonly reminders: (
        id: string
    ) => Effect.Effect<
        AccessReviewReminders,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewIdentityUnavailableError,
        AccessReviewRepository | IdentityReadsPort | DatabasePort
    >

    readonly remind: (
        actor: AccessReviewActor,
        id: string,
        input: AccessReviewReminderRequest
    ) => Effect.Effect<
        AccessReviewReminder,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewNotReviewerError
        | AccessReviewReviewerCapabilityError
        | AccessReviewStateError
        | AccessReviewReminderUnavailableError
        | AccessReviewIdentityUnavailableError,
        AccessReviewRepository | IdentityReadsPort | DatabasePort
    >

    readonly export: (
        id: string,
        format: 'json' | 'csv'
    ) => Effect.Effect<
        AccessReviewExport,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewIdentityUnavailableError,
        AccessReviewRepository | IdentityReadsPort | DatabasePort
    >
}

/** A dependency failure keeps its cause server-side and gives the caller one retryable sentence. */
function identityFailure(operation: string) {
    return new AccessReviewIdentityUnavailableError({ operation })
}

/** Anything thrown by the identity client, reduced to a bounded string the item can store. */
function errorText(error: unknown): string {
    if (error instanceof Error && error.message.trim() !== '') {
        return error.message.slice(0, 500)
    }
    if (typeof error === 'string' && error.trim() !== '')
        return error.slice(0, 500)
    return 'The identity service refused the revocation.'
}

/** `owner` → `Owner`; the label is display-only. */
function roleLabelOf(role: string): string {
    return role === '' ? role : role.charAt(0).toUpperCase() + role.slice(1)
}

/** The grant-ref scope names, or `null` for a node grant this review cannot revoke through identity. */
function grantScopeType(
    scope: RoleAssignmentRow['scope']
): AccessReviewGrantRef['scopeType'] | null {
    switch (scope) {
        case 'global':
            return 'platform'
        case 'project':
        case 'group':
        case 'environment':
            return scope
        case 'node':
            // Node grants have no revoke path in the review contract; do not invent one.
            return null
    }
}

/**
 * The session's active organization, falling back to the first membership.
 *
 * Identity returns `null` for a session that never switched; the organizations shell already
 * treats the first membership as the effective tenant, and a review must not disagree with the
 * tenant the rest of the console is showing.
 */
export function activeOrganization(): Effect.Effect<
    OrganizationListAnswer['data'][number] | null,
    AccessReviewIdentityUnavailableError,
    IdentityReadsPort
> {
    return Effect.gen(function* () {
        const identity = yield* IdentityReadsPort
        const answer: OrganizationListAnswer =
            yield* identity.effect.organization
                .list()
                .pipe(
                    Effect.mapError(() => identityFailure('list organizations'))
                )
        const rows = answer
        const activeId = rows.activeOrganizationId
        if (activeId !== null) {
            return rows.data.find((row) => row.id === activeId) ?? null
        }
        return rows.data[0] ?? null
    })
}

/**
 * The active organization's members, shaped for the reviewer directory.
 *
 * Sorted by name (then email, then id) so the picker and the header are deterministic; the
 * caller decides whether a missing organization is an empty list or a refusal.
 */
export function readReviewerDirectory(
    organizationId: string
): Effect.Effect<
    readonly AccessReviewReviewer[],
    AccessReviewIdentityUnavailableError,
    IdentityReadsPort
> {
    return Effect.gen(function* () {
        const identity = yield* IdentityReadsPort
        const answer: { readonly data: readonly OrganizationMemberRow[] } =
            yield* identity.effect.organization.members
                .list({ params: { organizationId } })
                .pipe(
                    Effect.mapError(() =>
                        identityFailure('read the organization’s members')
                    )
                )
        return [...answer.data]
            .sort(
                (left, right) =>
                    left.name.localeCompare(right.name) ||
                    left.email.localeCompare(right.email) ||
                    left.userId.localeCompare(right.userId)
            )
            .map((member) => {
                const capability = reviewerCapabilityOf(member.role)
                return {
                    id: member.userId,
                    name: member.name,
                    email: member.email,
                    role: member.role,
                    roleLabel: roleLabelOf(member.role),
                    canReview: capability.capable,
                    reviewBlockedReason: capability.reason,
                }
            })
    })
}

/**
 * A campaign action is reviewer-scoped by the frozen list AND by the caller's live role.
 *
 * The campaign stores reviewer ids; the directory is read at action time so a member who was
 * removed or downgraded cannot keep acting on a list frozen earlier.
 */
function assertCampaignReviewer(
    campaign: AccessReviewCampaignRow,
    actorId: string
): Effect.Effect<
    void,
    | AccessReviewNotReviewerError
    | AccessReviewReviewerCapabilityError
    | AccessReviewIdentityUnavailableError,
    IdentityReadsPort
> {
    return Effect.gen(function* () {
        if (!campaign.reviewerUserIds.includes(actorId)) {
            return yield* Effect.fail(new AccessReviewNotReviewerError({}))
        }
        const directory = yield* readReviewerDirectory(campaign.organizationId)
        const reviewer = directory.find((member) => member.id === actorId)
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
                        REVIEWER_CAPABILITY_REASON,
                })
            )
        }
    })
}

const reviewers: AccessReviewServiceShape['reviewers'] = () =>
    Effect.gen(function* () {
        const organization = yield* activeOrganization()
        if (organization === null) {
            return {
                organizationId: null,
                reviewers: [],
            } satisfies AccessReviewReviewers
        }
        const directory = yield* readReviewerDirectory(organization.id)
        return {
            organizationId: organization.id,
            reviewers: [...directory],
        } satisfies AccessReviewReviewers
    })

/**
 * Read the real grants and freeze them.
 *
 * Organization scope is every membership plus every role grant held at platform scope. Project
 * scope is every authz role grant scoped to the project, plus the `project_collaborators` rows and
 * the `group_grants` on the project's group subtree read directly from the database (platform
 * administrators may not be able to see the project tree, so no project-service call is made).
 * A root-group user grant mirrored from a collaborator row is the same access fact and is skipped
 * in favour of the collaborator item. Role scope is every live assignment of the one role, plus
 * every account whose platform role (`user.role`) it is, frozen as non-revocable `platform_role`
 * items because there is no grant row to remove.
 *
 * Every candidate then gets its holder's most recent platform-audit instant from one grouped
 * read; a holder with no audit event keeps `lastUsedAt: null` ("no recorded activity").
 */
function snapshotGrants(
    campaign: AccessReviewCampaignRow
): Effect.Effect<
    readonly GrantCandidate[],
    AccessReviewIdentityUnavailableError | StorageFailure,
    | IdentityReadsPort
    | PlatformAuditRepository
    | AccessReviewRepository
    | DatabasePort
> {
    return Effect.gen(function* () {
        const identity = yield* IdentityReadsPort
        const auditRepository = yield* PlatformAuditRepository
        const repository = yield* AccessReviewRepository
        const organization: { readonly name: string } =
            yield* identity.effect.organization
                .get({ params: { organizationId: campaign.organizationId } })
                .pipe(
                    Effect.mapError(() =>
                        identityFailure('read the organization')
                    )
                )
        const membersAnswer: {
            readonly data: readonly OrganizationMemberRow[]
        } = yield* identity.effect.organization.members
            .list({ params: { organizationId: campaign.organizationId } })
            .pipe(
                Effect.mapError(() =>
                    identityFailure('read the organization’s members')
                )
            )
        const assignmentsAnswer: {
            readonly data: readonly RoleAssignmentRow[]
        } = yield* identity.effect.role
            .assignments({
                query:
                    campaign.scope === 'role' && campaign.roleId !== null
                        ? { roleId: campaign.roleId }
                        : {},
            })
            .pipe(
                Effect.mapError(() =>
                    identityFailure('read the role assignments')
                )
            )

        const members = membersAnswer.data
        const assignments = assignmentsAnswer.data
        const memberOf = new Map(members.map((row) => [row.userId, row]))

        const candidates: GrantCandidate[] = []

        if (campaign.scope === 'organization') {
            for (const member of members) {
                const grantRef: AccessReviewGrantRef = {
                    organizationId: campaign.organizationId,
                    role: member.role,
                    scopeType: 'organization',
                    scopeId: null,
                    grantId: null,
                }
                const grantSnapshot: AccessReviewGrantSnapshot = {
                    kind: 'organization_member',
                    role: member.role,
                    roleLabel: roleLabelOf(member.role),
                    name: member.name,
                    email: member.email,
                    scope: 'organization',
                    scopeId: null,
                    effect: 'allow',
                    source: 'membership',
                    groupName: null,
                    lastUsedAt: null,
                    revocable: true,
                    revokeBlockedReason: null,
                }
                const grantKey = grantKeyOf('organization_member', grantRef)
                candidates.push({
                    subjectUserId: member.userId,
                    subjectLabel: member.name,
                    grantKind: 'organization_member',
                    grantRef: { ...grantRef },
                    grantSnapshot: { ...grantSnapshot },
                    grantKey,
                    sortKey: { subjectLabel: member.name, grantKey },
                })
            }
        }

        const scoped = assignments.filter((assignment) =>
            campaign.scope === 'organization'
                ? assignment.scope === 'global'
                : campaign.scope === 'role'
                  ? true
                  : assignment.scope === 'project' &&
                    assignment.scopeId === campaign.projectId
        )

        for (const assignment of scoped) {
            const scopeType = grantScopeType(assignment.scope)
            if (scopeType === null) continue
            const subject =
                assignment.subjectType === 'organization'
                    ? {
                          id: assignment.subjectId,
                          name: organization.name,
                          email: null,
                      }
                    : {
                          id: assignment.subjectId,
                          name:
                              memberOf.get(assignment.subjectId)?.name ??
                              assignment.subjectId,
                          email:
                              memberOf.get(assignment.subjectId)?.email ?? null,
                      }

            const grantRef: AccessReviewGrantRef = {
                organizationId: campaign.organizationId,
                role: assignment.roleName,
                scopeType,
                scopeId: assignment.scopeId,
                grantId: assignment.id,
            }
            const grantSnapshot: AccessReviewGrantSnapshot = {
                kind: 'role_grant',
                role: assignment.roleName,
                roleLabel: assignment.roleLabel,
                name: subject.name,
                email: subject.email,
                scope: scopeType,
                scopeId: assignment.scopeId,
                effect: assignment.effect,
                source: 'authz',
                groupName: null,
                lastUsedAt: null,
                revocable: true,
                revokeBlockedReason: null,
            }
            const grantKey = grantKeyOf('role_grant', grantRef)
            candidates.push({
                subjectUserId: subject.id,
                subjectLabel: subject.name,
                grantKind: 'role_grant',
                grantRef: { ...grantRef },
                grantSnapshot: { ...grantSnapshot },
                grantKey,
                sortKey: { subjectLabel: subject.name, grantKey },
            })
        }

        if (campaign.scope === 'project' && campaign.projectId !== null) {
            const projectId = campaign.projectId
            const [collaborators, groupAccess] = yield* Effect.all([
                repository.listProjectCollaborators(projectId),
                repository.listProjectGroupGrants(projectId),
            ])
            const collaboratorUserIds = new Set(
                collaborators.map((collaborator) => collaborator.userId)
            )
            for (const collaborator of collaborators) {
                const grantRef: AccessReviewGrantRef = {
                    organizationId: campaign.organizationId,
                    role: collaborator.role,
                    scopeType: 'project',
                    scopeId: projectId,
                    grantId: collaborator.id,
                }
                const grantSnapshot: AccessReviewGrantSnapshot = {
                    kind: 'project_collaborator',
                    role: collaborator.role,
                    roleLabel: roleLabelOf(collaborator.role),
                    name: collaborator.name,
                    email: collaborator.email,
                    scope: 'project',
                    scopeId: projectId,
                    effect: 'allow',
                    source: 'project_collaborator',
                    groupName: null,
                    lastUsedAt: null,
                    revocable: true,
                    revokeBlockedReason: null,
                }
                const grantKey = grantKeyOf('project_collaborator', grantRef)
                candidates.push({
                    subjectUserId: collaborator.userId,
                    subjectLabel: collaborator.name,
                    grantKind: 'project_collaborator',
                    grantRef: { ...grantRef },
                    grantSnapshot: { ...grantSnapshot },
                    grantKey,
                    sortKey: { subjectLabel: collaborator.name, grantKey },
                })
            }
            for (const grant of groupAccess) {
                // The 0108 trigger mirrors every collaborator onto the project root group; it is
                // the same access fact as the collaborator row (and one revoke deletes both).
                if (
                    grant.rootGroup &&
                    grant.subjectType === 'user' &&
                    collaboratorUserIds.has(grant.subjectId)
                ) {
                    continue
                }
                const isRole = grant.subjectType === 'role'
                const subjectUserId = isRole
                    ? `role:${grant.subjectId}`
                    : grant.subjectId
                const name = isRole
                    ? `Role ${grant.subjectId}`
                    : (grant.name ?? grant.subjectId)
                const email = isRole ? null : grant.email
                const grantRef: AccessReviewGrantRef = {
                    organizationId: campaign.organizationId,
                    role: grant.role,
                    scopeType: 'group',
                    scopeId: grant.groupId,
                    grantId: grant.id,
                }
                const grantSnapshot: AccessReviewGrantSnapshot = {
                    kind: 'group_grant',
                    role: grant.role,
                    roleLabel: roleLabelOf(grant.role),
                    name,
                    email,
                    scope: 'group',
                    scopeId: grant.groupId,
                    effect: 'allow',
                    source: 'group',
                    groupName: grant.groupName,
                    lastUsedAt: null,
                    revocable: true,
                    revokeBlockedReason: null,
                }
                const grantKey = grantKeyOf('group_grant', grantRef)
                candidates.push({
                    subjectUserId,
                    subjectLabel: name,
                    grantKind: 'group_grant',
                    grantRef: { ...grantRef },
                    grantSnapshot: { ...grantSnapshot },
                    grantKey,
                    sortKey: { subjectLabel: name, grantKey },
                })
            }
        }

        if (campaign.scope === 'role') {
            let resolvedRole: RoleCatalogueRow | null = null
            const listRoles = identity.effect.role.list
            if (typeof listRoles === 'function') {
                const catalogue: {
                    readonly data: readonly RoleCatalogueRow[]
                } = yield* listRoles({ query: {} }).pipe(
                    Effect.mapError(() =>
                        identityFailure('read the role catalogue')
                    )
                )
                const roles = catalogue.data
                resolvedRole =
                    roles.find((role) => role.id === campaign.roleId) ??
                    roles.find((role) => role.name === campaign.roleName) ??
                    null
            }
            const roleName = resolvedRole?.name ?? campaign.roleName
            // Always enumerate `user.role` holders, whatever the catalogue says about the
            // role: the column can hold a legacy platform role whose catalogue row is not
            // `isSystem`, and identity exposes no `source` to gate on instead. A custom
            // authz role can never appear in `user.role` (identity refuses unknown platform
            // role names), so the read is empty for custom roles and complete for every
            // platform role — gating it on the catalogue would silently drop holders.
            if (roleName !== null) {
                const listUsers = identity.effect.user.list
                if (typeof listUsers !== 'function') {
                    return yield* Effect.fail(
                        identityFailure('read the platform role holders')
                    )
                }
                const holders: PlatformUserRow[] = []
                let offset = 0
                let pages = 0
                for (;;) {
                    pages += 1
                    if (pages > MAX_PLATFORM_ROLE_PAGES) {
                        return yield* Effect.fail(
                            identityFailure(
                                'read every holder of the platform role'
                            )
                        )
                    }
                    const answer: {
                        readonly data: readonly PlatformUserRow[]
                        readonly meta: { readonly hasMore: boolean }
                    } = yield* listUsers({
                        query: {
                            limit: 100,
                            offset,
                            filter: {
                                role: { operator: 'eq', value: roleName },
                            },
                        },
                    }).pipe(
                        Effect.mapError(() =>
                            identityFailure('read the platform role holders')
                        )
                    )
                    const page = answer.data
                    holders.push(...page)
                    if (!answer.meta.hasMore) break
                    offset += page.length === 0 ? 100 : page.length
                }
                for (const holder of holders) {
                    const grantRef: AccessReviewGrantRef = {
                        organizationId: campaign.organizationId,
                        role: roleName,
                        scopeType: 'platform',
                        scopeId: null,
                        grantId: null,
                    }
                    const grantSnapshot: AccessReviewGrantSnapshot = {
                        kind: 'platform_role',
                        role: roleName,
                        roleLabel: resolvedRole?.label ?? roleLabelOf(roleName),
                        name: holder.name,
                        email: holder.email,
                        scope: 'platform',
                        scopeId: null,
                        effect: 'allow',
                        source: 'user.role',
                        groupName: null,
                        lastUsedAt: null,
                        revocable: false,
                        revokeBlockedReason: PLATFORM_ROLE_REVOKE_BLOCKED,
                    }
                    const grantKey = grantKeyOf(
                        'platform_role',
                        grantRef,
                        holder.id
                    )
                    candidates.push({
                        subjectUserId: holder.id,
                        subjectLabel: holder.name,
                        grantKind: 'platform_role',
                        grantRef: { ...grantRef },
                        grantSnapshot: { ...grantSnapshot },
                        grantKey,
                        sortKey: { subjectLabel: holder.name, grantKey },
                    })
                }
            }
        }

        // One grouped usage read for every scope; a holder absent from the map has no
        // recorded activity, which the snapshot says as `null`, never as a guessed date.
        // A repository double without the read answers no activity instead of failing a
        // snapshot the real repository would serve.
        const latestActivity =
            typeof auditRepository.latestActivityByActor === 'function'
                ? yield* auditRepository.latestActivityByActor(
                      candidates
                          .map((candidate) => candidate.subjectUserId)
                          .filter((id) => !id.startsWith('role:'))
                  )
                : new Map<string, Date>()
        const withUsage = candidates.map((candidate) => {
            const at = latestActivity.get(candidate.subjectUserId)
            return at === undefined
                ? candidate
                : {
                      ...candidate,
                      grantSnapshot: {
                          ...candidate.grantSnapshot,
                          lastUsedAt: at.toISOString(),
                      },
                  }
        })

        // The unique key is the deduplication authority; this also makes the insertion order
        // deterministic for a later reader (the export sorts again). A person holding the
        // role both ways keeps both rows: the kinds (and grant ids) differ, so keys differ.
        const byKey = new Map(withUsage.map((item) => [item.grantKey, item]))
        return [...byKey.values()].sort(compareReviewItems)
    })
}

/**
 * Why a platform-role holder cannot be revoked here: the snapshot's own words when it froze
 * one, else the plain fact. Read raw so a legacy snapshot missing the field still answers.
 */
function platformRevokeBlockedReason(item: AccessReviewItemRow): string {
    const reason = item.grantSnapshot.revokeBlockedReason
    return typeof reason === 'string' && reason.trim() !== ''
        ? reason
        : 'the platform role cannot be revoked from a review'
}

/** Why a project/group snapshot without a grant id cannot be revoked from the review. */
function missingRevokePathMessage(
    kind: 'project_collaborator' | 'group_grant'
): string {
    return kind === 'project_collaborator'
        ? 'There is no identity revoke path for this project collaborator snapshot (missing grant id); remove it on the project screen.'
        : 'There is no identity revoke path for this group grant snapshot (missing grant id); remove it on the group screen.'
}

/** Revoke one grant through the identity service. Identity is the only writer. */
function revokeGrant(
    item: AccessReviewItemRow,
    grantRef: AccessReviewGrantRef
): Effect.Effect<void, unknown, IdentityReadsPort> {
    return Effect.gen(function* () {
        const identity = yield* IdentityReadsPort
        if (item.grantKind === 'platform_role') {
            // No grant row exists to remove: the role lives on the account (`user.role`).
            // The apply loop records this on the item itself; this guard keeps any other
            // caller from ever asking identity to revoke it.
            return yield* Effect.fail(
                new Error(platformRevokeBlockedReason(item))
            )
        }
        if (item.grantKind === 'organization_member') {
            return yield* identity.effect.organization.members
                .remove({
                    params: {
                        organizationId: grantRef.organizationId,
                        userId: item.subjectUserId,
                    },
                })
                .pipe(Effect.asVoid)
        }
        if (
            item.grantKind === 'project_collaborator' ||
            item.grantKind === 'group_grant'
        ) {
            if (grantRef.grantId === null) {
                return yield* Effect.fail(
                    new Error(missingRevokePathMessage(item.grantKind))
                )
            }
            // Identity's unassign resolves the id against authz, then project collaborator and
            // group grant rows, so the same call removes either new kind.
            return yield* identity.effect.role
                .unassign({ params: { id: grantRef.grantId } })
                .pipe(Effect.asVoid)
        }
        if (grantRef.grantId === null) {
            return yield* Effect.fail(
                new Error('the snapshot has no grant id to revoke')
            )
        }
        return yield* identity.effect.role
            .unassign({ params: { id: grantRef.grantId } })
            .pipe(Effect.asVoid)
    })
}

/** The owner count is read once per apply run; the guard is "fewer than two owners left". */
export function ownerCountOf(
    organizationId: string
): Effect.Effect<
    number,
    AccessReviewIdentityUnavailableError,
    IdentityReadsPort
> {
    return Effect.gen(function* () {
        const identity = yield* IdentityReadsPort
        const answer: { readonly data: readonly OrganizationMemberRow[] } =
            yield* identity.effect.organization.members
                .list({ params: { organizationId } })
                .pipe(
                    Effect.mapError(() =>
                        identityFailure('read the organization’s owners')
                    )
                )
        return answer.data.filter((member) => member.role === 'owner').length
    })
}

/**
 * Apply every pending revoke, then either complete the campaign or report the failures.
 *
 * The audit row is written ONLY on full success. A partial run is not an audited completion: it
 * stays active with `apply_error` on each failed item, which is what the retry and the export read.
 */
function applyRevokes(
    actor: AccessReviewActor,
    campaign: AccessReviewCampaignRow,
    items: readonly AccessReviewItemRow[],
    now: Date
): Effect.Effect<
    AccessReviewApplyResult,
    | StorageFailure
    | AccessReviewIdentityUnavailableError
    | AccessReviewUndecidedError,
    | AccessReviewRepository
    | IdentityReadsPort
    | PlatformAuditService
    | PlatformAuditRepository
    | DatabasePort
> {
    return Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const audit = yield* PlatformAuditService

        const pending = items.filter(
            (item) => item.decision === 'revoke' && item.appliedAt === null
        )

        for (const item of pending) {
            const grantRef = accessReviewGrantRefSchema.parse(item.grantRef)
            if (item.grantKind === 'platform_role') {
                // Nothing to revoke in identity: this holder keeps the role through the
                // platform role on their account. Record the block on the item and leave
                // the campaign active/partial; completing over it would be a false claim.
                const message = platformRevokeBlockedReason(item)
                yield* repository.markFailed(item.id, message)
                yield* repository.insertEvent({
                    campaignId: campaign.id,
                    itemId: item.id,
                    kind: 'apply-failed',
                    actorUserId: actor.id,
                    detail: {
                        subjectUserId: item.subjectUserId,
                        grantKind: item.grantKind,
                        error: message,
                    },
                })
                continue
            }
            if (
                (item.grantKind === 'project_collaborator' ||
                    item.grantKind === 'group_grant') &&
                grantRef.grantId === null
            ) {
                const message = missingRevokePathMessage(item.grantKind)
                yield* repository.markFailed(item.id, message)
                yield* repository.insertEvent({
                    campaignId: campaign.id,
                    itemId: item.id,
                    kind: 'apply-failed',
                    actorUserId: actor.id,
                    detail: {
                        subjectUserId: item.subjectUserId,
                        grantKind: item.grantKind,
                        error: message,
                    },
                })
                continue
            }
            // The decision actor can never be the subject of a revoke they apply. A second
            // reviewer may decide it, but then THIS run refuses and records why.
            if (item.subjectUserId === actor.id) {
                const message =
                    'A reviewer cannot revoke their own access. Another reviewer must apply this item.'
                yield* repository.markFailed(item.id, message)
                yield* repository.insertEvent({
                    campaignId: campaign.id,
                    itemId: item.id,
                    kind: 'apply-failed',
                    actorUserId: actor.id,
                    detail: {
                        subjectUserId: item.subjectUserId,
                        error: message,
                    },
                })
                continue
            }
            if (
                item.grantKind === 'organization_member' &&
                grantRef.role === 'owner'
            ) {
                // Re-read PER owner item: removing one of two owners leaves one, and the
                // second removal must see the new count, not the count from before the loop.
                const owners = yield* ownerCountOf(campaign.organizationId)
                if (owners < 2) {
                    const message =
                        'Refusing to remove the organization’s last owner. Transfer ownership first.'
                    yield* repository.markFailed(item.id, message)
                    yield* repository.insertEvent({
                        campaignId: campaign.id,
                        itemId: item.id,
                        kind: 'apply-failed',
                        actorUserId: actor.id,
                        detail: {
                            subjectUserId: item.subjectUserId,
                            error: message,
                        },
                    })
                    continue
                }
            }

            const outcome = yield* revokeGrant(item, grantRef).pipe(
                Effect.result
            )
            if (Result.isFailure(outcome)) {
                const message = errorText(outcome.failure)
                yield* repository.markFailed(item.id, message)
                yield* repository.insertEvent({
                    campaignId: campaign.id,
                    itemId: item.id,
                    kind: 'apply-failed',
                    actorUserId: actor.id,
                    detail: {
                        subjectUserId: item.subjectUserId,
                        grantKind: item.grantKind,
                        error: message,
                    },
                })
                continue
            }
            yield* repository.markApplied(item.id, now)
            yield* repository.insertEvent({
                campaignId: campaign.id,
                itemId: item.id,
                kind: 'applied',
                actorUserId: actor.id,
                detail: {
                    subjectUserId: item.subjectUserId,
                    grantKind: item.grantKind,
                },
            })
        }

        const refreshed = yield* repository.findItems(campaign.id)
        const counts = countsOf(refreshed)
        const failures: AccessReviewFailedRevoke[] = refreshed
            .filter(
                (item) => item.decision === 'revoke' && item.appliedAt === null
            )
            .map((item) => ({
                itemId: item.id,
                subjectLabel: item.subjectLabel,
                error: item.applyError ?? 'The revocation did not apply.',
            }))

        if (failures.length > 0) {
            const current =
                (yield* repository.findCampaign(campaign.id)) ?? campaign
            return {
                outcome: 'partial',
                revoked: counts.applied,
                failed: failures,
                campaign: toCampaign(current, counts, now),
                nextCampaignId: null,
            } satisfies AccessReviewApplyResult
        }

        // Every revoke applied. Complete and, when the campaign recurs, create (or find) its one
        // successor. `previous_campaign_id` is unique, so a retried completion cannot fork.
        const nextDue =
            campaign.recurrence === 'none'
                ? null
                : nextOccurrence(campaign.dueAt ?? now, campaign.recurrence)
        const completed =
            (yield* repository.updateCampaign(campaign.id, {
                status: 'completed',
                completedAt: now,
                nextDueAt: nextDue,
                updatedAt: now,
            })) ?? campaign

        yield* repository.insertEvent({
            campaignId: campaign.id,
            itemId: null,
            kind: 'completed',
            actorUserId: actor.id,
            detail: {
                revoked: counts.applied,
                kept: counts.keep,
                flagged: counts.flag,
                nextDueAt: nextDue?.toISOString() ?? null,
            },
        })

        yield* audit.recordQuietly({
            actorUserId: actor.id,
            actorLabel: actor.label,
            action: 'access-review.completed',
            resourceType: 'access_review',
            resourceId: campaign.id,
            projectId: campaign.projectId,
            summary: `Completed access review '${campaign.name}': ${String(counts.applied)} revoked, ${String(counts.keep)} kept, ${String(counts.flag)} flagged.`,
            metadata: requestAuditMetadata(
                'POST',
                `/access/review/${campaign.id}/complete`,
                200
            ),
        })

        let nextCampaignId: string | null = null
        if (campaign.recurrence !== 'none' && nextDue !== null) {
            const existing = yield* repository.findCampaignByPrevious(
                campaign.id
            )
            if (existing !== null) {
                nextCampaignId = existing.id
            } else {
                const successor = yield* repository.insertCampaign({
                    organizationId: campaign.organizationId,
                    name: `${campaign.name} — ${nextDue.toISOString().slice(0, 10)}`,
                    scope: campaign.scope,
                    projectId: campaign.projectId,
                    roleId: campaign.roleId ?? null,
                    roleName: campaign.roleName ?? null,
                    // A successor opens as a draft: a reviewer starts it when the window
                    // arrives, so its snapshot is taken against the grants of that day.
                    status: 'draft',
                    recurrence: campaign.recurrence,
                    dueAt: nextDue,
                    reviewerUserIds: [...campaign.reviewerUserIds],
                    createdBy: campaign.createdBy,
                    previousCampaignId: campaign.id,
                    nextDueAt: null,
                })
                nextCampaignId = successor.id
                yield* repository.insertEvent({
                    campaignId: successor.id,
                    itemId: null,
                    kind: 'campaign-created',
                    actorUserId: null,
                    detail: {
                        previousCampaignId: campaign.id,
                        dueAt: nextDue.toISOString(),
                    },
                })
                yield* repository.insertEvent({
                    campaignId: campaign.id,
                    itemId: null,
                    kind: 'recurred',
                    actorUserId: actor.id,
                    detail: { nextCampaignId: successor.id },
                })
            }
        }

        return {
            outcome: 'completed',
            revoked: counts.applied,
            failed: [],
            campaign: toCampaign(completed, counts, now),
            nextCampaignId,
        } satisfies AccessReviewApplyResult
    })
}

/** The shape the screen receives; methods are implemented by the one `live` class below. */

const list = (
    filter: AccessReviewListQuery
): ReturnType<AccessReviewServiceShape['list']> =>
    Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const organization = yield* activeOrganization()
        if (organization === null) {
            return { items: [], nextBeforeId: null } satisfies AccessReviewPage
        }
        const page = yield* repository.listCampaigns({
            organizationId: organization.id,
            status: filter.status,
            scope: filter.scope,
            roleId: filter.roleId,
            beforeId: filter.beforeId,
            limit: filter.limit,
        })
        const facts = yield* repository.itemFactsFor(
            page.rows.map((row) => row.id)
        )
        const now = new Date()
        const items = page.rows.map((row) => {
            const counts = reviewCounts(
                facts.filter((fact) => fact.campaignId === row.id)
            )
            return toCampaign(row, counts, now)
        })
        const last = page.rows[page.rows.length - 1]
        return {
            items,
            nextBeforeId: page.hasMore && last !== undefined ? last.id : null,
        } satisfies AccessReviewPage
    })

const get: AccessReviewServiceShape['get'] = (id) =>
    Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const organization = yield* activeOrganization()
        const campaign = yield* repository.findCampaign(id)
        if (!campaignBelongsToOrganization(campaign, organization)) {
            return yield* Effect.fail(
                new AccessReviewNotFoundError({ campaignId: id })
            )
        }
        const items = yield* repository.findItems(id)
        return toDetail(campaign, items, new Date())
    })

const create: AccessReviewServiceShape['create'] = (actor, input) =>
    Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const organization = yield* activeOrganization()
        if (organization === null) {
            return yield* Effect.fail(new AccessReviewNoOrganizationError({}))
        }
        const requestedReviewers = [...new Set(input.reviewerUserIds)]
        if (requestedReviewers.length === 0) {
            return yield* Effect.fail(new AccessReviewReviewerRequiredError({}))
        }
        const directory = yield* readReviewerDirectory(organization.id)
        const knownReviewers = new Set(directory.map((reviewer) => reviewer.id))
        const unknownReviewers = requestedReviewers.filter(
            (id) => !knownReviewers.has(id)
        )
        if (unknownReviewers.length > 0) {
            return yield* Effect.fail(
                new AccessReviewUnknownReviewerError({
                    reviewerIds: unknownReviewers,
                })
            )
        }
        const now = new Date()
        const recurrence = input.recurrence ?? 'none'
        const dueAt =
            input.dueAt != null
                ? new Date(input.dueAt)
                : recurrence === 'none'
                  ? null
                  : nextOccurrence(now, recurrence)
        // A role campaign names its role now, before anything is written: an unknown role
        // is refused here rather than snapshotted as an empty review later. The slug is
        // copied onto the campaign so it still reads if the role is deleted afterwards.
        let roleId: string | null = null
        let roleName: string | null = null
        if (input.scope === 'role') {
            const identity = yield* IdentityReadsPort
            const catalogue: {
                readonly data: readonly {
                    readonly id: string
                    readonly name: string
                }[]
            } = yield* identity.effect.role
                .list({ query: {} })
                .pipe(
                    Effect.mapError(() =>
                        identityFailure('read the role catalogue')
                    )
                )
            const role =
                input.roleId == null
                    ? undefined
                    : catalogue.data.find((entry) => entry.id === input.roleId)
            if (role === undefined) {
                return yield* Effect.fail(
                    new AccessReviewNotFoundError({
                        campaignId: input.roleId ?? '',
                    })
                )
            }
            roleId = role.id
            roleName = role.name
        }
        const campaign = yield* repository.insertCampaign({
            organizationId: organization.id,
            name: input.name,
            scope: input.scope,
            projectId:
                input.scope === 'project' ? (input.projectId ?? null) : null,
            roleId,
            roleName,
            status: 'draft',
            recurrence,
            dueAt,
            reviewerUserIds: requestedReviewers,
            createdBy: actor.id,
            previousCampaignId: null,
            nextDueAt: null,
        })
        yield* repository.insertEvent({
            campaignId: campaign.id,
            itemId: null,
            kind: 'campaign-created',
            actorUserId: actor.id,
            detail: {
                name: campaign.name,
                scope: campaign.scope,
                projectId: campaign.projectId,
                roleId: campaign.roleId,
                roleName: campaign.roleName,
                recurrence: campaign.recurrence,
                dueAt: campaign.dueAt?.toISOString() ?? null,
                reviewerUserIds: [...campaign.reviewerUserIds],
            },
        })
        return toDetail(campaign, [], now)
    })

const start: AccessReviewServiceShape['start'] = (actor, id) =>
    Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const organization = yield* activeOrganization()
        const campaign = yield* repository.findCampaign(id)
        if (!campaignBelongsToOrganization(campaign, organization)) {
            return yield* Effect.fail(
                new AccessReviewNotFoundError({ campaignId: id })
            )
        }
        if (campaign.status === 'active') {
            const items = yield* repository.findItems(id)
            return toDetail(campaign, items, new Date())
        }
        if (campaign.status !== 'draft') {
            return yield* Effect.fail(
                new AccessReviewStateError({
                    status: campaign.status,
                    action: 'be started',
                })
            )
        }
        // Opening a draft must leave at least one named reviewer who can act now. Checked
        // before the snapshot so a campaign nobody can decide never becomes active.
        const directory = yield* readReviewerDirectory(campaign.organizationId)
        const capableReviewerIds = new Set(
            directory
                .filter((reviewer) => reviewer.canReview)
                .map((reviewer) => reviewer.id)
        )
        if (
            !campaign.reviewerUserIds.some((reviewerId) =>
                capableReviewerIds.has(reviewerId)
            )
        ) {
            return yield* Effect.fail(
                new AccessReviewReviewerCapabilityError({
                    reason: 'No named reviewer can currently review: none of the named reviewers is an organization owner or admin. Update the reviewers before starting.',
                })
            )
        }
        const candidates = yield* snapshotGrants(campaign)
        const inserted = yield* repository.insertItems(
            id,
            candidates.map((candidate) => ({
                subjectUserId: candidate.subjectUserId,
                subjectLabel: candidate.subjectLabel,
                grantKind: candidate.grantKind,
                grantRef: candidate.grantRef,
                grantSnapshot: candidate.grantSnapshot,
                grantKey: candidate.grantKey,
            }))
        )
        const startedAt = new Date()
        const started =
            (yield* repository.updateCampaign(id, {
                status: 'active',
                startedAt,
                updatedAt: startedAt,
            })) ?? campaign
        yield* repository.insertEvent({
            campaignId: id,
            itemId: null,
            kind: 'campaign-started',
            actorUserId: actor.id,
            detail: { items: inserted, scope: campaign.scope },
        })
        const items = yield* repository.findItems(id)
        return toDetail(started, items, new Date())
    })

/**
 * Record one item decision through the single persistence path shared by the
 * session surface and the scoped reviewer-token surface.
 *
 * Existing session behavior is preserved: self-revoke is refused with
 * `AccessReviewSelfRevokeError` only for revokes. The reviewer-token mode
 * enforces four-eyes self-review: ANY decision on an item whose subject is the
 * reviewer is refused with `AccessReviewSelfReviewError`.
 */
export function recordReviewDecision(input: {
    readonly actor: AccessReviewActor
    readonly campaign: AccessReviewCampaignRow
    readonly item: AccessReviewItemRow
    readonly body: AccessReviewDecisionBody
    readonly mode: 'session' | 'reviewer-token'
    readonly assignmentId?: string
}): Effect.Effect<
    ReturnType<typeof toItem>,
    | StorageFailure
    | AccessReviewItemNotFoundError
    | AccessReviewAppliedError
    | AccessReviewSelfRevokeError
    | AccessReviewSelfReviewError
    | AccessReviewLastOwnerError
    | AccessReviewReasonRequiredError
    | AccessReviewIdentityUnavailableError,
    AccessReviewRepository | IdentityReadsPort | DatabasePort
> {
    return Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const { actor, campaign, item, body } = input
        if (item.appliedAt !== null) {
            return yield* Effect.fail(new AccessReviewAppliedError({}))
        }
        if (
            input.mode === 'reviewer-token' &&
            item.subjectUserId === actor.id
        ) {
            return yield* Effect.fail(new AccessReviewSelfReviewError({}))
        }
        if (
            campaign.scope === 'role' &&
            body.decision === 'revoke' &&
            (body.note ?? '').trim() === ''
        ) {
            return yield* Effect.fail(new AccessReviewReasonRequiredError({}))
        }
        if (
            input.mode === 'session' &&
            body.decision === 'revoke' &&
            item.subjectUserId === actor.id
        ) {
            return yield* Effect.fail(new AccessReviewSelfRevokeError({}))
        }
        const grantRef = accessReviewGrantRefSchema.parse(item.grantRef)
        if (
            body.decision === 'revoke' &&
            item.grantKind === 'organization_member' &&
            grantRef.role === 'owner'
        ) {
            const owners = yield* ownerCountOf(campaign.organizationId)
            if (owners < 2) {
                return yield* Effect.fail(new AccessReviewLastOwnerError({}))
            }
        }
        const decidedAt = new Date()
        const updated = yield* repository.setDecision({
            campaignId: campaign.id,
            itemId: item.id,
            decision: body.decision,
            decidedBy: actor.id,
            decidedAt,
            note: body.note ?? null,
        })
        if (updated === null) {
            return yield* Effect.fail(
                new AccessReviewItemNotFoundError({ itemId: item.id })
            )
        }
        yield* repository.insertEvent({
            campaignId: campaign.id,
            itemId: item.id,
            kind: 'decision-recorded',
            actorUserId: actor.id,
            detail: {
                decision: body.decision,
                previous: item.decision,
                subjectUserId: item.subjectUserId,
                grantKey: item.grantKey,
                ...(input.mode === 'reviewer-token'
                    ? {
                          via: 'reviewer-token',
                          ...(input.assignmentId === undefined
                              ? {}
                              : { assignmentId: input.assignmentId }),
                      }
                    : {}),
            },
        })
        return toItem(updated)
    })
}

const decide: AccessReviewServiceShape['decide'] = (actor, id, itemId, input) =>
    Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const organization = yield* activeOrganization()
        const campaign = yield* repository.findCampaign(id)
        if (!campaignBelongsToOrganization(campaign, organization)) {
            return yield* Effect.fail(
                new AccessReviewNotFoundError({ campaignId: id })
            )
        }
        yield* assertCampaignReviewer(campaign, actor.id)
        if (campaign.status !== 'active') {
            return yield* Effect.fail(
                new AccessReviewStateError({
                    status: campaign.status,
                    action: 'accept decisions',
                })
            )
        }
        const item = yield* repository.findItem(id, itemId)
        if (item === null) {
            return yield* Effect.fail(
                new AccessReviewItemNotFoundError({ itemId })
            )
        }
        return yield* recordReviewDecision({
            actor,
            campaign,
            item,
            body: input,
            mode: 'session',
        })
    })

const complete: AccessReviewServiceShape['complete'] = (actor, id) =>
    Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const organization = yield* activeOrganization()
        const campaign = yield* repository.findCampaign(id)
        if (!campaignBelongsToOrganization(campaign, organization)) {
            return yield* Effect.fail(
                new AccessReviewNotFoundError({ campaignId: id })
            )
        }
        yield* assertCampaignReviewer(campaign, actor.id)
        const items = yield* repository.findItems(id)
        const now = new Date()
        if (campaign.status === 'completed') {
            const existing = yield* repository.findCampaignByPrevious(id)
            return {
                outcome: 'completed',
                revoked: countsOf(items).applied,
                failed: [],
                campaign: toCampaign(campaign, countsOf(items), now),
                nextCampaignId: existing?.id ?? null,
            } satisfies AccessReviewApplyResult
        }
        if (campaign.status !== 'active') {
            return yield* Effect.fail(
                new AccessReviewStateError({
                    status: campaign.status,
                    action: 'be completed',
                })
            )
        }
        const undecided = items.filter((item) => item.decision === null).length
        if (undecided > 0) {
            return yield* Effect.fail(
                new AccessReviewUndecidedError({ undecided })
            )
        }
        return yield* applyRevokes(actor, campaign, items, now)
    })

const retry: AccessReviewServiceShape['retry'] = (actor, id) =>
    Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const organization = yield* activeOrganization()
        const campaign = yield* repository.findCampaign(id)
        if (!campaignBelongsToOrganization(campaign, organization)) {
            return yield* Effect.fail(
                new AccessReviewNotFoundError({ campaignId: id })
            )
        }
        yield* assertCampaignReviewer(campaign, actor.id)
        const items = yield* repository.findItems(id)
        const now = new Date()
        if (campaign.status === 'completed') {
            const existing = yield* repository.findCampaignByPrevious(id)
            return {
                outcome: 'completed',
                revoked: countsOf(items).applied,
                failed: [],
                campaign: toCampaign(campaign, countsOf(items), now),
                nextCampaignId: existing?.id ?? null,
            } satisfies AccessReviewApplyResult
        }
        if (campaign.status !== 'active') {
            return yield* Effect.fail(
                new AccessReviewStateError({
                    status: campaign.status,
                    action: 'retry revocations',
                })
            )
        }
        const undecided = items.filter((item) => item.decision === null).length
        if (undecided > 0) {
            return yield* Effect.fail(
                new AccessReviewUndecidedError({ undecided })
            )
        }
        // Only `revoke && appliedAt === null` items are attempted by `applyRevokes`; a kept or
        // flagged item is never touched, and an already applied revoke is not re-sent.
        return yield* applyRevokes(actor, campaign, items, now)
    })

const cancel: AccessReviewServiceShape['cancel'] = (actor, id) =>
    Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const organization = yield* activeOrganization()
        const campaign = yield* repository.findCampaign(id)
        if (!campaignBelongsToOrganization(campaign, organization)) {
            return yield* Effect.fail(
                new AccessReviewNotFoundError({ campaignId: id })
            )
        }
        yield* assertCampaignReviewer(campaign, actor.id)
        if (campaign.status === 'cancelled') {
            return toCampaign(
                campaign,
                countsOf(yield* repository.findItems(id)),
                new Date()
            )
        }
        if (campaign.status === 'completed') {
            return yield* Effect.fail(
                new AccessReviewStateError({
                    status: campaign.status,
                    action: 'be cancelled',
                })
            )
        }
        const now = new Date()
        const cancelled =
            (yield* repository.updateCampaign(id, {
                status: 'cancelled',
                updatedAt: now,
            })) ?? campaign
        yield* repository.insertEvent({
            campaignId: id,
            itemId: null,
            kind: 'cancelled',
            actorUserId: actor.id,
            detail: {},
        })
        return toCampaign(
            cancelled,
            countsOf(yield* repository.findItems(id)),
            now
        )
    })

const reminders: AccessReviewServiceShape['reminders'] = (id) =>
    Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const organization = yield* activeOrganization()
        const campaign = yield* repository.findCampaign(id)
        if (!campaignBelongsToOrganization(campaign, organization)) {
            return yield* Effect.fail(
                new AccessReviewNotFoundError({ campaignId: id })
            )
        }
        const rows = yield* repository.listReminders(id)
        return { items: rows.map(toReminder) } satisfies AccessReviewReminders
    })

/** Best-effort state touch so the scheduler sees a manually sent/refused reminder. */
function touchManualReminderState(input: {
    readonly campaignId: string
    readonly organizationId: string
    readonly now: Date
    readonly status: 'sent' | 'refused'
    readonly dependency: string | null
}): Effect.Effect<void, never, DatabasePort> {
    return Effect.gen(function* () {
        const extension = yield* Effect.serviceOption(
            AccessReviewExtensionRepository
        )
        if (Option.isNone(extension)) return
        const outcome = yield* Effect.result(
            extension.value.touchManualReminderState(input)
        )
        if (Result.isFailure(outcome)) {
            yield* Effect.logWarning(
                `Could not update reminder state for campaign ${input.campaignId}: ${String(outcome.failure)}`
            )
        }
    })
}

const remind: AccessReviewServiceShape['remind'] = (actor, id, _input) =>
    Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const organization = yield* activeOrganization()
        const campaign = yield* repository.findCampaign(id)
        if (!campaignBelongsToOrganization(campaign, organization)) {
            return yield* Effect.fail(
                new AccessReviewNotFoundError({ campaignId: id })
            )
        }
        yield* assertCampaignReviewer(campaign, actor.id)
        if (campaign.status !== 'active') {
            return yield* Effect.fail(
                new AccessReviewStateError({
                    status: campaign.status,
                    action: 'send reminders',
                })
            )
        }
        const now = new Date()
        const mailOption = yield* Effect.serviceOption(AccessReviewMailPort)
        if (Option.isNone(mailOption)) {
            // Preserve the G08 behavior when no transport port is wired: persist the
            // honest refusal and fail typed. Never claim `sent` without delivery.
            const reminder = yield* repository.insertReminder({
                campaignId: id,
                requestedBy: actor.id,
                status: 'refused',
                dependency: REMINDER_MAIL_TRANSPORT_DEPENDENCY,
                reason: REMINDER_MAIL_TRANSPORT_REASON,
            })
            yield* touchManualReminderState({
                campaignId: id,
                organizationId: campaign.organizationId,
                now,
                status: 'refused',
                dependency: REMINDER_MAIL_TRANSPORT_DEPENDENCY,
            })
            return yield* Effect.fail(
                new AccessReviewReminderUnavailableError({
                    dependency: REMINDER_MAIL_TRANSPORT_DEPENDENCY,
                    reason: REMINDER_MAIL_TRANSPORT_REASON,
                    reminderId: reminder.id,
                })
            )
        }
        const directory = yield* readReviewerDirectory(campaign.organizationId)
        const recipients = reminderRecipientsOf(
            campaign.reviewerUserIds,
            directory
        )
        const items = yield* repository.findItems(id)
        const counts = countsOf(items)
        const payload = buildAccessReviewReminderEmail({
            campaign: toCampaign(campaign, counts, now),
            counts,
        })
        const delivery =
            recipients.length === 0
                ? {
                      delivered: false as const,
                      dependency: REMINDER_NO_RECIPIENTS_DEPENDENCY,
                      reason: `${REMINDER_NO_RECIPIENTS_DEPENDENCY}: no live capable named reviewer has a valid email address. ${REMINDER_MANUAL_PATH}`,
                  }
                : yield* mailOption.value.send({
                      to: recipients,
                      subject: payload.subject,
                      text: payload.text,
                  })
        if (delivery.delivered) {
            const reminder = yield* repository.insertReminder({
                campaignId: id,
                requestedBy: actor.id,
                status: 'sent',
                dependency: null,
                reason: `Reminder delivered to ${String(recipients.length)} reviewer(s).`,
            })
            yield* touchManualReminderState({
                campaignId: id,
                organizationId: campaign.organizationId,
                now,
                status: 'sent',
                dependency: null,
            })
            return toReminder(reminder)
        }
        const reminder = yield* repository.insertReminder({
            campaignId: id,
            requestedBy: actor.id,
            status: 'refused',
            dependency: delivery.dependency,
            reason: delivery.reason,
        })
        yield* touchManualReminderState({
            campaignId: id,
            organizationId: campaign.organizationId,
            now,
            status: 'refused',
            dependency: delivery.dependency,
        })
        return yield* Effect.fail(
            new AccessReviewReminderUnavailableError({
                dependency: delivery.dependency,
                reason: delivery.reason,
                reminderId: reminder.id,
            })
        )
    })

const exportReview: AccessReviewServiceShape['export'] = (id, format) =>
    Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const organization = yield* activeOrganization()
        const campaign = yield* repository.findCampaign(id)
        if (!campaignBelongsToOrganization(campaign, organization)) {
            return yield* Effect.fail(
                new AccessReviewNotFoundError({ campaignId: id })
            )
        }
        const items = [...(yield* repository.findItems(id))].sort(
            compareReviewItems
        )
        const now = new Date()
        const body = {
            campaign: exportCampaignOf(
                toCampaign(campaign, countsOf(items), now)
            ),
            items: items.map(toItem),
        }
        const contentHash = reviewExportHash(body)
        // The file carries the hash it was produced with; the hash itself covers the evidence
        // body only, so adding the envelope field cannot change what was hashed.
        const content =
            format === 'csv'
                ? reviewExportCsv(body, contentHash)
                : prettyCanonicalJson({ ...body, contentHash })
        return {
            format,
            filename: reviewExportFilename(now, campaign.id, format),
            content,
            contentHash,
            generatedAt: now.toISOString(),
            campaignId: campaign.id,
            itemCount: items.length,
        } satisfies AccessReviewExport
    })

/**
 * The service tag.
 *
 * `toItem` stays the mapper's return type on `decide` so the controller receives the same shape the
 * detail list uses; the redundant-looking `ReturnType` keeps TypeScript from widening the item's
 * decision union when this module is declaration-emitted.
 */
export class AccessReviewService extends Context.Service<
    AccessReviewService,
    AccessReviewServiceShape
>()('bff/AccessReviewService') {
    static readonly live = class AccessReviewServiceImpl implements AccessReviewServiceShape {
        list = list
        get = get
        create = create
        reviewers = reviewers
        start = start
        decide = decide
        complete = complete
        retry = retry
        cancel = cancel
        reminders = reminders
        remind = remind
        export = exportReview
    }
}
