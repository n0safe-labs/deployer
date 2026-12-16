import type { PlatformOperationalSummary } from '@deployer/bff-contracts'
import type { AlertEvaluatorNotChecked } from '@deployer/schema/global/platform/alert-evaluator'
import type {
    MetricCondition,
    MetricConditionNotChecked,
    MetricConditionReading,
    MetricConditionState,
    MetricRuleEvaluation,
} from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import {
    evaluateMetricConditions,
    type MetricConditionKind,
} from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import type { AlertRuleRow } from '@deployer/shared/core/modules/notifications/index'

import type {
    AlertHealthProbeReading,
    AlertMetricReading,
    AlertRuleConditionRow,
    AlertRuleConditionStateRow,
    AlertSignalTarget,
} from '../repositories/alert-evaluator.repository'

/** The resource-key prefix a multi-condition rule opens and recovers. */
export const METRIC_RULE_RESOURCE_PREFIX = 'metric-rule:'

/**
 * Signal key vocabulary for the multi-condition adapters.
 *
 * ── METRIC ──────────────────────────────────────────────────────────────────
 * The condition metric is the exact `metric_samples.metric` key. Service and
 * project subjects read that service's series; the `platform` subject reads
 * global series where `metric_samples.service_id IS NULL`.
 *
 * ── HEALTH ──────────────────────────────────────────────────────────────────
 * Read from the latest fresh `health_checks` row for the service:
 * - `health.healthy`    1 when status = healthy, 0 when unhealthy
 * - `health.unhealthy`  1 when status = unhealthy, 0 when healthy
 * - `health.responseTimeMs`  the probe's response time in ms
 * `unknown`/`starting`, a missing probe or a stale probe is missing/no-data,
 * never healthy.
 *
 * ── SLO / BUDGET ────────────────────────────────────────────────────────────
 * Keys are `<kind>.<objectiveKind>.<field>`:
 * - objectiveKind: availability | latency | deployment-success | deployment-latency
 * - slo fields: burnRate.oneHour, burnRate.sixHours, burnRate.day,
 *   observedRatio, observedP95Ms, target, samples
 * - budget fields: remainingRatio, exhausted (1/0), remaining, consumed, allowed
 *   (an optional `errorBudget.` prefix is accepted before the budget field)
 * Service subjects match service-scope availability/latency objectives;
 * project subjects match project-scope deployment objectives. An objective with
 * state `unknown`, or a null field, is missing/no-data — never fabricated zero.
 *
 * ── ENGINE ──────────────────────────────────────────────────────────────────
 * Platform subject/scope only:
 * - `engine.nodes.active`, `engine.nodes.down`, `engine.nodes.managers`,
 *   `engine.nodes.workers` from `snapshot.fleet.engine`
 * - `engine.alerts.node-down` from the node-down platform alerts count
 */
export const ALERT_HEALTH_SIGNAL_KEYS = [
    'health.healthy',
    'health.unhealthy',
    'health.responseTimeMs',
] as const

export const ALERT_ENGINE_SIGNAL_KEYS = [
    'engine.nodes.active',
    'engine.nodes.down',
    'engine.nodes.managers',
    'engine.nodes.workers',
    'engine.alerts.node-down',
] as const

const SLO_OBJECTIVE_KINDS = [
    'availability',
    'latency',
    'deployment-success',
    'deployment-latency',
] as const
export type AlertSloObjectiveKind = (typeof SLO_OBJECTIVE_KINDS)[number]

const SLO_FIELDS = new Set([
    'burnRate.oneHour',
    'burnRate.sixHours',
    'burnRate.day',
    'observedRatio',
    'observedP95Ms',
    'target',
    'samples',
])
const BUDGET_FIELDS = new Set([
    'remainingRatio',
    'exhausted',
    'remaining',
    'consumed',
    'allowed',
])

export type AlertRuleSubjectType = 'service' | 'project' | 'platform'

export type AlertRuleSubject = {
    readonly subjectKey: string
    /** `service:<id>`, `project:<id>` or `platform`. */
    readonly type: AlertRuleSubjectType
    readonly serviceId: string | null
    readonly projectId: string | null
    readonly resourceKey: string
}

