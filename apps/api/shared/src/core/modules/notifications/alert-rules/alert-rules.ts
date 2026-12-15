/**
 * The notification settings the UI already persists, translated into the channels the
 * dispatcher understands (`OBS-020`/`OBS-022`).
 *
 * ── WHY A MATERIALIZED CHANNEL ──────────────────────────────────────────────
 * The project settings predate the channel table. Dispatching to the URL directly would
 * need a second dedupe/incident implementation keyed by something that is not a channel
 * row. Instead the settings are projected onto ONE managed row per source, so cooldown,
 * one-open-incident and the delivery memo keep working unchanged.
 *
 * ── WHY EMAIL IS A CHANNEL TOO ──────────────────────────────────────────────
 * SMTP exists (`channels/email-adapter.ts`), so an address list in the settings is a
 * real destination, not a promise the dispatcher reports and drops. The email rows are
 * managed exactly like the Slack/webhook projections: the settings stay the source of
 * truth, and the channel row is what carries the ledger/dedupe identity. An operator
 * never has to hand-create a channel for `alert_email` or `emailRecipients`.
 *
 * Managed rows are named, so a channel the operator creates by hand is never touched.
 * The `user-email:` prefix is reserved for personal preference channels and is not a
 * settings projection.
 */

import type {
    AlertRuleComparator,
    AlertRuleConditionKind,
    AlertRuleRouting,
    AlertRuleScope,
} from '@deployer/schema/global/platform/notifications'

import { isValidEmailAddress, normalizeRecipients } from '../channels/smtp/smtp'

import type { NotificationChannelConfig } from '../channel-config'

export type ProjectNotificationSettings = {
    readonly enableEmailNotifications?: boolean | undefined
    readonly enableSlackNotifications?: boolean | undefined
    readonly slackWebhookUrl?: string | undefined
    readonly emailRecipients?: readonly string[] | undefined
    readonly notifyOnDeploymentSuccess?: boolean | undefined
    readonly notifyOnDeploymentFailure?: boolean | undefined
    readonly notifyOnServiceDown?: boolean | undefined
}

export type ServiceHealthAlertConfig = {
    readonly alertOnFailure?: boolean | undefined
    readonly alertWebhookUrl?: string | null | undefined
    /** The service's alert address list; comma/semicolon/whitespace separated. */
    readonly alertEmail?: string | null | undefined
}

export type ManagedChannel = {
    readonly name: string
    readonly kind: 'slack' | 'webhook' | 'email'
    readonly target: string | null
    readonly eventTypes: readonly string[]
    readonly enabled: boolean
    /** Non-secret adapter configuration the row needs (email recipients). */
    readonly config?: NotificationChannelConfig
}

export const PROJECT_SETTINGS_CHANNEL = 'project-settings'
export const PROJECT_SETTINGS_EMAIL_CHANNEL = 'project-settings-email'
export const SERVICE_HEALTH_CHANNEL_PREFIX = 'service-health:'
export const SERVICE_HEALTH_EMAIL_CHANNEL_PREFIX = 'service-health-email:'

/**
 * The two managed channels an event can resolve to, and how many email recipients the
 * project settings name.
 *
 * Email now materializes into channels as well; the count is kept for callers that
 * report the settings' reach without re-reading the plan.
 */
export type AlertRulePlan = {
    readonly channels: readonly ManagedChannel[]
    readonly emailRecipients: number
}

/**
 * Parse the address list stored in a single text column (`alert_email`).
 *
 * The column predates a recipients table, and operators paste lists with commas,
 * semicolons or newlines. Invalid entries are dropped rather than turned into a
 * channel that can only fail; the service-health screen validates its own input.
 */
export function parseEmailRecipients(
    value: string | null | undefined
): readonly string[] {
    if (value === null || value === undefined) return []
    const pieces = value
        .split(/[,;\s]+/)
        .map((piece) => piece.trim())
        .filter((piece) => piece.length > 0)
    return normalizeRecipients(pieces).filter(isValidEmailAddress)
}

const eventTypesFor = (
    settings: ProjectNotificationSettings
): readonly string[] => {
    const types: string[] = []
    if (settings.notifyOnDeploymentFailure ?? true)
        types.push('deployment.failed', 'deployment.recovered')
    if (settings.notifyOnDeploymentSuccess ?? false)
        types.push('deployment.succeeded')
    if (settings.notifyOnServiceDown ?? true)
        types.push('service.down', 'service.up')
    return types
}

