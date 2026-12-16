/**
 * Alerts: the pure parts of the configuration, preview and history screens.
 *
 * Nothing here evaluates a rule or invents a signal reading. The evaluator
 * status is read honestly (lease vs freshness, typed notChecked, no-data vs
 * clear) and the rule drafts are serialized for the server to validate.
 */

import type {
    AlertEvaluatorNotChecked,
    AlertEvaluatorStatus,
    AlertRule,
    AlertRuleComparator,
    AlertRuleCondition,
    AlertRuleConditionInput,
    AlertRuleDryRunCondition,
    AlertRuleDryRunEvaluation,
    AlertRuleDryRunSubject,
    AlertRuleHistoryQuery,
    AlertRuleScope,
    AlertRuleSeverity,
    AlertRuleSignalKind,
    AlertRuleTestRun,
} from '@deployer/bff-contracts/modules/alerts'
import type { SelectOption, Tone } from '@deployer/ui/dashboard'

import { copy } from './copy'

// ─── Options and signal vocabulary ──────────────────────────────────────────

export const signalKindValues: readonly AlertRuleSignalKind[] = [
    'metric',
    'health',
    'slo',
    'budget',
    'engine',
    'database',
    'node',
]

export const subjectKindValues = [
    'service',
    'service_environment',
    'project',
    'platform',
    'platform_alert',
] as const

export const subjectKindOptions: readonly SelectOption[] =
    subjectKindValues.map((value) => ({
        value,
        label: copy.subjectKind.options[value],
    }))

export function subjectKindWord(kind: AlertRule['subjectKind']): string {
    return copy.subjectKind.words[kind]
}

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

export const ALERT_SLO_OBJECTIVE_KINDS = [
    'availability',
    'latency',
    'deployment-success',
    'deployment-latency',
] as const

export const ALERT_SLO_FIELDS = [
    'burnRate.oneHour',
    'burnRate.sixHours',
    'burnRate.day',
    'observedRatio',
    'observedP95Ms',
    'target',
    'samples',
] as const

export const ALERT_BUDGET_FIELDS = [
    'remainingRatio',
    'exhausted',
    'remaining',
    'consumed',
    'allowed',
] as const

export const signalKindOptions: readonly SelectOption[] = signalKindValues.map(
    (value) => ({
        value,
        label: copy.signalKind[value].label,
        description: copy.signalKind[value].description,
    })
)

export const ruleTypeOptions: readonly SelectOption[] = (
    ['event', 'signal'] as const
).map((value) => ({
    value,
    label: copy.ruleType[value].label,
    description: copy.ruleType[value].description,
}))

export const scopeOptions: readonly SelectOption[] = (
    ['platform', 'project', 'service'] as const
).map((value) => ({
    value,
    label: copy.scope.options[value].label,
    description: copy.scope.options[value].description,
}))

export const severityOptions: readonly SelectOption[] = (
    ['critical', 'warning', 'info'] as const
).map((value) => ({ value, label: copy.severity[value] }))

export const comparatorOptions: readonly SelectOption[] = (
    ['gt', 'gte', 'lt', 'lte', 'eq', 'neq'] as const
).map((value) => ({ value, label: copy.comparator[value] }))

/** Every documented signal key for a fixed-vocabulary kind; metric is free-form. */
export function signalKeyOptions(kind: AlertRuleSignalKind): readonly string[] {
    switch (kind) {
        case 'metric':
            return []
        case 'health':
            return ALERT_HEALTH_SIGNAL_KEYS
        case 'engine':
            return ALERT_ENGINE_SIGNAL_KEYS
        case 'slo':
            return ALERT_SLO_OBJECTIVE_KINDS.flatMap((objective) =>
                ALERT_SLO_FIELDS.map((field) => `slo.${objective}.${field}`)
            )
        case 'budget':
            return ALERT_SLO_OBJECTIVE_KINDS.flatMap((objective) =>
                ALERT_BUDGET_FIELDS.map(
                    (field) => `budget.${objective}.${field}`
                )
            )
        case 'database':
        case 'node':
            return []
    }
}

export function signalKeyPlaceholder(kind: AlertRuleSignalKind): string {
    return copy.ruleSheet.signalPlaceholders[kind]
}

