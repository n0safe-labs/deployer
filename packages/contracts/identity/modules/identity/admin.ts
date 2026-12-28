import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Read-only admin/internal ops the BFF uses to compose platform screens from
 * identity-owned rows (incidents, deliveries, auth-audit incident entries,
 * alert rules and escalation policies). They answer raw rows; the BFF owns the
 * screen models and never writes through these procedures.
 */

export const identityIncidentRowSchema = z.object({
    id: z.uuid(),
    channelId: z.uuid(),
    resourceKey: z.string(),
    eventType: z.string(),
    state: z.enum(['open', 'resolved']),
    createdAt: z.date(),
    updatedAt: z.date(),
    notifyCount: z.number().int().nonnegative(),
})

export type IdentityIncidentRow = z.infer<typeof identityIncidentRowSchema>

export const identityListIncidentRowsInputSchema = z.object({
    since: z.coerce.date().nullable(),
    serviceIds: z.array(z.string()).max(1_000).optional(),
})

export type IdentityListIncidentRowsInput = z.infer<
    typeof identityListIncidentRowsInputSchema
>

export const identityListIncidentRowsOutputSchema = z.object({
    rows: z.array(identityIncidentRowSchema),
    truncated: z.boolean(),
})

export type IdentityListIncidentRowsOutput = z.infer<
    typeof identityListIncidentRowsOutputSchema
>

export const identityFindIncidentRowsByResourceKeyInputSchema = z.object({
    resourceKey: z.string().min(1).max(500),
})

export type IdentityFindIncidentRowsByResourceKeyInput = z.infer<
    typeof identityFindIncidentRowsByResourceKeyInputSchema
>

export const identityFindIncidentRowsByResourceKeyOutputSchema = z.object({
    rows: z.array(identityIncidentRowSchema),
})

export type IdentityFindIncidentRowsByResourceKeyOutput = z.infer<
    typeof identityFindIncidentRowsByResourceKeyOutputSchema
>

export const identityIncidentDeliverySchema = z.object({
    id: z.uuid(),
    channelId: z.uuid(),
    channelName: z.string().nullable(),
    status: z.enum(['delivered', 'failed', 'suppressed']),
    statusCode: z.number().int().nullable(),
    error: z.string().nullable(),
    createdAt: z.date(),
})

export type IdentityIncidentDelivery = z.infer<
    typeof identityIncidentDeliverySchema
>

export const identityListIncidentDeliveriesInputSchema = z.object({
    incidentRowIds: z.array(z.uuid()).min(1).max(1_000),
})

export type IdentityListIncidentDeliveriesInput = z.infer<
    typeof identityListIncidentDeliveriesInputSchema
>

export const identityListIncidentDeliveriesOutputSchema = z.object({
    deliveries: z.array(identityIncidentDeliverySchema),
})

export type IdentityListIncidentDeliveriesOutput = z.infer<
    typeof identityListIncidentDeliveriesOutputSchema
>

export const identityIncidentAuditEntrySchema = z.object({
    id: z.number().int(),
    /** Fixed to `incident-note`, `incident-ack` or `incident-close`. */
    action: z.string(),
    actorId: z.string().nullable(),
    targetId: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()),
    createdAt: z.date(),
})

export type IdentityIncidentAuditEntry = z.infer<
    typeof identityIncidentAuditEntrySchema
>

export const identityListIncidentAuditEntriesInputSchema = z.object({
    targetIds: z.array(z.string()).min(1).max(1_000),
})

export type IdentityListIncidentAuditEntriesInput = z.infer<
    typeof identityListIncidentAuditEntriesInputSchema
>

export const identityListIncidentAuditEntriesOutputSchema = z.object({
    entries: z.array(identityIncidentAuditEntrySchema),
})

export type IdentityListIncidentAuditEntriesOutput = z.infer<
    typeof identityListIncidentAuditEntriesOutputSchema
>

export const identityFailedNotificationDeliverySchema = z.object({
    id: z.uuid(),
    channelId: z.uuid(),
    channelName: z.string().nullable(),
    resourceKey: z.string().nullable(),
    error: z.string().nullable(),
    statusCode: z.number().int().nullable(),
    createdAt: z.date(),
})

export type IdentityFailedNotificationDelivery = z.infer<
    typeof identityFailedNotificationDeliverySchema
>

export const identityListFailedNotificationDeliveriesInputSchema = z.object({
    since: z.coerce.date(),
})

export type IdentityListFailedNotificationDeliveriesInput = z.infer<
    typeof identityListFailedNotificationDeliveriesInputSchema
>

export const identityListFailedNotificationDeliveriesOutputSchema = z.object({
    deliveries: z.array(identityFailedNotificationDeliverySchema),
})

export type IdentityListFailedNotificationDeliveriesOutput = z.infer<
    typeof identityListFailedNotificationDeliveriesOutputSchema
>

export const identityAlertRuleRoutingSchema = z.object({
    channelIds: z.array(z.string()),
    allChannels: z.boolean(),
})

export type IdentityAlertRuleRouting = z.infer<
    typeof identityAlertRuleRoutingSchema
>

export const identityAlertRuleSchema = z.object({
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
    durationSeconds: z.number().int().nonnegative(),
    severity: z.enum(['critical', 'warning', 'info']),
    routing: identityAlertRuleRoutingSchema,
    labels: z.record(z.string(), z.string()),
    cooldownSeconds: z.number().int().nonnegative(),
    enabled: z.boolean(),
    createdBy: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
})

export type IdentityAlertRule = z.infer<typeof identityAlertRuleSchema>