/**
 * Build the managed channels for one project (and optionally one service).
 *
 * A settings block with every event toggle off yields an enabled:false row instead of no
 * row, so a channel that used to deliver is disabled the next time an event resolves it
 * rather than silently continuing to fire.
 */
export function planAlertRuleChannels(input: {
    readonly projectId: string
    readonly settings: ProjectNotificationSettings | null
    readonly serviceId?: string | null
    readonly health?: ServiceHealthAlertConfig | null
}): AlertRulePlan {
    const settings = input.settings ?? {}
    const projectRecipients = normalizeRecipients(
        settings.emailRecipients ?? []
    ).filter(isValidEmailAddress)
    const emailEnabled =
        (settings.enableEmailNotifications ?? true) &&
        projectRecipients.length > 0

    const channels: ManagedChannel[] = []
    const slackTarget = settings.slackWebhookUrl?.trim() ?? ''
    const eventTypes = eventTypesFor(settings)
    channels.push({
        name: PROJECT_SETTINGS_CHANNEL,
        kind: 'slack',
        target: slackTarget === '' ? null : slackTarget,
        eventTypes,
        enabled:
            (settings.enableSlackNotifications ?? false) &&
            slackTarget !== '' &&
            eventTypes.length > 0,
    })
    // Same event toggles, a different destination. A disabled row is still written so
    // switching email off disables the channel that used to deliver.
    channels.push({
        name: PROJECT_SETTINGS_EMAIL_CHANNEL,
        kind: 'email',
        target: null,
        eventTypes,
        enabled: emailEnabled && eventTypes.length > 0,
        config: { recipients: [...projectRecipients] },
    })

    if (input.serviceId !== undefined && input.serviceId !== null) {
        const healthTarget = input.health?.alertWebhookUrl?.trim() ?? ''
        channels.push({
            name: `${SERVICE_HEALTH_CHANNEL_PREFIX}${input.serviceId}`,
            kind: 'webhook',
            target: healthTarget === '' ? null : healthTarget,
            eventTypes: ['service.down', 'service.up'],
            enabled:
                (input.health?.alertOnFailure ?? false) && healthTarget !== '',
        })

        const healthRecipients = parseEmailRecipients(input.health?.alertEmail)
        channels.push({
            name: `${SERVICE_HEALTH_EMAIL_CHANNEL_PREFIX}${input.serviceId}`,
            kind: 'email',
            target: null,
            eventTypes: ['service.down', 'service.up'],
            enabled:
                (input.health?.alertOnFailure ?? false) &&
                healthRecipients.length > 0,
            config: { recipients: [...healthRecipients] },
        })
    }

    return {
        channels,
        emailRecipients: emailEnabled ? projectRecipients.length : 0,
    }
}

// ─── First-class alert rules ────────────────────────────────────────────────
//
// The projection above answers "where do the legacy settings deliver". The
// types below are the rule layer the operator edits: a condition (event or a
// metric/health/SLO signal, with an optional threshold and duration), a target,
// a severity, explicit routing, a cooldown and an enabled switch.
//
// ── ONE PREDICATE, TWO READERS ──────────────────────────────────────────────
// The dispatcher and the BFF evaluator both call `ruleMatchesSignal`. Keeping
// the match here is what stops the screen from saying "this rule is firing"
// while the pager disagrees.
//
// ── DURATION IS STATE, NOT A SLEEP ──────────────────────────────────────────
// `durationSeconds` is measured from the first read that saw the condition
// (`alert_rule_states.condition_since`), not from the event's timestamp. A
// signal that carries its own `since` uses that, so a platform alert derived
// from historical data can fire immediately when it has already been true for
// longer than the rule asks.

export type AlertRuleCondition = {
    readonly kind: AlertRuleConditionKind
    /** The registry event type for an `event` rule; null otherwise. */
    readonly eventType: string | null
    /** The metric/signal key for a derived rule; null for an event rule. */
    readonly metric: string | null
    readonly comparator: AlertRuleComparator | null
    readonly threshold: number | null
    readonly durationSeconds: number
}