/** All signal data loaded once for one evaluator tick / dry-run. */
export type AlertRuleSignalData = {
    readonly at: Date
    readonly staleAfterMs: number
    readonly summary: PlatformOperationalSummary | null
    readonly snapshotError: string | null
    readonly services: readonly AlertSignalTarget[]
    readonly projects: readonly string[]
    readonly servicesError: string | null
    readonly projectsError: string | null
    readonly metricsByService: ReadonlyMap<
        string,
        ReadonlyMap<string, AlertMetricReading>
    >
    readonly platformMetrics: ReadonlyMap<string, AlertMetricReading>
    readonly metricsErrors: ReadonlyMap<string, string>
    /**
     * Latest probe per target, keyed `${serviceId}:${environmentId ?? ''}`.
     * Null environment key uses the latest probe across environments.
     */
    readonly healthByService: ReadonlyMap<string, AlertHealthProbeReading>
    readonly healthError: string | null
}

export type AlertRuleSubjectEvaluationResult = {
    readonly subject: AlertRuleSubject
    readonly evaluation: MetricRuleEvaluation
}

export type AlertConditionSignalResult = {
    readonly reading: MetricConditionReading | null
    readonly notChecked: MetricConditionNotChecked | null
}

const missing = (): AlertConditionSignalResult => ({
    reading: null,
    notChecked: null,
})
const notChecked = (
    source: string,
    reason: string
): AlertConditionSignalResult => ({
    reading: null,
    notChecked: { source, reason },
})
const reading = (
    value: number,
    observedAt: Date
): AlertConditionSignalResult => ({
    reading: { value, observedAt },
    notChecked: null,
})

const signalKindOfCondition = (
    condition: Pick<MetricCondition, 'kind'>
): MetricConditionKind => condition.kind

function parseSnapshotDate(value: string, fallback: Date): Date {
    const parsed = new Date(value)
    return Number.isFinite(parsed.getTime()) ? parsed : fallback
}

function sourceProblem(
    summary: PlatformOperationalSummary,
    source: 'slo' | 'engine'
): string | null {
    if ((summary.denied as readonly string[]).includes(source))
        return `platform source ${source} denied`
    if ((summary.notChecked as readonly string[]).includes(source))
        return `platform source ${source} not checked`
    return null
}

export function parseSloSignalKey(
    kind: 'slo' | 'budget',
    metric: string
): {
    readonly objectiveKind: AlertSloObjectiveKind
    readonly field: string
} | null {
    const parts = metric.split('.')
    if (parts.length < 3 || parts[0] !== kind) return null
    const objectiveKind = parts[1]
    if (!SLO_OBJECTIVE_KINDS.includes(objectiveKind as AlertSloObjectiveKind))
        return null
    let field = parts.slice(2).join('.')
    if (kind === 'budget' && field.startsWith('errorBudget.'))
        field = field.slice('errorBudget.'.length)
    const allowed = kind === 'slo' ? SLO_FIELDS : BUDGET_FIELDS
    if (!allowed.has(field)) return null
    return { objectiveKind: objectiveKind as AlertSloObjectiveKind, field }
}

function objectiveRequiresSubject(
    objectiveKind: AlertSloObjectiveKind
): 'service' | 'project' {
    return objectiveKind === 'availability' || objectiveKind === 'latency'
        ? 'service'
        : 'project'
}

function conditionWantsServiceSubject(
    condition: Pick<MetricCondition, 'kind' | 'metric'>
): boolean {
    if (condition.kind === 'metric' || condition.kind === 'health') return true
    if (condition.kind === 'slo' || condition.kind === 'budget') {
        const parsed = parseSloSignalKey(condition.kind, condition.metric)
        return (
            parsed !== null &&
            objectiveRequiresSubject(parsed.objectiveKind) === 'service'
        )
    }
    return false
}

function conditionWantsProjectSubject(
    condition: Pick<MetricCondition, 'kind' | 'metric'>
): boolean {
    if (condition.kind !== 'slo' && condition.kind !== 'budget') return false
    const parsed = parseSloSignalKey(condition.kind, condition.metric)
    return (
        parsed !== null &&
        objectiveRequiresSubject(parsed.objectiveKind) === 'project'
    )
}

function conditionWantsPlatformSubject(
    condition: Pick<MetricCondition, 'kind'>
): boolean {
    return condition.kind === 'metric' || condition.kind === 'engine'
}

