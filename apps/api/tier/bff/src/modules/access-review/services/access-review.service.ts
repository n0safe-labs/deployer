import { Context, Effect, Result } from 'effect'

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
} from '@deployer/bff-contracts'
import type {
    IdentityAccessReviewCampaignRow as AccessReviewCampaignRow,
    IdentityAccessReviewItemRow as AccessReviewItemRow,
} from '@deployer/identity-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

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
    AccessReviewSelfRevokeError,
    AccessReviewStateError,
    AccessReviewUndecidedError,
} from '../access-review.errors'
import { countsOf, toCampaign, toDetail, toItem } from '../access-review.mapper'
import {
    AccessReviewRepository,
    type NewAccessReviewItem,
} from '../repositories/access-review.repository'

import {
    compareReviewItems,
    exportCampaignOf,
    grantKeyOf,
    nextOccurrence,
    prettyCanonicalJson,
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
function campaignBelongsToOrganization(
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

interface OrganizationMemberRow {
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
    readonly roleName: string
    readonly roleLabel: string
    readonly scope: 'global' | 'project' | 'group' | 'environment' | 'node'
    readonly scopeId: string | null
    readonly effect: 'allow' | 'deny'
    readonly createdAt: DateLike
}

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
        AccessReviewRepository | IdentityReadsPort | ServiceClients | PlatformSecret
    >

    readonly get: (
        id: string
    ) => Effect.Effect<
        AccessReviewDetail,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewIdentityUnavailableError,
        AccessReviewRepository | IdentityReadsPort | ServiceClients | PlatformSecret
    >

    readonly create: (
        actor: AccessReviewActor,
        input: AccessReviewCreateBody
    ) => Effect.Effect<
        AccessReviewDetail,
        | StorageFailure
        | AccessReviewIdentityUnavailableError
        | AccessReviewNoOrganizationError,
        AccessReviewRepository | IdentityReadsPort | ServiceClients | PlatformSecret
    >

    readonly start: (
        actor: AccessReviewActor,
        id: string
    ) => Effect.Effect<
        AccessReviewDetail,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewStateError
        | AccessReviewIdentityUnavailableError,
        AccessReviewRepository | IdentityReadsPort | ServiceClients | PlatformSecret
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
        | AccessReviewLastOwnerError
        | AccessReviewIdentityUnavailableError,
        AccessReviewRepository | IdentityReadsPort | ServiceClients | PlatformSecret
    >

    readonly complete: (
        actor: AccessReviewActor,
        id: string
    ) => Effect.Effect<
        AccessReviewApplyResult,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewStateError
        | AccessReviewUndecidedError
        | AccessReviewIdentityUnavailableError,
        | AccessReviewRepository
        | IdentityReadsPort
        | PlatformAuditService
        | PlatformAuditRepository
        | ServiceClients | PlatformSecret
    >

    readonly retry: (
        actor: AccessReviewActor,
        id: string
    ) => Effect.Effect<
        AccessReviewApplyResult,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewStateError
        | AccessReviewUndecidedError
        | AccessReviewIdentityUnavailableError,
        | AccessReviewRepository
        | IdentityReadsPort
        | PlatformAuditService
        | PlatformAuditRepository
        | ServiceClients | PlatformSecret
    >

    readonly cancel: (
        actor: AccessReviewActor,
        id: string
    ) => Effect.Effect<
        AccessReviewCampaign,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewStateError
        | AccessReviewIdentityUnavailableError,
        AccessReviewRepository | IdentityReadsPort | ServiceClients | PlatformSecret
    >

    readonly export: (
        id: string,
        format: 'json' | 'csv'
    ) => Effect.Effect<
        AccessReviewExport,
        | StorageFailure
        | AccessReviewNotFoundError
        | AccessReviewIdentityUnavailableError,
        AccessReviewRepository | IdentityReadsPort | ServiceClients | PlatformSecret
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
function activeOrganization(): Effect.Effect<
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
 * Read the real grants and freeze them.
 *
 * Organization scope is every membership plus every role grant held at platform scope. Project
 * scope is only the role grants whose scope id is that project: project collaborators and group
 * grants are a separate legacy model and are not silently presented as reviewed when this
 * snapshot cannot revoke them (reported as a gap, not a fake item).
 */
function snapshotGrants(
    campaign: AccessReviewCampaignRow
): Effect.Effect<
    readonly GrantCandidate[],
    AccessReviewIdentityUnavailableError,
    IdentityReadsPort
> {
    return Effect.gen(function* () {
        const identity = yield* IdentityReadsPort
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
            .assignments({ query: {} })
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

        // The unique key is the deduplication authority; this also makes the insertion order
        // deterministic for a later reader (the export sorts again).
        const byKey = new Map(candidates.map((item) => [item.grantKey, item]))
        return [...byKey.values()].sort(compareReviewItems)
    })
}

/** Revoke one grant through the identity service. Identity is the only writer. */
function revokeGrant(
    item: AccessReviewItemRow,
    grantRef: AccessReviewGrantRef
): Effect.Effect<void, unknown, IdentityReadsPort> {
    return Effect.gen(function* () {
        const identity = yield* IdentityReadsPort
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
function ownerCountOf(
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
    | ServiceClients | PlatformSecret
> {
    return Effect.gen(function* () {
        const repository = yield* AccessReviewRepository
        const audit = yield* PlatformAuditService

        const pending = items.filter(
            (item) => item.decision === 'revoke' && item.appliedAt === null
        )

        for (const item of pending) {
            const grantRef = accessReviewGrantRefSchema.parse(item.grantRef)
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
        const now = new Date()
        const recurrence = input.recurrence ?? 'none'
        const dueAt =
            input.dueAt != null
                ? new Date(input.dueAt)
                : recurrence === 'none'
                  ? null
                  : nextOccurrence(now, recurrence)
        const campaign = yield* repository.insertCampaign({
            organizationId: organization.id,
            name: input.name,
            scope: input.scope,
            projectId:
                input.scope === 'project' ? (input.projectId ?? null) : null,
            status: 'draft',
            recurrence,
            dueAt,
            reviewerUserIds: input.reviewerUserIds ?? [],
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
                recurrence: campaign.recurrence,
                dueAt: campaign.dueAt?.toISOString() ?? null,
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
        if (item.appliedAt !== null) {
            return yield* Effect.fail(new AccessReviewAppliedError({}))
        }
        if (input.decision === 'revoke' && item.subjectUserId === actor.id) {
            return yield* Effect.fail(new AccessReviewSelfRevokeError({}))
        }
        const grantRef = accessReviewGrantRefSchema.parse(item.grantRef)
        if (
            input.decision === 'revoke' &&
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
            campaignId: id,
            itemId,
            decision: input.decision,
            decidedBy: actor.id,
            decidedAt,
            note: input.note ?? null,
        })
        if (updated === null) {
            return yield* Effect.fail(
                new AccessReviewItemNotFoundError({ itemId })
            )
        }
        yield* repository.insertEvent({
            campaignId: id,
            itemId,
            kind: 'decision-recorded',
            actorUserId: actor.id,
            detail: {
                decision: input.decision,
                previous: item.decision,
                subjectUserId: item.subjectUserId,
                grantKey: item.grantKey,
            },
        })
        return toItem(updated)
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
        start = start
        decide = decide
        complete = complete
        retry = retry
        cancel = cancel
        export = exportReview
    }
}
