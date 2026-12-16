import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    standardDomainErrorPayloadSchema,
} from '@deployer/orpc-utils'

/**
 * Alerts → maintenance windows, rules and silences.
 *
 * A window is either a one-off absolute interval or a recurring local-time range. It
 * can silence alerts, block or queue deployments, or all three; the screen edits one
 * row and the dispatcher/release policy read the same semantics. The incident list
 * itself stays `inbox.incidents`; this namespace adds the scheduled silence.
 *
 * A rule is the first-class condition (event or metric/health/SLO/budget/engine signal,
 * with an optional comparator, threshold and duration), target, severity, routing and
 * cooldown. A silence is the bounded, reasoned exception on top of that. Both are
 * evaluated by the dispatcher, so the screen and the pager read one row.
 *
 * Every exported symbol is prefixed `alert…`: the BFF barrel re-exports every module
 * with `export *`.
 */

export const alertMaintenanceScopeSchema = z.enum([
    'platform',
    'project',
    'service',
    'node',
])
export type AlertMaintenanceScope = z.output<typeof alertMaintenanceScopeSchema>

export const alertMaintenanceScheduleKindSchema = z.enum([
    'one_off',
    'recurring',
])
export type AlertMaintenanceScheduleKind = z.output<
    typeof alertMaintenanceScheduleKindSchema
>

export const alertMaintenanceDeploymentActionSchema = z.enum([
    'allow',
    'block',
    'queue',
])
export type AlertMaintenanceDeploymentAction = z.output<
    typeof alertMaintenanceDeploymentActionSchema
>

export const alertMaintenanceWindowSchema = z.object({
    id: z.string(),
    name: z.string(),
    scope: alertMaintenanceScopeSchema,
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    nodeId: z.string().nullable(),
    scheduleKind: alertMaintenanceScheduleKindSchema,
    /** Half-open interval for a one-off window. */
    startsAt: z.string().nullable(),
    endsAt: z.string().nullable(),
    /** 0 = Sunday … 6 = Saturday; empty means every day. */
    days: z.array(z.number().int().min(0).max(6)),
    /** Local `HH:mm`, inclusive. */
    from: z.string(),
    /** Local `HH:mm`, exclusive. */
    to: z.string(),
    timezone: z.string(),
    suppressNotifications: z.boolean(),
    deploymentAction: alertMaintenanceDeploymentActionSchema,
    enabled: z.boolean(),
    reason: z.string().nullable(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    /** Whether the window is active at `generatedAt`. */
    active: z.boolean(),
    /** The instant it closes, when active and bounded. */
    until: z.string().nullable(),
})
export type AlertMaintenanceWindow = z.output<
    typeof alertMaintenanceWindowSchema
>

export const alertMaintenanceOverviewSchema = z.object({
    windows: z.array(alertMaintenanceWindowSchema),
    activeCount: z.number().int().nonnegative(),
    /** How many active windows silence notifications. */
    suppressingCount: z.number().int().nonnegative(),
    /** How many active windows block or queue deployments. */
    deploymentHoldingCount: z.number().int().nonnegative(),
    generatedAt: z.string(),
})
export type AlertMaintenanceOverview = z.output<
    typeof alertMaintenanceOverviewSchema
>

const clock = z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a local HH:mm time')

export const alertMaintenanceWindowShape = z.object({
    name: z.string().trim().min(1).max(120),
    scope: alertMaintenanceScopeSchema,
    projectId: z.string().min(1).nullable().default(null),
    serviceId: z.string().min(1).nullable().default(null),
    nodeId: z.string().trim().min(1).max(200).nullable().default(null),
    scheduleKind: alertMaintenanceScheduleKindSchema.default('one_off'),
    startsAt: z.iso.datetime().nullable().default(null),
    endsAt: z.iso.datetime().nullable().default(null),
    days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    from: clock.default('00:00'),
    to: clock.default('00:00'),
    timezone: z.string().trim().min(1).max(100).default('UTC'),
    suppressNotifications: z.boolean().default(true),
    deploymentAction: alertMaintenanceDeploymentActionSchema.default('allow'),
    enabled: z.boolean().default(true),
    reason: z.string().trim().max(500).nullable().default(null),
})

export const alertMaintenanceWindowCreateSchema = alertMaintenanceWindowShape
    .refine(
        (value) =>
            value.scope === 'project'
                ? value.projectId !== null
                : value.projectId === null,
        {
            message:
                'a project window needs a project; other scopes must not name one',
            path: ['projectId'],
        }
    )
    .refine(
        (value) =>
            value.scope === 'service'
                ? value.serviceId !== null
                : value.serviceId === null,
        {
            message:
                'a service window needs a service; other scopes must not name one',
            path: ['serviceId'],
        }
    )
    .refine(
        (value) =>
            value.scope === 'node'
                ? value.nodeId !== null
                : value.nodeId === null,
        {
            message:
                'a node window needs a node id; other scopes must not name one',
            path: ['nodeId'],
        }
    )
    .refine(
        (value) =>
            value.scheduleKind === 'one_off'
                ? value.startsAt !== null && value.endsAt !== null
                : true,
        {
            message: 'a one-off window needs a start and an end',
            path: ['startsAt'],
        }
    )
export type AlertMaintenanceWindowCreate = z.output<
    typeof alertMaintenanceWindowCreateSchema
>

export const alertMaintenanceWindowUpdateSchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    scope: alertMaintenanceScopeSchema.optional(),
    projectId: z.string().min(1).nullable().optional(),
    serviceId: z.string().min(1).nullable().optional(),
    nodeId: z.string().trim().min(1).max(200).nullable().optional(),
    scheduleKind: alertMaintenanceScheduleKindSchema.optional(),
    startsAt: z.iso.datetime().nullable().optional(),
    endsAt: z.iso.datetime().nullable().optional(),
    days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    from: clock.optional(),
    to: clock.optional(),
    timezone: z.string().trim().min(1).max(100).optional(),
    suppressNotifications: z.boolean().optional(),
    deploymentAction: alertMaintenanceDeploymentActionSchema.optional(),
    enabled: z.boolean().optional(),
    reason: z.string().trim().max(500).nullable().optional(),
})
export type AlertMaintenanceWindowUpdate = z.output<
    typeof alertMaintenanceWindowUpdateSchema