export function signalKeyHint(
    kind: AlertRuleSignalKind,
    scope: AlertRuleScope
): string {
    switch (kind) {
        case 'metric':
            return copy.ruleSheet.signalHints.metric
        case 'health':
            return copy.ruleSheet.signalHints.health(
                ALERT_HEALTH_SIGNAL_KEYS.join(', ')
            )
        case 'slo':
            return copy.ruleSheet.signalHints.slo(
                ALERT_SLO_OBJECTIVE_KINDS.join(' | '),
                ALERT_SLO_FIELDS.join(', ')
            )
        case 'budget':
            return copy.ruleSheet.signalHints.budget(
                ALERT_SLO_OBJECTIVE_KINDS.join(' | '),
                ALERT_BUDGET_FIELDS.join(', ')
            )
        case 'engine': {
            const keys = ALERT_ENGINE_SIGNAL_KEYS.join(', ')
            return scope === 'platform'
                ? copy.ruleSheet.signalHints.engine(keys)
                : copy.ruleSheet.signalHints.enginePlatformOnly(keys)
        }
        case 'database':
            return copy.ruleSheet.signalHints.database
        case 'node':
            return copy.ruleSheet.signalHints.node
    }
}

export function signalKindWord(kind: AlertRuleSignalKind): string {
    return copy.signalKind[kind].label
}

export function ruleScopeWord(scope: AlertRuleScope): string {
    return copy.scope.words[scope]
}

/** Subject kind shown for a rule, falling back to the persisted field. */
export function ruleSubjectKindWord(
    rule: Pick<AlertRule, 'subjectKind'>
): string {
    return copy.subjectKind.words[rule.subjectKind]
}

export type DryRunRefusalView = {
    readonly title: string
    readonly reason: string
    readonly manualPath: string
}

/**
 * Recognize a typed dry-run refusal from the server error shape (ORPC error
 * message/data or plain Error) so the screen shows the reason + manual path
 * instead of a generic failure. Returns null for unrelated errors.
 */
export function dryRunRefusalOf(error: unknown): DryRunRefusalView | null {
    if (error === null || error === undefined) return null
    const record =
        typeof error === 'object'
            ? (error as {
                  readonly message?: unknown
                  readonly data?: {
                      readonly reason?: unknown
                      readonly manualPath?: unknown
                      readonly message?: unknown
                  } | null
              })
            : null
    const message =
        typeof error === 'string'
            ? error
            : typeof record?.message === 'string'
              ? record.message
              : typeof record?.data?.message === 'string'
                ? record.data.message
                : ''
    const reason =
        typeof record?.data?.reason === 'string'
            ? record.data.reason
            : message.includes('event_rule_not_dry_runnable')
              ? 'event_rule_not_dry_runnable'
              : null
    if (reason === null && !message.includes('AlertRuleDryRunRefused'))
        return null
    const manualPath =
        typeof record?.data?.manualPath === 'string' &&
        record.data.manualPath.trim() !== ''
            ? record.data.manualPath
            : message.includes('Manual path:')
              ? message.slice(message.indexOf('Manual path:') + 12).trim()
              : copy.dryRun.refused.fallback
    return {
        title: copy.dryRun.refused.title,
        reason: reason ?? 'event_rule_not_dry_runnable',
        manualPath,
    }
}

// ─── Rule condition drafts ──────────────────────────────────────────────────

export const MAX_RULE_CONDITIONS = 8

export type RuleMode = 'event' | 'signal'

export interface ConditionDraft {
    readonly kind: AlertRuleSignalKind
    readonly metric: string
    readonly comparator: AlertRuleComparator
    readonly threshold: string
    readonly durationSeconds: string
    readonly enabled: boolean
}

export function emptyConditionDraft(
    kind: AlertRuleSignalKind = 'metric'
): ConditionDraft {
    return {
        kind,
        metric: '',
        comparator: 'gt',
        threshold: '',
        durationSeconds: '0',
        enabled: true,
    }
}

/**
 * Initialize the editor from a saved rule.
 *
 * Signal rules use the stored AND list (including disabled rows) when present;
 * a legacy single-condition signal rule synthesizes one row. Event rules have
 * no AND list.
 */
