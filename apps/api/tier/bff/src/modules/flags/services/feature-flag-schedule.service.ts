import { Context, Effect } from 'effect'

import type {
    FeatureFlagApprovalDelegation,
    FeatureFlagDelegationCreate,
    FeatureFlagDelegationList,
    FeatureFlagSchedule,
    FeatureFlagScheduleApprove,
    FeatureFlagScheduleCancel,
    FeatureFlagScheduleCreate,
    FeatureFlagScheduleList,
    FeatureFlagScheduleReject,
} from '@deployer/bff-contracts/modules/flags'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    hasDirectApprovalAuthority,
    isApproverRole,
    isDelegationActiveAt,
    mergeScheduledPatch,
    toFeatureFlagDelegation,
    toFeatureFlagSchedule,
    type FeatureFlagApprovalDelegationRecord,
    type FeatureFlagScheduleRecord,
} from '../feature-flag.model'
import {
    FeatureFlagDelegationNotFoundError,
    FeatureFlagForbiddenError,
    FeatureFlagInvalidError,
    FeatureFlagNotFoundError,
    FeatureFlagScheduleNotFoundError,
    FeatureFlagStaleError,
} from '../flags.errors'
import { featureFlagScheduleConflictConflictError } from '../flags.orpc-errors'
import { FeatureFlagScheduleRepository } from '../repositories/feature-flag-schedule.repository'
import { FeatureFlagRepository } from '../repositories/feature-flag.repository'

export type FeatureFlagScheduleServiceOptions = {
    /** Injected so a spec controls "now", due windows and delegation expiry. */
    readonly now?: () => Date
}

export type FeatureFlagScheduleServiceShape = {
    readonly schedule: (
        userId: string,
        flagId: string,
        input: FeatureFlagScheduleCreate
    ) => Effect.Effect<
        FeatureFlagSchedule,
        unknown,
        | FeatureFlagRepository
        | FeatureFlagScheduleRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly schedules: (
        flagId: string
    ) => Effect.Effect<
        FeatureFlagScheduleList,
        unknown,
        FeatureFlagScheduleRepository | DatabasePort
    >
    readonly approve: (
        userId: string,
        scheduleId: string,
        input: FeatureFlagScheduleApprove
    ) => Effect.Effect<
        FeatureFlagSchedule,
        unknown,
        | FeatureFlagScheduleRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly reject: (
        userId: string,
        scheduleId: string,
        input: FeatureFlagScheduleReject
    ) => Effect.Effect<
        FeatureFlagSchedule,
        unknown,
        | FeatureFlagScheduleRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly cancel: (
        userId: string,
        scheduleId: string,
        input: FeatureFlagScheduleCancel
    ) => Effect.Effect<
        FeatureFlagSchedule,
        unknown,
        | FeatureFlagScheduleRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly listDue: (
        userId: string,
        flagId?: string
    ) => Effect.Effect<
        FeatureFlagScheduleList,
        unknown,
        FeatureFlagScheduleRepository | DatabasePort
    >
    readonly listDelegations: (
        userId: string
    ) => Effect.Effect<
        FeatureFlagDelegationList,
        unknown,
        FeatureFlagScheduleRepository | DatabasePort
    >
    readonly createDelegation: (
        userId: string,
        input: FeatureFlagDelegationCreate
    ) => Effect.Effect<
        FeatureFlagApprovalDelegation,
        unknown,
        | FeatureFlagScheduleRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly revokeDelegation: (
        userId: string,
        delegationId: string
    ) => Effect.Effect<
        FeatureFlagApprovalDelegation,
        unknown,
        | FeatureFlagScheduleRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
}

const invalid = (reason: string) => new FeatureFlagInvalidError({ reason })

class FeatureFlagScheduleServiceImpl implements FeatureFlagScheduleServiceShape {
    constructor(
        private readonly options: FeatureFlagScheduleServiceOptions = {}
    ) {}

    private now(): Date {
        return this.options.now?.() ?? new Date()
    }