>

export const alertMaintenanceDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type AlertMaintenanceDeleteResult = z.output<
    typeof alertMaintenanceDeleteResultSchema
>

// ─── First-class alert rules ────────────────────────────────────────────────
//
// A rule is condition + target + severity + routing + cooldown + enabled. The
// condition either names a registry event (`kind: 'event'`) or a metric/health/
// SLO/budget/engine signal with an optional comparator, threshold and duration.
// The same row is evaluated by the dispatcher (events) and the BFF's platform
// alert evaluator (derived signals), so the screen and the pager agree.

export const alertRuleScopeSchema = z.enum(['platform', 'project', 'service'])
export type AlertRuleScope = z.output<typeof alertRuleScopeSchema>

export const alertRuleConditionKindSchema = z.enum([
    'event',
    'metric',
    'health',
    'slo',
    'budget',
    'engine',
    'database',
    'node',
])
export type AlertRuleConditionKind = z.output<
    typeof alertRuleConditionKindSchema
>

/** Signal namespaces an AND condition can read (events are not ANDed). */
export const alertRuleSignalKindSchema = z.enum([
    'metric',
    'health',
    'slo',
    'budget',
    'engine',
    'database',
    'node',
])
export type AlertRuleSignalKind = z.output<typeof alertRuleSignalKindSchema>

/**
 * What a rule targets. `service_environment` narrows one service to its
 * environment; `platform_alert` is the normalized legacy `platform.alert.*`
 * metric-rule subject, kept explicit so old rows migrate without changing
 * their evaluation path.
 */
export const alertRuleSubjectKindSchema = z.enum([
    'service',
    'service_environment',
    'project',
    'platform',
    'platform_alert',
])
export type AlertRuleSubjectKind = z.output<typeof alertRuleSubjectKindSchema>

export const alertRuleComparatorSchema = z.enum([
    'gt',
    'gte',
    'lt',
    'lte',
    'eq',
    'neq',
])
export type AlertRuleComparator = z.output<typeof alertRuleComparatorSchema>

export const alertRuleSeveritySchema = z.enum(['critical', 'warning', 'info'])
export type AlertRuleSeverity = z.output<typeof alertRuleSeveritySchema>

export const alertRuleConditionSchema = z.object({
    kind: alertRuleConditionKindSchema,
    /** A registry event type for `event`; null for a derived signal. */
    eventType: z.string().trim().min(1).max(200).nullable(),
    /** The metric/signal key for a derived signal; null for an event. */
    metric: z.string().trim().min(1).max(200).nullable(),
    /** Presence-only when both comparator and threshold are null. */
    comparator: alertRuleComparatorSchema.nullable(),
    threshold: z.number().nullable(),
    /** The condition must hold this long before the rule fires. */
    durationSeconds: z
        .number()
        .int()
        .min(0)
        .max(7 * 24 * 60 * 60),
})
export type AlertRuleCondition = z.output<typeof alertRuleConditionSchema>

export const alertRuleRoutingSchema = z.object({
    channelIds: z.array(z.string().min(1)).max(100),
    /** When true, every channel that accepts the raised event receives it. */
    allChannels: z.boolean(),
})
export type AlertRuleRouting = z.output<typeof alertRuleRoutingSchema>

