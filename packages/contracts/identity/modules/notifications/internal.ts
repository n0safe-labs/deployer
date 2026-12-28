import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Peer-only identity notification control surface.
 *
 * Identity owns every notification/alert/on-call table (`notification_channels`,
 * `notification_incidents`, `notification_deliveries`, `notification_preferences`,
 * `notification_digest_queue`, `maintenance_windows`, `alert_rules`,
 * `alert_rule_states`, `alert_silences`, on-call schedules/overrides/policies/
 * escalations/events). The BFF verified its caller; these procedures let it use
 * the same shared repositories and dispatcher instead of opening a second
 * connection to those tables.
 *
 * Every call needs a signed system-actor claim addressed to `identity`. Rows keep
 * the exact stored shapes (dates coerced on the wire, JSON columns typed where the
 * schema names them and open where the column is open). Channel rows keep the
 * existing stored fields the BFF's readiness/model code consumes; credentials are
 * never logged by the host or the contract.
 */

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

const operation = (name: string) => standard.zod(z.object({}), name)

export const identityNotificationsSeveritySchema = z.enum([
    'critical',
    'warning',
    'info',
    'resolved',
])

export const identityNotificationsChannelKindSchema = z.enum([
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
])

export const identityNotificationsChannelEventRuleSchema = z.object({
    enabled: z.boolean(),
    minSeverity: identityNotificationsSeveritySchema.optional(),
})

export const identityNotificationsChannelConfigSchema = z.object({
    userIds: z.array(z.string()).optional(),
    recipients: z.array(z.string()).optional(),
    topic: z.string().optional(),
    priority: z.number().optional(),
    tags: z.array(z.string()).optional(),
    channel: z.string().optional(),
    username: z.string().optional(),
    from: z.string().optional(),
    urls: z.array(z.string()).optional(),
    tag: z.string().optional(),
    eventRules: z
        .record(z.string(), identityNotificationsChannelEventRuleSchema)
        .optional(),
    severityThreshold: identityNotificationsSeveritySchema
        .nullable()
        .optional(),
})

export const identityNotificationsChannelSecretsSchema = z.object({
    token: z.string().optional(),
    userKey: z.string().optional(),
    apiKey: z.string().optional(),
    larkSecret: z.string().optional(),
    urls: z.array(z.string()).optional(),
})