    private audit(input: {
        readonly actorId: string
        readonly action: string
        readonly resourceType: string
        readonly resourceId: string
        readonly summary: string
        readonly method: string
        readonly path: string
        readonly changedKeys?: readonly string[]
    }): Effect.Effect<
        void,
        never,
        PlatformAuditService | PlatformAuditRepository | DatabasePort
    > {
        return Effect.gen(function* () {
            const audit = yield* PlatformAuditService
            yield* audit.recordQuietly({
                actorUserId: input.actorId,
                actorLabel: `user:${input.actorId}`,
                action: input.action,
                resourceType: input.resourceType,
                resourceId: input.resourceId,
                summary: input.summary,
                metadata: requestAuditMetadata(
                    input.method,
                    input.path,
                    200,
                    input.changedKeys
                ),
            })
        })
    }

    schedule(
        userId: string,
        flagId: string,
        input: FeatureFlagScheduleCreate
    ): ReturnType<FeatureFlagScheduleServiceShape['schedule']> {
        return Effect.gen({ self: this }, function* () {
            const flags = yield* FeatureFlagRepository
            const schedules = yield* FeatureFlagScheduleRepository
            const at = this.now()
            const flag = yield* flags.findById(flagId)
            if (flag === null) {
                return yield* new FeatureFlagNotFoundError({ flagId })
            }
            const scheduledMs = Date.parse(input.scheduledFor)
            if (!Number.isFinite(scheduledMs)) {
                return yield* invalid('Choose a valid scheduled time.')
            }
            if (scheduledMs <= at.getTime()) {
                return yield* invalid(
                    'The scheduled time must be in the future.'
                )
            }
            if (flag.rowVersion !== input.rowVersion) {
                return yield* new FeatureFlagStaleError({
                    expectedRowVersion: input.rowVersion,
                })
            }
            const merged = mergeScheduledPatch(flag, input.patch)
            if (!merged.ok) return yield* invalid(merged.reason)

            const record = yield* schedules.insertSchedule({
                flagId: flag.id,
                flagScopeKind: flag.scopeKind,
                scopeRef: flag.scopeRef,
                patch: input.patch,
                baseRowVersion: input.rowVersion,
                scheduledFor: new Date(scheduledMs).toISOString(),
                requestedBy: userId,
                note: input.note ?? '',
                status: 'pending_approval',
            })
            yield* this.audit({
                actorId: userId,
                action: 'flag.schedule.created',
                resourceType: 'feature_flag_schedule',
                resourceId: record.id,
                summary: `Scheduled change for flag ${record.flagId} at ${record.scheduledFor}`,
                method: 'POST',
                path: `/flags/${flagId}/schedules`,
                changedKeys: ['scheduledFor', 'patch', 'rowVersion'],
            })
            return toFeatureFlagSchedule(record)
        })
    }

    schedules(
        flagId: string
    ): ReturnType<FeatureFlagScheduleServiceShape['schedules']> {
        return Effect.gen({ self: this }, function* () {
            const schedules = yield* FeatureFlagScheduleRepository
            const rows = yield* schedules.listSchedules(flagId)
            return {
                items: rows.map(toFeatureFlagSchedule),
                generatedAt: this.now().toISOString(),
            }
        })
    }