/**
 * ONE condition of a multi-condition (AND) rule.
 *
 * A rule with rows here is a conjunction: every enabled row must hold before the
 * rule fires. A rule with no rows keeps the legacy single-condition columns, so
 * the contract carries both: `condition` stays for old screens and `conditions`
 * is the additive list.
 */
export const alertRuleConditionEntrySchema = z.object({
    id: z.uuid(),
    /** 0-based AND order. */
    position: z.number().int().min(0),
    kind: alertRuleSignalKindSchema,
    metric: z.string().trim().min(1).max(200),
    comparator: alertRuleComparatorSchema,
    threshold: z.number(),
    durationSeconds: z
        .number()
        .int()
        .min(0)
        .max(7 * 24 * 60 * 60),
    enabled: z.boolean(),
})
export type AlertRuleConditionEntry = z.output<
    typeof alertRuleConditionEntrySchema
>

/** What a screen submits for one condition; ids/positions are the store's. */
export const alertRuleConditionInputSchema = z.object({
    kind: alertRuleSignalKindSchema.default('metric'),
    metric: z.string().trim().min(1).max(200),
    comparator: alertRuleComparatorSchema,
    threshold: z.number(),
    durationSeconds: z
        .number()
        .int()
        .min(0)
        .max(7 * 24 * 60 * 60)
        .default(0),
    enabled: z.boolean().default(true),
})
export type AlertRuleConditionInput = z.output<
    typeof alertRuleConditionInputSchema
>

/** The escalation policy a rule may page through. */
export const alertRuleEscalationPolicyOptionSchema = z.object({
    id: z.string(),
    name: z.string(),
    isDefault: z.boolean(),
})
export type AlertRuleEscalationPolicyOption = z.output<
    typeof alertRuleEscalationPolicyOptionSchema
>

/**
 * The evaluator worker's heartbeat, as the alerts screen reads it.
 *
 * A STALE lease means nobody is evaluating (`running: false`), not "healthy".
 * `lastSuccessAt` is the only field a freshness check may treat as proof of
 * work; `lastFinishedAt` records the last tick whatever its outcome.
 *
 * `platformNotChecked`/`platformDenied` name the platform snapshot sources the
 * worker could not read (a background tick has no request identity), so the
 * screen can say "platform-derived alerts are incomplete" instead of silently
 * dropping them. Metric-condition rules do not depend on those sources.
 */
export const alertEvaluatorNotCheckedSchema = z.object({
    /** Source adapter or platform snapshot source that could not be read. */
    source: z.string(),
    reason: z.string(),
    ruleId: z.string().nullable(),
    conditionId: z.string().nullable(),
    subjectKey: z.string().nullable(),
    kind: alertRuleSignalKindSchema.nullable(),
})
export type AlertEvaluatorNotChecked = z.output<
    typeof alertEvaluatorNotCheckedSchema
>

/**
 * Background credential presence for the evaluator's platform snapshot.
 *
 * A missing `OBSERVABILITY_BACKGROUND_API_KEY` is `notChecked` (never
 * `configured`/healthy); the copy names the manual provisioning path.
 */
export const alertEvaluatorCredentialStatusSchema = z.object({
    status: z.enum(['configured', 'notChecked', 'denied']),
    envVar: z.literal('OBSERVABILITY_BACKGROUND_API_KEY'),
    /** Only true when the variable is actually present; never a health claim. */
    checked: z.boolean(),
    reason: z.string().nullable(),
    manualPath: z.string(),
    checkedAt: z.string(),
})
export type AlertEvaluatorCredentialStatus = z.output<
    typeof alertEvaluatorCredentialStatusSchema
>

export const alertEvaluatorStatusSchema = z.object({
    running: z.boolean(),
    leaseHeld: z.boolean(),
    intervalSeconds: z.number().int().positive(),
    lastStartedAt: z.string().nullable(),
    lastFinishedAt: z.string().nullable(),
    lastSuccessAt: z.string().nullable(),
    lastError: z.string().nullable(),
    evaluatedRules: z.number().int().nonnegative(),
    activeMatches: z.number().int().nonnegative(),
    platformNotChecked: z.array(z.string()),
    platformDenied: z.array(z.string()),
    /** Per-condition source-unavailable facts from the last successful tick. */
    notChecked: z.array(alertEvaluatorNotCheckedSchema),
    /** Honest background credential presence/copy, persisted by the tick. */
    credential: alertEvaluatorCredentialStatusSchema.optional(),
    generatedAt: z.string(),
})
export type AlertEvaluatorStatus = z.output<typeof alertEvaluatorStatusSchema>