function resourceKeyFor(rule: AlertRuleRow, subjectKey: string): string {
    // Preserve the historical service-scope resource key (existing open
    // incidents and dedupe rows keep recovering); multi-subject scopes get a
    // per-subject key so subjects never share an incident or cooldown.
    if (rule.scope === 'service')
        return `${METRIC_RULE_RESOURCE_PREFIX}${rule.id}`
    return `${METRIC_RULE_RESOURCE_PREFIX}${rule.id}:${subjectKey}`
}

function serviceSubject(
    rule: AlertRuleRow,
    service: AlertSignalTarget
): AlertRuleSubject {
    const subjectKey = `service:${service.id}`
    return {
        subjectKey,
        type: 'service',
        serviceId: service.id,
        projectId: service.projectId,
        resourceKey: resourceKeyFor(rule, subjectKey),
    }
}

function projectSubject(
    rule: AlertRuleRow,
    projectId: string
): AlertRuleSubject {
    const subjectKey = `project:${projectId}`
    return {
        subjectKey,
        type: 'project',
        serviceId: null,
        projectId,
        resourceKey: resourceKeyFor(rule, subjectKey),
    }
}

function platformSubject(rule: AlertRuleRow): AlertRuleSubject {
    return {
        subjectKey: 'platform',
        type: 'platform',
        serviceId: null,
        projectId: null,
        resourceKey: resourceKeyFor(rule, 'platform'),
    }
}

/**
 * Resolve the deterministic subjects a rule evaluates for its scope.
 *
 * - service: exactly `service:<rule.serviceId>`.
 * - project: services of the project for service-bound conditions (metric,
 *   health, service SLO/budget) plus `project:<rule.projectId>` for project
 *   deployment objectives. If the service list could not be read, a fallback
 *   project subject surfaces typed notChecked instead of silently firing zero.
 * - platform: all services / projects for conditions that address them, plus
 *   `platform` for platform series (`service_id IS NULL`), engine, and as the
 *   fallback when target resolution failed. Each subject evaluates the whole
 *   AND list; unsupported kind/subject combinations are typed notChecked.
 */
export function resolveAlertRuleSubjects(input: {
    readonly rule: AlertRuleRow
    readonly conditions: readonly AlertRuleConditionRow[]
    readonly services: readonly AlertSignalTarget[]
    readonly projects: readonly string[]
    readonly servicesAvailable: boolean
    readonly projectsAvailable: boolean
}): readonly AlertRuleSubject[] {
    const { rule } = input
    if (rule.scope === 'service') {
        if (rule.serviceId === null) return []
        return [
            {
                subjectKey: `service:${rule.serviceId}`,
                type: 'service',
                serviceId: rule.serviceId,
                projectId: null,
                resourceKey: resourceKeyFor(rule, `service:${rule.serviceId}`),
            },
        ]
    }

    const enabled = input.conditions.filter((condition) => condition.enabled)
    const wantsService = enabled.some((condition) =>
        conditionWantsServiceSubject(condition)
    )
    const wantsProject = enabled.some((condition) =>
        conditionWantsProjectSubject(condition)
    )
    const wantsPlatform = enabled.some((condition) =>
        conditionWantsPlatformSubject(condition)
    )

    const subjects: AlertRuleSubject[] = []
    const seen = new Set<string>()
    const add = (subject: AlertRuleSubject): void => {
        if (seen.has(subject.subjectKey)) return
        seen.add(subject.subjectKey)
        subjects.push(subject)
    }

    if (rule.scope === 'project') {
        if (rule.projectId === null) return []
        if (wantsService && input.servicesAvailable) {
            for (const service of [...input.services]
                .filter((entry) => entry.projectId === rule.projectId)
                .sort((left, right) => left.id.localeCompare(right.id)))
                add(serviceSubject(rule, service))
        }
        if (wantsProject || (wantsService && !input.servicesAvailable))
            add(projectSubject(rule, rule.projectId))
        // An unsupported kind/scope combination (e.g. engine on a project
        // rule, invalid SLO/budget key, or no resolved service) must still
        // produce a subject so the condition yields typed notChecked rather
        // than silently matching nothing.
        if (subjects.length === 0) add(projectSubject(rule, rule.projectId))
        return subjects
    }

    // platform scope
    if (wantsService && input.servicesAvailable) {
        for (const service of [...input.services].sort((left, right) =>
            left.id.localeCompare(right.id)
        ))
            add(serviceSubject(rule, service))
    }
    if (wantsProject && input.projectsAvailable) {
        for (const projectId of [...input.projects].sort((left, right) =>
            left.localeCompare(right)
        ))
            add(projectSubject(rule, projectId))
    }
    if (
        wantsPlatform ||
        (!input.servicesAvailable && wantsService) ||
        (!input.projectsAvailable && wantsProject) ||
        subjects.length === 0
    )
        add(platformSubject(rule))
    return subjects
}