export type AlertRuleDefinition = {
    readonly id: string
    readonly name: string
    readonly description: string | null
    readonly scope: AlertRuleScope
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
    readonly condition: AlertRuleCondition
    readonly severity: 'critical' | 'warning' | 'info'
    readonly routing: AlertRuleRouting
    readonly labels: Readonly<Record<string, string>>
    readonly cooldownSeconds: number
    readonly enabled: boolean
    readonly createdBy: string | null
}

/** One thing a rule can be evaluated against. */
export type AlertSignal = {
    readonly kind: AlertRuleConditionKind
    /** The event type for `event`, or the metric key for a derived signal. */
    readonly name: string
    /** `service:<id>`, `node:<id>`, `platform` — the incident/resource key. */
    readonly subjectKey: string
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly environmentId: string | null
    readonly severity: 'critical' | 'warning' | 'info'
    /** The measured number, when the signal has one. */
    readonly value: number | null
    /** When the condition is known to have started; null means "first seen now". */
    readonly since: Date | string | null
    /** Labels a label-scoped silence may match. */
    readonly labels: Readonly<Record<string, string>>
    readonly title: string
    readonly message: string
    readonly occurredAt: string
}

export type AlertRuleState = {
    readonly ruleId: string
    readonly subjectKey: string
    readonly conditionSince: Date | string
    readonly lastValue: number | null
    readonly lastSeenAt: Date | string
    readonly lastNotifiedAt: Date | string | null
}

export type AlertRuleMatch = {
    readonly rule: AlertRuleDefinition
    readonly signal: AlertSignal
    /** The instant the condition began, after state/since resolution. */
    readonly conditionSince: Date
    /** True when the duration has elapsed; a false match is still persisted. */
    readonly fired: boolean
}

const SEVERITY_RANK = {
    info: 1,
    warning: 2,
    critical: 3,
} as const

const asDate = (value: Date | string): Date =>
    value instanceof Date ? value : new Date(value)

const positiveInteger = (value: number): boolean =>
    Number.isInteger(value) && value >= 0

/**
 * Validate a stored/submitted rule.
 *
 * The service refuses the row instead of saving a rule whose condition columns
 * contradict its kind; a rule that silently matches nothing is worse than a
 * validation error.
 */
export function alertRuleProblems(
    rule: AlertRuleDefinition
): readonly string[] {
    const problems: string[] = []
    if (rule.name.trim() === '') problems.push('the rule needs a name')

    if (rule.scope === 'project' && rule.projectId === null)
        problems.push('a project rule needs a project')
    if (rule.scope === 'service' && rule.serviceId === null)
        problems.push('a service rule needs a service')
    if (rule.scope !== 'project' && rule.projectId !== null)
        problems.push('only a project rule may name a project')
    if (rule.scope !== 'service' && rule.serviceId !== null)
        problems.push('only a service rule may name a service')

    const { condition } = rule
    if (condition.kind === 'event') {
        if ((condition.eventType ?? '').trim() === '')
            problems.push('an event rule needs an event type')
        if (condition.metric !== null)
            problems.push('an event rule must not name a metric')
        if (condition.durationSeconds > 0)
            problems.push(
                'an event rule fires at once; a duration belongs to a signal rule'
            )
    } else {
        if ((condition.metric ?? '').trim() === '')
            problems.push('a signal rule needs a metric or signal key')
        if (condition.eventType !== null)
            problems.push('a signal rule must not name an event type')
    }

    const hasComparator = condition.comparator !== null
    const hasThreshold = condition.threshold !== null
    if (hasComparator !== hasThreshold)
        problems.push('a threshold and a comparator must be set together')
    if (condition.threshold !== null && !Number.isFinite(condition.threshold))
        problems.push('the threshold must be a finite number')
    if (!positiveInteger(condition.durationSeconds))
        problems.push('the duration must be a whole number of seconds')
    if (!positiveInteger(rule.cooldownSeconds))
        problems.push('the cooldown must be a whole number of seconds')
    if (Object.keys(rule.labels).some((key) => key.trim() === ''))
        problems.push('label names must not be empty')

    return problems
}

function signalMeetsRuleSeverity(
    signal: AlertSignal,
    rule: AlertRuleDefinition
): boolean {
    return SEVERITY_RANK[signal.severity] >= SEVERITY_RANK[rule.severity]
}

function metricMatches(pattern: string, name: string): boolean {
    if (pattern.endsWith('*')) return name.startsWith(pattern.slice(0, -1))
    return pattern === name
}

