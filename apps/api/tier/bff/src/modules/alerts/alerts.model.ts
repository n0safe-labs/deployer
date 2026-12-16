import { createHash } from 'node:crypto'

import type {
    AlertRule,
    AlertRuleComparator,
    AlertRuleCondition,
    AlertRuleConditionEntry,
    AlertRuleMatch,
    AlertRuleRouting,
    AlertRuleSeverity,
    AlertRuleSubjectKind,
    AlertSilence,
    PlatformAlert,
    PlatformAlertCode,
} from '@deployer/bff-contracts'
import { eventDefinition } from '@deployer/shared/core/modules/notifications/index'
import type {
    AlertRuleDefinition,
    AlertRuleMatch as EvaluatedAlertRuleMatch,
    AlertSignal,
    AlertSilenceDefinition,
} from '@deployer/shared/core/modules/notifications/index'
import type {
    AlertRuleRow,
    AlertSilenceRow,
} from '@deployer/shared/core/modules/notifications/index'

import type { AlertRuleConditionRow } from './repositories/alert-evaluator.repository'

/**
 * The metric namespace a derived platform alert is evaluated as.
 *
 * A rule names `platform.alert.<code>` (or the `platform.alert.*` prefix) so a
 * future service metric cannot collide with a platform alert code.
 */
export const PLATFORM_ALERT_METRIC_PREFIX = 'platform.alert.'

/** The incident/resource key a platform alert opens and recovers. */
export const PLATFORM_ALERT_RESOURCE_PREFIX = 'platform-alert:'

/**
 * How long one derived alert keeps the same event id.
 *
 * The dispatcher's delivery memo is per `(eventId, channelId)` forever; a stable
 * id would mean "delivered once, never again". Bucketing makes a still-firing
 * alert a new event after the bucket, while the incident cooldown suppresses the
 * repeats inside it.
 */
export const PLATFORM_ALERT_EVENT_BUCKET_MS = 5 * 60 * 1000

/**
 * The registry type a derived platform alert is delivered as.
 *
 * The notification vocabulary is fixed (`events.registry.ts`), so a derived
 * alert reuses the closest real type instead of inventing one: a dead node is
 * `node.down`, an exhausted budget is platform dependency health, and a
 * certificate expiry keeps its certificate type. The specific code travels in
 * the message and in the rule's `platform.alert.<code>` signal.
 */
const EVENT_TYPE_BY_CODE: Readonly<Record<PlatformAlertCode, string>> = {
    'node-down': 'node.down',
    'deployment-failure-streak': 'deployment.failed',
    'backup-failed': 'backup.failed',
    'backup-overdue': 'backup.failed',
    'certificate-expiring': 'certificate.expiring',
    'certificate-expired': 'certificate.expired',
    'api-token-expiring': 'api_token.expiring',
    'api-token-expired': 'api_token.expired',
    'scanner-gate-blocked': 'platform.health.down',
    'slo-budget-exhausted': 'platform.health.down',
    'slo-burn-rate': 'platform.health.down',
}

const CONDITION_KIND_BY_CODE: Readonly<
    Record<PlatformAlertCode, AlertSignal['kind']>
> = {
    'node-down': 'engine',
    'deployment-failure-streak': 'metric',
    'backup-failed': 'health',
    'backup-overdue': 'health',
    'certificate-expiring': 'health',
    'certificate-expired': 'health',
    'api-token-expiring': 'health',
    'api-token-expired': 'health',
    'scanner-gate-blocked': 'health',
    'slo-budget-exhausted': 'budget',
    'slo-burn-rate': 'slo',
}

/**
 * The snapshot source a code comes from.
 *
 * A recovery must not be sent because a source was simply not read: the alert
 * disappears from a partial snapshot exactly like a fixed one. The evaluator
 * checks this against `summary.notChecked`/`denied` before closing an incident.
 */
export type PlatformAlertSource =
    | 'deploymentAlerts'
    | 'engine'
    | 'backups'
    | 'certificates'
    | 'apiTokens'
    | 'slo'

