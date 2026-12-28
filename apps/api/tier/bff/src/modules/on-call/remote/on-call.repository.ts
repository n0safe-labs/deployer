import { Context, Effect } from 'effect'

import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'

import { callIdentityNotifications } from '../../notifications/remote/identity-notifications.client'
import { asDate, asNullableDate } from '../../notifications/remote/mapping'

import type {
    CreateOverrideInput,
    CreatePolicyInput,
    CreateScheduleInput,
    EscalationEventRow,
    EscalationEventView,
    EscalationPolicyRow,
    EscalationStateView,
    EscalationStepRow,
    IncidentEscalationRow,
    OnCallChannelRow,
    OnCallMemberRow,
    OnCallOverrideRow,
    OnCallPolicyView,
    OnCallScheduleRow,
    OnCallScheduleView,
    OnCallUserRow,
    UpdatePolicyInput,
    UpdateScheduleInput,
} from './types'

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
}

const toScheduleView = (view: {
    schedule: {
        id: string
        name: string
        timezone: string
        enabled: boolean
        rotationAnchor: string
        handoffWeekday: number
        handoffTime: string
        createdAt: Date | string
        updatedAt: Date | string
    }
    members: readonly {
        id: string
        scheduleId: string
        userId: string
        position: number
        createdAt: Date | string
    }[]
}): OnCallScheduleView => ({
    schedule: {
        ...view.schedule,
        createdAt: asDate(view.schedule.createdAt),
        updatedAt: asDate(view.schedule.updatedAt),
    },
    members: view.members.map((member) => ({
        ...member,
        createdAt: asDate(member.createdAt),
    })),
})

const toPolicyRow = (row: {
    id: string
    name: string
    description: string | null
    enabled: boolean
    isDefault: boolean
    scheduleId: string | null
    repeatCount: number
    repeatAfterMinutes: number
    createdAt: Date | string
    updatedAt: Date | string
}): EscalationPolicyRow => ({
    ...row,
    createdAt: asDate(row.createdAt),
    updatedAt: asDate(row.updatedAt),
})

const toStepRow = (step: {
    id: string
    policyId: string
    position: number
    afterMinutes: number
    channelIds: string[]
    userIds: string[]
    createdAt: Date | string
}): EscalationStepRow => ({
    ...step,
    channelIds: [...step.channelIds],
    userIds: [...step.userIds],
    createdAt: asDate(step.createdAt),
})

type PolicyRowInput = Parameters<typeof toPolicyRow>[0]
type StepRowInput = Parameters<typeof toStepRow>[0]

const toPolicyView = (view: {
    policy: PolicyRowInput
    steps: readonly StepRowInput[]
}): OnCallPolicyView => ({
    policy: toPolicyRow(view.policy),
    steps: view.steps.map(toStepRow),
})

const toOverrideRow = (row: {
    id: string
    scheduleId: string
    userId: string
    startsAt: Date | string
    endsAt: Date | string
    reason: string | null
    createdBy: string | null
    createdAt: Date | string
}): OnCallOverrideRow => ({
    ...row,
    startsAt: asDate(row.startsAt),
    endsAt: asDate(row.endsAt),
    createdAt: asDate(row.createdAt),
})

const toEscalationRow = (row: {
    id: string
    notificationIncidentId: string
    resourceKey: string
    eventType: string
    policyId: string | null
    scheduleId: string | null
    status: IncidentEscalationRow['status']
    cycle: number
    cycleStartedAt: Date | string
    nextDueAt: Date | string | null
    lastDispatchedAt: Date | string | null
    acknowledgedAt: Date | string | null
    acknowledgedBy: string | null
    resolvedAt: Date | string | null
    stoppedAt: Date | string | null
    stopReason: string | null
    createdAt: Date | string
    updatedAt: Date | string
}): IncidentEscalationRow => ({
    ...row,
    cycleStartedAt: asDate(row.cycleStartedAt),
    nextDueAt: asNullableDate(row.nextDueAt),
    lastDispatchedAt: asNullableDate(row.lastDispatchedAt),
    acknowledgedAt: asNullableDate(row.acknowledgedAt),
    resolvedAt: asNullableDate(row.resolvedAt),
    stoppedAt: asNullableDate(row.stoppedAt),
    createdAt: asDate(row.createdAt),
    updatedAt: asDate(row.updatedAt),
})

const toEscalationEventRow = (row: {
    id: string
    escalationId: string
    stepId: string | null
    stepPosition: number
    cycle: number
    status: EscalationEventRow['status']
    scheduledFor: Date | string
    attemptedAt: Date | string | null
    channelIds: string[]
    userIds: string[]
    error: string | null
    createdAt: Date | string
}): EscalationEventRow => ({
    ...row,
    scheduledFor: asDate(row.scheduledFor),
    attemptedAt: asNullableDate(row.attemptedAt),
    channelIds: [...row.channelIds],
    userIds: [...row.userIds],
    createdAt: asDate(row.createdAt),
})

