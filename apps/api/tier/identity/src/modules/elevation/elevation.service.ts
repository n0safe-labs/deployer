import { randomBytes, randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import { CurrentActor, HttpRequest } from '@n0safe-labs/effect-core'

import { signElevationGrant } from '@deployer/auth/authz'
import { roleHasPermission } from '@deployer/shared/core/authz/role-catalog/role-catalog'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ApprovalRepository } from '@identity/modules/approval/approval.repository'
import { ApprovalService } from '@identity/modules/approval/approval.service'
import {
    AuditService,
    type AuditServiceShape,
} from '@identity/modules/audit/audit.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import {
    ElevationAlreadyActive,
    ElevationAlreadyConsumed,
    ElevationExpired,
    ElevationForbidden,
    ElevationNotFound,
    ElevationRepositoryFailure,
    ElevationSigningUnavailable,
    ElevationStepUpRequired,
    type ElevationFailure,
} from './elevation.errors'
import {
    ElevationRepository,
    type ElevationGrantRow,
    type ElevationRow,
} from './elevation.repository'
import {
    elevationActionHash,
    elevationTokenPermissions,
    normalizeElevationInput,
    type ElevationDraft,
    type ElevationStatus,
} from './elevation.rules'

export type ElevationListInput = {
    readonly status?: ElevationStatus | undefined
    readonly limit?: number | undefined
}

export type ElevationActivationResult = {
    readonly elevation: ElevationRow
    readonly grant: ElevationGrantRow
    readonly token: string
}

export type ElevationServiceShape = {
    readonly request: (
        input: ElevationDraft
    ) => Effect.Effect<
        ElevationRow,
        ElevationFailure,
        | CurrentActor
        | ElevationRepository
        | ApprovalService
        | ApprovalRepository
        | AuditService
        | DatabasePort
        | HttpRequest
    >
    readonly list: (
        filter?: ElevationListInput
    ) => Effect.Effect<
        ElevationRow[],
        ElevationFailure,
        | CurrentActor
        | ElevationRepository
        | AuditService
        | DatabasePort
        | HttpRequest
    >
    readonly get: (
        id: string
    ) => Effect.Effect<
        ElevationRow,
        ElevationFailure,
        | CurrentActor
        | ElevationRepository
        | AuditService
        | DatabasePort
        | HttpRequest
    >
    readonly activate: (
        id: string
    ) => Effect.Effect<
        ElevationActivationResult,
        ElevationFailure,
        | CurrentActor
        | ElevationRepository
        | ApprovalService
        | ApprovalRepository
        | StepUpService
        | AuditService
        | DatabasePort
        | HttpRequest
    >
    readonly revoke: (
        id: string
    ) => Effect.Effect<
        ElevationRow,
        ElevationFailure,
        | CurrentActor
        | ElevationRepository
        | AuditService
        | DatabasePort
        | HttpRequest
    >
}

type AuditLike = Pick<AuditServiceShape, 'record'>

/** Mark stale requests expired on read and leave one audit row per transition. */
function expireStale(
    repository: ElevationRepository['Service'],
    audit: AuditLike,
    organizationId: string,
    now: Date,
    actorId?: string
): Effect.Effect<void, ElevationFailure, DatabasePort | HttpRequest> {
    return Effect.gen(function* () {
        const expired = yield* repository.expireStale(now, organizationId)
        for (const row of expired) {
            yield* audit.record({
                action: 'access-elevation-expired',
                organizationId,
                ...(actorId === undefined ? {} : { actorId }),
                targetId: row.id,
                detail: {
                    elevationId: row.id,
                    actionType: row.actionType,
                    breakGlass: row.breakGlass,
                    status: row.status,
                    expiresAt: row.expiresAt.toISOString(),
                },
            })
        }
    })
}