export const alertRuleSchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    scope: alertRuleScopeSchema,
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    environmentId: z.string().nullable(),
    /** Persisted subject kind, derived compatibly for pre-0312 rows. */
    subjectKind: alertRuleSubjectKindSchema,
    condition: alertRuleConditionSchema,
    /** The AND conditions, ordered by `position`; empty for a legacy rule. */
    conditions: z.array(alertRuleConditionEntrySchema),
    /** The policy this rule pages through; null keeps the platform default. */
    escalationPolicyId: z.string().nullable(),
    severity: alertRuleSeveritySchema,
    routing: alertRuleRoutingSchema,
    labels: z.record(z.string(), z.string()),
    cooldownSeconds: z.number().int().nonnegative(),
    enabled: z.boolean(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    /** Whether the last evaluation produced a fired match for this rule. */
    firing: z.boolean(),
})
export type AlertRule = z.output<typeof alertRuleSchema>

export const alertRuleShape = z.object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).nullable().default(null),
    scope: alertRuleScopeSchema,
    projectId: z.string().min(1).nullable().default(null),
    serviceId: z.string().min(1).nullable().default(null),
    environmentId: z.string().min(1).nullable().default(null),
    /** Defaults from the scope/environment when absent. */
    subjectKind: alertRuleSubjectKindSchema.optional(),
    /** The legacy single condition; optional when `conditions` is used. */
    condition: alertRuleConditionSchema.optional(),
    /** The AND conditions; empty/absent means the legacy `condition` path. */
    conditions: z.array(alertRuleConditionInputSchema).max(8).optional(),
    escalationPolicyId: z.string().min(1).nullable().optional(),
    severity: alertRuleSeveritySchema,
    routing: alertRuleRoutingSchema,
    labels: z.record(z.string(), z.string()).default({}),
    cooldownSeconds: z
        .number()
        .int()
        .min(0)
        .max(7 * 24 * 60 * 60)
        .default(900),
    enabled: z.boolean().default(true),
})

const alertRuleScopeRefinement = (
    value: {
        scope: AlertRuleScope
        projectId: string | null
        serviceId: string | null
    },
    context: z.RefinementCtx
): void => {
    if (value.scope === 'project' && value.projectId === null)
        context.addIssue({
            code: 'custom',
            message: 'a project rule needs a project',
            path: ['projectId'],
        })
    if (value.scope !== 'project' && value.projectId !== null)
        context.addIssue({
            code: 'custom',
            message: 'only a project rule may name a project',
            path: ['projectId'],
        })
    if (value.scope === 'service' && value.serviceId === null)
        context.addIssue({
            code: 'custom',
            message: 'a service rule needs a service',
            path: ['serviceId'],
        })
    if (value.scope !== 'service' && value.serviceId !== null)
        context.addIssue({
            code: 'custom',
            message: 'only a service rule may name a service',
            path: ['serviceId'],
        })
}

const alertRuleConditionRefinement = (
    value: {
        condition?: {
            kind: AlertRuleConditionKind
            eventType: string | null
            metric: string | null
            comparator: AlertRuleComparator | null
            threshold: number | null
            durationSeconds: number
        }
        conditions?: readonly unknown[]
    },
    context: z.RefinementCtx
): void => {
    // A multi-condition rule validates its AND list in the service; the
    // contract only checks the shape here. The legacy requirements apply
    // exactly when there is no condition list.
    if ((value.conditions?.length ?? 0) > 0) return
    const condition = value.condition
    if (condition === undefined) {
        context.addIssue({
            code: 'custom',
            message:
                'a rule needs a condition or at least one conditions entry',
            path: ['condition'],
        })
        return
    }
    if (condition.kind === 'event') {
        if (condition.eventType === null)
            context.addIssue({
                code: 'custom',
                message: 'an event rule needs an event type',
                path: ['condition', 'eventType'],
            })
        if (condition.metric !== null)
            context.addIssue({
                code: 'custom',
                message: 'an event rule must not name a metric',
                path: ['condition', 'metric'],
            })
        if (condition.durationSeconds > 0)
            context.addIssue({
                code: 'custom',
                message:
                    'an event rule fires at once; a duration belongs to a signal rule',
                path: ['condition', 'durationSeconds'],
            })
        return
    }
    if (condition.metric === null)
        context.addIssue({
            code: 'custom',
            message: 'a signal rule needs a metric or signal key',
            path: ['condition', 'metric'],
        })
    if (condition.eventType !== null)
        context.addIssue({
            code: 'custom',
            message: 'a signal rule must not name an event type',
            path: ['condition', 'eventType'],
        })
    if ((condition.comparator === null) !== (condition.threshold === null))
        context.addIssue({
            code: 'custom',
            message: 'set both a comparator and a threshold, or neither',
            path: ['condition', 'threshold'],
        })
}