/**
 * Identity-owned on-call schedules, overrides, escalation policies and
 * escalation state, reached through identity's peer-only internal contract.
 */
export class OnCallRepository extends Context.Service<
    OnCallRepository,
    OnCallRepositoryShape
>()('bff/OnCallRepository') {
    static readonly live = class OnCallRepositoryImpl implements OnCallRepositoryShape {
        listSchedulesWithMembers(): ReturnType<
            OnCallRepositoryShape['listSchedulesWithMembers']
        > {
            return callIdentityNotifications((client) =>
                client
                    .listSchedulesWithMembers({})
                    .pipe(Effect.map((rows) => rows.map(toScheduleView)))
            )
        }

        findScheduleWithMembers(
            id: string
        ): ReturnType<OnCallRepositoryShape['findScheduleWithMembers']> {
            return callIdentityNotifications((client) =>
                client
                    .findScheduleWithMembers({ id })
                    .pipe(
                        Effect.map((view) =>
                            view === null ? null : toScheduleView(view)
                        )
                    )
            )
        }

        createSchedule(
            input: CreateScheduleInput
        ): ReturnType<OnCallRepositoryShape['createSchedule']> {
            return callIdentityNotifications((client) =>
                Effect.gen(function* () {
                    const row = yield* client.createSchedule({
                        name: input.name,
                        timezone: input.timezone,
                        enabled: input.enabled,
                        rotationAnchor: input.rotationAnchor,
                        handoffWeekday: input.handoffWeekday,
                        handoffTime: input.handoffTime,
                        memberIds: [...input.memberIds],
                    })
                    return {
                        ...row,
                        createdAt: asDate(row.createdAt),
                        updatedAt: asDate(row.updatedAt),
                    }
                })
            )
        }

        updateSchedule(
            id: string,
            input: UpdateScheduleInput
        ): ReturnType<OnCallRepositoryShape['updateSchedule']> {
            return callIdentityNotifications((client) =>
                Effect.gen(function* () {
                    const row = yield* client.updateSchedule({
                        id,
                        input: {
                            ...(input.name === undefined
                                ? {}
                                : { name: input.name }),
                            ...(input.timezone === undefined
                                ? {}
                                : { timezone: input.timezone }),
                            ...(input.enabled === undefined
                                ? {}
                                : { enabled: input.enabled }),
                            ...(input.rotationAnchor === undefined
                                ? {}
                                : { rotationAnchor: input.rotationAnchor }),
                            ...(input.handoffWeekday === undefined
                                ? {}
                                : { handoffWeekday: input.handoffWeekday }),
                            ...(input.handoffTime === undefined
                                ? {}
                                : { handoffTime: input.handoffTime }),
                            ...(input.memberIds === undefined
                                ? {}
                                : { memberIds: [...input.memberIds] }),
                        },
                    })
                    return row === null
                        ? null
                        : {
                              ...row,
                              createdAt: asDate(row.createdAt),
                              updatedAt: asDate(row.updatedAt),
                          }
                })
            )
        }

        deleteSchedule(
            id: string
        ): ReturnType<OnCallRepositoryShape['deleteSchedule']> {
            return callIdentityNotifications((client) =>
                client.deleteSchedule({ id })
            )
        }

        listOverrides(
            scheduleId: string | null
        ): ReturnType<OnCallRepositoryShape['listOverrides']> {
            return callIdentityNotifications((client) =>
                client
                    .listOverrides({ scheduleId })
                    .pipe(Effect.map((rows) => rows.map(toOverrideRow)))
            )
        }

        createOverride(
            input: CreateOverrideInput
        ): ReturnType<OnCallRepositoryShape['createOverride']> {
            return callIdentityNotifications((client) =>
                client
                    .createOverride({
                        scheduleId: input.scheduleId,
                        userId: input.userId,
                        startsAt: input.startsAt,
                        endsAt: input.endsAt,
                        reason: input.reason,
                        createdBy: input.createdBy,
                    })
                    .pipe(Effect.map(toOverrideRow))
            )
        }

        deleteOverride(
            id: string
        ): ReturnType<OnCallRepositoryShape['deleteOverride']> {
            return callIdentityNotifications((client) =>
                client.deleteOverride({ id })
            )
        }

        listPoliciesWithSteps(): ReturnType<
            OnCallRepositoryShape['listPoliciesWithSteps']
        > {
            return callIdentityNotifications((client) =>
                client
                    .listPoliciesWithSteps({})
                    .pipe(Effect.map((rows) => rows.map(toPolicyView)))
            )
        }

        findPolicyWithSteps(
            id: string
        ): ReturnType<OnCallRepositoryShape['findPolicyWithSteps']> {
            return callIdentityNotifications((client) =>
                client
                    .findPolicyWithSteps({ id })
                    .pipe(
                        Effect.map((view) =>
                            view === null ? null : toPolicyView(view)
                        )
                    )
            )
        }

        createPolicy(
            input: CreatePolicyInput
        ): ReturnType<OnCallRepositoryShape['createPolicy']> {
            return callIdentityNotifications((client) =>
                client
                    .createPolicy({
                        name: input.name,
                        description: input.description,
                        enabled: input.enabled,
                        isDefault: input.isDefault,
                        scheduleId: input.scheduleId,
                        repeatCount: input.repeatCount,
                        repeatAfterMinutes: input.repeatAfterMinutes,
                        steps: input.steps.map((step) => ({
                            afterMinutes: step.afterMinutes,
                            channelIds: [...step.channelIds],
                            userIds: [...step.userIds],
                        })),
                    })
                    .pipe(Effect.map(toPolicyRow))
            )
        }

        updatePolicy(
            id: string,
            input: UpdatePolicyInput
        ): ReturnType<OnCallRepositoryShape['updatePolicy']> {
            return callIdentityNotifications((client) =>
                Effect.gen(function* () {
                    const row = yield* client.updatePolicy({
                        id,
                        input: {
                            ...(input.name === undefined
                                ? {}
                                : { name: input.name }),
                            ...(input.description === undefined
                                ? {}
                                : { description: input.description }),
                            ...(input.enabled === undefined
                                ? {}
                                : { enabled: input.enabled }),
                            ...(input.isDefault === undefined
                                ? {}
                                : { isDefault: input.isDefault }),
                            ...(input.scheduleId === undefined
                                ? {}
                                : { scheduleId: input.scheduleId }),
                            ...(input.repeatCount === undefined
                                ? {}
                                : { repeatCount: input.repeatCount }),
                            ...(input.repeatAfterMinutes === undefined
                                ? {}
                                : {
                                      repeatAfterMinutes:
                                          input.repeatAfterMinutes,
                                  }),
                            ...(input.steps === undefined
                                ? {}
                                : {
                                      steps: input.steps.map((step) => ({
                                          afterMinutes: step.afterMinutes,
                                          channelIds: [...step.channelIds],
                                          userIds: [...step.userIds],
                                      })),
                                  }),
                        },
                    })
                    return row === null ? null : toPolicyRow(row)
                })
            )
        }

        deletePolicy(
            id: string
        ): ReturnType<OnCallRepositoryShape['deletePolicy']> {
            return callIdentityNotifications((client) =>
                client.deletePolicy({ id })
            )
        }

        listUsers(
            limit: number
        ): ReturnType<OnCallRepositoryShape['listUsers']> {
            return callIdentityNotifications((client) =>
                client.listUsers({ limit })
            )
        }

        findUsersByIds(
            ids: readonly string[]
        ): ReturnType<OnCallRepositoryShape['findUsersByIds']> {
            return callIdentityNotifications((client) =>
                client.findUsersByIds({ ids: [...ids] })
            )
        }

        listChannels(): ReturnType<OnCallRepositoryShape['listChannels']> {
            return callIdentityNotifications((client) =>
                client.listOnCallChannels({})
            )
        }

        listEscalationStates(
            limit: number
        ): ReturnType<OnCallRepositoryShape['listEscalationStates']> {
            return callIdentityNotifications((client) =>
                client.listEscalationStates({ limit }).pipe(
                    Effect.map((rows) =>
                        rows.map((row) => ({
                            escalation: toEscalationRow(row.escalation),
                            policyName: row.policyName,
                            scheduleName: row.scheduleName,
                        }))
                    )
                )
            )
        }

        listEscalationEvents(
            limit: number
        ): ReturnType<OnCallRepositoryShape['listEscalationEvents']> {
            return callIdentityNotifications((client) =>
                client.listEscalationEvents({ limit }).pipe(
                    Effect.map((rows) =>
                        rows.map((row) => ({
                            event: toEscalationEventRow(row.event),
                            resourceKey: row.resourceKey,
                            eventType: row.eventType,
                            policyName: row.policyName,
                        }))
                    )
                )
            )
        }

        acknowledgeEscalationsForResource(
            resourceKey: string,
            userId: string,
            at: Date
        ): ReturnType<
            OnCallRepositoryShape['acknowledgeEscalationsForResource']
        > {
            return callIdentityNotifications((client) =>
                client.acknowledgeEscalationsForResource({
                    resourceKey,
                    userId,
                    at,
                })
            )
        }
    }
}