    approve(
        userId: string,
        scheduleId: string,
        input: FeatureFlagScheduleApprove
    ): ReturnType<FeatureFlagScheduleServiceShape['approve']> {
        return Effect.gen({ self: this }, function* () {
            const schedules = yield* FeatureFlagScheduleRepository
            const current = yield* schedules.findScheduleById(scheduleId)
            if (current === null) {
                return yield* new FeatureFlagScheduleNotFoundError({
                    scheduleId,
                })
            }
            if (
                current.status === 'approved' &&
                current.approvedBy === userId
            ) {
                const record = yield* schedules.findScheduleById(scheduleId)
                return toFeatureFlagSchedule(record ?? current)
            }
            if (current.status !== 'pending_approval') {
                return yield* Effect.fail(
                    featureFlagScheduleConflictConflictError(
                        'Only a pending scheduled change can be approved.'
                    )
                )
            }
            if (current.requestedBy === userId) {
                return yield* invalid(
                    'You cannot approve your own scheduled change.'
                )
            }
            const at = this.now()
            const authority = yield* schedules.resolveApprovalAuthority({
                organizationId: currentOrganizationId(),
                actorId: userId,
                flagId: current.flagId,
                at,
            })
            if (!authority.allowed) {
                return yield* new FeatureFlagForbiddenError({
                    reason: 'Only a platform administrator or an active approval delegate can approve this scheduled change.',
                })
            }
            const outcome = yield* schedules.decideSchedule(scheduleId, {
                approverId: userId,
                decision: 'approved',
                reason: input.note ?? '',
                delegationId: authority.delegationId,
                decidedAt: at.toISOString(),
            })
            if (outcome.kind === 'not_found') {
                return yield* new FeatureFlagScheduleNotFoundError({
                    scheduleId,
                })
            }
            if (outcome.kind === 'conflict') {
                return yield* Effect.fail(
                    featureFlagScheduleConflictConflictError(
                        'This scheduled change is no longer pending approval.'
                    )
                )
            }
            if (outcome.kind === 'updated') {
                yield* this.audit({
                    actorId: userId,
                    action: 'flag.schedule.approved',
                    resourceType: 'feature_flag_schedule',
                    resourceId: scheduleId,
                    summary: `Approved scheduled change ${scheduleId}`,
                    method: 'POST',
                    path: `/flags/schedules/${scheduleId}/approve`,
                    changedKeys: ['status'],
                })
            }
            return toFeatureFlagSchedule(outcome.schedule)
        })
    }

    reject(
        userId: string,
        scheduleId: string,
        input: FeatureFlagScheduleReject
    ): ReturnType<FeatureFlagScheduleServiceShape['reject']> {
        return Effect.gen({ self: this }, function* () {
            const schedules = yield* FeatureFlagScheduleRepository
            const reason = input.reason.trim()
            if (reason === '') {
                return yield* invalid(
                    'Give a reason for rejecting this change.'
                )
            }
            const current = yield* schedules.findScheduleById(scheduleId)
            if (current === null) {
                return yield* new FeatureFlagScheduleNotFoundError({
                    scheduleId,
                })
            }
            if (current.status !== 'pending_approval') {
                return yield* Effect.fail(
                    featureFlagScheduleConflictConflictError(
                        'Only a pending scheduled change can be rejected.'
                    )
                )
            }
            const at = this.now()
            const authority = yield* schedules.resolveApprovalAuthority({
                organizationId: currentOrganizationId(),
                actorId: userId,
                flagId: current.flagId,
                at,
            })
            if (!authority.allowed) {
                return yield* new FeatureFlagForbiddenError({
                    reason: 'Only a platform administrator or an active approval delegate can reject this scheduled change.',
                })
            }
            const outcome = yield* schedules.decideSchedule(scheduleId, {
                approverId: userId,
                decision: 'rejected',
                reason,
                delegationId: authority.delegationId,
                decidedAt: at.toISOString(),
            })
            if (outcome.kind === 'not_found') {
                return yield* new FeatureFlagScheduleNotFoundError({
                    scheduleId,
                })
            }
            if (outcome.kind === 'conflict') {
                return yield* Effect.fail(
                    featureFlagScheduleConflictConflictError(
                        'This scheduled change is no longer pending approval.'
                    )
                )
            }
            yield* this.audit({
                actorId: userId,
                action: 'flag.schedule.rejected',
                resourceType: 'feature_flag_schedule',
                resourceId: scheduleId,
                summary: `Rejected scheduled change ${scheduleId}`,
                method: 'POST',
                path: `/flags/schedules/${scheduleId}/reject`,
                changedKeys: ['status'],
            })
            return toFeatureFlagSchedule(outcome.schedule)
        })
    }