export function conditionDraftsFromRule(
    rule: AlertRule | null
): readonly ConditionDraft[] {
    if (rule === null || rule.condition.kind === 'event') return []
    if (rule.conditions.length > 0) {
        return [...rule.conditions]
            .sort((left, right) => left.position - right.position)
            .map((condition) => ({
                kind: condition.kind,
                metric: condition.metric,
                comparator: condition.comparator,
                threshold: String(condition.threshold),
                durationSeconds: String(condition.durationSeconds),
                enabled: condition.enabled,
            }))
    }
    const condition = rule.condition
    return [
        {
            kind: condition.kind === 'event' ? 'metric' : condition.kind,
            metric: condition.metric ?? '',
            comparator: condition.comparator ?? 'gt',
            threshold:
                condition.threshold === null ? '' : String(condition.threshold),
            durationSeconds: String(condition.durationSeconds),
            enabled: true,
        },
    ]
}

export function parseThreshold(value: string): number | null {
    const trimmed = value.trim()
    if (trimmed === '') return null
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : null
}

export function parseDurationSeconds(value: string): number | null {
    const trimmed = value.trim()
    if (trimmed === '') return 0
    const parsed = Number(trimmed)
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : null
}

export function conditionDraftIsComplete(draft: ConditionDraft): boolean {
    return (
        draft.metric.trim() !== '' &&
        parseThreshold(draft.threshold) !== null &&
        parseDurationSeconds(draft.durationSeconds) !== null
    )
}

export function toConditionInput(
    draft: ConditionDraft
): AlertRuleConditionInput {
    return {
        kind: draft.kind,
        metric: draft.metric.trim(),
        comparator: draft.comparator,
        threshold: Number(draft.threshold),
        durationSeconds: parseDurationSeconds(draft.durationSeconds) ?? 0,
        enabled: draft.enabled,
    }
}

/**
 * The legacy single-condition summary of the AND list: first enabled row, else
 * first row. Mirrors the server's `legacyConditionOf` (duration 0) while the
 * full AND list stays authoritative in `conditions`.
 */
export function legacyConditionSummaryOf(
    conditions: readonly ConditionDraft[]
): AlertRuleCondition {
    const primary = conditions.find((entry) => entry.enabled) ?? conditions[0]
    if (primary === undefined) {
        return {
            kind: 'metric',
            eventType: null,
            metric: null,
            comparator: null,
            threshold: null,
            durationSeconds: 0,
        }
    }
    const metric = primary.metric.trim()
    return {
        kind: primary.kind,
        eventType: null,
        metric: metric === '' ? null : metric,
        comparator: primary.comparator,
        threshold: parseThreshold(primary.threshold),
        durationSeconds: 0,
    }
}

const COMPARATOR_SYMBOLS: Readonly<Record<AlertRuleComparator, string>> = {
    gt: '>',
    gte: '≥',
    lt: '<',
    lte: '≤',
    eq: '=',
    neq: '≠',
}

export function comparatorSymbol(comparator: AlertRuleComparator): string {
    return COMPARATOR_SYMBOLS[comparator]
}

export function conditionEntryWords(condition: {
    readonly kind: AlertRuleSignalKind
    readonly metric: string
    readonly comparator: AlertRuleComparator
    readonly threshold: number
    readonly durationSeconds: number
}): string {
    const compared = ` ${COMPARATOR_SYMBOLS[condition.comparator]} ${String(condition.threshold)}`
    const held =
        condition.durationSeconds > 0
            ? ` for ${String(condition.durationSeconds)}s`
            : ''
    return `${condition.kind} ${condition.metric}${compared}${held}`
}

/** The rule's condition in words: the enabled AND list, else legacy summary. */
export function ruleConditionWords(rule: AlertRule): string {
    const enabled = [...rule.conditions]
        .sort((left, right) => left.position - right.position)
        .filter((condition) => condition.enabled)
    if (enabled.length > 0)
        return enabled.map(conditionEntryWords).join(' AND ')
    const condition = rule.condition
    if (condition.kind === 'event')
        return `event ${condition.eventType ?? '(missing)'}`
    const compared =
        condition.comparator !== null && condition.threshold !== null
            ? ` ${COMPARATOR_SYMBOLS[condition.comparator]} ${String(condition.threshold)}`
            : ''
    const held =
        condition.durationSeconds > 0
            ? ` for ${String(condition.durationSeconds)}s`
            : ''
    return `${condition.kind} ${condition.metric ?? '(missing)'}${compared}${held}`
}