export const alertRuleCreateSchema = alertRuleShape
    .superRefine(alertRuleConditionRefinement)
    .superRefine(alertRuleScopeRefinement)
export type AlertRuleCreate = z.output<typeof alertRuleCreateSchema>

export const alertRuleUpdateSchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    scope: alertRuleScopeSchema.optional(),
    projectId: z.string().min(1).nullable().optional(),
    serviceId: z.string().min(1).nullable().optional(),
    environmentId: z.string().min(1).nullable().optional(),
    subjectKind: alertRuleSubjectKindSchema.optional(),
    condition: alertRuleConditionSchema.optional(),
    /** When supplied, replaces the rule's whole AND list. */
    conditions: z.array(alertRuleConditionInputSchema).max(8).optional(),
    /** Null clears the binding; undefined keeps it. */
    escalationPolicyId: z.string().min(1).nullable().optional(),
    severity: alertRuleSeveritySchema.optional(),
    routing: alertRuleRoutingSchema.optional(),
    labels: z.record(z.string(), z.string()).optional(),
    cooldownSeconds: z
        .number()
        .int()
        .min(0)
        .max(7 * 24 * 60 * 60)
        .optional(),
    enabled: z.boolean().optional(),
})
export type AlertRuleUpdate = z.output<typeof alertRuleUpdateSchema>

export const alertRuleDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type AlertRuleDeleteResult = z.output<typeof alertRuleDeleteResultSchema>

export const alertRuleMatchSchema = z.object({
    ruleId: z.string(),
    ruleName: z.string(),
    severity: alertRuleSeveritySchema,
    /** The rule's condition, in the screen's words. */
    condition: z.string(),
    subject: z.string(),
    title: z.string(),
    message: z.string(),
    /** The instant the condition began. */
    since: z.string().nullable(),
    fired: z.boolean(),
})
export type AlertRuleMatch = z.output<typeof alertRuleMatchSchema>

// ─── Ad-hoc silences ────────────────────────────────────────────────────────

export const alertSilenceScopeSchema = z.enum([
    'platform',
    'project',
    'service',
    'rule',
    'label',
])
export type AlertSilenceScope = z.output<typeof alertSilenceScopeSchema>

export const alertSilenceSchema = z.object({
    id: z.string(),
    name: z.string(),
    scope: alertSilenceScopeSchema,
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    ruleId: z.string().nullable(),
    labelKey: z.string().nullable(),
    labelValue: z.string().nullable(),
    startsAt: z.string(),
    endsAt: z.string(),
    reason: z.string(),
    createdBy: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    /** Whether the silence covers `generatedAt`. */
    active: z.boolean(),
    /** The instant it ends (always known: a silence is bounded). */
    until: z.string(),
})
export type AlertSilence = z.output<typeof alertSilenceSchema>

export const alertSilenceShape = z.object({
    name: z.string().trim().min(1).max(120),
    scope: alertSilenceScopeSchema,
    projectId: z.string().min(1).nullable().default(null),
    serviceId: z.string().min(1).nullable().default(null),
    ruleId: z.string().min(1).nullable().default(null),
    labelKey: z.string().trim().min(1).max(100).nullable().default(null),
    /** Null matches any value of `labelKey`. */
    labelValue: z.string().trim().max(200).nullable().default(null),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    reason: z.string().trim().min(1).max(500),
})

const alertSilenceScopeRefinement = (
    value: {
        scope: AlertSilenceScope
        projectId: string | null
        serviceId: string | null
        ruleId: string | null
        labelKey: string | null
    },
    context: z.core.$RefinementCtx
): void => {
    const check = (active: boolean, message: string, path: string): void => {
        if (!active) context.addIssue({ code: 'custom', message, path: [path] })
    }
    check(
        value.scope === 'project'
            ? value.projectId !== null
            : value.projectId === null,
        'a project silence needs a project; other scopes must not name one',
        'projectId'
    )
    check(
        value.scope === 'service'
            ? value.serviceId !== null
            : value.serviceId === null,
        'a service silence needs a service; other scopes must not name one',
        'serviceId'
    )
    check(
        value.scope === 'rule' ? value.ruleId !== null : value.ruleId === null,
        'a rule silence needs a rule; other scopes must not name one',
        'ruleId'
    )
    check(
        value.scope === 'label'
            ? value.labelKey !== null
            : value.labelKey === null,
        'a label silence needs a label key; other scopes must not name one',
        'labelKey'
    )
}

export const alertSilenceCreateSchema = alertSilenceShape
    .refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt), {
        message: 'the silence must end after it starts',
        path: ['endsAt'],
    })
    .superRefine(alertSilenceScopeRefinement)
export type AlertSilenceCreate = z.output<typeof alertSilenceCreateSchema>