const SOURCE_BY_CODE: Readonly<Record<PlatformAlertCode, PlatformAlertSource>> =
    {
        'node-down': 'engine',
        'deployment-failure-streak': 'deploymentAlerts',
        'backup-failed': 'backups',
        'backup-overdue': 'backups',
        'certificate-expiring': 'certificates',
        'certificate-expired': 'certificates',
        'api-token-expiring': 'apiTokens',
        'api-token-expired': 'apiTokens',
        'scanner-gate-blocked': 'deploymentAlerts',
        'slo-budget-exhausted': 'slo',
        'slo-burn-rate': 'slo',
    }

export function platformAlertSource(
    code: PlatformAlertCode
): PlatformAlertSource {
    return SOURCE_BY_CODE[code]
}

const RECOVERY_EVENT_TYPE: Readonly<Record<string, string>> = {
    'node.down': 'node.up',
    'deployment.failed': 'deployment.recovered',
    'certificate.expiring': 'certificate.renewed',
    'certificate.expired': 'certificate.renewed',
    'platform.health.down': 'platform.health.up',
}

export function platformAlertMetric(code: PlatformAlertCode): string {
    return `${PLATFORM_ALERT_METRIC_PREFIX}${code}`
}

/** The platform alert code named by a legacy `platform.alert.<code>` metric rule. */
export function platformAlertCodeOfMetric(
    metric: string | null
): string | null {
    if (!metric?.startsWith(PLATFORM_ALERT_METRIC_PREFIX)) return null
    const code = metric.slice(PLATFORM_ALERT_METRIC_PREFIX.length).trim()
    return code === '' ? null : code
}

/** The known platform alert code named by a legacy `platform.alert.<code>` metric. */
export function platformAlertCodeKnown(
    metric: string | null
): PlatformAlertCode | null {
    const code = platformAlertCodeOfMetric(metric)
    return code !== null && Object.hasOwn(EVENT_TYPE_BY_CODE, code)
        ? (code as PlatformAlertCode)
        : null
}

/**
 * Subject kind for a rule row, compatible with pre-0312 rows that have no
 * `alert_rule_subjects` row: legacy `platform.alert.*` metric rules normalize
 * to `platform_alert`, service+environment narrows to `service_environment`,
 * and every other row derives from its scope.
 */
export function deriveAlertRuleSubjectKind(
    row: {
        readonly scope: 'platform' | 'project' | 'service'
        readonly environmentId: string | null
        readonly metric: string | null
    },
    stored?: AlertRuleSubjectKind | null
): AlertRuleSubjectKind {
    if (platformAlertCodeOfMetric(row.metric) !== null) return 'platform_alert'
    if (
        stored === 'service' ||
        stored === 'service_environment' ||
        stored === 'project' ||
        stored === 'platform' ||
        stored === 'platform_alert'
    )
        return stored
    if (row.scope === 'service' && row.environmentId !== null)
        return 'service_environment'
    return row.scope
}

export function platformAlertEventType(code: PlatformAlertCode): string {
    return EVENT_TYPE_BY_CODE[code]
}

export function platformAlertConditionKind(
    code: PlatformAlertCode
): AlertSignal['kind'] {
    return CONDITION_KIND_BY_CODE[code]
}

export function platformAlertRecoveryType(eventType: string): string {
    return RECOVERY_EVENT_TYPE[eventType] ?? 'platform.health.up'
}

export function platformAlertResourceKey(alert: PlatformAlert): string {
    return `${PLATFORM_ALERT_RESOURCE_PREFIX}${alert.code}:${alert.subject}`
}

/** The resource key decoded back into the code that opened the incident. */
export function platformAlertCodeOfResourceKey(
    resourceKey: string
): PlatformAlertCode | null {
    if (!resourceKey.startsWith(PLATFORM_ALERT_RESOURCE_PREFIX)) return null
    const rest = resourceKey.slice(PLATFORM_ALERT_RESOURCE_PREFIX.length)
    const separator = rest.indexOf(':')
    const code = separator === -1 ? rest : rest.slice(0, separator)
    return Object.hasOwn(EVENT_TYPE_BY_CODE, code)
        ? (code as PlatformAlertCode)
        : null
}