function signingSecret(): string | null {
    const value = process.env.AUTH_SECRET ?? process.env.BETTER_AUTH_SECRET
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

/**
 * JIT access elevation service (`I04` F2).
 *
 * The active organization comes from the request tenant context, never the
 * payload. Activation requires the requester, fresh passkey step-up and the
 * exact action-bound approval; it inserts an expiring `source='elevation'`
 * grant and signs a node executable grant token.
 */
export class ElevationService extends Context.Service<
    ElevationService,
    ElevationServiceShape
>()('identity/ElevationService') {
    static readonly live = class ElevationServiceImpl implements ElevationServiceShape {
        request(
            input: ElevationDraft
        ): ReturnType<ElevationServiceShape['request']> {
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ElevationForbidden({
                            reason: 'only a signed-in account can request an elevation',
                        })
                    )
                }
                const organizationId = currentOrganizationId()
                const normalized = normalizeElevationInput(
                    input,
                    organizationId
                )
                if (!normalized.ok) {
                    return yield* Effect.fail(normalized.error)
                }
                const value = normalized.value
                const repository = yield* ElevationRepository
                const now = new Date()
                const elevationId = randomUUID()
                const actionHash = elevationActionHash(
                    value.actionType,
                    elevationId,
                    value.resourceHash
                )
                const created = yield* repository.create({
                    id: elevationId,
                    organizationId,
                    requesterId: actor.id,
                    actionType: value.actionType,
                    permissions: value.permissions,
                    roleId: value.roleId,
                    scopeType: value.scopeType,
                    scopeId: value.scopeId,
                    reason: value.reason,
                    breakGlass: value.breakGlass,
                    actionHash,
                    resourceHash: value.resourceHash,
                    ttlSec: value.ttlSec,
                    expiresAt: new Date(now.getTime() + value.ttlSec * 1_000),
                })

                const approvals = yield* ApprovalService
                const approval = yield* approvals.requestAction({
                    actionType: value.actionType,
                    actionId: elevationId,
                    resourceHash: value.resourceHash,
                    scope: {
                        organizationId,
                        scopeType: value.scopeType,
                        scopeId: value.scopeId,
                    },
                    reason: value.reason,
                    ttlSec: value.ttlSec,
                })

                const attached = yield* repository.attachApproval(
                    elevationId,
                    organizationId,
                    approval.id,
                    now
                )
                if (attached === null) {
                    return yield* Effect.fail(
                        new ElevationRepositoryFailure({
                            cause: new Error(
                                'elevation disappeared while attaching approval'
                            ),
                        })
                    )
                }

                const audit = yield* AuditService
                yield* audit.record({
                    action: 'access-elevation-requested',
                    organizationId,
                    actorId: actor.id,
                    targetId: elevationId,
                    detail: {
                        elevationId,
                        actionType: value.actionType,
                        breakGlass: value.breakGlass,
                        permissions: [...value.permissions],
                        roleId: value.roleId,
                        scopeType: value.scopeType,
                        scopeId: value.scopeId,
                        ttlSec: value.ttlSec,
                        resourceHash: value.resourceHash,
                        actionHash,
                        approvalRequestId: approval.id,
                    },
                })
                return attached
            })
        }

        list(
            filter?: ElevationListInput
        ): ReturnType<ElevationServiceShape['list']> {
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ElevationForbidden({
                            reason: 'only a signed-in account can list elevations',
                        })
                    )
                }
                const organizationId = currentOrganizationId()
                const repository = yield* ElevationRepository
                const audit = yield* AuditService
                const now = new Date()
                yield* expireStale(
                    repository,
                    audit,
                    organizationId,
                    now,
                    actor.id
                )
                const canReview = roleHasPermission(
                    actor.role,
                    'approval:approve'
                )
                const rows = yield* repository.list({
                    organizationId,
                    ...(canReview ? {} : { requesterId: actor.id }),
                    status: filter?.status,
                    limit: filter?.limit,
                })
                return rows
                    .filter(
                        (row) =>
                            row.organizationId === organizationId &&
                            (canReview || row.requesterId === actor.id)
                    )
                    .map((row) =>
                        (row.status === 'pending' || row.status === 'active') &&
                        row.expiresAt.getTime() <= now.getTime()
                            ? { ...row, status: 'expired' as const }
                            : row
                    )
            })
        }

        get(id: string): ReturnType<ElevationServiceShape['get']> {
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ElevationForbidden({
                            reason: 'only a signed-in account can read an elevation',
                        })
                    )
                }
                const organizationId = currentOrganizationId()
                const repository = yield* ElevationRepository
                const audit = yield* AuditService
                const now = new Date()
                yield* expireStale(
                    repository,
                    audit,
                    organizationId,
                    now,
                    actor.id
                )
                const row = yield* repository.findById(id, organizationId)
                if (row === null || row.organizationId !== organizationId) {
                    return yield* Effect.fail(new ElevationNotFound({ id }))
                }
                const canReview = roleHasPermission(
                    actor.role,
                    'approval:approve'
                )
                if (row.requesterId !== actor.id && !canReview) {
                    return yield* Effect.fail(
                        new ElevationForbidden({
                            reason: 'only the requester or an approver may read this elevation',
                        })
                    )
                }
                return (row.status === 'pending' || row.status === 'active') &&
                    row.expiresAt.getTime() <= now.getTime()
                    ? { ...row, status: 'expired' as const }
                    : row
            })
        }

        activate(id: string): ReturnType<ElevationServiceShape['activate']> {
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ElevationForbidden({
                            reason: 'only a signed-in account can activate an elevation',
                        })
                    )
                }
                const organizationId = currentOrganizationId()
                const repository = yield* ElevationRepository
                const audit = yield* AuditService
                const now = new Date()
                yield* expireStale(
                    repository,
                    audit,
                    organizationId,
                    now,
                    actor.id
                )
                const row = yield* repository.findById(id, organizationId)
                if (row === null || row.organizationId !== organizationId) {
                    return yield* Effect.fail(new ElevationNotFound({ id }))
                }
                if (row.requesterId !== actor.id) {
                    return yield* Effect.fail(
                        new ElevationForbidden({
                            reason: 'only the requester can activate this elevation',
                        })
                    )
                }
                if (
                    row.status === 'expired' ||
                    ((row.status === 'pending' || row.status === 'active') &&
                        row.expiresAt.getTime() <= now.getTime())
                ) {
                    return yield* Effect.fail(new ElevationExpired({ id }))
                }
                if (row.status === 'active') {
                    return yield* Effect.fail(
                        new ElevationAlreadyActive({ id })
                    )
                }
                if (row.status !== 'pending') {
                    return yield* Effect.fail(
                        new ElevationAlreadyConsumed({
                            id,
                            status: row.status,
                        })
                    )
                }

                const stepUp = yield* StepUpService
                yield* stepUp.assertCritical().pipe(
                    Effect.mapError((error) => {
                        const reason =
                            error instanceof Error &&
                            typeof error.message === 'string' &&
                            error.message.trim() !== ''
                                ? error.message
                                : undefined
                        return new ElevationStepUpRequired({
                            ...(reason === undefined ? {} : { reason }),
                        })
                    })
                )
                const proof = yield* stepUp.latestProof()

                const approvals = yield* ApprovalService
                yield* approvals.requireAction({
                    actionType: row.actionType,
                    actionId: row.id,
                    resourceHash: row.resourceHash,
                })

                const secret = signingSecret()
                if (secret === null) {
                    return yield* Effect.fail(
                        new ElevationSigningUnavailable({})
                    )
                }

                const activated = yield* repository.activate({
                    elevation: row,
                    actorId: actor.id,
                    stepUpProofId: proof?.id ?? null,
                    now,
                })
                const tokenPermissions = elevationTokenPermissions({
                    permissions: activated.elevation.permissions,
                    roleId: activated.elevation.roleId,
                    breakGlass: activated.elevation.breakGlass,
                })
                const tokenExpiresAt =
                    activated.grant.expiresAt ?? activated.elevation.expiresAt
                const token = signElevationGrant(
                    {
                        elevationId: activated.elevation.id,
                        grantId: activated.grant.id,
                        actorId: actor.id,
                        organizationId,
                        permissions: tokenPermissions,
                        nodeId: null,
                        issuedAt: now.getTime(),
                        expiresAt: tokenExpiresAt.getTime(),
                        nonce: randomBytes(16).toString('base64url'),
                    },
                    secret
                )

                yield* audit.record({
                    action: 'access-elevation-activated',
                    organizationId,
                    actorId: actor.id,
                    targetId: row.id,
                    detail: {
                        elevationId: activated.elevation.id,
                        grantId: activated.grant.id,
                        actionType: activated.elevation.actionType,
                        breakGlass: activated.elevation.breakGlass,
                        permissions: [...tokenPermissions],
                        roleId: activated.elevation.roleId,
                        scopeType: activated.elevation.scopeType,
                        scopeId: activated.elevation.scopeId,
                        stepUpProofId: proof?.id ?? null,
                        expiresAt: tokenExpiresAt.toISOString(),
                    },
                })
                return {
                    elevation: activated.elevation,
                    grant: activated.grant,
                    token,
                }
            })
        }

        revoke(id: string): ReturnType<ElevationServiceShape['revoke']> {
            return Effect.gen(function* () {
                const actor = yield* CurrentActor
                if (actor.kind !== 'user') {
                    return yield* Effect.fail(
                        new ElevationForbidden({
                            reason: 'only a signed-in account can revoke an elevation',
                        })
                    )
                }
                const organizationId = currentOrganizationId()
                const repository = yield* ElevationRepository
                const audit = yield* AuditService
                const now = new Date()
                yield* expireStale(
                    repository,
                    audit,
                    organizationId,
                    now,
                    actor.id
                )
                const row = yield* repository.findById(id, organizationId)
                if (row === null || row.organizationId !== organizationId) {
                    return yield* Effect.fail(new ElevationNotFound({ id }))
                }
                const canReview = roleHasPermission(
                    actor.role,
                    'approval:approve'
                )
                if (row.requesterId !== actor.id && !canReview) {
                    return yield* Effect.fail(
                        new ElevationForbidden({
                            reason: 'only the requester or an approver may revoke this elevation',
                        })
                    )
                }
                if (
                    row.status === 'expired' ||
                    ((row.status === 'pending' || row.status === 'active') &&
                        row.expiresAt.getTime() <= now.getTime())
                ) {
                    return yield* Effect.fail(new ElevationExpired({ id }))
                }
                if (row.status !== 'pending' && row.status !== 'active') {
                    return yield* Effect.fail(
                        new ElevationAlreadyConsumed({
                            id,
                            status: row.status,
                        })
                    )
                }

                const revoked = yield* repository.revoke(
                    id,
                    organizationId,
                    actor.id,
                    now
                )
                if (revoked === null) {
                    return yield* Effect.fail(
                        new ElevationAlreadyConsumed({
                            id,
                            status: row.status,
                        })
                    )
                }
                yield* audit.record({
                    action: 'access-elevation-revoked',
                    organizationId,
                    actorId: actor.id,
                    targetId: id,
                    detail: {
                        elevationId: id,
                        grantId: revoked.grantId,
                        actionType: revoked.actionType,
                        breakGlass: revoked.breakGlass,
                        status: revoked.status,
                    },
                })
                return revoked
            })
        }
    }
}