export const alertSilenceUpdateSchema = z.object({
    name: z.string().trim().min(1).max(120).optional(),
    scope: alertSilenceScopeSchema.optional(),
    projectId: z.string().min(1).nullable().optional(),
    serviceId: z.string().min(1).nullable().optional(),
    ruleId: z.string().min(1).nullable().optional(),
    labelKey: z.string().trim().min(1).max(100).nullable().optional(),
    labelValue: z.string().trim().max(200).nullable().optional(),
    startsAt: z.iso.datetime().optional(),
    endsAt: z.iso.datetime().optional(),
    reason: z.string().trim().min(1).max(500).optional(),
})
export type AlertSilenceUpdate = z.output<typeof alertSilenceUpdateSchema>

export const alertSilenceDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type AlertSilenceDeleteResult = z.output<
    typeof alertSilenceDeleteResultSchema
>

// ─── Rule dry-run / test preview and match history ──────────────────────────

/**
 * Typed refusal facts for event-rule dry-runs.
 *
 * Event rules are delivered from the event dispatcher (`alert_rules` has no
 * signal series to preview), so a dry-run never fabricates an empty preview:
 * it fails with `AlertRuleDryRunRefused` naming the reason and the manual path.
 */
export const ALERT_RULE_DRY_RUN_REFUSED_REASON =
    'event_rule_not_dry_runnable' as const
export const ALERT_RULE_DRY_RUN_REFUSED_MANUAL_PATH =
    'Save the event rule, then trigger or wait for its event in the Notifications inbox; event rules have no stored signal series to preview.' as const

export const alertRuleDryRunRefusedErrorSchema =
    standardDomainErrorPayloadSchema.extend({
        reason: z.literal(ALERT_RULE_DRY_RUN_REFUSED_REASON).optional(),
        manualPath: z.string().optional(),
    })
export type AlertRuleDryRunRefusedErrorPayload = z.output<
    typeof alertRuleDryRunRefusedErrorSchema
>

export const alertRuleDryRunInputSchema = z
    .object({
        /** Evaluate a saved rule by id. */
        ruleId: z.string().min(1).optional(),
        /** Or evaluate a draft rule payload without saving it. */
        rule: alertRuleCreateSchema.optional(),
    })
    .refine(
        (value) =>
            (value.ruleId === undefined ? 0 : 1) +
                (value.rule === undefined ? 0 : 1) ===
            1,
        { message: 'provide either ruleId or rule, not both' }
    )
export type AlertRuleDryRunInput = z.output<typeof alertRuleDryRunInputSchema>

export const alertRuleDryRunConditionSchema = z.object({
    conditionId: z.string(),
    position: z.number().int().min(0),
    kind: alertRuleSignalKindSchema,
    metric: z.string(),
    comparator: alertRuleComparatorSchema,
    threshold: z.number(),
    durationSeconds: z.number().int().nonnegative(),
    enabled: z.boolean(),
    /** Reading value when the source produced one. */
    lastValue: z.number().nullable(),
    /** Whether this condition holds for the current readings. */
    held: z.boolean(),
    /** Whether this condition has held for its duration. */
    firing: z.boolean(),
    /** The source was readable but had no fresh value. */
    missing: z.boolean(),
    /** The source was unavailable/denied/unsupported. */
    notChecked: z.object({ source: z.string(), reason: z.string() }).nullable(),
    conditionSince: z.string().nullable(),
})
export type AlertRuleDryRunCondition = z.output<
    typeof alertRuleDryRunConditionSchema
>

export const alertRuleDryRunSubjectSchema = z.object({
    subjectKey: z.string(),
    serviceId: z.string().nullable(),
    projectId: z.string().nullable(),
    held: z.boolean(),
    firing: z.boolean(),
    conditionSince: z.string().nullable(),
    missing: z.array(z.string()),
    notChecked: z.array(alertEvaluatorNotCheckedSchema),
    conditions: z.array(alertRuleDryRunConditionSchema),
})
export type AlertRuleDryRunSubject = z.output<
    typeof alertRuleDryRunSubjectSchema
>

export const alertRuleDryRunEvaluationSchema = z.object({
    mode: z.enum(['saved', 'draft']),
    ruleId: z.string().nullable(),
    ruleName: z.string(),
    ruleScope: alertRuleScopeSchema,
    projectId: z.string().nullable(),
    serviceId: z.string().nullable(),
    ruleEnabled: z.boolean(),
    evaluatedAt: z.string(),
    subjects: z.array(alertRuleDryRunSubjectSchema),
    /** Any subject holds all enabled conditions. */
    held: z.boolean(),
    /** Any subject has held for every condition duration. */
    firing: z.boolean(),
    conditionSince: z.string().nullable(),
    /** Firing AND the rule is enabled; a dry-run never dispatches. */
    wouldFire: z.boolean(),
    missing: z.array(z.string()),
    notChecked: z.array(alertEvaluatorNotCheckedSchema),
})
export type AlertRuleDryRunEvaluation = z.output<
    typeof alertRuleDryRunEvaluationSchema