function evaluateMetricSignal(
    condition: MetricCondition,
    subject: AlertRuleSubject,
    data: AlertRuleSignalData
): AlertConditionSignalResult {
    if (subject.type === 'service') {
        if (subject.serviceId === null) return missing()
        const error = data.metricsErrors.get(subject.serviceId)
        if (error !== undefined) return notChecked('metric_samples', error)
        const value = data.metricsByService
            .get(subject.serviceId)
            ?.get(condition.metric)
        return value === undefined
            ? missing()
            : reading(value.value, value.observedAt)
    }
    if (subject.type === 'platform') {
        const error = data.metricsErrors.get('platform')
        if (error !== undefined) return notChecked('metric_samples', error)
        const value = data.platformMetrics.get(condition.metric)
        return value === undefined
            ? missing()
            : reading(value.value, value.observedAt)
    }
    if (data.servicesError !== null)
        return notChecked('services', data.servicesError)
    return notChecked(
        'metric_samples',
        'metric signals require a service or platform subject'
    )
}

function evaluateHealthSignal(
    condition: MetricCondition,
    subject: AlertRuleSubject,
    data: AlertRuleSignalData,
    environmentId: string | null
): AlertConditionSignalResult {
    if (
        !(ALERT_HEALTH_SIGNAL_KEYS as readonly string[]).includes(
            condition.metric
        )
    )
        return notChecked(
            'health_checks',
            `unsupported health signal key '${condition.metric}'`
        )
    if (subject.type !== 'service' || subject.serviceId === null) {
        if (data.servicesError !== null)
            return notChecked('services', data.servicesError)
        return notChecked(
            'health_checks',
            'health signals require a service subject'
        )
    }
    if (data.healthError !== null)
        return notChecked('health_checks', data.healthError)
    const probe = data.healthByService.get(
        `${subject.serviceId}:${environmentId ?? ''}`
    )
    if (probe === undefined) return missing()
    if (probe.status !== 'healthy' && probe.status !== 'unhealthy')
        return missing()
    if (condition.metric === 'health.responseTimeMs') {
        return probe.responseTime === null
            ? missing()
            : reading(probe.responseTime, probe.checkedAt)
    }
    if (condition.metric === 'health.healthy')
        return reading(probe.status === 'healthy' ? 1 : 0, probe.checkedAt)
    return reading(probe.status === 'unhealthy' ? 1 : 0, probe.checkedAt)
}