function compare(
    value: number,
    comparator: AlertRuleComparator,
    threshold: number
): boolean {
    switch (comparator) {
        case 'gt':
            return value > threshold
        case 'gte':
            return value >= threshold
        case 'lt':
            return value < threshold
        case 'lte':
            return value <= threshold
        case 'eq':
            return value === threshold
        case 'neq':
            return value !== threshold
    }
}

/** Whether the rule's scope covers the signal's project/service/environment. */
export function alertRuleCoversSignal(
    rule: AlertRuleDefinition,
    signal: AlertSignal
): boolean {
    if (rule.scope === 'project') {
        if (rule.projectId === null || rule.projectId !== signal.projectId)
            return false
    } else if (rule.scope === 'service') {
        if (rule.serviceId === null || rule.serviceId !== signal.serviceId)
            return false
    }
    if (
        rule.environmentId !== null &&
        rule.environmentId !== signal.environmentId
    )
        return false
    return true
}

/**
 * Whether a rule's labels are a subset of the signal's labels.
 *
 * A rule without labels matches every subject; a rule with `team=database`
 * only matches a signal that carries that label. This is the same rule a
 * label-scoped silence uses, so the two cannot disagree.
 */
export function alertRuleLabelsMatch(
    labels: Readonly<Record<string, string>>,
    signalLabels: Readonly<Record<string, string>>
): boolean {
    return Object.entries(labels).every(
        ([key, value]) => signalLabels[key] === value
    )
}

/**
 * The one condition predicate.
 *
 * It deliberately does not look at duration; that is `evaluateAlertRules`'s
 * job because it needs the previous state. A signal rule with a comparator and
 * no numeric value never matches: "unknown" is not "zero".
 */
export function alertRuleMatchesSignal(
    rule: AlertRuleDefinition,
    signal: AlertSignal
): boolean {
    if (!rule.enabled) return false
    if (!alertRuleCoversSignal(rule, signal)) return false
    if (signal.kind !== rule.condition.kind) return false

    if (rule.condition.kind === 'event') {
        // A rule's labels are metadata for silences, not event criteria: an
        // event carries its type and scope, not a `team` label.
        if (rule.condition.eventType !== signal.name) return false
        return signalMeetsRuleSeverity(signal, rule)
    }

    if (!alertRuleLabelsMatch(rule.labels, signal.labels)) return false
    if ((rule.condition.metric ?? '') === '') return false
    if (!metricMatches(rule.condition.metric ?? '', signal.name)) return false
    if (
        rule.condition.comparator !== null &&
        rule.condition.threshold !== null
    ) {
        if (signal.value === null) return false
        return compare(
            signal.value,
            rule.condition.comparator,
            rule.condition.threshold
        )
    }
    return true
}

/**
 * Evaluate every enabled rule against every signal.
 *
 * A returned match can be unfired: the condition matches but its
 * `durationSeconds` has not elapsed since `conditionSince`. The caller persists
 * the state either way, and a match that disappears is how the state clears.
 */
export function evaluateAlertRules(input: {
    readonly rules: readonly AlertRuleDefinition[]
    readonly signals: readonly AlertSignal[]
    readonly states: readonly AlertRuleState[]
    readonly at: Date
}): readonly AlertRuleMatch[] {
    const stateOf = new Map<string, AlertRuleState>(
        input.states.map((state) => [
            `${state.ruleId}:${state.subjectKey}`,
            state,
        ])
    )
    const matches: AlertRuleMatch[] = []
    for (const rule of input.rules) {
        if (!rule.enabled) continue
        for (const signal of input.signals) {
            if (!alertRuleMatchesSignal(rule, signal)) continue
            const state = stateOf.get(`${rule.id}:${signal.subjectKey}`)
            const conditionSince =
                state === undefined
                    ? signal.since === null
                        ? input.at
                        : asDate(signal.since)
                    : asDate(state.conditionSince)
            const heldMs = input.at.getTime() - conditionSince.getTime()
            const fired =
                rule.condition.durationSeconds === 0 ||
                heldMs >= rule.condition.durationSeconds * 1000
            matches.push({ rule, signal, conditionSince, fired })
        }
    }
    return matches
}