// ─── Rule panel words ───────────────────────────────────────────────────────

export function targetWords(rule: AlertRule): string {
    switch (rule.scope) {
        case 'platform':
            return copy.rulePanel.target.platform
        case 'project':
            return copy.rulePanel.target.project(
                rule.projectId ?? copy.rulePanel.target.missing
            )
        case 'service':
            return copy.rulePanel.target.service(
                rule.serviceId ?? copy.rulePanel.target.missing
            )
    }
}

export function routingWords(rule: AlertRule): string {
    if (rule.routing.allChannels) return copy.rulePanel.routing.everyChannel
    if (rule.routing.channelIds.length === 0) return copy.rulePanel.routing.none
    return copy.rulePanel.routing.count(rule.routing.channelIds.length)
}

export function ruleStateMark(rule: Pick<AlertRule, 'enabled' | 'firing'>): {
    readonly tone: Tone
    readonly word: string
} {
    if (!rule.enabled)
        return { tone: 'idle', word: copy.rulePanel.state.disabled }
    if (rule.firing) return { tone: 'fault', word: copy.rulePanel.state.firing }
    return { tone: 'live', word: copy.rulePanel.state.armed }
}

export function severityMark(severity: AlertRuleSeverity): {
    readonly tone: Tone
    readonly word: string
} {
    return {
        tone: severity === 'critical' ? 'fault' : 'idle',
        word: copy.severity[severity],
    }
}

// ─── Evaluator freshness and not-checked facts ──────────────────────────────

export type EvaluatorHealthKind = 'healthy' | 'stale' | 'never-ran' | 'error'

export interface EvaluatorHealth {
    readonly kind: EvaluatorHealthKind
    readonly tone: Tone
    readonly word: string
    readonly detail: string
}

/**
 * Freshness derived from `lastSuccessAt` and `intervalSeconds`; a persisted
 * `lastError` wins until the next success. `running` (lease held now) and
 * `lastFinishedAt` are not proof of a fresh successful evaluation.
 */
export function evaluatorHealth(
    evaluator: Pick<
        AlertEvaluatorStatus,
        'lastSuccessAt' | 'intervalSeconds' | 'lastError'
    >,
    now: Date | number = new Date()
): EvaluatorHealth {
    if (evaluator.lastError !== null && evaluator.lastError.trim() !== '') {
        return {
            kind: 'error',
            tone: 'fault',
            word: copy.evaluator.health.error.word,
            detail: copy.evaluator.health.error.detail,
        }
    }
    if (evaluator.lastSuccessAt === null) {
        return {
            kind: 'never-ran',
            tone: 'idle',
            word: copy.evaluator.health.never.word,
            detail: copy.evaluator.health.never.detail,
        }
    }
    const last = Date.parse(evaluator.lastSuccessAt)
    if (!Number.isFinite(last)) {
        return {
            kind: 'stale',
            tone: 'fault',
            word: copy.evaluator.health.stale.word,
            detail: copy.evaluator.health.invalidDetail,
        }
    }
    const nowMs = typeof now === 'number' ? now : now.getTime()
    const staleAfterMs = Math.max(1, evaluator.intervalSeconds) * 1_000 * 2
    const age = nowMs - last
    if (age > staleAfterMs || age < -staleAfterMs) {
        return {
            kind: 'stale',
            tone: 'fault',
            word: copy.evaluator.health.stale.word,
            detail: copy.evaluator.health.stale.detail(
                evaluator.intervalSeconds
            ),
        }
    }
    return {
        kind: 'healthy',
        tone: 'live',
        word: copy.evaluator.health.healthy.word,
        detail: copy.evaluator.health.healthy.detail(evaluator.intervalSeconds),
    }
}