>

export const alertRuleDryRunResultSchema =
    alertRuleDryRunEvaluationSchema.extend({
        /** Persisted `alert_rule_test_runs.id` for this preview. */
        testRunId: z.string(),
    })
export type AlertRuleDryRunResult = z.output<typeof alertRuleDryRunResultSchema>

export const alertRuleMatchHistorySchema = z.object({
    id: z.string(),
    ruleId: z.string().nullable(),
    ruleName: z.string(),
    ruleScope: alertRuleScopeSchema,
    severity: alertRuleSeveritySchema,
    source: alertRuleSignalKindSchema,
    condition: z.string(),
    subjectKey: z.string(),
    resourceKey: z.string(),
    title: z.string(),
    message: z.string(),
    since: z.string().nullable(),
    fired: z.boolean(),
    evaluatedAt: z.string(),
})
export type AlertRuleMatchHistory = z.output<typeof alertRuleMatchHistorySchema>

export const alertRuleTestRunSchema = z.object({
    id: z.string(),
    ruleId: z.string().nullable(),
    ruleName: z.string(),
    mode: z.enum(['saved', 'draft']),
    actorUserId: z.string().nullable(),
    actorLabel: z.string().nullable(),
    input: z.unknown(),
    result: alertRuleDryRunEvaluationSchema,
    notChecked: z.array(alertEvaluatorNotCheckedSchema),
    evaluatedAt: z.string(),
})
export type AlertRuleTestRun = z.output<typeof alertRuleTestRunSchema>

export const alertRuleHistoryQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    ruleId: z.string().min(1).optional(),
    source: alertRuleSignalKindSchema.optional(),
})
export type AlertRuleHistoryQuery = z.output<typeof alertRuleHistoryQuerySchema>

export const alertRuleHistorySchema = z.object({
    matches: z.array(alertRuleMatchHistorySchema),
    testRuns: z.array(alertRuleTestRunSchema),
    evaluator: alertEvaluatorStatusSchema,
    generatedAt: z.string(),
})
export type AlertRuleHistory = z.output<typeof alertRuleHistorySchema>

/** The alerts screen's one rule/silence read, including what is firing now. */
export const alertRuleEventOptionSchema = z.object({
    type: z.string(),
    severity: z.string(),
    producer: z.string(),
})
export type AlertRuleEventOption = z.output<typeof alertRuleEventOptionSchema>

export const alertRuleChannelOptionSchema = z.object({
    id: z.string(),
    name: z.string(),
    kind: z.string(),
    enabled: z.boolean(),
})
export type AlertRuleChannelOption = z.output<
    typeof alertRuleChannelOptionSchema
>

export const alertRulesOverviewSchema = z.object({
    rules: z.array(alertRuleSchema),
    silences: z.array(alertSilenceSchema),
    /** The most recent evaluation's fired matches, from the worker snapshot. */
    matches: z.array(alertRuleMatchSchema),
    /** The fixed event vocabulary a rule may name, for the condition picker. */
    events: z.array(alertRuleEventOptionSchema),
    /** Channels a rule may route to, without a second read of the channel screen. */
    channels: z.array(alertRuleChannelOptionSchema),
    /** The background evaluator's heartbeat; reading the page never evaluates. */
    evaluator: alertEvaluatorStatusSchema,
    /** Policies a rule may escalate through, for the escalation select. */
    escalationPolicies: z.array(alertRuleEscalationPolicyOptionSchema),
    firingCount: z.number().int().nonnegative(),
    activeSilenceCount: z.number().int().nonnegative(),
    generatedAt: z.string(),
})
export type AlertRulesOverview = z.output<typeof alertRulesOverviewSchema>

const rulesOverviewOps = standard.zod(
    alertRulesOverviewSchema,
    'alertRulesOverview'
)
const ruleCreateOps = standard.zod(alertRuleSchema, 'alertRuleCreate')
const ruleUpdateOps = standard.zod(alertRuleSchema, 'alertRuleUpdate')
const ruleDeleteOps = standard.zod(
    alertRuleDeleteResultSchema,
    'alertRuleDelete'
)
const silenceCreateOps = standard.zod(alertSilenceSchema, 'alertSilenceCreate')
const silenceUpdateOps = standard.zod(alertSilenceSchema, 'alertSilenceUpdate')
const silenceDeleteOps = standard.zod(
    alertSilenceDeleteResultSchema,
    'alertSilenceDelete'
)