// ─── Multi-condition metric rules ───────────────────────────────────────────
//
// `alert_rules` keeps its legacy single condition in flat columns; the AND list
// is an additive layer (`alert_rule_conditions`). A rule with no enabled
// condition row uses the legacy path unchanged, so this section never changes
// what an existing rule means.
//
// ── DURATION IS PER CONDITION, AND ONLY FROM WHAT WE SAW ────────────────────
// A reading carries `observedAt`, but the duration clock starts at `at`, the
// first evaluation that saw the condition hold. Backdating to `observedAt` would
// claim the condition held before anyone evaluated it — exactly the false
// precision `durationSeconds` exists to prevent. A missing/stale reading clears
// the clock: "could not read" is not "still true".
//
// ── MISSING VS NOT CHECKED ──────────────────────────────────────────────────
// `missing: true` means the source was readable and simply had no fresh sample
// for this condition (absence/no-data). `notChecked` means the source itself
// was unavailable, denied or unsupported for this kind/scope, so we have no
// evidence either way. Both block firing; only `notChecked` tells the caller to
// retain the persisted duration clock instead of clearing it, and recovery
// must skip both.

/** The signal kinds a multi-condition rule reads. */
export type MetricConditionKind =
    'metric' | 'health' | 'slo' | 'budget' | 'engine'

/** Typed source-unavailable fact on a condition evaluation. */
export type MetricConditionNotChecked = {
    readonly source: string
    readonly reason: string
}

/** One enabled condition of an AND rule, as stored. */
export type MetricCondition = {
    readonly id: string
    readonly position: number
    readonly kind: MetricConditionKind
    readonly metric: string
    readonly comparator: AlertRuleComparator
    readonly threshold: number
    readonly durationSeconds: number
    readonly enabled: boolean
}

/** What a screen submits; ids and positions belong to the store. */
export type MetricConditionInput = Omit<MetricCondition, 'id' | 'position'>

/** The latest reading of one metric, in the metric's own unit. */
export type MetricConditionReading = {
    readonly value: number
    readonly observedAt: Date
}

/** The persisted duration state of one condition. */
export type MetricConditionState = {
    readonly conditionSince: Date | string
    readonly lastValue: number | null
}

/** One condition's evaluation in one tick. */
export type MetricConditionEvaluation = {
    readonly condition: MetricCondition
    readonly held: boolean
    readonly firing: boolean
    readonly conditionSince: Date | null
    readonly lastValue: number | null
    readonly reading: MetricConditionReading | null
    /** The reading was absent or older than `staleAfterMs`. */
    readonly missing: boolean
    /** The source could not be read/denied/unsupported; no evidence either way. */
    readonly notChecked: MetricConditionNotChecked | null
}

/** The AND of every enabled condition of one rule. */
export type MetricRuleEvaluation = {
    readonly held: boolean
    readonly firing: boolean
    /**
     * The earliest condition start, for display only: the rule fires per
     * condition duration, never from this value.
     */
    readonly conditionSince: Date | null
    readonly evaluations: readonly MetricConditionEvaluation[]
    /** The metrics that could not be read (absent or stale). */
    readonly missing: readonly string[]
    /** Enabled conditions whose source was unavailable/denied/unsupported. */
    readonly notChecked: readonly MetricConditionNotChecked[]
}

/** The compile-checked comparator vocabulary, used to reject a bad stored value. */
const COMPARATORS: Readonly<Record<AlertRuleComparator, true>> = {
    gt: true,
    gte: true,
    lt: true,
    lte: true,
    eq: true,
    neq: true,
}

function isComparator(value: unknown): value is AlertRuleComparator {
    return typeof value === 'string' && Object.hasOwn(COMPARATORS, value)
}

/**
 * Evaluate one condition against its latest reading.
 *
 * Semantics:
 * - disabled: ignored — held/firing false, not missing, no state touched.
 * - missing (absent or `at - observedAt > staleAfterMs`): held/firing false,
 *   `conditionSince` null, so the duration clock restarts on the next hold.
 * - held: keeps `state.conditionSince` when there is one, otherwise starts at
 *   `at` (never at `observedAt`; see the section comment).
 * - firing: held for at least `durationSeconds` (0 fires immediately).
 */