function evaluateSloSignal(
    condition: MetricCondition,
    subject: AlertRuleSubject,
    data: AlertRuleSignalData
): AlertConditionSignalResult {
    if (condition.kind !== 'slo' && condition.kind !== 'budget')
        return notChecked('slo', 'not an SLO/budget condition')
    const parsed = parseSloSignalKey(condition.kind, condition.metric)
    if (parsed === null)
        return notChecked(
            'slo',
            `unsupported ${condition.kind} signal key '${condition.metric}'`
        )
    const requires = objectiveRequiresSubject(parsed.objectiveKind)
    if (subject.type !== requires)
        return notChecked(
            'slo',
            `${condition.kind} objective kind '${parsed.objectiveKind}' requires a ${requires} subject`
        )
    if (data.summary === null)
        return notChecked(
            'slo',
            data.snapshotError ?? 'platform snapshot unavailable'
        )
    const problem = sourceProblem(data.summary, 'slo')
    if (problem !== null) return notChecked('slo', problem)
    const slo = data.summary.slo
    if (slo === null)
        return notChecked('slo', 'platform SLO summary unavailable')
    const objective = slo.objectives.find(
        (entry) =>
            entry.kind === parsed.objectiveKind &&
            (subject.type === 'service'
                ? entry.scope === 'service' &&
                  entry.serviceId === subject.serviceId
                : entry.scope === 'project' &&
                  entry.projectId === subject.projectId)
    )
    if (objective === undefined) return missing()
    // Too few samples to judge: every field is unknown, never fabricated zero.
    if (objective.state === 'unknown') return missing()
    let value: number | null
    if (condition.kind === 'slo') {
        switch (parsed.field) {
            case 'burnRate.oneHour':
                value = objective.burnRate.oneHour
                break
            case 'burnRate.sixHours':
                value = objective.burnRate.sixHours
                break
            case 'burnRate.day':
                value = objective.burnRate.day
                break
            case 'observedRatio':
                value = objective.observedRatio
                break
            case 'observedP95Ms':
                value = objective.observedP95Ms
                break
            case 'target':
                value = objective.target
                break
            case 'samples':
                value = objective.samples
                break
            default:
                return notChecked(
                    'slo',
                    `unsupported slo signal key '${condition.metric}'`
                )
        }
    } else {
        switch (parsed.field) {
            case 'remainingRatio':
                value = objective.errorBudget.remainingRatio
                break
            case 'exhausted':
                value = objective.errorBudget.exhausted ? 1 : 0
                break
            case 'remaining':
                value = objective.errorBudget.remaining
                break
            case 'consumed':
                value = objective.errorBudget.consumed
                break
            case 'allowed':
                value = objective.errorBudget.allowed
                break
            default:
                return notChecked(
                    'slo',
                    `unsupported budget signal key '${condition.metric}'`
                )
        }
    }
    if (value === null) return missing()
    const observedAt = parseSnapshotDate(slo.generatedAt, data.at)
    return reading(value, observedAt)
}

function evaluateEngineSignal(
    condition: MetricCondition,
    subject: AlertRuleSubject,
    data: AlertRuleSignalData
): AlertConditionSignalResult {
    if (
        !(ALERT_ENGINE_SIGNAL_KEYS as readonly string[]).includes(
            condition.metric
        )
    )
        return notChecked(
            'engine',
            `unsupported engine signal key '${condition.metric}'`
        )
    if (subject.type !== 'platform')
        return notChecked(
            'engine',
            'engine signals require the platform subject/scope'
        )
    if (data.summary === null)
        return notChecked(
            'engine',
            data.snapshotError ?? 'platform snapshot unavailable'
        )
    const problem = sourceProblem(data.summary, 'engine')
    if (problem !== null) return notChecked('engine', problem)
    const engine = data.summary.fleet.engine
    if (engine === null)
        return notChecked('engine', 'fleet.engine is unavailable')
    let value: number
    switch (condition.metric) {
        case 'engine.nodes.active':
            value = engine.active
            break
        case 'engine.nodes.down':
            value = engine.down
            break
        case 'engine.nodes.managers':
            value = engine.managers
            break
        case 'engine.nodes.workers':
            value = engine.workers
            break
        case 'engine.alerts.node-down':
            value = data.summary.alerts.filter(
                (alert) => alert.code === 'node-down'
            ).length
            break
        default:
            return notChecked(
                'engine',
                `unsupported engine signal key '${condition.metric}'`
            )
    }
    const observedAt = parseSnapshotDate(data.summary.generatedAt, data.at)
    return reading(value, observedAt)
}

/** Read one condition's real signal for one resolved subject. */
export function evaluateConditionSignal(input: {
    readonly condition: MetricCondition
    readonly subject: AlertRuleSubject
    readonly data: AlertRuleSignalData
    readonly environmentId?: string | null | undefined
}): AlertConditionSignalResult {
    const { condition, subject, data } = input
    const environmentId = input.environmentId ?? null
    if (!condition.enabled) return { reading: null, notChecked: null }
    const rawKind = condition.kind as string
    if (rawKind === 'database')
        return notChecked(
            'database',
            'database signal adapter is not available for this condition'
        )
    if (rawKind === 'node')
        return notChecked(
            'node',
            'node signal adapter is not available for this condition'
        )
    const kind = signalKindOfCondition(condition)
    switch (kind) {
        case 'metric':
            return evaluateMetricSignal(condition, subject, data)
        case 'health':
            return evaluateHealthSignal(condition, subject, data, environmentId)
        case 'slo':
        case 'budget':
            return evaluateSloSignal(condition, subject, data)
        case 'engine':
            return evaluateEngineSignal(condition, subject, data)
    }
}

