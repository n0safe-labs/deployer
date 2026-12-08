import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * On-call schedules and escalation policies — Settings → On-call.
 *
 * The screen owns three editable things (schedules, overrides, policies) and two
 * read-only views (who is on call now, what the escalation worker attempted).
 * The schedule timezone is an IANA zone and the handoff is a LOCAL date/time; the
 * server, not the browser, decides the instant.
 *
 * ── WHY THE OVERVIEW IS ONE READ ────────────────────────────────────────────
 * A schedule, its members, the policy that references it and the escalation
 * history all explain one page. Reading them together means the page cannot show
 * a schedule from before a save beside a policy from after it.
 */

export const onCallUserSchema = z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
})
export type OnCallUser = z.output<typeof onCallUserSchema>

export const onCallChannelSchema = z.object({
    id: z.string(),
    name: z.string(),
    kind: z.enum([
        'slack',
        'discord',
        'webhook',
        'push',
        'email',
        'ntfy',
        'gotify',
        'pushover',
        'mattermost',
        'teams',
        'lark',
        'resend',
        'apprise',
    ]),
})
export type OnCallChannel = z.output<typeof onCallChannelSchema>

export const onCallMemberSchema = z.object({
    userId: z.string(),
    name: z.string().nullable(),
    email: z.string().nullable(),
    position: z.number().int().nonnegative(),
})
export type OnCallMember = z.output<typeof onCallMemberSchema>

export const onCallScheduleSchema = z.object({
    id: z.string(),
    name: z.string(),
    /** IANA zone (`Europe/Paris`). */
    timezone: z.string(),
    enabled: z.boolean(),
    /** Local calendar date (`YYYY-MM-DD`) of the first rotation week. */
    rotationAnchor: z.string(),
    /** 0 = Sunday … 6 = Saturday. */
    handoffWeekday: z.number().int().min(0).max(6),
    /** Local `HH:mm`. */
    handoffTime: z.string(),
    members: z.array(onCallMemberSchema),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type OnCallSchedule = z.output<typeof onCallScheduleSchema>

export const onCallOverrideSchema = z.object({
    id: z.string(),
    scheduleId: z.string(),
    scheduleName: z.string(),
    userId: z.string(),
    userName: z.string().nullable(),
    email: z.string().nullable(),
    startsAt: z.string(),
    endsAt: z.string(),
    reason: z.string().nullable(),
    createdAt: z.string(),
})
export type OnCallOverride = z.output<typeof onCallOverrideSchema>

export const onCallCurrentSchema = z.object({
    scheduleId: z.string(),
    scheduleName: z.string(),
    timezone: z.string(),
    /** Null when the rotation has no members or resolves to nobody. */
    userId: z.string().nullable(),
    userName: z.string().nullable(),
    email: z.string().nullable(),
    source: z.enum(['rotation', 'override']).nullable(),
    since: z.string().nullable(),
    until: z.string().nullable(),
    overrideReason: z.string().nullable(),
})
export type OnCallCurrent = z.output<typeof onCallCurrentSchema>

export const onCallPolicyStepSchema = z.object({
    id: z.string(),
    position: z.number().int().nonnegative(),
    /** Minutes after the cycle start (the incident opened for cycle 0). */
    afterMinutes: z.number().int().nonnegative(),
    channelIds: z.array(z.string()),
    channelNames: z.array(z.string()),
    userIds: z.array(z.string()),
    userNames: z.array(z.string()),
})
export type OnCallPolicyStep = z.output<typeof onCallPolicyStepSchema>

export const onCallPolicySchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    enabled: z.boolean(),
    /** The policy the escalation worker applies to a new incident. */
    isDefault: z.boolean(),
    scheduleId: z.string().nullable(),
    scheduleName: z.string().nullable(),
    /** Extra passes through the steps; 0 means one pass. */
    repeatCount: z.number().int().nonnegative(),
    /** Minutes between the last step of a cycle and the first of the next. */
    repeatAfterMinutes: z.number().int().nonnegative(),
    steps: z.array(onCallPolicyStepSchema),
    createdAt: z.string(),
    updatedAt: z.string(),
})
export type OnCallPolicy = z.output<typeof onCallPolicySchema>

export const onCallEscalationStateSchema = z.object({
    id: z.string(),
    notificationIncidentId: z.string(),
    resourceKey: z.string(),
    eventType: z.string(),
    policyId: z.string().nullable(),
    policyName: z.string().nullable(),
    scheduleId: z.string().nullable(),
    scheduleName: z.string().nullable(),
    status: z.enum([
        'active',
        'acknowledged',
        'resolved',
        'exhausted',
        'stopped',
    ]),
    cycle: z.number().int().nonnegative(),
    cycleStartedAt: z.string(),
    nextDueAt: z.string().nullable(),
    lastDispatchedAt: z.string().nullable(),
    acknowledgedAt: z.string().nullable(),
    acknowledgedBy: z.string().nullable(),
    resolvedAt: z.string().nullable(),
    stoppedAt: z.string().nullable(),
    stopReason: z.string().nullable(),
    createdAt: z.string(),
})
export type OnCallEscalationState = z.output<typeof onCallEscalationStateSchema>

export const onCallEscalationEventSchema = z.object({
    id: z.string(),
    escalationId: z.string(),
    resourceKey: z.string(),
    eventType: z.string(),
    policyName: z.string().nullable(),
    stepPosition: z.number().int().nonnegative(),
    cycle: z.number().int().nonnegative(),
    status: z.enum([
        'delivering',
        'delivered',
        'partial',
        'failed',
        'no_target',
    ]),
    scheduledFor: z.string(),
    attemptedAt: z.string().nullable(),
    channelIds: z.array(z.string()),
    userIds: z.array(z.string()),
    error: z.string().nullable(),
    createdAt: z.string(),
})
export type OnCallEscalationEvent = z.output<typeof onCallEscalationEventSchema>

