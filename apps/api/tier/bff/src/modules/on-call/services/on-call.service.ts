import { Context, Effect } from 'effect'

import type {
    OnCallChannel,
    OnCallCurrent,
    OnCallEscalationEvent,
    OnCallEscalationState,
    OnCallMember,
    OnCallOverview,
    OnCallOverride,
    OnCallOverrideCreate,
    OnCallPolicy,
    OnCallPolicyCreate,
    OnCallPolicyUpdate,
    OnCallSchedule,
    OnCallScheduleCreate,
    OnCallScheduleUpdate,
} from '@deployer/bff-contracts'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { isValidRotationAnchor, isValidTimeZone, parseHandoffTime, resolveOnCall } from '@deployer/shared/core/modules/notifications/on-call/on-call'

import { OnCallRepository } from '../remote/on-call.repository'
import type {
    EscalationStepRow,
    OnCallChannelRow,
    OnCallMemberRow,
    OnCallOverrideRow,
    OnCallPolicyView,
    OnCallScheduleView,
    OnCallUserRow,
} from '../remote/types'

import { OnCallInvalidError, OnCallNotFoundError } from '../on-call.errors'

type Fault = StorageFailure | OnCallInvalidError | OnCallNotFoundError

const invalid = (reason: string): OnCallInvalidError =>
    new OnCallInvalidError({ reason })

const notFound = (entity: string, id: string): OnCallNotFoundError =>
    new OnCallNotFoundError({ entity, id })

const iso = (value: Date | null | undefined): string | null =>
    value === null || value === undefined ? null : value.toISOString()

const byPosition = <T extends { readonly position: number }>(
    rows: readonly T[]
): T[] => [...rows].sort((a, b) => a.position - b.position)

/** The ids a schedule, override or policy references, as plain arrays for the contract. */
const userMapOf = (
    users: readonly OnCallUserRow[]
): Map<string, OnCallUserRow> => new Map(users.map((user) => [user.id, user]))

const toMember = (
    member: OnCallMemberRow,
    users: Map<string, OnCallUserRow>
): OnCallMember => {
    const user = users.get(member.userId)
    return {
        userId: member.userId,
        name: user?.name ?? null,
        email: user?.email ?? null,
        position: member.position,
    }
}

const toSchedule = (
    view: OnCallScheduleView,
    users: Map<string, OnCallUserRow>
): OnCallSchedule => ({
    id: view.schedule.id,
    name: view.schedule.name,
    timezone: view.schedule.timezone,
    enabled: view.schedule.enabled,
    rotationAnchor: view.schedule.rotationAnchor,
    handoffWeekday: view.schedule.handoffWeekday,
    handoffTime: view.schedule.handoffTime,
    members: byPosition(view.members).map((member) => toMember(member, users)),
    createdAt: view.schedule.createdAt.toISOString(),
    updatedAt: view.schedule.updatedAt.toISOString(),
})

const toOverride = (
    row: OnCallOverrideRow,
    scheduleName: string,
    users: Map<string, OnCallUserRow>
): OnCallOverride => {
    const user = users.get(row.userId)
    return {
        id: row.id,
        scheduleId: row.scheduleId,
        scheduleName,
        userId: row.userId,
        userName: user?.name ?? null,
        email: user?.email ?? null,
        startsAt: row.startsAt.toISOString(),
        endsAt: row.endsAt.toISOString(),
        reason: row.reason,
        createdAt: row.createdAt.toISOString(),
    }
}

const toPolicyStep = (
    step: EscalationStepRow,
    users: Map<string, OnCallUserRow>,
    channels: Map<string, OnCallChannelRow>
): OnCallPolicy['steps'][number] => ({
    id: step.id,
    position: step.position,
    afterMinutes: step.afterMinutes,
    channelIds: [...step.channelIds],
    channelNames: step.channelIds.flatMap((id) => {
        const channel = channels.get(id)
        return channel === undefined ? [] : [channel.name]
    }),
    userIds: [...step.userIds],
    userNames: step.userIds.flatMap((id) => {
        const user = users.get(id)
        return user === undefined ? [] : [user.name]
    }),
})