export function metricConditionOfRow(
    row: AlertRuleConditionRow,
    overrideId?: string
): MetricCondition {
    return {
        id: overrideId ?? row.id,
        position: row.position,
        kind: row.kind,
        metric: row.metric,
        comparator: row.comparator,
        threshold: row.threshold,
        durationSeconds: row.durationSeconds,
        enabled: row.enabled,
    }
}

/**
 * Evaluate every resolved subject of one multi-condition rule.
 *
 * Pure/read-only: callers persist condition states, history and deliveries
 * outside this function; dry-run uses the same function and mutates nothing.
 */
export function evaluateRuleSubjects(input: {
    readonly rule: AlertRuleRow
    readonly conditions: readonly AlertRuleConditionRow[]
    readonly subjects: readonly AlertRuleSubject[]
    readonly states: readonly AlertRuleConditionStateRow[]
    readonly data: AlertRuleSignalData
}): readonly AlertRuleSubjectEvaluationResult[] {
    const conditions = input.conditions.map((row) => metricConditionOfRow(row))
    return input.subjects.map((subject) => {
        const readings = new Map<string, MetricConditionReading>()
        const notCheckedByCondition = new Map<
            string,
            MetricConditionNotChecked
        >()
        for (const condition of conditions) {
            if (!condition.enabled) continue
            const signal = evaluateConditionSignal({
                condition,
                subject,
                data: input.data,
                environmentId: input.rule.environmentId,
            })
            if (signal.notChecked !== null)
                notCheckedByCondition.set(condition.id, signal.notChecked)
            else if (signal.reading !== null)
                readings.set(condition.id, signal.reading)
        }
        const states = new Map<string, MetricConditionState>()
        for (const state of input.states) {
            if (state.subjectKey !== subject.subjectKey) continue
            states.set(state.conditionId, {
                conditionSince: state.conditionSince,
                lastValue: state.lastValue,
            })
        }
        const evaluation = evaluateMetricConditions({
            conditions,
            readings,
            states,
            notChecked: notCheckedByCondition,
            at: input.data.at,
            staleAfterMs: input.data.staleAfterMs,
        })
        return { subject, evaluation }
    })
}

/** Structured notChecked facts for evaluator state/history/status. */
export function notCheckedEntries(input: {
    readonly ruleId: string | null
    readonly subjectKey: string
    readonly evaluation: MetricRuleEvaluation
}): readonly AlertEvaluatorNotChecked[] {
    return input.evaluation.evaluations
        .filter((entry) => entry.condition.enabled && entry.notChecked !== null)
        .map((entry) => ({
            source: entry.notChecked?.source ?? 'unknown',
            reason: entry.notChecked?.reason ?? 'not checked',
            ruleId: input.ruleId,
            conditionId: entry.condition.id,
            subjectKey: input.subjectKey,
            kind: entry.condition.kind,
        }))
}

export function alertRuleConditionText(
    conditions: readonly Pick<
        MetricCondition,
        | 'kind'
        | 'metric'
        | 'comparator'
        | 'threshold'
        | 'durationSeconds'
        | 'enabled'
    >[],
    fallback?: string
): string {
    const enabled = conditions.filter((condition) => condition.enabled)
    if (enabled.length === 0) return fallback ?? 'no enabled condition'
    const words: Record<string, string> = {
        gt: '>',
        gte: '≥',
        lt: '<',
        lte: '≤',
        eq: '=',
        neq: '≠',
    }
    return enabled
        .map((condition) => {
            const compared = ` ${words[condition.comparator] ?? condition.comparator} ${String(condition.threshold)}`
            const held =
                condition.durationSeconds > 0
                    ? ` for ${String(condition.durationSeconds)}s`
                    : ''
            return `${condition.kind} ${condition.metric}${compared}${held}`
        })
        .join(' AND ')
}

export function alertRuleHistorySource(
    kind: string
): 'metric' | 'health' | 'slo' | 'budget' | 'engine' | 'database' | 'node' {
    switch (kind) {
        case 'health':
        case 'slo':
        case 'budget':
        case 'engine':
        case 'database':
        case 'node':
            return kind
        default:
            return 'metric'
    }
}