export function evaluateMetricCondition(input: {
    readonly condition: MetricCondition
    readonly reading: MetricConditionReading | null
    readonly notChecked?: MetricConditionNotChecked | null | undefined
    readonly state: MetricConditionState | null
    readonly at: Date
    readonly staleAfterMs: number
}): MetricConditionEvaluation {
    const { condition, reading, state, at } = input
    if (!condition.enabled) {
        return {
            condition,
            held: false,
            firing: false,
            conditionSince: null,
            lastValue: reading?.value ?? null,
            reading,
            missing: false,
            notChecked: null,
        }
    }

    if (input.notChecked !== null && input.notChecked !== undefined) {
        return {
            condition,
            held: false,
            firing: false,
            conditionSince: null,
            lastValue: null,
            reading: null,
            missing: false,
            notChecked: input.notChecked,
        }
    }

    if (reading === null) {
        return {
            condition,
            held: false,
            firing: false,
            conditionSince: null,
            lastValue: null,
            reading: null,
            missing: true,
            notChecked: null,
        }
    }

    const observedAt = asDate(reading.observedAt)
    const missing =
        !Number.isFinite(observedAt.getTime()) ||
        at.getTime() - observedAt.getTime() > input.staleAfterMs
    if (missing) {
        return {
            condition,
            held: false,
            firing: false,
            conditionSince: null,
            lastValue: reading.value,
            reading,
            missing: true,
            notChecked: null,
        }
    }

    const held = compare(
        reading.value,
        condition.comparator,
        condition.threshold
    )
    if (!held) {
        return {
            condition,
            held: false,
            firing: false,
            conditionSince: null,
            lastValue: reading.value,
            reading,
            missing: false,
            notChecked: null,
        }
    }

    const stored = state === null ? null : asDate(state.conditionSince)
    const conditionSince =
        stored !== null && Number.isFinite(stored.getTime()) ? stored : at
    const firing =
        at.getTime() - conditionSince.getTime() >=
        condition.durationSeconds * 1000
    return {
        condition,
        held: true,
        firing,
        conditionSince,
        lastValue: reading.value,
        reading,
        missing: false,
        notChecked: null,
    }
}

/**
 * Evaluate every condition of one rule; the rule holds when every ENABLED
 * condition holds and fires when every enabled condition has fired.
 *
 * `states` is a map keyed by condition id. Disabled conditions are evaluated
 * (so a screen can show them parked) but never make the group missing.
 */
export function evaluateMetricConditions(input: {
    readonly conditions: readonly MetricCondition[]
    readonly readings: ReadonlyMap<string, MetricConditionReading>
    readonly states: ReadonlyMap<string, MetricConditionState>
    readonly notChecked?: ReadonlyMap<string, MetricConditionNotChecked>
    readonly at: Date
    readonly staleAfterMs: number
}): MetricRuleEvaluation {
    const evaluations = input.conditions.map((condition) =>
        evaluateMetricCondition({
            condition,
            reading: input.readings.get(condition.id) ?? null,
            notChecked: input.notChecked?.get(condition.id) ?? null,
            state: input.states.get(condition.id) ?? null,
            at: input.at,
            staleAfterMs: input.staleAfterMs,
        })
    )
    const enabled = evaluations.filter((entry) => entry.condition.enabled)
    const held = enabled.length > 0 && enabled.every((entry) => entry.held)
    const firing = enabled.length > 0 && enabled.every((entry) => entry.firing)
    const since = enabled
        .map((entry) => entry.conditionSince)
        .filter((entry): entry is Date => entry !== null)
    const conditionSince =
        since.length === 0
            ? null
            : since.reduce((earliest, entry) =>
                  entry.getTime() < earliest.getTime() ? entry : earliest
              )
    const missing = [
        ...new Set(
            enabled
                .filter((entry) => entry.missing)
                .map((entry) => entry.condition.metric)
        ),
    ]
    const seenNotChecked = new Set<string>()
    const notChecked: MetricConditionNotChecked[] = []
    for (const entry of enabled) {
        if (entry.notChecked === null) continue
        const key = `${entry.notChecked.source}\u0000${entry.notChecked.reason}`
        if (seenNotChecked.has(key)) continue
        seenNotChecked.add(key)
        notChecked.push(entry.notChecked)
    }
    return { held, firing, conditionSince, evaluations, missing, notChecked }
}