    cancel(
        userId: string,
        scheduleId: string,
        input: FeatureFlagScheduleCancel
    ): ReturnType<FeatureFlagScheduleServiceShape['cancel']> {
        return Effect.gen({ self: this }, function* () {
            const schedules = yield* FeatureFlagScheduleRepository
            const current = yield* schedules.findScheduleById(scheduleId)
            if (current === null) {
                return yield* new FeatureFlagScheduleNotFoundError({
                    scheduleId,
                })
            }
            if (
                current.status !== 'pending_approval' &&
                current.status !== 'approved'
            ) {
                return yield* Effect.fail(
                    featureFlagScheduleConflictConflictError(
                        'Only a pending or approved scheduled change can be cancelled.'
                    )
                )
            }
            const at = this.now()
            const outcome = yield* schedules.cancelSchedule(
                scheduleId,
                userId,
                input.note ?? '',
                at
            )
            if (outcome.kind === 'not_found') {
                return yield* new FeatureFlagScheduleNotFoundError({
                    scheduleId,
                })
            }
            if (outcome.kind === 'conflict') {
                return yield* Effect.fail(
                    featureFlagScheduleConflictConflictError(
                        'This scheduled change can no longer be cancelled.'
                    )
                )
            }
            yield* this.audit({
                actorId: userId,
                action: 'flag.schedule.cancelled',
                resourceType: 'feature_flag_schedule',
                resourceId: scheduleId,
                summary: `Cancelled scheduled change ${scheduleId}`,
                method: 'POST',
                path: `/flags/schedules/${scheduleId}/cancel`,
                changedKeys: ['status'],
            })
            return toFeatureFlagSchedule(outcome.schedule)
        })
    }

    listDue(
        userId: string,
        flagId?: string
    ): ReturnType<FeatureFlagScheduleServiceShape['listDue']> {
        return Effect.gen({ self: this }, function* () {
            const schedules = yield* FeatureFlagScheduleRepository
            const at = this.now()
            const rows = yield* schedules.listDueSchedules({
                ...(flagId === undefined ? {} : { flagId }),
                at,
            })
            const actor = yield* schedules.findUser(userId)
            if (actor !== null && hasDirectApprovalAuthority(actor)) {
                return {
                    items: rows.map(toFeatureFlagSchedule),
                    generatedAt: at.toISOString(),
                }
            }
            const visible: FeatureFlagScheduleRecord[] = []
            const delegationRows = yield* schedules.listDelegations()
            for (const row of rows) {
                const matches = delegationRows.some(
                    (delegation) =>
                        delegation.delegateId === userId &&
                        isDelegationActiveAt(delegation, row.flagId, at)
                )
                if (!matches) continue
                const authority = yield* schedules.resolveApprovalAuthority({
                    organizationId: row.organizationId,
                    actorId: userId,
                    flagId: row.flagId,
                    at,
                })
                if (authority.allowed) visible.push(row)
            }
            return {
                items: visible.map(toFeatureFlagSchedule),
                generatedAt: at.toISOString(),
            }
        })
    }

    listDelegations(
        userId: string
    ): ReturnType<FeatureFlagScheduleServiceShape['listDelegations']> {
        return Effect.gen({ self: this }, function* () {
            const schedules = yield* FeatureFlagScheduleRepository
            const at = this.now()
            const actor = yield* schedules.findUser(userId)
            const rows = yield* schedules.listDelegations()
            const direct = actor !== null && hasDirectApprovalAuthority(actor)
            const visible: readonly FeatureFlagApprovalDelegationRecord[] =
                direct
                    ? rows
                    : rows.filter(
                          (row) =>
                              row.delegatorId === userId ||
                              row.delegateId === userId
                      )
            return {
                items: visible.map(toFeatureFlagDelegation),
                generatedAt: at.toISOString(),
            }
        })
    }