export const alertRulesOverviewContract = rulesOverviewOps
    .read()
    .path('/alerts/rules')
    .input(z.object({}))
    .output(alertRulesOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertRuleCreateContract = ruleCreateOps
    .create()
    .path('/alerts/rules')
    .input((b) => b.body(alertRuleCreateSchema))
    .output(alertRuleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertRuleUpdateContract = ruleUpdateOps
    .patch()
    .path('/alerts/rules/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .body(alertRuleUpdateSchema)
    )
    .output(alertRuleSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertRuleDeleteContract = ruleDeleteOps
    .delete()
    .path('/alerts/rules/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(alertRuleDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertSilenceCreateContract = silenceCreateOps
    .create()
    .path('/alerts/silences')
    .input((b) => b.body(alertSilenceCreateSchema))
    .output(alertSilenceSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertSilenceUpdateContract = silenceUpdateOps
    .patch()
    .path('/alerts/silences/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .body(alertSilenceUpdateSchema)
    )
    .output(alertSilenceSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertSilenceDeleteContract = silenceDeleteOps
    .delete()
    .path('/alerts/silences/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(alertSilenceDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const overviewOps = standard.zod(
    alertMaintenanceOverviewSchema,
    'alertMaintenanceOverview'
)
const createOps = standard.zod(
    alertMaintenanceWindowSchema,
    'alertMaintenanceWindowCreate'
)
const updateOps = standard.zod(
    alertMaintenanceWindowSchema,
    'alertMaintenanceWindowUpdate'
)
const deleteOps = standard.zod(
    alertMaintenanceDeleteResultSchema,
    'alertMaintenanceDelete'
)

export const alertMaintenanceOverviewContract = overviewOps
    .read()
    .path('/alerts/maintenance')
    .input(z.object({}))
    .output(alertMaintenanceOverviewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertMaintenanceCreateContract = createOps
    .create()
    .path('/alerts/maintenance')
    .input((b) => b.body(alertMaintenanceWindowCreateSchema))
    .output(alertMaintenanceWindowSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertMaintenanceUpdateContract = updateOps
    .patch()
    .path('/alerts/maintenance/{id}')
    .input((b) =>
        b
            .params(z.object({ id: z.string().min(1) }))
            .body(alertMaintenanceWindowUpdateSchema)
    )
    .output(alertMaintenanceWindowSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertMaintenanceDeleteContract = deleteOps
    .delete()
    .path('/alerts/maintenance/{id}')
    .input((b) => b.params(z.object({ id: z.string().min(1) })))
    .output(alertMaintenanceDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const ruleDryRunOps = standard.zod(
    alertRuleDryRunResultSchema,
    'alertRuleDryRun'
)
const ruleHistoryOps = standard.zod(alertRuleHistorySchema, 'alertRuleHistory')

type AlertDomainErrorBuilder = Parameters<
    typeof standardDomainErrorContracts
>[0]

function alertRuleDryRunRefused(e: AlertDomainErrorBuilder) {
    return e('BAD_REQUEST')
        .message(
            `AlertRuleDryRunRefused (${ALERT_RULE_DRY_RUN_REFUSED_REASON}): ${ALERT_RULE_DRY_RUN_REFUSED_MANUAL_PATH}`
        )
        .status(400)
        .data(alertRuleDryRunRefusedErrorSchema)
}

export const alertRuleDryRunContract = ruleDryRunOps
    .create()
    .path('/alerts/rules/dry-run')
    .input((b) => b.body(alertRuleDryRunInputSchema))
    .output(alertRuleDryRunResultSchema)
    .errors((e) => [
        ...standardDomainErrorContracts(e),
        alertRuleDryRunRefused(e),
    ])
    .build()

export const alertRuleHistoryContract = ruleHistoryOps
    .list()
    .path('/alerts/rules/history')
    .input((b) => b.query(alertRuleHistoryQuerySchema))
    .output(alertRuleHistorySchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const alertsContract = oc.router({
    maintenance: alertMaintenanceOverviewContract,
    createMaintenance: alertMaintenanceCreateContract,
    updateMaintenance: alertMaintenanceUpdateContract,
    deleteMaintenance: alertMaintenanceDeleteContract,
    rules: alertRulesOverviewContract,
    createRule: alertRuleCreateContract,
    updateRule: alertRuleUpdateContract,
    deleteRule: alertRuleDeleteContract,
    dryRunRule: alertRuleDryRunContract,
    ruleHistory: alertRuleHistoryContract,
    createSilence: alertSilenceCreateContract,
    updateSilence: alertSilenceUpdateContract,
    deleteSilence: alertSilenceDeleteContract,
})

export type AlertsContract = typeof alertsContract
