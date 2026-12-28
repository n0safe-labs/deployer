import {
    and,
    asc,
    desc,
    eq,
    inArray,
    isNotNull,
    lt,
    notLike,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { user } from '@deployer/schema/global/identity/auth'
import { alertRuleEscalationBindings } from '@deployer/schema/global/platform/alert-evaluator'
import {
    notificationChannels,
    notificationDeliveries,
    notificationEscalationEvents,
    notificationEscalationPolicies,
    notificationEscalationSteps,
    notificationIncidentEscalations,
    notificationIncidents,
    onCallOverrides,
    onCallScheduleMembers,
    onCallSchedules,
} from '@deployer/schema/global/platform/notifications'

import {
    DatabasePort,
    databaseTransaction,
    storage,
    StorageFailure,
} from '../../database/storage'
import { USER_EMAIL_CHANNEL_PREFIX } from '../channel-config'

import type { OnCallScheduleDefinition } from './on-call'

type DatabaseShape = Context.Service.Shape<typeof DatabasePort>

export type OnCallScheduleRow = typeof onCallSchedules.$inferSelect
export type OnCallMemberRow = typeof onCallScheduleMembers.$inferSelect
export type OnCallOverrideRow = typeof onCallOverrides.$inferSelect
export type EscalationPolicyRow =
    typeof notificationEscalationPolicies.$inferSelect
export type EscalationStepRow = typeof notificationEscalationSteps.$inferSelect
export type IncidentEscalationRow =
    typeof notificationIncidentEscalations.$inferSelect
export type EscalationEventRow =
    typeof notificationEscalationEvents.$inferSelect

export type OnCallScheduleView = {
    readonly schedule: OnCallScheduleRow
    readonly members: readonly OnCallMemberRow[]
}

export type OnCallPolicyView = {
    readonly policy: EscalationPolicyRow
    readonly steps: readonly EscalationStepRow[]
}

export type OnCallScheduleForResolution = {
    readonly schedule: OnCallScheduleDefinition
    readonly members: readonly {
        readonly userId: string
        readonly position: number
    }[]
    readonly overrides: readonly {
        readonly id: string
        readonly userId: string
        readonly startsAt: Date
        readonly endsAt: Date
        readonly createdAt: Date
        readonly reason: string | null
    }[]
}

export type OpenIncidentAnchor = {
    readonly incidentId: string
    readonly resourceKey: string
    readonly eventType: string
    readonly openedAt: Date
}

export type EscalationWithIncidentState = {
    readonly escalation: IncidentEscalationRow
    /** Any notification row for the resource is still open, not just the anchor. */
    readonly resourceOpen: boolean
}

export type EscalationStepAttempt = {
    readonly stepId: string
    readonly cycle: number
}

export type EscalationStateView = {
    readonly escalation: IncidentEscalationRow
    readonly policyName: string | null
    readonly scheduleName: string | null
}

export type EscalationEventView = {
    readonly event: EscalationEventRow
    readonly resourceKey: string
    readonly eventType: string
    readonly policyName: string | null
}

export type OnCallUserRow = {
    readonly id: string
    readonly name: string
    readonly email: string
}

export type OnCallChannelRow = {
    readonly id: string
    readonly name: string
    readonly kind: string
}

export type EscalationStepInput = {
    readonly afterMinutes: number
    readonly channelIds: readonly string[]
    readonly userIds: readonly string[]
}

export type CreateScheduleInput = {
    readonly name: string
    readonly timezone: string
    readonly enabled: boolean
    readonly rotationAnchor: string
    readonly handoffWeekday: number
    readonly handoffTime: string
    readonly memberIds: readonly string[]
}

export type UpdateScheduleInput = Partial<CreateScheduleInput>

export type CreateOverrideInput = {
    readonly scheduleId: string
    readonly userId: string
    readonly startsAt: Date
    readonly endsAt: Date
    readonly reason: string | null
    readonly createdBy: string | null
}

export type CreatePolicyInput = {
    readonly name: string
    readonly description: string | null
    readonly enabled: boolean
    readonly isDefault: boolean
    readonly scheduleId: string | null
    readonly repeatCount: number
    readonly repeatAfterMinutes: number
    readonly steps: readonly EscalationStepInput[]
}

export type UpdatePolicyInput = Partial<CreatePolicyInput>

export type EscalationUpdate = {
    readonly status?:
        'active' | 'acknowledged' | 'resolved' | 'exhausted' | 'stopped'
    readonly cycle?: number
    readonly cycleStartedAt?: Date
    readonly nextDueAt?: Date | null
    readonly lastDispatchedAt?: Date | null
    readonly acknowledgedAt?: Date | null
    readonly acknowledgedBy?: string | null
    readonly resolvedAt?: Date | null
    readonly stoppedAt?: Date | null
    readonly stopReason?: string | null
}

export type EscalationEventClaim = {
    readonly escalationId: string
    readonly stepId: string
    readonly stepPosition: number
    readonly cycle: number
    readonly scheduledFor: Date
    readonly channelIds: readonly string[]
    readonly userIds: readonly string[]
}

export type EscalationEventResult = {
    readonly status: 'delivered' | 'partial' | 'failed' | 'no_target'
    readonly error: string | null
    readonly channelIds: readonly string[]
    readonly userIds: readonly string[]
}

/**
 * The on-call and escalation store.
 *
 * Two consumers share this one class: the BFF's screen composition (schedule,
 * policy and override CRUD) and the notification worker (anchor discovery,
 * escalation state and the bounded attempt history). Keeping one store is what
 * makes "what the screen shows" and "who the worker pages" the same read.
 */
export type OnCallRepositoryShape = {
    readonly listSchedulesWithMembers: () => Effect.Effect<
        OnCallScheduleView[],
        StorageFailure
    >
    readonly findScheduleWithMembers: (
        id: string
    ) => Effect.Effect<OnCallScheduleView | null, StorageFailure>
    readonly createSchedule: (
        input: CreateScheduleInput
    ) => Effect.Effect<OnCallScheduleRow, StorageFailure>
    readonly updateSchedule: (
        id: string,
        input: UpdateScheduleInput
    ) => Effect.Effect<OnCallScheduleRow | null, StorageFailure>
    readonly deleteSchedule: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure>

    readonly listOverrides: (
        scheduleId: string | null
    ) => Effect.Effect<OnCallOverrideRow[], StorageFailure>
    readonly createOverride: (
        input: CreateOverrideInput
    ) => Effect.Effect<OnCallOverrideRow, StorageFailure>
    readonly deleteOverride: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure>

    readonly listPoliciesWithSteps: () => Effect.Effect<
        OnCallPolicyView[],
        StorageFailure
    >
    readonly findPolicyWithSteps: (
        id: string
    ) => Effect.Effect<OnCallPolicyView | null, StorageFailure>
    readonly findDefaultPolicyWithSteps: () => Effect.Effect<
        OnCallPolicyView | null,
        StorageFailure
    >
    /**
     * The policy a rule bound to an incident, via the delivery ledger.
     *
     * Incidents carry no rule id; the delivery rows do. The newest delivery
     * with a rule wins, so a later event on the same incident can change the
     * binding. Null means "no rule, or the rule has no binding" and the caller
     * keeps the default policy.
     */
    readonly findRuleEscalationPolicyForIncident: (
        incidentId: string
    ) => Effect.Effect<string | null, StorageFailure>
    readonly createPolicy: (
        input: CreatePolicyInput
    ) => Effect.Effect<EscalationPolicyRow, StorageFailure>
    readonly updatePolicy: (
        id: string,
        input: UpdatePolicyInput
    ) => Effect.Effect<EscalationPolicyRow | null, StorageFailure>
    readonly deletePolicy: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure>

    readonly listUsers: (
        limit: number
    ) => Effect.Effect<OnCallUserRow[], StorageFailure>
    readonly findUsersByIds: (
        ids: readonly string[]
    ) => Effect.Effect<OnCallUserRow[], StorageFailure>
    readonly listChannels: () => Effect.Effect<
        OnCallChannelRow[],
        StorageFailure
    >

    readonly findScheduleForResolution: (
        id: string
    ) => Effect.Effect<OnCallScheduleForResolution | null, StorageFailure>

    readonly listOpenIncidentAnchors: () => Effect.Effect<
        OpenIncidentAnchor[],
        StorageFailure
    >
    readonly findEscalationByIncidentId: (
        incidentId: string
    ) => Effect.Effect<IncidentEscalationRow | null, StorageFailure>
    /**
     * A live escalation for the resource, even when its anchor row resolved.
     * This is what stops a second escalation for the same campaign when another
     * channel's row is still open.
     */
    readonly findOpenEscalationForResource: (
        resourceKey: string
    ) => Effect.Effect<IncidentEscalationRow | null, StorageFailure>
    readonly listEscalationsAwaitingResolution: () => Effect.Effect<
        EscalationWithIncidentState[],
        StorageFailure
    >
    readonly createEscalation: (input: {
        readonly notificationIncidentId: string
        readonly resourceKey: string
        readonly eventType: string
        readonly policyId: string
        readonly scheduleId: string | null
        readonly cycleStartedAt: Date
    }) => Effect.Effect<IncidentEscalationRow, StorageFailure>
    readonly updateEscalation: (
        id: string,
        patch: EscalationUpdate
    ) => Effect.Effect<void, StorageFailure>
    readonly listStepAttempts: (
        escalationId: string
    ) => Effect.Effect<EscalationStepAttempt[], StorageFailure>
    readonly claimEscalationEvent: (
        input: EscalationEventClaim
    ) => Effect.Effect<{ readonly id: string } | null, StorageFailure>
    readonly finishEscalationEvent: (
        id: string,
        result: EscalationEventResult
    ) => Effect.Effect<void, StorageFailure>
    readonly listEscalationStates: (
        limit: number
    ) => Effect.Effect<EscalationStateView[], StorageFailure>
    readonly listEscalationEvents: (
        limit: number
    ) => Effect.Effect<EscalationEventView[], StorageFailure>
    readonly acknowledgeEscalationsForResource: (
        resourceKey: string,
        userId: string,
        at: Date
    ) => Effect.Effect<number, StorageFailure>
    readonly resolveEscalationsForResource: (
        resourceKey: string,
        at: Date
    ) => Effect.Effect<number, StorageFailure>
    readonly pruneEscalationEvents: (
        before: Date
    ) => Effect.Effect<number, StorageFailure>
}

/** The slice the escalation worker needs; a spec can fake only these. */
export type EscalationRuntimeRepositoryShape = Pick<
    OnCallRepositoryShape,
    | 'findScheduleForResolution'
    | 'listOpenIncidentAnchors'
    | 'findEscalationByIncidentId'
    | 'findOpenEscalationForResource'
    | 'listEscalationsAwaitingResolution'
    | 'findDefaultPolicyWithSteps'
    | 'findRuleEscalationPolicyForIncident'
    | 'findPolicyWithSteps'
    | 'createEscalation'
    | 'updateEscalation'
    | 'listStepAttempts'
    | 'claimEscalationEvent'
    | 'finishEscalationEvent'
    | 'acknowledgeEscalationsForResource'
    | 'resolveEscalationsForResource'
    | 'pruneEscalationEvents'
>

const toScheduleDefinition = (
    row: OnCallScheduleRow
): OnCallScheduleDefinition => ({
    timezone: row.timezone,
    enabled: row.enabled,
    rotationAnchor: row.rotationAnchor,
    handoffWeekday: row.handoffWeekday,
    handoffTime: row.handoffTime,
})

const groupSteps = (
    policies: readonly EscalationPolicyRow[],
    steps: readonly EscalationStepRow[]
): OnCallPolicyView[] => {
    const byPolicy = new Map<string, EscalationStepRow[]>()
    for (const step of steps) {
        const list = byPolicy.get(step.policyId) ?? []
        list.push(step)
        byPolicy.set(step.policyId, list)
    }
    return policies.map((policy) => ({
        policy,
        steps: (byPolicy.get(policy.id) ?? []).sort(
            (a, b) => a.position - b.position
        ),
    }))
}

export class OnCallRepository extends Context.Service<
    OnCallRepository,
    OnCallRepositoryShape
>()('shared/OnCallRepository') {
    static readonly live = class OnCallRepositoryImpl implements OnCallRepositoryShape {
        constructor(private readonly database: DatabaseShape) {}

        listSchedulesWithMembers(): ReturnType<
            OnCallRepositoryShape['listSchedulesWithMembers']
        > {
            return Effect.gen({ self: this }, function* () {
                const schedules = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(onCallSchedules)
                        .orderBy(asc(onCallSchedules.name))
                )
                if (schedules.length === 0) return []
                const members = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(onCallScheduleMembers)
                        .where(
                            inArray(
                                onCallScheduleMembers.scheduleId,
                                schedules.map((schedule) => schedule.id)
                            )
                        )
                        .orderBy(asc(onCallScheduleMembers.position))
                )
                const bySchedule = new Map<string, OnCallMemberRow[]>()
                for (const member of members) {
                    const list = bySchedule.get(member.scheduleId) ?? []
                    list.push(member)
                    bySchedule.set(member.scheduleId, list)
                }
                return schedules.map((schedule) => ({
                    schedule,
                    members: bySchedule.get(schedule.id) ?? [],
                }))
            })
        }

        findScheduleWithMembers(
            id: string
        ): ReturnType<OnCallRepositoryShape['findScheduleWithMembers']> {
            return Effect.gen({ self: this }, function* () {
                const [schedule] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(onCallSchedules)
                        .where(eq(onCallSchedules.id, id))
                        .limit(1)
                )
                if (schedule === undefined) return null
                const members = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(onCallScheduleMembers)
                        .where(eq(onCallScheduleMembers.scheduleId, id))
                        .orderBy(asc(onCallScheduleMembers.position))
                )
                return { schedule, members }
            })
        }

        createSchedule(
            input: CreateScheduleInput
        ): ReturnType<OnCallRepositoryShape['createSchedule']> {
            return databaseTransaction(this.database, (tx) =>
                Effect.gen(function* () {
                    const [row] = yield* tx
                        .insert(onCallSchedules)
                        .values({
                            name: input.name,
                            timezone: input.timezone,
                            enabled: input.enabled,
                            rotationAnchor: input.rotationAnchor,
                            handoffWeekday: input.handoffWeekday,
                            handoffTime: input.handoffTime,
                        })
                        .returning()
                    if (row === undefined)
                        return yield* new StorageFailure({
                            cause: new Error(
                                'on-call schedule insert returned no row'
                            ),
                        })
                    if (input.memberIds.length > 0) {
                        yield* tx.insert(onCallScheduleMembers).values(
                            input.memberIds.map((userId, position) => ({
                                scheduleId: row.id,
                                userId,
                                position,
                            }))
                        )
                    }
                    return row
                })
            )
        }

        updateSchedule(
            id: string,
            input: UpdateScheduleInput
        ): ReturnType<OnCallRepositoryShape['updateSchedule']> {
            return databaseTransaction(this.database, (tx) =>
                Effect.gen(function* () {
                    const values: Partial<
                        typeof onCallSchedules.$inferInsert
                    > = { updatedAt: new Date() }
                    if (input.name !== undefined) values.name = input.name
                    if (input.timezone !== undefined)
                        values.timezone = input.timezone
                    if (input.enabled !== undefined)
                        values.enabled = input.enabled
                    if (input.rotationAnchor !== undefined)
                        values.rotationAnchor = input.rotationAnchor
                    if (input.handoffWeekday !== undefined)
                        values.handoffWeekday = input.handoffWeekday
                    if (input.handoffTime !== undefined)
                        values.handoffTime = input.handoffTime
                    const [row] = yield* tx
                        .update(onCallSchedules)
                        .set(values)
                        .where(eq(onCallSchedules.id, id))
                        .returning()
                    if (row === undefined) return null
                    if (input.memberIds !== undefined) {
                        yield* tx
                            .delete(onCallScheduleMembers)
                            .where(eq(onCallScheduleMembers.scheduleId, id))
                        if (input.memberIds.length > 0) {
                            yield* tx.insert(onCallScheduleMembers).values(
                                input.memberIds.map((userId, position) => ({
                                    scheduleId: id,
                                    userId,
                                    position,
                                }))
                            )
                        }
                    }
                    return row
                })
            )
        }

        deleteSchedule(
            id: string
        ): ReturnType<OnCallRepositoryShape['deleteSchedule']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .delete(onCallSchedules)
                        .where(eq(onCallSchedules.id, id))
                        .returning({ id: onCallSchedules.id })
                )
                return rows.length > 0
            })
        }

        listOverrides(
            scheduleId: string | null
        ): ReturnType<OnCallRepositoryShape['listOverrides']> {
            return storage(this.database, () =>
                this.database.db
                    .select()
                    .from(onCallOverrides)
                    .where(
                        scheduleId === null
                            ? undefined
                            : eq(onCallOverrides.scheduleId, scheduleId)
                    )
                    .orderBy(desc(onCallOverrides.startsAt))
            )
        }

        createOverride(
            input: CreateOverrideInput
        ): ReturnType<OnCallRepositoryShape['createOverride']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .insert(onCallOverrides)
                        .values({
                            scheduleId: input.scheduleId,
                            userId: input.userId,
                            startsAt: input.startsAt,
                            endsAt: input.endsAt,
                            reason: input.reason,
                            createdBy: input.createdBy,
                        })
                        .returning()
                )
                if (row === undefined)
                    return yield* new StorageFailure({
                        cause: new Error(
                            'on-call override insert returned no row'
                        ),
                    })
                return row
            })
        }

        deleteOverride(
            id: string
        ): ReturnType<OnCallRepositoryShape['deleteOverride']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .delete(onCallOverrides)
                        .where(eq(onCallOverrides.id, id))
                        .returning({ id: onCallOverrides.id })
                )
                return rows.length > 0
            })
        }

        listPoliciesWithSteps(): ReturnType<
            OnCallRepositoryShape['listPoliciesWithSteps']
        > {
            return Effect.gen({ self: this }, function* () {
                const policies = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationEscalationPolicies)
                        .orderBy(
                            desc(notificationEscalationPolicies.isDefault),
                            asc(notificationEscalationPolicies.name)
                        )
                )
                if (policies.length === 0) return []
                const steps = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationEscalationSteps)
                        .where(
                            inArray(
                                notificationEscalationSteps.policyId,
                                policies.map((policy) => policy.id)
                            )
                        )
                        .orderBy(
                            asc(notificationEscalationSteps.policyId),
                            asc(notificationEscalationSteps.position)
                        )
                )
                return groupSteps(policies, steps)
            })
        }

        findPolicyWithSteps(
            id: string
        ): ReturnType<OnCallRepositoryShape['findPolicyWithSteps']> {
            return Effect.gen({ self: this }, function* () {
                const [policy] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationEscalationPolicies)
                        .where(eq(notificationEscalationPolicies.id, id))
                        .limit(1)
                )
                if (policy === undefined) return null
                const steps = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationEscalationSteps)
                        .where(
                            eq(notificationEscalationSteps.policyId, id)
                        )
                        .orderBy(asc(notificationEscalationSteps.position))
                )
                return { policy, steps }
            })
        }

        findDefaultPolicyWithSteps(): ReturnType<
            OnCallRepositoryShape['findDefaultPolicyWithSteps']
        > {
            return Effect.gen({ self: this }, function* () {
                const [policy] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationEscalationPolicies)
                        .where(
                            and(
                                eq(
                                    notificationEscalationPolicies.isDefault,
                                    true
                                ),
                                eq(
                                    notificationEscalationPolicies.enabled,
                                    true
                                )
                            )
                        )
                        .limit(1)
                )
                if (policy === undefined) return null
                const steps = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationEscalationSteps)
                        .where(
                            eq(notificationEscalationSteps.policyId, policy.id)
                        )
                        .orderBy(asc(notificationEscalationSteps.position))
                )
                return { policy, steps }
            })
        }

        findRuleEscalationPolicyForIncident(
            incidentId: string
        ): ReturnType<
            OnCallRepositoryShape['findRuleEscalationPolicyForIncident']
        > {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .select({
                            policyId:
                                alertRuleEscalationBindings.escalationPolicyId,
                        })
                        .from(notificationDeliveries)
                        .innerJoin(
                            alertRuleEscalationBindings,
                            eq(
                                alertRuleEscalationBindings.ruleId,
                                notificationDeliveries.ruleId
                            )
                        )
                        .where(
                            and(
                                eq(
                                    notificationDeliveries.incidentId,
                                    incidentId
                                ),
                                isNotNull(notificationDeliveries.ruleId)
                            )
                        )
                        .orderBy(desc(notificationDeliveries.createdAt))
                        .limit(1)
                )
                return row?.policyId ?? null
            })
        }

        createPolicy(
            input: CreatePolicyInput
        ): ReturnType<OnCallRepositoryShape['createPolicy']> {
            return databaseTransaction(this.database, (tx) =>
                Effect.gen(function* () {
                    if (input.isDefault) {
                        yield* tx
                            .update(notificationEscalationPolicies)
                            .set({ isDefault: false, updatedAt: new Date() })
                            .where(
                                eq(
                                    notificationEscalationPolicies.isDefault,
                                    true
                                )
                            )
                    }
                    const [row] = yield* tx
                        .insert(notificationEscalationPolicies)
                        .values({
                            name: input.name,
                            description: input.description,
                            enabled: input.enabled,
                            isDefault: input.isDefault,
                            scheduleId: input.scheduleId,
                            repeatCount: input.repeatCount,
                            repeatAfterMinutes: input.repeatAfterMinutes,
                        })
                        .returning()
                    if (row === undefined)
                        return yield* new StorageFailure({
                            cause: new Error(
                                'escalation policy insert returned no row'
                            ),
                        })
                    if (input.steps.length > 0) {
                        yield* tx.insert(notificationEscalationSteps).values(
                            input.steps.map((step, position) => ({
                                policyId: row.id,
                                position,
                                afterMinutes: step.afterMinutes,
                                channelIds: [...step.channelIds],
                                userIds: [...step.userIds],
                            }))
                        )
                    }
                    return row
                })
            )
        }

        updatePolicy(
            id: string,
            input: UpdatePolicyInput
        ): ReturnType<OnCallRepositoryShape['updatePolicy']> {
            return databaseTransaction(this.database, (tx) =>
                Effect.gen(function* () {
                    if (input.isDefault === true) {
                        yield* tx
                            .update(notificationEscalationPolicies)
                            .set({ isDefault: false, updatedAt: new Date() })
                            .where(
                                eq(
                                    notificationEscalationPolicies.isDefault,
                                    true
                                )
                            )
                    }
                    const values: Partial<
                        typeof notificationEscalationPolicies.$inferInsert
                    > = { updatedAt: new Date() }
                    if (input.name !== undefined) values.name = input.name
                    if (input.description !== undefined)
                        values.description = input.description
                    if (input.enabled !== undefined)
                        values.enabled = input.enabled
                    if (input.isDefault !== undefined)
                        values.isDefault = input.isDefault
                    if (input.scheduleId !== undefined)
                        values.scheduleId = input.scheduleId
                    if (input.repeatCount !== undefined)
                        values.repeatCount = input.repeatCount
                    if (input.repeatAfterMinutes !== undefined)
                        values.repeatAfterMinutes = input.repeatAfterMinutes
                    const [row] = yield* tx
                        .update(notificationEscalationPolicies)
                        .set(values)
                        .where(eq(notificationEscalationPolicies.id, id))
                        .returning()
                    if (row === undefined) return null
                    if (input.steps !== undefined) {
                        yield* tx
                            .delete(notificationEscalationSteps)
                            .where(
                                eq(
                                    notificationEscalationSteps.policyId,
                                    id
                                )
                            )
                        if (input.steps.length > 0) {
                            yield* tx
                                .insert(notificationEscalationSteps)
                                .values(
                                    input.steps.map((step, position) => ({
                                        policyId: id,
                                        position,
                                        afterMinutes: step.afterMinutes,
                                        channelIds: [...step.channelIds],
                                        userIds: [...step.userIds],
                                    }))
                                )
                        }
                    }
                    return row
                })
            )
        }

        deletePolicy(
            id: string
        ): ReturnType<OnCallRepositoryShape['deletePolicy']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .delete(notificationEscalationPolicies)
                        .where(eq(notificationEscalationPolicies.id, id))
                        .returning({ id: notificationEscalationPolicies.id })
                )
                return rows.length > 0
            })
        }

        listUsers(
            limit: number
        ): ReturnType<OnCallRepositoryShape['listUsers']> {
            return storage(this.database, () =>
                this.database.db
                    .select({
                        id: user.id,
                        name: user.name,
                        email: user.email,
                    })
                    .from(user)
                    .orderBy(asc(user.name))
                    .limit(limit)
            )
        }

        findUsersByIds(
            ids: readonly string[]
        ): ReturnType<OnCallRepositoryShape['findUsersByIds']> {
            if (ids.length === 0) return Effect.succeed([])
            return storage(this.database, () =>
                this.database.db
                    .select({
                        id: user.id,
                        name: user.name,
                        email: user.email,
                    })
                    .from(user)
                    .where(inArray(user.id, [...new Set(ids)]))
            )
        }

        listChannels(): ReturnType<OnCallRepositoryShape['listChannels']> {
            return storage(this.database, () =>
                this.database.db
                    .select({
                        id: notificationChannels.id,
                        name: notificationChannels.name,
                        kind: notificationChannels.kind,
                    })
                    .from(notificationChannels)
                    .where(
                        notLike(
                            notificationChannels.name,
                            `${USER_EMAIL_CHANNEL_PREFIX}%`
                        )
                    )
                    .orderBy(asc(notificationChannels.name))
            )
        }

        findScheduleForResolution(
            id: string
        ): ReturnType<OnCallRepositoryShape['findScheduleForResolution']> {
            return Effect.gen({ self: this }, function* () {
                const [schedule] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(onCallSchedules)
                        .where(eq(onCallSchedules.id, id))
                        .limit(1)
                )
                if (schedule === undefined) return null
                const [members, overrides] = yield* Effect.all([
                    storage(this.database, (db) =>
                        db
                            .select({
                                userId: onCallScheduleMembers.userId,
                                position: onCallScheduleMembers.position,
                            })
                            .from(onCallScheduleMembers)
                            .where(eq(onCallScheduleMembers.scheduleId, id))
                            .orderBy(asc(onCallScheduleMembers.position))
                    ),
                    storage(this.database, (db) =>
                        db
                            .select({
                                id: onCallOverrides.id,
                                userId: onCallOverrides.userId,
                                startsAt: onCallOverrides.startsAt,
                                endsAt: onCallOverrides.endsAt,
                                createdAt: onCallOverrides.createdAt,
                                reason: onCallOverrides.reason,
                            })
                            .from(onCallOverrides)
                            .where(eq(onCallOverrides.scheduleId, id))
                            .orderBy(desc(onCallOverrides.startsAt))
                            .limit(1000)
                    ),
                ])
                return {
                    schedule: toScheduleDefinition(schedule),
                    members,
                    overrides,
                }
            })
        }

        listOpenIncidentAnchors(): ReturnType<
            OnCallRepositoryShape['listOpenIncidentAnchors']
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            incidentId: notificationIncidents.id,
                            resourceKey: notificationIncidents.resourceKey,
                            eventType: notificationIncidents.eventType,
                            openedAt: notificationIncidents.createdAt,
                        })
                        .from(notificationIncidents)
                        .where(eq(notificationIncidents.state, 'open'))
                        .orderBy(
                            asc(notificationIncidents.createdAt),
                            asc(notificationIncidents.id)
                        )
                        .limit(2000)
                )
                const byResource = new Map<string, OpenIncidentAnchor>()
                for (const row of rows) {
                    // One campaign = one escalation. The oldest open row is the
                    // anchor; the other channels' rows for the same resource are
                    // the same outage.
                    if (!byResource.has(row.resourceKey)) {
                        byResource.set(row.resourceKey, row)
                    }
                }
                return [...byResource.values()]
            })
        }

        findEscalationByIncidentId(
            incidentId: string
        ): ReturnType<OnCallRepositoryShape['findEscalationByIncidentId']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationIncidentEscalations)
                        .where(
                            eq(
                                notificationIncidentEscalations.notificationIncidentId,
                                incidentId
                            )
                        )
                        .limit(1)
                )
                return row ?? null
            })
        }

        findOpenEscalationForResource(
            resourceKey: string
        ): ReturnType<OnCallRepositoryShape['findOpenEscalationForResource']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationIncidentEscalations)
                        .where(
                            and(
                                eq(
                                    notificationIncidentEscalations.resourceKey,
                                    resourceKey
                                ),
                                inArray(
                                    notificationIncidentEscalations.status,
                                    ['active', 'acknowledged']
                                )
                            )
                        )
                        .limit(1)
                )
                return row ?? null
            })
        }

        listEscalationsAwaitingResolution(): ReturnType<
            OnCallRepositoryShape['listEscalationsAwaitingResolution']
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            escalation: notificationIncidentEscalations,
                        })
                        .from(notificationIncidentEscalations)
                        .where(
                            inArray(notificationIncidentEscalations.status, [
                                'active',
                                'acknowledged',
                            ])
                        )
                        .limit(2000)
                )
                if (rows.length === 0) return []
                const resourceKeys = [
                    ...new Set(rows.map((row) => row.escalation.resourceKey)),
                ]
                // The anchor is ONE channel's row. Another channel for the same
                // resource may still be open, which means the outage is not
                // recovered; only when every row is resolved does escalation stop.
                const open = yield* storage(this.database, (db) =>
                    db
                        .select({
                            resourceKey: notificationIncidents.resourceKey,
                        })
                        .from(notificationIncidents)
                        .where(
                            and(
                                eq(notificationIncidents.state, 'open'),
                                inArray(
                                    notificationIncidents.resourceKey,
                                    resourceKeys
                                )
                            )
                        )
                )
                const openKeys = new Set(open.map((row) => row.resourceKey))
                return rows.map((row) => ({
                    escalation: row.escalation,
                    resourceOpen: openKeys.has(row.escalation.resourceKey),
                }))
            })
        }

        createEscalation(
            input: Parameters<OnCallRepositoryShape['createEscalation']>[0]
        ): ReturnType<OnCallRepositoryShape['createEscalation']> {
            return Effect.gen({ self: this }, function* () {
                const [inserted] = yield* storage(this.database, (db) =>
                    db
                        .insert(notificationIncidentEscalations)
                        .values({
                            notificationIncidentId:
                                input.notificationIncidentId,
                            resourceKey: input.resourceKey,
                            eventType: input.eventType,
                            policyId: input.policyId,
                            scheduleId: input.scheduleId,
                            cycleStartedAt: input.cycleStartedAt,
                        })
                        .onConflictDoNothing()
                        .returning()
                )
                if (inserted !== undefined) return inserted
                const [existing] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationIncidentEscalations)
                        .where(
                            eq(
                                notificationIncidentEscalations.notificationIncidentId,
                                input.notificationIncidentId
                            )
                        )
                        .limit(1)
                )
                if (existing === undefined)
                    return yield* new StorageFailure({
                        cause: new Error(
                            'escalation disappeared after conflict'
                        ),
                    })
                return existing
            })
        }

        updateEscalation(
            id: string,
            patch: EscalationUpdate
        ): ReturnType<OnCallRepositoryShape['updateEscalation']> {
            return Effect.gen({ self: this }, function* () {
                const values: Partial<
                    typeof notificationIncidentEscalations.$inferInsert
                > = { updatedAt: new Date() }
                if (patch.status !== undefined) values.status = patch.status
                if (patch.cycle !== undefined) values.cycle = patch.cycle
                if (patch.cycleStartedAt !== undefined)
                    values.cycleStartedAt = patch.cycleStartedAt
                if (patch.nextDueAt !== undefined)
                    values.nextDueAt = patch.nextDueAt
                if (patch.lastDispatchedAt !== undefined)
                    values.lastDispatchedAt = patch.lastDispatchedAt
                if (patch.acknowledgedAt !== undefined)
                    values.acknowledgedAt = patch.acknowledgedAt
                if (patch.acknowledgedBy !== undefined)
                    values.acknowledgedBy = patch.acknowledgedBy
                if (patch.resolvedAt !== undefined)
                    values.resolvedAt = patch.resolvedAt
                if (patch.stoppedAt !== undefined)
                    values.stoppedAt = patch.stoppedAt
                if (patch.stopReason !== undefined)
                    values.stopReason = patch.stopReason
                yield* storage(this.database, (db) =>
                    db
                        .update(notificationIncidentEscalations)
                        .set(values)
                        .where(eq(notificationIncidentEscalations.id, id))
                )
            })
        }

        listStepAttempts(
            escalationId: string
        ): ReturnType<OnCallRepositoryShape['listStepAttempts']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            stepId: notificationEscalationEvents.stepId,
                            cycle: notificationEscalationEvents.cycle,
                        })
                        .from(notificationEscalationEvents)
                        .where(
                            eq(
                                notificationEscalationEvents.escalationId,
                                escalationId
                            )
                        )
                )
                return rows.flatMap((row) =>
                    row.stepId === null
                        ? []
                        : [{ stepId: row.stepId, cycle: row.cycle }]
                )
            })
        }

        claimEscalationEvent(
            input: EscalationEventClaim
        ): ReturnType<OnCallRepositoryShape['claimEscalationEvent']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .insert(notificationEscalationEvents)
                        .values({
                            escalationId: input.escalationId,
                            stepId: input.stepId,
                            stepPosition: input.stepPosition,
                            cycle: input.cycle,
                            status: 'delivering',
                            scheduledFor: input.scheduledFor,
                            channelIds: [...input.channelIds],
                            userIds: [...input.userIds],
                        })
                        .onConflictDoNothing()
                        .returning({ id: notificationEscalationEvents.id })
                )
                return row ?? null
            })
        }

        finishEscalationEvent(
            id: string,
            result: EscalationEventResult
        ): ReturnType<OnCallRepositoryShape['finishEscalationEvent']> {
            return Effect.gen({ self: this }, function* () {
                yield* storage(this.database, (db) =>
                    db
                        .update(notificationEscalationEvents)
                        .set({
                            status: result.status,
                            attemptedAt: new Date(),
                            error: result.error,
                            channelIds: [...result.channelIds],
                            userIds: [...result.userIds],
                        })
                        .where(eq(notificationEscalationEvents.id, id))
                )
            })
        }

        listEscalationStates(
            limit: number
        ): ReturnType<OnCallRepositoryShape['listEscalationStates']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            escalation: notificationIncidentEscalations,
                            policyName: notificationEscalationPolicies.name,
                            scheduleName: onCallSchedules.name,
                        })
                        .from(notificationIncidentEscalations)
                        .leftJoin(
                            notificationEscalationPolicies,
                            eq(
                                notificationEscalationPolicies.id,
                                notificationIncidentEscalations.policyId
                            )
                        )
                        .leftJoin(
                            onCallSchedules,
                            eq(
                                onCallSchedules.id,
                                notificationIncidentEscalations.scheduleId
                            )
                        )
                        .orderBy(desc(notificationIncidentEscalations.createdAt))
                        .limit(limit)
                )
                return rows
            })
        }

        listEscalationEvents(
            limit: number
        ): ReturnType<OnCallRepositoryShape['listEscalationEvents']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            event: notificationEscalationEvents,
                            resourceKey:
                                notificationIncidentEscalations.resourceKey,
                            eventType:
                                notificationIncidentEscalations.eventType,
                            policyName: notificationEscalationPolicies.name,
                        })
                        .from(notificationEscalationEvents)
                        .innerJoin(
                            notificationIncidentEscalations,
                            eq(
                                notificationIncidentEscalations.id,
                                notificationEscalationEvents.escalationId
                            )
                        )
                        .leftJoin(
                            notificationEscalationPolicies,
                            eq(
                                notificationEscalationPolicies.id,
                                notificationIncidentEscalations.policyId
                            )
                        )
                        .orderBy(desc(notificationEscalationEvents.createdAt))
                        .limit(limit)
                )
                return rows
            })
        }

        acknowledgeEscalationsForResource(
            resourceKey: string,
            userId: string,
            at: Date
        ): ReturnType<
            OnCallRepositoryShape['acknowledgeEscalationsForResource']
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .update(notificationIncidentEscalations)
                        .set({
                            status: 'acknowledged',
                            acknowledgedAt: at,
                            acknowledgedBy: userId,
                            nextDueAt: null,
                            updatedAt: at,
                        })
                        .where(
                            and(
                                eq(
                                    notificationIncidentEscalations.resourceKey,
                                    resourceKey
                                ),
                                eq(
                                    notificationIncidentEscalations.status,
                                    'active'
                                )
                            )
                        )
                        .returning({
                            id: notificationIncidentEscalations.id,
                        })
                )
                return rows.length
            })
        }

        resolveEscalationsForResource(
            resourceKey: string,
            at: Date
        ): ReturnType<OnCallRepositoryShape['resolveEscalationsForResource']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .update(notificationIncidentEscalations)
                        .set({
                            status: 'resolved',
                            resolvedAt: at,
                            nextDueAt: null,
                            updatedAt: at,
                        })
                        .where(
                            and(
                                eq(
                                    notificationIncidentEscalations.resourceKey,
                                    resourceKey
                                ),
                                inArray(
                                    notificationIncidentEscalations.status,
                                    ['active', 'acknowledged']
                                )
                            )
                        )
                        .returning({
                            id: notificationIncidentEscalations.id,
                        })
                )
                return rows.length
            })
        }

        pruneEscalationEvents(
            before: Date
        ): ReturnType<OnCallRepositoryShape['pruneEscalationEvents']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .delete(notificationEscalationEvents)
                        .where(
                            lt(notificationEscalationEvents.createdAt, before)
                        )
                        .returning({
                            id: notificationEscalationEvents.id,
                        })
                )
                return rows.length
            })
        }
    }
}