const toPolicy = (
    view: OnCallPolicyView,
    users: Map<string, OnCallUserRow>,
    channels: Map<string, OnCallChannelRow>,
    schedules: Map<string, OnCallSchedule>
): OnCallPolicy => ({
    id: view.policy.id,
    name: view.policy.name,
    description: view.policy.description,
    enabled: view.policy.enabled,
    isDefault: view.policy.isDefault,
    scheduleId: view.policy.scheduleId,
    scheduleName:
        view.policy.scheduleId === null
            ? null
            : (schedules.get(view.policy.scheduleId)?.name ?? null),
    repeatCount: view.policy.repeatCount,
    repeatAfterMinutes: view.policy.repeatAfterMinutes,
    steps: byPosition(view.steps).map((step) =>
        toPolicyStep(step, users, channels)
    ),
    createdAt: view.policy.createdAt.toISOString(),
    updatedAt: view.policy.updatedAt.toISOString(),
})

/** A schedule definition the pure resolver accepts. */
const definitionOf = (view: OnCallScheduleView) => ({
    timezone: view.schedule.timezone,
    enabled: view.schedule.enabled,
    rotationAnchor: view.schedule.rotationAnchor,
    handoffWeekday: view.schedule.handoffWeekday,
    handoffTime: view.schedule.handoffTime,
})

const membersOf = (view: OnCallScheduleView) =>
    view.members.map((member) => ({
        userId: member.userId,
        position: member.position,
    }))

export type OnCallServiceShape = {
    readonly overview: () => Effect.Effect<
        OnCallOverview,
        StorageFailure,
        OnCallRepository
    >
    readonly createSchedule: (
        input: OnCallScheduleCreate
    ) => Effect.Effect<OnCallSchedule, Fault, OnCallRepository>
    readonly updateSchedule: (
        id: string,
        input: OnCallScheduleUpdate
    ) => Effect.Effect<OnCallSchedule, Fault, OnCallRepository>
    readonly deleteSchedule: (
        id: string
    ) => Effect.Effect<{ deleted: true }, Fault, OnCallRepository>
    readonly createOverride: (
        input: OnCallOverrideCreate
    ) => Effect.Effect<OnCallOverride, Fault, OnCallRepository>
    readonly deleteOverride: (
        id: string
    ) => Effect.Effect<{ deleted: true }, Fault, OnCallRepository>
    readonly createPolicy: (
        input: OnCallPolicyCreate
    ) => Effect.Effect<OnCallPolicy, Fault, OnCallRepository>
    readonly updatePolicy: (
        id: string,
        input: OnCallPolicyUpdate
    ) => Effect.Effect<OnCallPolicy, Fault, OnCallRepository>
    readonly deletePolicy: (
        id: string
    ) => Effect.Effect<{ deleted: true }, Fault, OnCallRepository>
}

/**
 * Settings → On-call.
 *
 * The rules here are the screen's write rules: a timezone must be an IANA zone, a
 * handoff must be a real wall-clock time, an enabled schedule must have at least one
 * known member, and a policy step that names neither a channel nor a user needs a
 * schedule to resolve its target. The pure resolver and the worker use the same
 * `resolveOnCall`; this service never re-implements the rotation.
 */
export class OnCallService extends Context.Service<
    OnCallService,
    OnCallServiceShape