export const identityNotificationsChannelRowSchema = z.object({
    id: z.uuid(),
    scope: z.enum(['platform', 'project']),
    projectId: z.uuid().nullable(),
    kind: identityNotificationsChannelKindSchema,
    name: z.string(),
    target: z.string().nullable(),
    signingSecret: z.string().nullable(),
    secrets: z.string().nullable(),
    config: identityNotificationsChannelConfigSchema,
    eventTypes: z.array(z.string()),
    enabled: z.boolean(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type IdentityNotificationsChannelRow = z.infer<
    typeof identityNotificationsChannelRowSchema
>

export const identityNotificationsNewChannelInputSchema = z.object({
    scope: z.enum(['platform', 'project']),
    projectId: z.string().nullable(),
    kind: identityNotificationsChannelKindSchema,
    name: z.string(),
    target: z.string().nullable(),
    signingSecret: z.string().nullable(),
    secrets: identityNotificationsChannelSecretsSchema,
    config: identityNotificationsChannelConfigSchema,
    eventTypes: z.array(z.string()),
    enabled: z.boolean(),
})

export type IdentityNotificationsNewChannelInput = z.infer<
    typeof identityNotificationsNewChannelInputSchema
>

export const identityNotificationsChannelPatchSchema = z.object({
    kind: identityNotificationsChannelKindSchema.optional(),
    name: z.string().optional(),
    target: z.string().nullable().optional(),
    signingSecret: z.string().nullable().optional(),
    secrets: identityNotificationsChannelSecretsSchema.optional(),
    config: identityNotificationsChannelConfigSchema.optional(),
    eventTypes: z.array(z.string()).optional(),
    enabled: z.boolean().optional(),
})

export type IdentityNotificationsChannelPatch = z.infer<
    typeof identityNotificationsChannelPatchSchema
>

export const identityNotificationsDeliveryRecordSchema = z.object({
    eventId: z.string(),
    channelId: z.string(),
    incidentId: z.string().nullable(),
    ruleId: z.string().nullable().optional(),
    status: z.enum(['delivered', 'failed', 'suppressed']),
    statusCode: z.number().int().nullable().optional(),
    error: z.string().nullable().optional(),
    attempts: z.number().int().nullable().optional(),
})

export type IdentityNotificationsDeliveryRecord = z.infer<
    typeof identityNotificationsDeliveryRecordSchema
>

export const identityNotificationsDeliveryQuerySchema = z.object({
    limit: z.number().int(),
    channelId: z.string().nullable(),
    before: z.object({ id: z.string() }).nullable(),
})

export type IdentityNotificationsDeliveryQuery = z.infer<
    typeof identityNotificationsDeliveryQuerySchema
>

export const identityNotificationsDeliveryAttemptRowSchema = z.object({
    id: z.uuid(),
    channelId: z.uuid(),
    channelName: z.string().nullable(),
    eventType: z.string().nullable(),
    status: z.enum(['delivered', 'failed', 'suppressed']),
    statusCode: z.number().int().nullable(),
    error: z.string().nullable(),
    attempts: z.number().int(),
    createdAt: z.coerce.date(),
})

export type IdentityNotificationsDeliveryAttemptRow = z.infer<
    typeof identityNotificationsDeliveryAttemptRowSchema
>

export const identityNotificationsResolveEventContextInputSchema = z.object({
    projectId: z.unknown().optional(),
    serviceId: z.unknown().optional(),
    deploymentId: z.unknown().optional(),
    alertConfig: z.unknown().optional(),
})

export type IdentityNotificationsResolveEventContextInput = z.infer<
    typeof identityNotificationsResolveEventContextInputSchema
>

export const identityNotificationsServiceHealthAlertConfigSchema = z.object({
    alertOnFailure: z.boolean().optional(),
    alertWebhookUrl: z.string().nullable().optional(),
    alertEmail: z.string().nullable().optional(),
})

export const identityNotificationsEventContextSchema = z.object({
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    environment: z.string().nullable(),
    environmentId: z.string().nullable(),
    serviceName: z.string().nullable(),
    alertConfig: identityNotificationsServiceHealthAlertConfigSchema
        .nullable()
        .optional(),
})

export type IdentityNotificationsEventContext = z.infer<
    typeof identityNotificationsEventContextSchema
>

export const identityNotificationsPreferenceRowSchema = z.object({
    id: z.uuid(),
    userId: z.string(),
    enabled: z.boolean(),
    emailEnabled: z.boolean(),
    eventTypes: z.array(z.string()),
    minSeverity: z.enum(['critical', 'warning', 'info']).nullable(),
    quietHoursEnabled: z.boolean(),
    quietHoursStart: z.string(),
    quietHoursEnd: z.string(),
    quietHoursTimezone: z.string(),
    quietHoursAllowCritical: z.boolean(),
    digestCadence: z.enum(['immediate', 'hourly', 'daily']),
    digestHour: z.number().int(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type IdentityNotificationsPreferenceRow = z.infer<
    typeof identityNotificationsPreferenceRowSchema
>

export const identityNotificationsPreferencePatchSchema = z.object({
    enabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
    eventTypes: z.array(z.string()).optional(),
    minSeverity: z.enum(['critical', 'warning', 'info']).nullable().optional(),
    quietHoursEnabled: z.boolean().optional(),
    quietHoursStart: z.string().optional(),
    quietHoursEnd: z.string().optional(),
    quietHoursTimezone: z.string().optional(),
    quietHoursAllowCritical: z.boolean().optional(),
    digestCadence: z.enum(['immediate', 'hourly', 'daily']).optional(),
    digestHour: z.number().int().optional(),
})

export type IdentityNotificationsPreferencePatch = z.infer<
    typeof identityNotificationsPreferencePatchSchema
>

export const identityNotificationsMaintenanceWindowRowSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    scope: z.enum(['platform', 'project', 'service', 'node']),
    projectId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    nodeId: z.string().nullable(),
    scheduleKind: z.enum(['one_off', 'recurring']),
    startsAt: z.coerce.date().nullable(),
    endsAt: z.coerce.date().nullable(),
    days: z.array(z.number().int()),
    fromTime: z.string(),
    toTime: z.string(),
    timezone: z.string(),
    suppressNotifications: z.boolean(),
    deploymentAction: z.enum(['allow', 'block', 'queue']),
    enabled: z.boolean(),
    reason: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type IdentityNotificationsMaintenanceWindowRow = z.infer<
    typeof identityNotificationsMaintenanceWindowRowSchema
>

export const identityNotificationsMaintenanceWindowWriteSchema = z.object({
    name: z.string(),
    scope: z.enum(['platform', 'project', 'service', 'node']),
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    nodeId: z.string().nullable(),
    scheduleKind: z.enum(['one_off', 'recurring']),
    startsAt: z.coerce.date().nullable(),
    endsAt: z.coerce.date().nullable(),
    days: z.array(z.number().int()),
    from: z.string(),
    to: z.string(),
    timezone: z.string(),
    suppressNotifications: z.boolean(),
    deploymentAction: z.enum(['allow', 'block', 'queue']),
    enabled: z.boolean(),
    reason: z.string().nullable(),
    createdBy: z.string().nullable(),
})

export type IdentityNotificationsMaintenanceWindowWrite = z.infer<
    typeof identityNotificationsMaintenanceWindowWriteSchema
>

export const identityNotificationsMaintenanceWindowPatchSchema =
    identityNotificationsMaintenanceWindowWriteSchema.partial()

export type IdentityNotificationsMaintenanceWindowPatch = z.infer<
    typeof identityNotificationsMaintenanceWindowPatchSchema
>

export const identityNotificationsAlertRuleRoutingSchema = z.object({
    channelIds: z.array(z.string()),
    allChannels: z.boolean(),
})

export const identityNotificationsAlertRuleRowSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    scope: z.enum(['platform', 'project', 'service']),
    projectId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    environmentId: z.uuid().nullable(),
    conditionKind: z.enum([
        'event',
        'metric',
        'health',
        'slo',
        'budget',
        'engine',
    ]),
    eventType: z.string().nullable(),
    metric: z.string().nullable(),
    comparator: z.enum(['gt', 'gte', 'lt', 'lte', 'eq', 'neq']).nullable(),
    threshold: z.number().nullable(),
    durationSeconds: z.number().int(),
    severity: z.enum(['critical', 'warning', 'info']),
    routing: identityNotificationsAlertRuleRoutingSchema,
    labels: z.record(z.string(), z.string()),
    cooldownSeconds: z.number().int(),
    enabled: z.boolean(),
    createdBy: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type IdentityNotificationsAlertRuleRow = z.infer<
    typeof identityNotificationsAlertRuleRowSchema
>

export const identityNotificationsAlertRuleWriteSchema = z.object({
    name: z.string(),
    description: z.string().nullable(),
    scope: z.enum(['platform', 'project', 'service']),
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    environmentId: z.string().nullable(),
    conditionKind: z.enum([
        'event',
        'metric',
        'health',
        'slo',
        'budget',
        'engine',
    ]),
    eventType: z.string().nullable(),
    metric: z.string().nullable(),
    comparator: z.enum(['gt', 'gte', 'lt', 'lte', 'eq', 'neq']).nullable(),
    threshold: z.number().nullable(),
    durationSeconds: z.number().int(),
    severity: z.enum(['critical', 'warning', 'info']),
    routing: identityNotificationsAlertRuleRoutingSchema,
    labels: z.record(z.string(), z.string()),
    cooldownSeconds: z.number().int(),
    enabled: z.boolean(),
    createdBy: z.string().nullable(),
})

export type IdentityNotificationsAlertRuleWrite = z.infer<
    typeof identityNotificationsAlertRuleWriteSchema
>

export const identityNotificationsAlertRulePatchSchema =
    identityNotificationsAlertRuleWriteSchema.partial()

export type IdentityNotificationsAlertRulePatch = z.infer<
    typeof identityNotificationsAlertRulePatchSchema
>

export const identityNotificationsAlertSilenceRowSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    scope: z.enum(['platform', 'project', 'service', 'rule', 'label']),
    projectId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    ruleId: z.uuid().nullable(),
    labelKey: z.string().nullable(),
    labelValue: z.string().nullable(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    reason: z.string(),
    createdBy: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type IdentityNotificationsAlertSilenceRow = z.infer<
    typeof identityNotificationsAlertSilenceRowSchema
>

export const identityNotificationsAlertSilenceWriteSchema = z.object({
    name: z.string(),
    scope: z.enum(['platform', 'project', 'service', 'rule', 'label']),
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    ruleId: z.string().nullable(),
    labelKey: z.string().nullable(),
    labelValue: z.string().nullable(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    reason: z.string(),
    createdBy: z.string().nullable(),
})

export type IdentityNotificationsAlertSilenceWrite = z.infer<
    typeof identityNotificationsAlertSilenceWriteSchema
>

export const identityNotificationsAlertSilencePatchSchema =
    identityNotificationsAlertSilenceWriteSchema.partial()

export type IdentityNotificationsAlertSilencePatch = z.infer<
    typeof identityNotificationsAlertSilencePatchSchema
>

export const identityNotificationsAlertRuleStateRowSchema = z.object({
    id: z.uuid(),
    ruleId: z.uuid(),
    subjectKey: z.string(),
    conditionSince: z.coerce.date(),
    lastValue: z.number().nullable(),
    lastSeenAt: z.coerce.date(),
    lastNotifiedAt: z.coerce.date().nullable(),
    updatedAt: z.coerce.date(),
})

export type IdentityNotificationsAlertRuleStateRow = z.infer<
    typeof identityNotificationsAlertRuleStateRowSchema
>

export const identityNotificationsAlertRuleObservationSchema = z.object({
    ruleId: z.string(),
    subjectKey: z.string(),
    conditionSince: z.coerce.date(),
    lastValue: z.number().nullable(),
})

export const identityNotificationsReconcileAlertRuleStatesInputSchema =
    z.object({
        at: z.coerce.date(),
        ruleIds: z.array(z.string()),
        active: z.array(identityNotificationsAlertRuleObservationSchema),
    })

export type IdentityNotificationsReconcileAlertRuleStatesInput = z.infer<
    typeof identityNotificationsReconcileAlertRuleStatesInputSchema
>

export const identityNotificationsOpenIncidentAnchorSchema = z.object({
    id: z.string(),
    channelId: z.string(),
    resourceKey: z.string(),
})

export type IdentityNotificationsOpenIncidentAnchor = z.infer<
    typeof identityNotificationsOpenIncidentAnchorSchema
>

export const identityNotificationsOnCallScheduleRowSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    timezone: z.string(),
    enabled: z.boolean(),
    rotationAnchor: z.string(),
    handoffWeekday: z.number().int(),
    handoffTime: z.string(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export const identityNotificationsOnCallMemberRowSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid(),
    userId: z.string(),
    position: z.number().int(),
    createdAt: z.coerce.date(),
})

export const identityNotificationsOnCallScheduleViewSchema = z.object({
    schedule: identityNotificationsOnCallScheduleRowSchema,
    members: z.array(identityNotificationsOnCallMemberRowSchema),
})

export type IdentityNotificationsOnCallScheduleView = z.infer<
    typeof identityNotificationsOnCallScheduleViewSchema
>

export const identityNotificationsCreateScheduleInputSchema = z.object({
    name: z.string(),
    timezone: z.string(),
    enabled: z.boolean(),
    rotationAnchor: z.string(),
    handoffWeekday: z.number().int(),
    handoffTime: z.string(),
    memberIds: z.array(z.string()),
})

export const identityNotificationsUpdateScheduleInputSchema =
    identityNotificationsCreateScheduleInputSchema.partial()

export const identityNotificationsOnCallOverrideRowSchema = z.object({
    id: z.uuid(),
    scheduleId: z.uuid(),
    userId: z.string(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    reason: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.coerce.date(),
})

export type IdentityNotificationsOnCallOverrideRow = z.infer<
    typeof identityNotificationsOnCallOverrideRowSchema
>

export const identityNotificationsCreateOverrideInputSchema = z.object({
    scheduleId: z.string(),
    userId: z.string(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    reason: z.string().nullable(),
    createdBy: z.string().nullable(),
})

export const identityNotificationsEscalationPolicyRowSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    description: z.string().nullable(),
    enabled: z.boolean(),
    isDefault: z.boolean(),
    scheduleId: z.uuid().nullable(),
    repeatCount: z.number().int(),
    repeatAfterMinutes: z.number().int(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type IdentityNotificationsEscalationPolicyRow = z.infer<
    typeof identityNotificationsEscalationPolicyRowSchema
>

export const identityNotificationsEscalationStepRowSchema = z.object({
    id: z.uuid(),
    policyId: z.uuid(),
    position: z.number().int(),
    afterMinutes: z.number().int(),
    channelIds: z.array(z.string()),
    userIds: z.array(z.string()),
    createdAt: z.coerce.date(),
})

export const identityNotificationsOnCallPolicyViewSchema = z.object({
    policy: identityNotificationsEscalationPolicyRowSchema,
    steps: z.array(identityNotificationsEscalationStepRowSchema),
})

export type IdentityNotificationsOnCallPolicyView = z.infer<
    typeof identityNotificationsOnCallPolicyViewSchema
>

export const identityNotificationsEscalationStepInputSchema = z.object({
    afterMinutes: z.number().int(),
    channelIds: z.array(z.string()),
    userIds: z.array(z.string()),
})

export const identityNotificationsCreatePolicyInputSchema = z.object({
    name: z.string(),
    description: z.string().nullable(),
    enabled: z.boolean(),
    isDefault: z.boolean(),
    scheduleId: z.string().nullable(),
    repeatCount: z.number().int(),
    repeatAfterMinutes: z.number().int(),
    steps: z.array(identityNotificationsEscalationStepInputSchema),
})

export const identityNotificationsUpdatePolicyInputSchema =
    identityNotificationsCreatePolicyInputSchema.partial()

export const identityNotificationsOnCallUserRowSchema = z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
})

export const identityNotificationsOnCallChannelRowSchema = z.object({
    id: z.string(),
    name: z.string(),
    kind: z.string(),
})

export type IdentityNotificationsOnCallChannelRow = z.infer<
    typeof identityNotificationsOnCallChannelRowSchema
>

export const identityNotificationsIncidentEscalationRowSchema = z.object({
    id: z.uuid(),
    notificationIncidentId: z.uuid(),
    resourceKey: z.string(),
    eventType: z.string(),
    policyId: z.uuid().nullable(),
    scheduleId: z.uuid().nullable(),
    status: z.enum([
        'active',
        'acknowledged',
        'resolved',
        'exhausted',
        'stopped',
    ]),
    cycle: z.number().int(),
    cycleStartedAt: z.coerce.date(),
    nextDueAt: z.coerce.date().nullable(),
    lastDispatchedAt: z.coerce.date().nullable(),
    acknowledgedAt: z.coerce.date().nullable(),
    acknowledgedBy: z.string().nullable(),
    resolvedAt: z.coerce.date().nullable(),
    stoppedAt: z.coerce.date().nullable(),
    stopReason: z.string().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export const identityNotificationsEscalationStateViewSchema = z.object({
    escalation: identityNotificationsIncidentEscalationRowSchema,
    policyName: z.string().nullable(),
    scheduleName: z.string().nullable(),
})

export type IdentityNotificationsEscalationStateView = z.infer<
    typeof identityNotificationsEscalationStateViewSchema
>

export const identityNotificationsEscalationEventRowSchema = z.object({
    id: z.uuid(),
    escalationId: z.uuid(),
    stepId: z.uuid().nullable(),
    stepPosition: z.number().int(),
    cycle: z.number().int(),
    status: z.enum([
        'delivering',
        'delivered',
        'partial',
        'failed',
        'no_target',
    ]),
    scheduledFor: z.coerce.date(),
    attemptedAt: z.coerce.date().nullable(),
    channelIds: z.array(z.string()),
    userIds: z.array(z.string()),
    error: z.string().nullable(),
    createdAt: z.coerce.date(),
})

export const identityNotificationsEscalationEventViewSchema = z.object({
    event: identityNotificationsEscalationEventRowSchema,
    resourceKey: z.string(),
    eventType: z.string(),
    policyName: z.string().nullable(),
})

export type IdentityNotificationsEscalationEventView = z.infer<
    typeof identityNotificationsEscalationEventViewSchema
>

export const identityNotificationsMessageSchema = z.object({
    eventId: z.string(),
    eventType: z.string(),
    severity: identityNotificationsSeveritySchema,
    title: z.string(),
    body: z.string(),
    resourceKey: z.string(),
    projectId: z.string().nullable(),
    occurredAt: z.string(),
    link: z.string().nullable(),
})

export type IdentityNotificationsMessage = z.infer<
    typeof identityNotificationsMessageSchema
>

export const identityNotificationsDeliveryOutcomeSchema = z.object({
    delivered: z.boolean(),
    statusCode: z.number().int().optional(),
    error: z.string().optional(),
    gone: z.boolean().optional(),
    attempts: z.number().int().optional(),
})

export type IdentityNotificationsDeliveryOutcome = z.infer<
    typeof identityNotificationsDeliveryOutcomeSchema
>

export const identityNotificationsDispatchAlertInputSchema = z.object({
    message: identityNotificationsMessageSchema,
    ruleId: z.string().nullable().optional(),
    channelIds: z.array(z.string()).nullable().optional(),
    cooldownMs: z.number().nullable().optional(),
    severity: z.enum(['critical', 'warning', 'info']).nullable().optional(),
    projectId: z.string().nullable().optional(),
    serviceId: z.string().nullable().optional(),
    nodeId: z.string().nullable().optional(),
    labels: z.record(z.string(), z.string()).optional(),
})

export type IdentityNotificationsDispatchAlertInput = z.infer<
    typeof identityNotificationsDispatchAlertInputSchema
>

export const identityNotificationsDeliverToChannelInputSchema = z.object({
    channelId: z.string(),
    eventId: z.string(),
    incidentId: z.string().nullable(),
    message: identityNotificationsMessageSchema,
})

export type IdentityNotificationsDeliverToChannelInput = z.infer<
    typeof identityNotificationsDeliverToChannelInputSchema
>

export const identityNotificationsInternalContract = oc
    .meta(
        openapi({
            tags: ['Identity notifications (internal)'],
            prefix: '/internal/identity/notifications',
        })
    )
    .router({
        listChannels: operation('identityNotificationsListChannels')
            .create()
            .path('/channels/list')
            .input((b) => b.body(z.object({ projectId: z.string().nullable() })))
            .output(z.array(identityNotificationsChannelRowSchema))
            .errors(errors)
            .build(),
        findChannel: operation('identityNotificationsFindChannel')
            .create()
            .path('/channels/find')
            .input((b) => b.body(z.object({ id: z.string() })))
            .output(identityNotificationsChannelRowSchema.nullable())
            .errors(errors)
            .build(),
        createChannel: operation('identityNotificationsCreateChannel')
            .create()
            .path('/channels/create')
            .input((b) => b.body(identityNotificationsNewChannelInputSchema))
            .output(identityNotificationsChannelRowSchema)
            .errors(errors)
            .build(),
        updateChannel: operation('identityNotificationsUpdateChannel')
            .create()
            .path('/channels/update')
            .input((b) =>
                b.body(
                    z.object({
                        id: z.string(),
                        patch: identityNotificationsChannelPatchSchema,
                    })
                )
            )
            .output(identityNotificationsChannelRowSchema.nullable())
            .errors(errors)
            .build(),
        recordDelivery: operation('identityNotificationsRecordDelivery')
            .create()
            .path('/deliveries/record')
            .input((b) => b.body(identityNotificationsDeliveryRecordSchema))
            .output(z.void())
            .errors(errors)
            .build(),
        listDeliveries: operation('identityNotificationsListDeliveries')
            .create()
            .path('/deliveries/list')
            .input((b) => b.body(identityNotificationsDeliveryQuerySchema))
            .output(z.array(identityNotificationsDeliveryAttemptRowSchema))
            .errors(errors)
            .build(),
        resolveEventContext: operation(
            'identityNotificationsResolveEventContext'
        )
            .create()
            .path('/events/resolve-context')
            .input((b) =>
                b.body(identityNotificationsResolveEventContextInputSchema)
            )
            .output(identityNotificationsEventContextSchema)
            .errors(errors)
            .build(),
        getPreferences: operation('identityNotificationsGetPreferences')
            .create()
            .path('/preferences/get')
            .input((b) => b.body(z.object({ userId: z.string() })))
            .output(identityNotificationsPreferenceRowSchema.nullable())
            .errors(errors)
            .build(),
        findUserEmail: operation('identityNotificationsFindUserEmail')
            .create()
            .path('/preferences/user-email')
            .input((b) => b.body(z.object({ userId: z.string() })))
            .output(z.string().nullable())
            .errors(errors)
            .build(),
        upsertPreferences: operation(
            'identityNotificationsUpsertPreferences'
        )
            .create()
            .path('/preferences/upsert')
            .input((b) =>
                b.body(
                    z.object({
                        userId: z.string(),
                        patch: identityNotificationsPreferencePatchSchema,
                        at: z.coerce.date().optional(),
                    })
                )
            )
            .output(identityNotificationsPreferenceRowSchema)
            .errors(errors)
            .build(),
        listMaintenanceWindows: operation(
            'identityNotificationsListMaintenanceWindows'
        )
            .create()
            .path('/maintenance/list')
            .input((b) => b.body(z.object({})))
            .output(z.array(identityNotificationsMaintenanceWindowRowSchema))
            .errors(errors)
            .build(),
        findMaintenanceWindow: operation(
            'identityNotificationsFindMaintenanceWindow'
        )
            .create()
            .path('/maintenance/find')
            .input((b) => b.body(z.object({ id: z.string() })))
            .output(identityNotificationsMaintenanceWindowRowSchema.nullable())
            .errors(errors)
            .build(),
        createMaintenanceWindow: operation(
            'identityNotificationsCreateMaintenanceWindow'
        )
            .create()
            .path('/maintenance/create')
            .input((b) =>
                b.body(identityNotificationsMaintenanceWindowWriteSchema)
            )
            .output(identityNotificationsMaintenanceWindowRowSchema)
            .errors(errors)
            .build(),
        updateMaintenanceWindow: operation(
            'identityNotificationsUpdateMaintenanceWindow'
        )
            .create()
            .path('/maintenance/update')
            .input((b) =>
                b.body(
                    z.object({
                        id: z.string(),
                        patch: identityNotificationsMaintenanceWindowPatchSchema,
                        at: z.coerce.date().optional(),
                    })
                )
            )
            .output(identityNotificationsMaintenanceWindowRowSchema.nullable())
            .errors(errors)
            .build(),
        deleteMaintenanceWindow: operation(
            'identityNotificationsDeleteMaintenanceWindow'
        )
            .create()
            .path('/maintenance/delete')
            .input((b) => b.body(z.object({ id: z.string() })))
            .output(z.boolean())
            .errors(errors)
            .build(),
        listAlertRules: operation('identityNotificationsListAlertRules')
            .create()
            .path('/alert-rules/list')
            .input((b) => b.body(z.object({})))
            .output(z.array(identityNotificationsAlertRuleRowSchema))
            .errors(errors)
            .build(),
        findAlertRule: operation('identityNotificationsFindAlertRule')
            .create()
            .path('/alert-rules/find')
            .input((b) => b.body(z.object({ id: z.string() })))
            .output(identityNotificationsAlertRuleRowSchema.nullable())
            .errors(errors)
            .build(),
        createAlertRule: operation('identityNotificationsCreateAlertRule')
            .create()
            .path('/alert-rules/create')
            .input((b) => b.body(identityNotificationsAlertRuleWriteSchema))
            .output(identityNotificationsAlertRuleRowSchema)
            .errors(errors)
            .build(),
        updateAlertRule: operation('identityNotificationsUpdateAlertRule')
            .create()
            .path('/alert-rules/update')
            .input((b) =>
                b.body(
                    z.object({
                        id: z.string(),
                        patch: identityNotificationsAlertRulePatchSchema,
                    })
                )
            )
            .output(identityNotificationsAlertRuleRowSchema.nullable())
            .errors(errors)
            .build(),
        deleteAlertRule: operation('identityNotificationsDeleteAlertRule')
            .create()
            .path('/alert-rules/delete')
            .input((b) => b.body(z.object({ id: z.string() })))
            .output(z.boolean())
            .errors(errors)
            .build(),
        listAlertSilences: operation(
            'identityNotificationsListAlertSilences'
        )
            .create()
            .path('/alert-silences/list')
            .input((b) => b.body(z.object({})))
            .output(z.array(identityNotificationsAlertSilenceRowSchema))
            .errors(errors)
            .build(),
        findAlertSilence: operation('identityNotificationsFindAlertSilence')
            .create()
            .path('/alert-silences/find')
            .input((b) => b.body(z.object({ id: z.string() })))
            .output(identityNotificationsAlertSilenceRowSchema.nullable())
            .errors(errors)
            .build(),
        createAlertSilence: operation(
            'identityNotificationsCreateAlertSilence'
        )
            .create()
            .path('/alert-silences/create')
            .input((b) => b.body(identityNotificationsAlertSilenceWriteSchema))
            .output(identityNotificationsAlertSilenceRowSchema)
            .errors(errors)
            .build(),
        updateAlertSilence: operation(
            'identityNotificationsUpdateAlertSilence'
        )
            .create()
            .path('/alert-silences/update')
            .input((b) =>
                b.body(
                    z.object({
                        id: z.string(),
                        patch: identityNotificationsAlertSilencePatchSchema,
                    })
                )
            )
            .output(identityNotificationsAlertSilenceRowSchema.nullable())
            .errors(errors)
            .build(),
        deleteAlertSilence: operation(
            'identityNotificationsDeleteAlertSilence'
        )
            .create()
            .path('/alert-silences/delete')
            .input((b) => b.body(z.object({ id: z.string() })))
            .output(z.boolean())
            .errors(errors)
            .build(),
        listAlertRuleStates: operation(
            'identityNotificationsListAlertRuleStates'
        )
            .create()
            .path('/alert-rule-states/list')
            .input((b) => b.body(z.object({})))
            .output(z.array(identityNotificationsAlertRuleStateRowSchema))
            .errors(errors)
            .build(),
        reconcileAlertRuleStates: operation(
            'identityNotificationsReconcileAlertRuleStates'
        )
            .create()
            .path('/alert-rule-states/reconcile')
            .input((b) =>
                b.body(identityNotificationsReconcileAlertRuleStatesInputSchema)
            )
            .output(z.void())
            .errors(errors)
            .build(),
        listOpenIncidentsByResourcePrefix: operation(
            'identityNotificationsListOpenIncidentsByResourcePrefix'
        )
            .create()
            .path('/incidents/open-by-prefix')
            .input((b) => b.body(z.object({ prefix: z.string() })))
            .output(
                z.array(identityNotificationsOpenIncidentAnchorSchema)
            )
            .errors(errors)
            .build(),
        resolveIncident: operation('identityNotificationsResolveIncident')
            .create()
            .path('/incidents/resolve')
            .input((b) => b.body(z.object({ incidentId: z.string() })))
            .output(z.void())
            .errors(errors)
            .build(),
        listSchedulesWithMembers: operation(
            'identityNotificationsListSchedulesWithMembers'
        )
            .create()
            .path('/on-call/schedules/list')
            .input((b) => b.body(z.object({})))
            .output(
                z.array(identityNotificationsOnCallScheduleViewSchema)
            )
            .errors(errors)
            .build(),
        findScheduleWithMembers: operation(
            'identityNotificationsFindScheduleWithMembers'
        )
            .create()
            .path('/on-call/schedules/find')
            .input((b) => b.body(z.object({ id: z.string() })))
            .output(identityNotificationsOnCallScheduleViewSchema.nullable())
            .errors(errors)
            .build(),
        createSchedule: operation('identityNotificationsCreateSchedule')
            .create()
            .path('/on-call/schedules/create')
            .input((b) =>
                b.body(identityNotificationsCreateScheduleInputSchema)
            )
            .output(identityNotificationsOnCallScheduleRowSchema)
            .errors(errors)
            .build(),
        updateSchedule: operation('identityNotificationsUpdateSchedule')
            .create()
            .path('/on-call/schedules/update')
            .input((b) =>
                b.body(
                    z.object({
                        id: z.string(),
                        input: identityNotificationsUpdateScheduleInputSchema,
                    })
                )
            )
            .output(identityNotificationsOnCallScheduleRowSchema.nullable())
            .errors(errors)
            .build(),
        deleteSchedule: operation('identityNotificationsDeleteSchedule')
            .create()
            .path('/on-call/schedules/delete')
            .input((b) => b.body(z.object({ id: z.string() })))
            .output(z.boolean())
            .errors(errors)
            .build(),
        listOverrides: operation('identityNotificationsListOverrides')
            .create()
            .path('/on-call/overrides/list')
            .input((b) =>
                b.body(z.object({ scheduleId: z.string().nullable() }))
            )
            .output(z.array(identityNotificationsOnCallOverrideRowSchema))
            .errors(errors)
            .build(),
        createOverride: operation('identityNotificationsCreateOverride')
            .create()
            .path('/on-call/overrides/create')
            .input((b) =>
                b.body(identityNotificationsCreateOverrideInputSchema)
            )
            .output(identityNotificationsOnCallOverrideRowSchema)
            .errors(errors)
            .build(),
        deleteOverride: operation('identityNotificationsDeleteOverride')
            .create()
            .path('/on-call/overrides/delete')
            .input((b) => b.body(z.object({ id: z.string() })))
            .output(z.boolean())
            .errors(errors)
            .build(),
        listPoliciesWithSteps: operation(
            'identityNotificationsListPoliciesWithSteps'
        )
            .create()
            .path('/on-call/policies/list')
            .input((b) => b.body(z.object({})))
            .output(z.array(identityNotificationsOnCallPolicyViewSchema))
            .errors(errors)
            .build(),
        findPolicyWithSteps: operation(
            'identityNotificationsFindPolicyWithSteps'
        )
            .create()
            .path('/on-call/policies/find')
            .input((b) => b.body(z.object({ id: z.string() })))
            .output(identityNotificationsOnCallPolicyViewSchema.nullable())
            .errors(errors)
            .build(),
        createPolicy: operation('identityNotificationsCreatePolicy')
            .create()
            .path('/on-call/policies/create')
            .input((b) => b.body(identityNotificationsCreatePolicyInputSchema))
            .output(identityNotificationsEscalationPolicyRowSchema)
            .errors(errors)
            .build(),
        updatePolicy: operation('identityNotificationsUpdatePolicy')
            .create()
            .path('/on-call/policies/update')
            .input((b) =>
                b.body(
                    z.object({
                        id: z.string(),
                        input: identityNotificationsUpdatePolicyInputSchema,
                    })
                )
            )
            .output(identityNotificationsEscalationPolicyRowSchema.nullable())
            .errors(errors)
            .build(),
        deletePolicy: operation('identityNotificationsDeletePolicy')
            .create()
            .path('/on-call/policies/delete')
            .input((b) => b.body(z.object({ id: z.string() })))
            .output(z.boolean())
            .errors(errors)
            .build(),
        listUsers: operation('identityNotificationsListUsers')
            .create()
            .path('/on-call/users/list')
            .input((b) =>
                b.body(z.object({ limit: z.number().int().positive() }))
            )
            .output(z.array(identityNotificationsOnCallUserRowSchema))
            .errors(errors)
            .build(),
        findUsersByIds: operation('identityNotificationsFindUsersByIds')
            .create()
            .path('/on-call/users/by-ids')
            .input((b) => b.body(z.object({ ids: z.array(z.string()) })))
            .output(z.array(identityNotificationsOnCallUserRowSchema))
            .errors(errors)
            .build(),
        listOnCallChannels: operation(
            'identityNotificationsListOnCallChannels'
        )
            .create()
            .path('/on-call/channels/list')
            .input((b) => b.body(z.object({})))
            .output(z.array(identityNotificationsOnCallChannelRowSchema))
            .errors(errors)
            .build(),
        listEscalationStates: operation(
            'identityNotificationsListEscalationStates'
        )
            .create()
            .path('/on-call/escalations/states')
            .input((b) =>
                b.body(z.object({ limit: z.number().int().positive() }))
            )
            .output(
                z.array(identityNotificationsEscalationStateViewSchema)
            )
            .errors(errors)
            .build(),
        listEscalationEvents: operation(
            'identityNotificationsListEscalationEvents'
        )
            .create()
            .path('/on-call/escalations/events')
            .input((b) =>
                b.body(z.object({ limit: z.number().int().positive() }))
            )
            .output(
                z.array(identityNotificationsEscalationEventViewSchema)
            )
            .errors(errors)
            .build(),
        acknowledgeEscalationsForResource: operation(
            'identityNotificationsAcknowledgeEscalationsForResource'
        )
            .create()
            .path('/on-call/escalations/acknowledge')
            .input((b) =>
                b.body(
                    z.object({
                        resourceKey: z.string(),
                        userId: z.string(),
                        at: z.coerce.date(),
                    })
                )
            )
            .output(z.number().int())
            .errors(errors)
            .build(),
        dispatchAlert: operation('identityNotificationsDispatchAlert')
            .create()
            .path('/dispatcher/dispatch-alert')
            .input((b) =>
                b.body(identityNotificationsDispatchAlertInputSchema)
            )
            .output(z.void())
            .errors(errors)
            .build(),
        deliverToChannel: operation(
            'identityNotificationsDeliverToChannel'
        )
            .create()
            .path('/dispatcher/deliver-to-channel')
            .input((b) =>
                b.body(identityNotificationsDeliverToChannelInputSchema)
            )
            .output(identityNotificationsDeliveryOutcomeSchema)
            .errors(errors)
            .build(),
    })

export type IdentityNotificationsInternalContract =
    typeof identityNotificationsInternalContract