    createDelegation(
        userId: string,
        input: FeatureFlagDelegationCreate
    ): ReturnType<FeatureFlagScheduleServiceShape['createDelegation']> {
        return Effect.gen({ self: this }, function* () {
            const schedules = yield* FeatureFlagScheduleRepository
            const at = this.now()
            const organizationId = currentOrganizationId()

            if (input.delegatorId === input.delegateId) {
                return yield* invalid(
                    'Choose a different delegate; you cannot delegate approval to yourself.'
                )
            }
            if (
                (input.scopeKind === 'organization' && input.flagId !== null) ||
                (input.scopeKind === 'flag' && input.flagId === null)
            ) {
                return yield* invalid(
                    'The delegation scope and flag do not agree.'
                )
            }
            const startsAt =
                input.startsAt === undefined
                    ? at
                    : new Date(Date.parse(input.startsAt))
            const expiresAt = new Date(Date.parse(input.expiresAt))
            if (
                !Number.isFinite(startsAt.getTime()) ||
                !Number.isFinite(expiresAt.getTime())
            ) {
                return yield* invalid('Choose valid start and expiry times.')
            }
            if (expiresAt.getTime() <= startsAt.getTime()) {
                return yield* invalid('The expiry must be after the start.')
            }
            if (expiresAt.getTime() <= at.getTime()) {
                return yield* invalid(
                    'The delegation expiry must be in the future.'
                )
            }
            if (input.scopeKind === 'flag' && input.flagId !== null) {
                const exists = yield* schedules.flagExistsInOrganization(
                    organizationId,
                    input.flagId
                )
                if (!exists) {
                    return yield* invalid(
                        'The flag does not exist in this organization.'
                    )
                }
            }
            const actor = yield* schedules.findUser(userId)
            if (
                actor === null ||
                !hasDirectApprovalAuthority(actor) ||
                !isApproverRole(actor.role)
            ) {
                return yield* new FeatureFlagForbiddenError({
                    reason: 'Only a platform administrator can create an approval delegation.',
                })
            }
            const delegator = yield* schedules.findUser(input.delegatorId)
            if (
                delegator === null ||
                !hasDirectApprovalAuthority(delegator) ||
                !isApproverRole(delegator.role)
            ) {
                return yield* invalid(
                    'The delegator must be an unbanned platform administrator.'
                )
            }
            const delegate = yield* schedules.findUser(input.delegateId)
            if (delegate === null) {
                return yield* invalid('The delegate is not a known user.')
            }
            const member = yield* schedules.isOrganizationMember(
                organizationId,
                input.delegateId
            )
            if (!member) {
                return yield* invalid(
                    'The delegate must belong to this organization.'
                )
            }
            const record = yield* schedules.insertDelegation({
                delegatorId: input.delegatorId,
                delegateId: input.delegateId,
                scopeKind: input.scopeKind,
                flagId: input.flagId,
                startsAt: startsAt.toISOString(),
                expiresAt: expiresAt.toISOString(),
                note: input.note ?? '',
                createdBy: userId,
            })
            yield* this.audit({
                actorId: userId,
                action: 'flag.delegation.created',
                resourceType: 'feature_flag_approval_delegation',
                resourceId: record.id,
                summary: `Created ${record.scopeKind} approval delegation to ${record.delegateId}`,
                method: 'POST',
                path: '/flags/delegations',
                changedKeys: ['delegateId', 'scopeKind', 'expiresAt'],
            })
            return toFeatureFlagDelegation(record)
        })
    }

    revokeDelegation(
        userId: string,
        delegationId: string
    ): ReturnType<FeatureFlagScheduleServiceShape['revokeDelegation']> {
        return Effect.gen({ self: this }, function* () {
            const schedules = yield* FeatureFlagScheduleRepository
            const current = yield* schedules.findDelegationById(delegationId)
            if (current === null) {
                return yield* new FeatureFlagDelegationNotFoundError({
                    delegationId,
                })
            }
            const actor = yield* schedules.findUser(userId)
            const direct = actor !== null && hasDirectApprovalAuthority(actor)
            if (!direct && current.delegatorId !== userId) {
                return yield* new FeatureFlagForbiddenError({
                    reason: 'Only a platform administrator or the delegator can revoke this delegation.',
                })
            }
            if (current.revokedAt !== null) {
                return toFeatureFlagDelegation(current)
            }
            const at = this.now()
            const updated = yield* schedules.revokeDelegation(
                delegationId,
                userId,
                at
            )
            yield* this.audit({
                actorId: userId,
                action: 'flag.delegation.revoked',
                resourceType: 'feature_flag_approval_delegation',
                resourceId: delegationId,
                summary: `Revoked approval delegation ${delegationId}`,
                method: 'DELETE',
                path: `/flags/delegations/${delegationId}`,
                changedKeys: ['revokedAt'],
            })
            return toFeatureFlagDelegation(updated)
        })
    }
}

export class FeatureFlagScheduleService extends Context.Service<
    FeatureFlagScheduleService,
    FeatureFlagScheduleServiceShape
>()('bff/FeatureFlagScheduleService') {
    static readonly live = FeatureFlagScheduleServiceImpl
}