/** A deterministic UUIDv5-shaped id: the same alert in the same bucket is the same event. */
export function platformAlertEventId(alert: PlatformAlert, now: Date): string {
    const bucket = Math.floor(now.getTime() / PLATFORM_ALERT_EVENT_BUCKET_MS)
    const digest = createHash('sha256')
        .update(`${platformAlertResourceKey(alert)}:${String(bucket)}`)
        .digest('hex')
    const variant = ((parseInt(digest.slice(16, 18), 16) & 0x3f) | 0x80)
        .toString(16)
        .padStart(2, '0')
    return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(
        13,
        16
    )}-${variant}${digest.slice(18, 20)}-${digest.slice(20, 32)}`
}

/**
 * One derived platform alert as the rule engine sees it.
 *
 * `value` stays null: the alert carries a fact, not a measurement. A rule with
 * a comparator therefore never matches a platform alert by accident; only a
 * presence rule (no comparator) can.
 */
export function platformAlertSignal(
    alert: PlatformAlert,
    now: Date
): AlertSignal {
    const severity: AlertRuleSeverity =
        alert.severity === 'blocking' ? 'critical' : 'warning'
    return {
        kind: platformAlertConditionKind(alert.code),
        name: platformAlertMetric(alert.code),
        subjectKey: platformAlertResourceKey(alert),
        projectId: null,
        serviceId: null,
        environmentId: null,
        severity,
        value: null,
        since: alert.since,
        labels: {
            source: 'platform',
            alert: alert.code,
            severity: alert.severity,
            subject: alert.subject,
        },
        title: `Platform alert — ${alert.code}`,
        message: alert.message,
        occurredAt: now.toISOString(),
    }
}

/** The notification message a derived alert becomes. */
export function platformAlertMessage(input: {
    readonly alert: PlatformAlert
    readonly eventId: string
    readonly now: Date
}) {
    const { alert } = input
    const eventType = platformAlertEventType(alert.code)
    const severity: AlertRuleSeverity =
        alert.severity === 'blocking' ? 'critical' : 'warning'
    const definition = eventDefinition(eventType)
    return {
        eventId: input.eventId,
        eventType,
        severity,
        title: `Platform alert — ${alert.code}: ${alert.subject}`,
        body: alert.message,
        resourceKey: platformAlertResourceKey(alert),
        projectId: null,
        occurredAt: input.now.toISOString(),
        link:
            definition?.link({ aggregateId: alert.subject, payload: {} }) ??
            '/dashboard/operations',
    } as const
}

export function toAlertRuleView(
    row: AlertRuleRow,
    firing: boolean,
    conditions: readonly AlertRuleConditionRow[] = [],
    escalationPolicyId: string | null = null,
    storedSubjectKind?: AlertRuleSubjectKind | null
): AlertRule {
    const subjectKind = deriveAlertRuleSubjectKind(row, storedSubjectKind)
    const routing: AlertRuleRouting = {
        channelIds: [...row.routing.channelIds],
        allChannels: row.routing.allChannels,
    }
    const condition: AlertRuleCondition = {
        kind: row.conditionKind,
        eventType: row.eventType,
        metric: row.metric,
        comparator: row.comparator,
        threshold: row.threshold,
        durationSeconds: row.durationSeconds,
    }
    return {
        id: row.id,
        name: row.name,
        description: row.description,
        scope: row.scope,
        projectId: row.projectId,
        serviceId: row.serviceId,
        environmentId: row.environmentId,
        subjectKind,
        condition,
        conditions: conditions.map((entry): AlertRuleConditionEntry => ({
            id: entry.id,
            position: entry.position,
            kind: entry.kind,
            metric: entry.metric,
            comparator: entry.comparator,
            threshold: entry.threshold,
            durationSeconds: entry.durationSeconds,
            enabled: entry.enabled,
        })),
        escalationPolicyId,
        severity: row.severity,
        routing,
        labels: { ...row.labels },
        cooldownSeconds: row.cooldownSeconds,
        enabled: row.enabled,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        firing,
    }
}

export function toAlertSilenceView(
    row: AlertSilenceRow,
    at: Date
): AlertSilence {
    const startsAt = row.startsAt
    const endsAt = row.endsAt
    return {
        id: row.id,
        name: row.name,
        scope: row.scope,
        projectId: row.projectId,
        serviceId: row.serviceId,
        ruleId: row.ruleId,
        labelKey: row.labelKey,
        labelValue: row.labelValue,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        reason: row.reason,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
        active: at >= startsAt && at < endsAt,
        until: endsAt.toISOString(),
    }
}

export function toAlertRuleMatchView(
    match: EvaluatedAlertRuleMatch
): AlertRuleMatch {
    return {
        ruleId: match.rule.id,
        ruleName: match.rule.name,
        severity: match.rule.severity,
        condition: conditionWords(match.rule.condition),
        subject: match.signal.subjectKey,
        title: match.signal.title,
        message: match.signal.message,
        since: match.conditionSince.toISOString(),
        fired: match.fired,
    }
}

const isSeverity = (value: unknown): value is AlertRuleSeverity =>
    value === 'critical' || value === 'warning' || value === 'info'

/**
 * Read one match view out of the evaluator's persisted `last_matches` JSON.
 *
 * The snapshot is written by `toAlertRuleMatchView`, but a jsonb column is
 * outside the type system: a malformed row is skipped instead of rendered. An
 * absent snapshot (the worker never ran) is handled by the caller, not here.
 */
export function alertRuleMatchViewOfSnapshot(
    value: unknown
): AlertRuleMatch | null {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        return null
    const record = value as Record<string, unknown>
    const {
        ruleId,
        ruleName,
        severity,
        condition,
        subject,
        title,
        message,
        since,
        fired,
    } = record
    const sinceValue =
        since === null ? null : typeof since === 'string' ? since : undefined
    if (
        typeof ruleId !== 'string' ||
        typeof ruleName !== 'string' ||
        !isSeverity(severity) ||
        typeof condition !== 'string' ||
        typeof subject !== 'string' ||
        typeof title !== 'string' ||
        typeof message !== 'string' ||
        sinceValue === undefined ||
        typeof fired !== 'boolean'
    )
        return null
    return {
        ruleId,
        ruleName,
        severity,
        condition,
        subject,
        title,
        message,
        since: sinceValue,
        fired,
    }
}

const COMPARATOR_WORDS: Readonly<Record<AlertRuleComparator, string>> = {
    gt: '>',
    gte: '≥',
    lt: '<',
    lte: '≤',
    eq: '=',
    neq: '≠',
}

export function conditionWords(condition: AlertRuleCondition): string {
    if (condition.kind === 'event')
        return `event ${condition.eventType ?? '(missing)'}`
    const base = `${condition.kind} ${condition.metric ?? '(missing)'}`
    const compared =
        condition.comparator !== null && condition.threshold !== null
            ? ` ${COMPARATOR_WORDS[condition.comparator]} ${String(condition.threshold)}`
            : ''
    const held =
        condition.durationSeconds > 0
            ? ` for ${String(condition.durationSeconds)}s`
            : ''
    return `${base}${compared}${held}`
}

/** The rule target in the operator's words. */
export function alertRuleTargetWords(rule: AlertRuleDefinition): string {
    switch (rule.scope) {
        case 'platform':
            return 'Platform'
        case 'project':
            return `Project ${rule.projectId ?? '—'}`
        case 'service':
            return `Service ${rule.serviceId ?? '—'}`
    }
}

/** The routing in the operator's words. */
export function alertRuleRoutingWords(rule: AlertRuleDefinition): string {
    if (rule.routing.allChannels) return 'Every accepting channel'
    if (rule.routing.channelIds.length === 0) return 'No channel'
    return `${String(rule.routing.channelIds.length)} channel${
        rule.routing.channelIds.length === 1 ? '' : 's'
    }`
}

/** The silence target in the operator's words. */
export function alertSilenceTargetWords(
    silence: AlertSilenceDefinition
): string {
    switch (silence.scope) {
        case 'platform':
            return 'Platform'
        case 'project':
            return `Project ${silence.projectId ?? '—'}`
        case 'service':
            return `Service ${silence.serviceId ?? '—'}`
        case 'rule':
            return `Rule ${silence.ruleId ?? '—'}`
        case 'label':
            return `Label ${silence.labelKey ?? '—'}${
                silence.labelValue === null ? '' : `=${silence.labelValue}`
            }`
    }
}