export const onCallOverviewSchema = z.object({
    schedules: z.array(onCallScheduleSchema),
    overrides: z.array(onCallOverrideSchema),
    policies: z.array(onCallPolicySchema),
    current: z.array(onCallCurrentSchema),
    directory: z.array(onCallUserSchema),
    channels: z.array(onCallChannelSchema),
    /** Active and recently finished escalations, newest first. */
    escalations: z.array(onCallEscalationStateSchema),
    /** Attempt history, bounded by the server (newest first). */
    events: z.array(onCallEscalationEventSchema),
    generatedAt: z.string(),
})
export type OnCallOverview = z.output<typeof onCallOverviewSchema>

export const onCallScheduleCreateSchema = z.object({
    name: z.string().trim().min(1).max(120),
    timezone: z.string().trim().min(1).max(100),
    enabled: z.boolean().default(true),
    rotationAnchor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    handoffWeekday: z.number().int().min(0).max(6).default(1),
    handoffTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    /** Rotation order; position is the array index. */
    memberIds: z.array(z.string().min(1)).max(100).default([]),
})
export type OnCallScheduleCreate = z.output<typeof onCallScheduleCreateSchema>

export const onCallScheduleUpdateSchema = onCallScheduleCreateSchema.partial()
export type OnCallScheduleUpdate = z.output<typeof onCallScheduleUpdateSchema>

export const onCallOverrideCreateSchema = z.object({
    scheduleId: z.string().min(1),
    userId: z.string().min(1),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    reason: z.string().trim().max(500).optional(),
})
export type OnCallOverrideCreate = z.output<typeof onCallOverrideCreateSchema>

export const onCallPolicyStepInputSchema = z.object({
    afterMinutes: z.number().int().min(0).max(10_080),
    channelIds: z.array(z.string().min(1)).max(20).default([]),
    userIds: z.array(z.string().min(1)).max(50).default([]),
})
export type OnCallPolicyStepInput = z.output<typeof onCallPolicyStepInputSchema>

export const onCallPolicyCreateSchema = z.object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).nullable().optional(),
    enabled: z.boolean().default(true),
    isDefault: z.boolean().default(false),
    scheduleId: z.string().min(1).nullable().default(null),
    repeatCount: z.number().int().min(0).max(10).default(0),
    repeatAfterMinutes: z.number().int().min(0).max(1440).default(0),
    steps: z.array(onCallPolicyStepInputSchema).max(20).default([]),
})
export type OnCallPolicyCreate = z.output<typeof onCallPolicyCreateSchema>

export const onCallPolicyUpdateSchema = onCallPolicyCreateSchema.partial()
export type OnCallPolicyUpdate = z.output<typeof onCallPolicyUpdateSchema>

export const onCallDeleteResultSchema = z.object({ deleted: z.literal(true) })

const overviewOps = standard.zod(onCallOverviewSchema, 'onCallOverview')
const scheduleCreateOps = standard.zod(
    onCallScheduleSchema,
    'onCallScheduleCreate'
)
const scheduleUpdateOps = standard.zod(
    onCallScheduleSchema,
    'onCallScheduleUpdate'
)
const overrideCreateOps = standard.zod(
    onCallOverrideSchema,
    'onCallOverrideCreate'
)
const policyCreateOps = standard.zod(onCallPolicySchema, 'onCallPolicyCreate')
const policyUpdateOps = standard.zod(onCallPolicySchema, 'onCallPolicyUpdate')
const deleteOps = standard.zod(onCallDeleteResultSchema, 'onCallDelete')

export const onCallOverviewContract = overviewOps
    .read()
    .path('/on-call')
    .input(z.object({}))
    .output(onCallOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const onCallScheduleCreateContract = scheduleCreateOps
    .create()
    .path('/on-call/schedules')
    .input((b) => b.body(onCallScheduleCreateSchema))
    .output(onCallScheduleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const onCallScheduleUpdateContract = scheduleUpdateOps
    .patch()
    .path('/on-call/schedules/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .body(onCallScheduleUpdateSchema)
    )
    .output(onCallScheduleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const onCallScheduleDeleteContract = deleteOps
    .delete()
    .path('/on-call/schedules/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(onCallDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const onCallOverrideCreateContract = overrideCreateOps
    .create()
    .path('/on-call/overrides')
    .input((b) => b.body(onCallOverrideCreateSchema))
    .output(onCallOverrideSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const onCallOverrideDeleteContract = deleteOps
    .delete()
    .path('/on-call/overrides/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(onCallDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const onCallPolicyCreateContract = policyCreateOps
    .create()
    .path('/on-call/policies')
    .input((b) => b.body(onCallPolicyCreateSchema))
    .output(onCallPolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const onCallPolicyUpdateContract = policyUpdateOps
    .patch()
    .path('/on-call/policies/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .body(onCallPolicyUpdateSchema)
    )
    .output(onCallPolicySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const onCallPolicyDeleteContract = deleteOps
    .delete()
    .path('/on-call/policies/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(onCallDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const onCallContract = oc.router({
    overview: onCallOverviewContract,
    createSchedule: onCallScheduleCreateContract,
    updateSchedule: onCallScheduleUpdateContract,
    deleteSchedule: onCallScheduleDeleteContract,
    createOverride: onCallOverrideCreateContract,
    deleteOverride: onCallOverrideDeleteContract,
    createPolicy: onCallPolicyCreateContract,
    updatePolicy: onCallPolicyUpdateContract,
    deletePolicy: onCallPolicyDeleteContract,
})

export type OnCallContract = typeof onCallContract