/**
 * Validate the AND list of a rule.
 *
 * A metric-condition rule must name one to eight conditions, each with a
 * non-empty metric, a known comparator and a finite threshold, and no metric
 * may appear twice. Disabled rows are parked, so the duplicate check only looks
 * at the rows that actually participate in the AND.
 *
 * The service-scope requirement ("only a service rule may carry conditions") is
 * checked by the service: this file knows nothing about rule targets.
 */
export function metricConditionProblems(
    conditions: readonly MetricCondition[]
): readonly string[] {
    const problems: string[] = []
    if (conditions.length === 0) {
        problems.push('a metric-condition rule needs at least one condition')
        return problems
    }
    if (conditions.length > 8)
        problems.push('a metric-condition rule may have at most 8 conditions')

    const enabled = conditions.filter((condition) => condition.enabled)
    if (enabled.length === 0)
        problems.push(
            'a metric-condition rule needs at least one enabled condition'
        )

    const seen = new Set<string>()
    const signalKinds: Readonly<Record<MetricConditionKind, true>> = {
        metric: true,
        health: true,
        slo: true,
        budget: true,
        engine: true,
    }
    for (const condition of conditions) {
        if (!Object.hasOwn(signalKinds, condition.kind))
            problems.push('a condition needs a known signal kind')
        const metric = condition.metric.trim()
        if (metric === '')
            problems.push('a condition needs a metric or signal key')
        if (!isComparator(condition.comparator))
            problems.push('a condition needs a known comparator')
        if (!Number.isFinite(condition.threshold))
            problems.push('a condition threshold must be a finite number')
        if (!positiveInteger(condition.durationSeconds))
            problems.push(
                'a condition duration must be a whole number of seconds'
            )
        if (!positiveInteger(condition.position))
            problems.push('a condition position must be a whole number')
        if (condition.enabled) {
            if (seen.has(metric))
                problems.push(
                    `the metric '${metric}' appears twice in the rule`
                )
            seen.add(metric)
        }
    }
    return problems
}

/**
 * The rule a message should be attributed to.
 *
 * A service rule beats a project rule beats a platform rule; among the same
 * scope the higher severity wins, then the older name for a stable order. One
 * attribution keeps the delivery ledger honest: a channel is not double-paged
 * because two rules happened to match the same event.
 */
export function selectAlertRule(
    matches: readonly AlertRuleMatch[]
): AlertRuleMatch | null {
    const scopeRank = { service: 0, project: 1, platform: 2 } as const
    const fired = matches.filter((match) => match.fired)
    return (
        [...fired].sort(
            (left, right) =>
                scopeRank[left.rule.scope] - scopeRank[right.rule.scope] ||
                SEVERITY_RANK[right.rule.severity] -
                    SEVERITY_RANK[left.rule.severity] ||
                left.rule.name.localeCompare(right.rule.name)
        )[0] ?? null
    )
}

/** The channel ids a rule routes to; null means "every accepting channel". */
export function alertRuleChannelIds(
    rule: AlertRuleDefinition
): readonly string[] | null {
    if (rule.routing.allChannels) return null
    return rule.routing.channelIds
}

/** The labels a derived platform signal carries. */
export function alertSignalLabels(input: {
    readonly eventType?: string | null
    readonly ruleLabels?: Readonly<Record<string, string>>
    readonly projectId?: string | null
    readonly serviceId?: string | null
    readonly severity?: string | null
}): Record<string, string> {
    const labels: Record<string, string> = { ...(input.ruleLabels ?? {}) }
    if (input.eventType !== null && input.eventType !== undefined)
        labels.event = input.eventType
    if (input.projectId !== null && input.projectId !== undefined)
        labels.project = input.projectId
    if (input.serviceId !== null && input.serviceId !== undefined)
        labels.service = input.serviceId
    if (input.severity !== null && input.severity !== undefined)
        labels.severity = input.severity
    return labels
}

// ─── Ad-hoc silences ────────────────────────────────────────────────────────

export const ALERT_SILENCE_SCOPES = [
    'platform',
    'project',
    'service',
    'rule',
    'label',
] as const
export type AlertSilenceScope = (typeof ALERT_SILENCE_SCOPES)[number]

export type AlertSilenceDefinition = {
    readonly id: string
    readonly name: string
    readonly scope: AlertSilenceScope
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly ruleId: string | null
    readonly labelKey: string | null
    readonly labelValue: string | null
    /** Half-open interval: [startsAt, endsAt). */
    readonly startsAt: Date | string
    readonly endsAt: Date | string
    readonly reason: string
    readonly createdBy: string | null
}