/** Lease state: work in flight now, never a success/health mark. */
export function evaluatorLease(
    evaluator: Pick<AlertEvaluatorStatus, 'running'>
): { readonly tone: Tone; readonly word: string } {
    return evaluator.running
        ? { tone: 'motion', word: copy.evaluator.lease.running }
        : { tone: 'idle', word: copy.evaluator.lease.notRunning }
}

export interface NotCheckedGroup {
    readonly source: string
    readonly reason: string
    readonly count: number
    readonly refs: readonly string[]
}

function notCheckedRef(entry: AlertEvaluatorNotChecked): string {
    const parts: string[] = []
    if (entry.subjectKey !== null) parts.push(entry.subjectKey)
    if (entry.kind !== null) parts.push(entry.kind)
    if (entry.ruleId !== null) parts.push(entry.ruleId)
    if (entry.conditionId !== null) parts.push(entry.conditionId)
    return parts.length === 0 ? copy.evaluator.unscoped : parts.join(' · ')
}

/** Group typed notChecked facts by source and reason; incomplete, not clear. */
export function groupNotChecked(
    entries: readonly AlertEvaluatorNotChecked[]
): readonly NotCheckedGroup[] {
    const groups = new Map<
        string,
        {
            readonly source: string
            readonly reason: string
            count: number
            readonly refs: Set<string>
        }
    >()
    for (const entry of entries) {
        const key = `${entry.source}\u0000${entry.reason}`
        const existing = groups.get(key)
        if (existing === undefined) {
            groups.set(key, {
                source: entry.source,
                reason: entry.reason,
                count: 1,
                refs: new Set([notCheckedRef(entry)]),
            })
        } else {
            existing.count += 1
            existing.refs.add(notCheckedRef(entry))
        }
    }
    return [...groups.values()]
        .sort(
            (left, right) =>
                left.source.localeCompare(right.source) ||
                left.reason.localeCompare(right.reason)
        )
        .map((group) => ({
            source: group.source,
            reason: group.reason,
            count: group.count,
            refs: [...group.refs],
        }))
}

export interface LegacyNotCheckedFact {
    readonly source: string
    readonly word: string
}

/** Legacy platform source lists the status still carries. */
export function legacyNotCheckedFacts(
    evaluator: Pick<
        AlertEvaluatorStatus,
        'platformNotChecked' | 'platformDenied'
    >
): readonly LegacyNotCheckedFact[] {
    return [
        ...evaluator.platformNotChecked.map((source) => ({
            source,
            word: copy.evaluator.legacy.notChecked,
        })),
        ...evaluator.platformDenied.map((source) => ({
            source,
            word: copy.evaluator.legacy.denied,
        })),
    ]
}

// ─── Dry-run verdicts and per-condition wording ─────────────────────────────

export interface DryRunVerdict {
    readonly tone: Tone
    readonly word: string
    readonly detail: string
}

export function dryRunVerdict(
    result: Pick<
        AlertRuleDryRunEvaluation,
        | 'ruleEnabled'
        | 'held'
        | 'firing'
        | 'wouldFire'
        | 'missing'
        | 'notChecked'
    >
): DryRunVerdict {
    if (!result.ruleEnabled) {
        return {
            tone: 'idle',
            word: copy.dryRun.verdict.disabled,
            detail: copy.dryRun.verdict.disabledDetail,
        }
    }
    if (result.wouldFire) {
        return {
            tone: 'fault',
            word: copy.dryRun.verdict.wouldFire,
            detail: copy.dryRun.verdict.wouldFireDetail,
        }
    }
    if (result.firing) {
        return {
            tone: 'fault',
            word: copy.dryRun.verdict.firingOnly,
            detail: copy.dryRun.verdict.firingOnlyDetail,
        }
    }
    if (result.notChecked.length > 0) {
        return {
            tone: 'idle',
            word: copy.dryRun.verdict.incomplete,
            detail: copy.dryRun.verdict.incompleteDetail,
        }
    }
    if (result.missing.length > 0) {
        return {
            tone: 'idle',
            word: copy.dryRun.verdict.missing,
            detail: copy.dryRun.verdict.missingDetail,
        }
    }
    if (result.held) {
        return {
            tone: 'idle',
            word: copy.dryRun.verdict.held,
            detail: copy.dryRun.verdict.heldDetail,
        }
    }
    return {
        tone: 'live',
        word: copy.dryRun.verdict.clear,
        detail: copy.dryRun.verdict.clearDetail,
    }
}