export const identityListAlertRulesOutputSchema = z.object({
    rules: z.array(identityAlertRuleSchema),
})

export type IdentityListAlertRulesOutput = z.infer<
    typeof identityListAlertRulesOutputSchema
>

export const identityEscalationPolicySummarySchema = z.object({
    id: z.uuid(),
    name: z.string(),
    isDefault: z.boolean(),
})

export type IdentityEscalationPolicySummary = z.infer<
    typeof identityEscalationPolicySummarySchema
>

export const identityListEnabledEscalationPoliciesOutputSchema = z.object({
    policies: z.array(identityEscalationPolicySummarySchema),
})

export type IdentityListEnabledEscalationPoliciesOutput = z.infer<
    typeof identityListEnabledEscalationPoliciesOutputSchema
>

export const identityEscalationPolicyNameSchema = z.object({
    id: z.uuid(),
    name: z.string(),
})

export type IdentityEscalationPolicyName = z.infer<
    typeof identityEscalationPolicyNameSchema
>

export const identityEscalationPolicyNamesInputSchema = z.object({
    ids: z.array(z.uuid()).max(500),
})

export type IdentityEscalationPolicyNamesInput = z.infer<
    typeof identityEscalationPolicyNamesInputSchema
>

export const identityEscalationPolicyNamesOutputSchema = z.object({
    policies: z.array(identityEscalationPolicyNameSchema),
})

export type IdentityEscalationPolicyNamesOutput = z.infer<
    typeof identityEscalationPolicyNamesOutputSchema
>

const listIncidentRowsOps = standard.zod(
    identityListIncidentRowsOutputSchema,
    'identityIncidentRowsList'
)
const findIncidentRowsByResourceKeyOps = standard.zod(
    identityFindIncidentRowsByResourceKeyOutputSchema,
    'identityIncidentRowsByResourceKey'
)
const listIncidentDeliveriesOps = standard.zod(
    identityListIncidentDeliveriesOutputSchema,
    'identityIncidentDeliveriesList'
)
const listIncidentAuditEntriesOps = standard.zod(
    identityListIncidentAuditEntriesOutputSchema,
    'identityIncidentAuditEntriesList'
)
const listFailedNotificationDeliveriesOps = standard.zod(
    identityListFailedNotificationDeliveriesOutputSchema,
    'identityFailedNotificationDeliveriesList'
)
const listAlertRulesOps = standard.zod(
    identityListAlertRulesOutputSchema,
    'identityAlertRulesList'
)
const listEnabledEscalationPoliciesOps = standard.zod(
    identityListEnabledEscalationPoliciesOutputSchema,
    'identityEnabledEscalationPoliciesList'
)
const escalationPolicyNamesOps = standard.zod(
    identityEscalationPolicyNamesOutputSchema,
    'identityEscalationPolicyNames'
)

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

export const identityListIncidentRowsContract = listIncidentRowsOps
    .create()
    .path('/incidents/rows')
    .input((b) => b.body(identityListIncidentRowsInputSchema))
    .output(identityListIncidentRowsOutputSchema)
    .tags('Incidents')
    .errors(errors)
    .build()

export const identityFindIncidentRowsByResourceKeyContract =
    findIncidentRowsByResourceKeyOps
        .create()
        .path('/incidents/rows/by-resource-key')
        .input((b) => b.body(identityFindIncidentRowsByResourceKeyInputSchema))
        .output(identityFindIncidentRowsByResourceKeyOutputSchema)
        .tags('Incidents')
        .errors(errors)
        .build()

export const identityListIncidentDeliveriesContract = listIncidentDeliveriesOps
    .create()
    .path('/incidents/deliveries')
    .input((b) => b.body(identityListIncidentDeliveriesInputSchema))
    .output(identityListIncidentDeliveriesOutputSchema)
    .tags('Incidents')
    .errors(errors)
    .build()

export const identityListIncidentAuditEntriesContract =
    listIncidentAuditEntriesOps
        .create()
        .path('/incidents/audit-entries')
        .input((b) => b.body(identityListIncidentAuditEntriesInputSchema))
        .output(identityListIncidentAuditEntriesOutputSchema)
        .tags('Incidents')
        .errors(errors)
        .build()

export const identityListFailedNotificationDeliveriesContract =
    listFailedNotificationDeliveriesOps
        .create()
        .path('/notifications/deliveries/failed')
        .input((b) =>
            b.body(identityListFailedNotificationDeliveriesInputSchema)
        )
        .output(identityListFailedNotificationDeliveriesOutputSchema)
        .tags('Notifications')
        .errors(errors)
        .build()

export const identityListAlertRulesContract = listAlertRulesOps
    .create()
    .path('/alert-rules')
    .input((b) => b.body(z.object({})))
    .output(identityListAlertRulesOutputSchema)
    .tags('Alerts')
    .errors(errors)
    .build()

export const identityListEnabledEscalationPoliciesContract =
    listEnabledEscalationPoliciesOps
        .create()
        .path('/escalation-policies/enabled')
        .input((b) => b.body(z.object({})))
        .output(identityListEnabledEscalationPoliciesOutputSchema)
        .tags('Notifications')
        .errors(errors)
        .build()

export const identityEscalationPolicyNamesContract = escalationPolicyNamesOps
    .create()
    .path('/escalation-policies/names')
    .input((b) => b.body(identityEscalationPolicyNamesInputSchema))
    .output(identityEscalationPolicyNamesOutputSchema)
    .tags('Notifications')
    .errors(errors)
    .build()