export type AlertSilenceSubject = {
    readonly ruleId: string | null
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly labels: Readonly<Record<string, string>>
    readonly at: Date
}

export type AlertSilenceEvaluation = {
    readonly silenced: boolean
    readonly silence: AlertSilenceDefinition | null
    readonly reason: string | null
    /** The instant the chosen silence ends. */
    readonly until: string | null
}

export function alertSilenceProblems(
    silence: AlertSilenceDefinition
): readonly string[] {
    const problems: string[] = []
    if (silence.name.trim() === '') problems.push('the silence needs a name')
    if (silence.reason.trim() === '')
        problems.push('the silence needs a reason')

    if (silence.scope === 'project' && silence.projectId === null)
        problems.push('a project silence needs a project')
    if (silence.scope === 'service' && silence.serviceId === null)
        problems.push('a service silence needs a service')
    if (silence.scope === 'rule' && silence.ruleId === null)
        problems.push('a rule silence needs a rule')
    if (silence.scope === 'label' && (silence.labelKey ?? '').trim() === '')
        problems.push('a label silence needs a label key')

    if (silence.scope !== 'project' && silence.projectId !== null)
        problems.push('only a project silence may name a project')
    if (silence.scope !== 'service' && silence.serviceId !== null)
        problems.push('only a service silence may name a service')
    if (silence.scope !== 'rule' && silence.ruleId !== null)
        problems.push('only a rule silence may name a rule')
    if (silence.scope !== 'label' && silence.labelKey !== null)
        problems.push('only a label silence may name a label')

    const startsAt = asDate(silence.startsAt)
    const endsAt = asDate(silence.endsAt)
    if (!Number.isFinite(startsAt.getTime()))
        problems.push('the silence start is not a date')
    if (!Number.isFinite(endsAt.getTime()))
        problems.push('the silence end is not a date')
    if (
        Number.isFinite(startsAt.getTime()) &&
        Number.isFinite(endsAt.getTime()) &&
        endsAt.getTime() <= startsAt.getTime()
    )
        problems.push('the silence must end after it starts')
    return problems
}

export function isAlertSilenceActive(
    silence: AlertSilenceDefinition,
    at: Date
): boolean {
    const startsAt = asDate(silence.startsAt)
    const endsAt = asDate(silence.endsAt)
    return at >= startsAt && at < endsAt
}

/** Whether a silence covers the rule/subject a delivery is about. */
export function alertSilenceMatches(
    silence: AlertSilenceDefinition,
    subject: AlertSilenceSubject
): boolean {
    switch (silence.scope) {
        case 'platform':
            return true
        case 'project':
            return (
                silence.projectId !== null &&
                silence.projectId === subject.projectId
            )
        case 'service':
            return (
                silence.serviceId !== null &&
                silence.serviceId === subject.serviceId
            )
        case 'rule':
            return silence.ruleId !== null && silence.ruleId === subject.ruleId
        case 'label': {
            const key = silence.labelKey ?? ''
            if (key === '') return false
            const value = subject.labels[key]
            if (value === undefined) return false
            return silence.labelValue === null || silence.labelValue === value
        }
    }
}

/**
 * The silence that stops this delivery, if any.
 *
 * The longest-running match wins when several cover the same subject: the
 * screen shows the operator the silence they will have to wait out. An inactive
 * silence is not a match, even if it covers the scope.
 */
export function evaluateAlertSilences(
    silences: readonly AlertSilenceDefinition[],
    subject: AlertSilenceSubject
): AlertSilenceEvaluation {
    const active = silences.filter(
        (silence) =>
            isAlertSilenceActive(silence, subject.at) &&
            alertSilenceMatches(silence, subject)
    )
    if (active.length === 0)
        return { silenced: false, silence: null, reason: null, until: null }
    const chosen = [...active].sort(
        (left, right) =>
            asDate(right.endsAt).getTime() - asDate(left.endsAt).getTime()
    )[0]
    if (chosen === undefined)
        return { silenced: false, silence: null, reason: null, until: null }
    const until = asDate(chosen.endsAt).toISOString()
    return {
        silenced: true,
        silence: chosen,
        reason: `silence '${chosen.name}' (${chosen.reason}) until ${until}`,
        until,
    }
}