export function dryRunConditionMark(condition: AlertRuleDryRunCondition): {
    readonly tone: Tone
    readonly word: string
    readonly detail: string | null
} {
    if (!condition.enabled)
        return {
            tone: 'idle',
            word: copy.dryRun.condition.disabled,
            detail: null,
        }
    if (condition.notChecked !== null)
        return {
            tone: 'idle',
            word: copy.dryRun.condition.notChecked,
            detail: copy.dryRun.condition.notCheckedDetail(
                condition.notChecked.source,
                condition.notChecked.reason
            ),
        }
    if (condition.missing)
        return {
            tone: 'idle',
            word: copy.dryRun.condition.missing,
            detail: null,
        }
    if (condition.firing)
        return {
            tone: 'fault',
            word: copy.dryRun.condition.firing,
            detail: null,
        }
    if (condition.held)
        return {
            tone: 'idle',
            word: copy.dryRun.condition.held,
            detail: null,
        }
    return {
        tone: 'idle',
        word: copy.dryRun.condition.cleared,
        detail: null,
    }
}

export function dryRunSubjectMark(
    subject: Pick<
        AlertRuleDryRunSubject,
        'held' | 'firing' | 'missing' | 'notChecked'
    >
): { readonly tone: Tone; readonly word: string } {
    if (subject.notChecked.length > 0)
        return { tone: 'idle', word: copy.dryRun.verdict.incomplete }
    if (subject.missing.length > 0)
        return { tone: 'idle', word: copy.dryRun.condition.missing }
    if (subject.firing)
        return { tone: 'fault', word: copy.dryRun.condition.firing }
    if (subject.held) return { tone: 'idle', word: copy.dryRun.condition.held }
    return { tone: 'idle', word: copy.dryRun.condition.cleared }
}

export function dryRunSummaryLine(
    result: Pick<
        AlertRuleDryRunEvaluation,
        | 'ruleEnabled'
        | 'held'
        | 'firing'
        | 'wouldFire'
        | 'missing'
        | 'notChecked'
        | 'subjects'
    >
): string {
    const verdict = dryRunVerdict(result)
    const parts = [
        verdict.word,
        copy.dryRun.subjectCount(result.subjects.length),
    ]
    if (result.notChecked.length > 0)
        parts.push(copy.dryRun.notCheckedCount(result.notChecked.length))
    return parts.join(copy.common.separator)
}

// ─── History and test-run wording ───────────────────────────────────────────

export interface AlertRuleHistoryFilter {
    readonly ruleId?: string
    readonly source?: AlertRuleSignalKind
}

export function alertRuleHistoryQuery(
    filter: AlertRuleHistoryFilter = {}
): AlertRuleHistoryQuery {
    const ruleId = filter.ruleId?.trim() ?? ''
    return {
        limit: 50,
        ...(ruleId === '' ? {} : { ruleId }),
        ...(filter.source === undefined ? {} : { source: filter.source }),
    }
}

export function matchStateMark(fired: boolean): {
    readonly tone: Tone
    readonly word: string
} {
    return fired
        ? { tone: 'fault', word: copy.history.matchState.fired }
        : { tone: 'idle', word: copy.history.matchState.pending }
}

export function testRunModeMark(mode: AlertRuleTestRun['mode']): {
    readonly tone: Tone
    readonly word: string
} {
    return { tone: 'idle', word: copy.history.runMode[mode] }
}

export function testRunActorWord(
    run: Pick<AlertRuleTestRun, 'actorLabel' | 'actorUserId'>
): string {
    const label = run.actorLabel?.trim() ?? ''
    if (label !== '') return label
    const id = run.actorUserId?.trim() ?? ''
    if (id !== '') return id
    return copy.history.runActorUnknown
}

export function testRunNotCheckedCount(count: number): string {
    return count === 0
        ? copy.history.runNotCheckedNone
        : copy.history.runNotCheckedCount(count)
}