>()('bff/OnCallService') {
    static readonly live = class OnCallServiceImpl implements OnCallServiceShape {
        overview(): Effect.Effect<
            OnCallOverview,
            StorageFailure,
            OnCallRepository
        > {
            return Effect.gen(function* () {
                const repository = yield* OnCallRepository
                const now = new Date()
                const [
                    schedules,
                    policies,
                    overrides,
                    users,
                    channels,
                    states,
                    events,
                ] = yield* Effect.all(
                    [
                        repository.listSchedulesWithMembers(),
                        repository.listPoliciesWithSteps(),
                        repository.listOverrides(null),
                        repository.listUsers(1000),
                        repository.listChannels(),
                        repository.listEscalationStates(50),
                        repository.listEscalationEvents(100),
                    ] as const,
                    { concurrency: 7 }
                )

                const userMap = userMapOf(users)
                const channelMap = new Map(
                    channels.map((channel) => [channel.id, channel])
                )
                const scheduleViews = schedules.map((view) =>
                    toSchedule(view, userMap)
                )
                const scheduleMap = new Map(
                    scheduleViews.map((schedule) => [schedule.id, schedule])
                )
                const overrideScheduleNames = new Map(
                    scheduleViews.map((schedule) => [
                        schedule.id,
                        schedule.name,
                    ])
                )
                const overridesBySchedule = new Map<
                    string,
                    OnCallOverrideRow[]
                >()
                for (const override of overrides) {
                    const list =
                        overridesBySchedule.get(override.scheduleId) ?? []
                    list.push(override)
                    overridesBySchedule.set(override.scheduleId, list)
                }

                const current: OnCallCurrent[] = schedules.map((view) => {
                    // Disabled schedules stay in the list so the screen can say why a
                    // rotation covers nobody; they resolve nobody regardless of members.
                    const resolved = view.schedule.enabled
                        ? resolveOnCall(
                              definitionOf(view),
                              membersOf(view),
                              overridesBySchedule.get(view.schedule.id) ?? [],
                              now
                          )
                        : null
                    const user =
                        resolved === null ? null : userMap.get(resolved.userId)
                    return {
                        scheduleId: view.schedule.id,
                        scheduleName: view.schedule.name,
                        timezone: view.schedule.timezone,
                        userId: resolved?.userId ?? null,
                        userName: user?.name ?? null,
                        email: user?.email ?? null,
                        source: resolved?.source ?? null,
                        since: iso(resolved?.since),
                        until: iso(resolved?.until),
                        overrideReason: resolved?.overrideReason ?? null,
                    } satisfies OnCallCurrent
                })

                return {
                    schedules: scheduleViews,
                    overrides: overrides.map((row) =>
                        toOverride(
                            row,
                            overrideScheduleNames.get(row.scheduleId) ?? '',
                            userMap
                        )
                    ),
                    policies: policies.map((view) =>
                        toPolicy(view, userMap, channelMap, scheduleMap)
                    ),
                    current,
                    directory: users.map((user) => ({
                        id: user.id,
                        name: user.name,
                        email: user.email,
                    })),
                    channels: channels.map((channel) => ({
                        id: channel.id,
                        name: channel.name,
                        kind: channel.kind as OnCallChannel['kind'],
                    })),
                    escalations: states.map(
                        (row) =>
                            ({
                                id: row.escalation.id,
                                notificationIncidentId:
                                    row.escalation.notificationIncidentId,
                                resourceKey: row.escalation.resourceKey,
                                eventType: row.escalation.eventType,
                                policyId: row.escalation.policyId,
                                policyName: row.policyName,
                                scheduleId: row.escalation.scheduleId,
                                scheduleName: row.scheduleName,
                                status: row.escalation.status,
                                cycle: row.escalation.cycle,
                                cycleStartedAt:
                                    row.escalation.cycleStartedAt.toISOString(),
                                nextDueAt: iso(row.escalation.nextDueAt),
                                lastDispatchedAt: iso(
                                    row.escalation.lastDispatchedAt
                                ),
                                acknowledgedAt: iso(
                                    row.escalation.acknowledgedAt
                                ),
                                acknowledgedBy: row.escalation.acknowledgedBy,
                                resolvedAt: iso(row.escalation.resolvedAt),
                                stoppedAt: iso(row.escalation.stoppedAt),
                                stopReason: row.escalation.stopReason,
                                createdAt:
                                    row.escalation.createdAt.toISOString(),
                            }) satisfies OnCallEscalationState
                    ),
                    events: events.map(
                        (row) =>
                            ({
                                id: row.event.id,
                                escalationId: row.event.escalationId,
                                resourceKey: row.resourceKey,
                                eventType: row.eventType,
                                policyName: row.policyName,
                                stepPosition: row.event.stepPosition,
                                cycle: row.event.cycle,
                                status: row.event.status,
                                scheduledFor:
                                    row.event.scheduledFor.toISOString(),
                                attemptedAt: iso(row.event.attemptedAt),
                                channelIds: [...row.event.channelIds],
                                userIds: [...row.event.userIds],
                                error: row.event.error,
                                createdAt: row.event.createdAt.toISOString(),
                            }) satisfies OnCallEscalationEvent
                    ),
                    generatedAt: new Date().toISOString(),
                }
            })
        }

        private validateSchedule(values: {
            readonly name: string
            readonly timezone: string
            readonly enabled: boolean
            readonly rotationAnchor: string
            readonly handoffWeekday: number
            readonly handoffTime: string
            readonly memberIds: readonly string[]
        }): Effect.Effect<
            void,
            OnCallInvalidError | StorageFailure,
            OnCallRepository
        > {
            return Effect.gen(function* () {
                const repository = yield* OnCallRepository
                if (values.name.trim() === '')
                    return yield* invalid('a schedule needs a name')
                if (!isValidTimeZone(values.timezone))
                    return yield* invalid(
                        `'${values.timezone}' is not a known IANA timezone`
                    )
                if (!isValidRotationAnchor(values.rotationAnchor))
                    return yield* invalid(
                        'the rotation anchor must be a real date (YYYY-MM-DD)'
                    )
                if (
                    !Number.isInteger(values.handoffWeekday) ||
                    values.handoffWeekday < 0 ||
                    values.handoffWeekday > 6
                )
                    return yield* invalid('the handoff weekday must be 0–6')
                if (parseHandoffTime(values.handoffTime) === null)
                    return yield* invalid(
                        'the handoff time must be local HH:mm'
                    )
                const memberIds = [...values.memberIds]
                if (new Set(memberIds).size !== memberIds.length)
                    return yield* invalid(
                        'a person can appear only once in a rotation'
                    )
                if (values.enabled && memberIds.length === 0)
                    return yield* invalid(
                        'an enabled schedule needs at least one member'
                    )
                if (memberIds.length > 0) {
                    const users = yield* repository.findUsersByIds(memberIds)
                    if (users.length !== memberIds.length)
                        return yield* invalid(
                            'every rotation member must be an existing user'
                        )
                }
            })
        }

        createSchedule(
            input: OnCallScheduleCreate
        ): Effect.Effect<OnCallSchedule, Fault, OnCallRepository> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* OnCallRepository
                yield* this.validateSchedule(input)
                const row = yield* repository.createSchedule(input)
                const view = yield* repository.findScheduleWithMembers(row.id)
                if (view === null)
                    return yield* notFound('on-call schedule', row.id)
                const users = userMapOf(
                    yield* repository.findUsersByIds(
                        view.members.map((member) => member.userId)
                    )
                )
                return toSchedule(view, users)
            })
        }

        updateSchedule(
            id: string,
            input: OnCallScheduleUpdate
        ): Effect.Effect<OnCallSchedule, Fault, OnCallRepository> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* OnCallRepository
                const existing = yield* repository.findScheduleWithMembers(id)
                if (existing === null)
                    return yield* notFound('on-call schedule', id)
                const memberIds =
                    input.memberIds ??
                    byPosition(existing.members).map((member) => member.userId)
                const merged = {
                    name: input.name ?? existing.schedule.name,
                    timezone: input.timezone ?? existing.schedule.timezone,
                    enabled: input.enabled ?? existing.schedule.enabled,
                    rotationAnchor:
                        input.rotationAnchor ??
                        existing.schedule.rotationAnchor,
                    handoffWeekday:
                        input.handoffWeekday ??
                        existing.schedule.handoffWeekday,
                    handoffTime:
                        input.handoffTime ?? existing.schedule.handoffTime,
                    memberIds,
                }
                yield* this.validateSchedule(merged)
                const row = yield* repository.updateSchedule(id, {
                    ...input,
                    memberIds,
                })
                if (row === null) return yield* notFound('on-call schedule', id)
                const view = yield* repository.findScheduleWithMembers(id)
                if (view === null)
                    return yield* notFound('on-call schedule', id)
                const users = userMapOf(
                    yield* repository.findUsersByIds(
                        view.members.map((member) => member.userId)
                    )
                )
                return toSchedule(view, users)
            })
        }

        deleteSchedule(
            id: string
        ): Effect.Effect<{ deleted: true }, Fault, OnCallRepository> {
            return Effect.gen(function* () {
                const repository = yield* OnCallRepository
                const deleted = yield* repository.deleteSchedule(id)
                if (!deleted) return yield* notFound('on-call schedule', id)
                return { deleted: true as const }
            })
        }

        createOverride(
            input: OnCallOverrideCreate
        ): Effect.Effect<OnCallOverride, Fault, OnCallRepository> {
            return Effect.gen(function* () {
                const repository = yield* OnCallRepository
                const schedule = yield* repository.findScheduleWithMembers(
                    input.scheduleId
                )
                if (schedule === null)
                    return yield* notFound('on-call schedule', input.scheduleId)
                const startsAt = new Date(input.startsAt)
                const endsAt = new Date(input.endsAt)
                if (
                    !Number.isFinite(startsAt.getTime()) ||
                    !Number.isFinite(endsAt.getTime()) ||
                    endsAt <= startsAt
                )
                    return yield* invalid(
                        'an override needs a start before its end'
                    )
                const users = yield* repository.findUsersByIds([input.userId])
                const user = users[0]
                if (user === undefined)
                    return yield* invalid(
                        'the override must name an existing user'
                    )
                const row = yield* repository.createOverride({
                    scheduleId: input.scheduleId,
                    userId: input.userId,
                    startsAt,
                    endsAt,
                    reason: input.reason ?? null,
                    createdBy: null,
                })
                return toOverride(row, schedule.schedule.name, userMapOf(users))
            })
        }

        deleteOverride(
            id: string
        ): Effect.Effect<{ deleted: true }, Fault, OnCallRepository> {
            return Effect.gen(function* () {
                const repository = yield* OnCallRepository
                const deleted = yield* repository.deleteOverride(id)
                if (!deleted) return yield* notFound('on-call override', id)
                return { deleted: true as const }
            })
        }

        private validatePolicy(input: {
            readonly enabled: boolean
            readonly scheduleId: string | null
            readonly steps: readonly {
                readonly afterMinutes: number
                readonly channelIds: readonly string[]
                readonly userIds: readonly string[]
            }[]
        }): Effect.Effect<
            void,
            OnCallInvalidError | StorageFailure,
            OnCallRepository
        > {
            return Effect.gen(function* () {
                const repository = yield* OnCallRepository
                if (input.enabled && input.steps.length === 0)
                    return yield* invalid(
                        'an enabled policy needs at least one step'
                    )
                if (input.scheduleId !== null) {
                    const schedule = yield* repository.findScheduleWithMembers(
                        input.scheduleId
                    )
                    if (schedule === null)
                        return yield* invalid(
                            'the policy names an unknown schedule'
                        )
                }
                let previous = -1
                const channelIds = new Set<string>()
                const userIds = new Set<string>()
                for (const step of input.steps) {
                    if (step.afterMinutes < previous)
                        return yield* invalid(
                            'step delays must be non-decreasing'
                        )
                    previous = step.afterMinutes
                    if (
                        new Set(step.channelIds).size !== step.channelIds.length
                    )
                        return yield* invalid(
                            'a step cannot name the same channel twice'
                        )
                    if (new Set(step.userIds).size !== step.userIds.length)
                        return yield* invalid(
                            'a step cannot name the same person twice'
                        )
                    for (const channelId of step.channelIds)
                        channelIds.add(channelId)
                    for (const userId of step.userIds) userIds.add(userId)
                    if (
                        step.channelIds.length === 0 &&
                        step.userIds.length === 0 &&
                        input.scheduleId === null
                    )
                        return yield* invalid(
                            'a step with no channel or user needs a schedule to resolve the on-call member'
                        )
                }
                const channels = yield* repository.listChannels()
                const knownChannels = new Set(
                    channels.map((channel) => channel.id)
                )
                for (const channelId of channelIds) {
                    if (!knownChannels.has(channelId))
                        return yield* invalid(
                            `channel '${channelId}' was not found`
                        )
                }
                const users =
                    userIds.size === 0
                        ? []
                        : yield* repository.findUsersByIds([...userIds])
                if (users.length !== userIds.size)
                    return yield* invalid(
                        'every policy user must be an existing user'
                    )
            })
        }

        createPolicy(
            input: OnCallPolicyCreate
        ): Effect.Effect<OnCallPolicy, Fault, OnCallRepository> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* OnCallRepository
                yield* this.validatePolicy({
                    enabled: input.enabled,
                    scheduleId: input.scheduleId,
                    steps: input.steps,
                })
                const row = yield* repository.createPolicy({
                    name: input.name,
                    description: input.description ?? null,
                    enabled: input.enabled,
                    isDefault: input.isDefault,
                    scheduleId: input.scheduleId,
                    repeatCount: input.repeatCount,
                    repeatAfterMinutes: input.repeatAfterMinutes,
                    steps: input.steps,
                })
                return yield* this.policyById(repository, row.id)
            })
        }

        updatePolicy(
            id: string,
            input: OnCallPolicyUpdate
        ): Effect.Effect<OnCallPolicy, Fault, OnCallRepository> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* OnCallRepository
                const existing = yield* repository.findPolicyWithSteps(id)
                if (existing === null)
                    return yield* notFound('escalation policy', id)
                const steps =
                    input.steps ??
                    byPosition(existing.steps).map((step) => ({
                        afterMinutes: step.afterMinutes,
                        channelIds: step.channelIds,
                        userIds: step.userIds,
                    }))
                const scheduleId =
                    input.scheduleId === undefined
                        ? existing.policy.scheduleId
                        : input.scheduleId
                yield* this.validatePolicy({
                    enabled: input.enabled ?? existing.policy.enabled,
                    scheduleId,
                    steps,
                })
                const row = yield* repository.updatePolicy(id, {
                    ...input,
                    ...(input.steps === undefined ? {} : { steps }),
                })
                if (row === null)
                    return yield* notFound('escalation policy', id)
                return yield* this.policyById(repository, id)
            })
        }

        deletePolicy(
            id: string
        ): Effect.Effect<{ deleted: true }, Fault, OnCallRepository> {
            return Effect.gen(function* () {
                const repository = yield* OnCallRepository
                const deleted = yield* repository.deletePolicy(id)
                if (!deleted) return yield* notFound('escalation policy', id)
                return { deleted: true as const }
            })
        }

        private policyById(
            repository: Context.Service.Shape<typeof OnCallRepository>,
            id: string
        ): Effect.Effect<
            OnCallPolicy,
            StorageFailure | OnCallNotFoundError,
            OnCallRepository
        > {
            return Effect.gen(function* () {
                const view = yield* repository.findPolicyWithSteps(id)
                if (view === null)
                    return yield* notFound('escalation policy', id)
                const [users, channels, schedules] = yield* Effect.all(
                    [
                        repository.listUsers(1000),
                        repository.listChannels(),
                        repository.listSchedulesWithMembers(),
                    ] as const,
                    { concurrency: 3 }
                )
                const scheduleMap = new Map(
                    schedules.map((schedule) => [
                        schedule.schedule.id,
                        toSchedule(schedule, userMapOf(users)),
                    ])
                )
                return toPolicy(
                    view,
                    userMapOf(users),
                    new Map(channels.map((channel) => [channel.id, channel])),
                    scheduleMap
                )
            })
        }
    }
}
