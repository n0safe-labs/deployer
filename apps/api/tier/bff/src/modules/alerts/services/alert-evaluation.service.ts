import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'

import { Cause, Context, Effect, Schedule } from 'effect'

import type {
    AlertEvaluatorNotChecked as AlertEvaluatorNotCheckedView,
    AlertEvaluatorStatus,
    PlatformAlert,
    PlatformOperationalSummary,
} from '@deployer/bff-contracts'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { AlertEvaluatorNotChecked } from '@deployer/schema/global/platform/alert-evaluator'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import type {
    MetricCondition,
    MetricRuleEvaluation,
} from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import type {
    AlertRuleMatch,
    AlertRuleRow,
    AlertSignal,
} from '@deployer/shared/core/modules/notifications/index'
import {
    AlertRuleRepository,
    NotificationDispatcher,
    alertRuleChannelIds,
    alertRuleDefinitionOfRow,
    alertRuleStateOfRow,
    evaluateAlertRules,
    selectAlertRule,
} from '@deployer/shared/core/modules/notifications/index'

import { PlatformMetricsService } from '../../platform-metrics/services/platform-metrics/platform-metrics.service'
import {
    PLATFORM_ALERT_RESOURCE_PREFIX,
    conditionWords,
    platformAlertCodeKnown,
    platformAlertCodeOfMetric,
    platformAlertCodeOfResourceKey,
    platformAlertConditionKind,
    platformAlertEventId,
    platformAlertEventType,
    platformAlertMessage,
    platformAlertMetric,
    platformAlertRecoveryType,
    platformAlertSignal,
    platformAlertSource,
    toAlertRuleMatchView,
} from '../alerts.model'
import {
    AlertEvaluatorRepository,
    type AlertEvaluatorRepositoryShape,
    type AlertHealthProbeReading,
    type AlertMetricReading,
    type AlertRuleConditionObservation,
    type AlertRuleConditionRetain,
    type AlertRuleConditionRow,
    type AlertRuleConditionStateRow,
    type AlertRuleMatchHistoryInsert,
    type AlertRuleWithConditions,
    type AlertSignalTarget,
} from '../repositories/alert-evaluator.repository'

import {
    alertEvaluatorCredentialNotChecked,
    alertEvaluatorCredentialStatusOf,
} from './alert-credential-status'
import { flushAlertDigestRetries } from './alert-digest-retry.service'
import {
    METRIC_RULE_RESOURCE_PREFIX,
    alertRuleConditionText,
    alertRuleHistorySource,
    evaluateRuleSubjects,
    notCheckedEntries,
    resolveAlertRuleSubjects,
    type AlertRuleSignalData,
    type AlertRuleSubject,
} from './alert-rule-signals'

import type { PlatformMetricsClientsPort } from '../../platform-metrics/domain/platform-metrics.clients.port'
import type { PlatformMetricsRepository } from '../../platform-metrics/repositories/platform-metrics.repository'

export { METRIC_RULE_RESOURCE_PREFIX }

/** The default tick: every minute is fast enough to page and cheap for the DB. */
export const ALERT_EVALUATOR_INTERVAL_MS = 60_000

/** A reading older than this is "no data", not a measured value. */
export const ALERT_METRIC_STALE_AFTER_MS = 5 * 60 * 1000

/** The last fired matches a tick keeps for the screen; a snapshot, not history. */
const MAX_LAST_MATCHES = 100

/** The event type a metric rule is delivered as; the matrix knows this one. */
const METRIC_RULE_EVENT_TYPE = 'platform.health.down'
const METRIC_RULE_RECOVERY_TYPE = 'platform.health.up'

export type AlertEvaluationServiceOptions = {
    readonly intervalMs?: number
    /** Injecting the clock keeps a spec independent of the wall clock. */
    readonly now?: () => Date
    /** The lease owner; defaults to `<hostname>:<pid>`. */
    readonly owner?: string
    /** A metric reading older than this is missing. */
    readonly staleAfterMs?: number
    readonly maxMatches?: number
    /** Env source for the background credential presence check (specs inject). */
    readonly env?: Readonly<Record<string, string | undefined>>
}

type AlertEvaluationRequirements =
    | PlatformMetricsService
    | AlertRuleRepository
    | AlertEvaluatorRepository
    | NotificationDispatcher
    | PlatformMetricsClientsPort
    | PlatformMetricsRepository
    | DatabasePort

type AlertPreviewRequirements =
    | PlatformMetricsService
    | AlertEvaluatorRepository
    | PlatformMetricsClientsPort
    | PlatformMetricsRepository
    | DatabasePort

/** One derived platform alert and the rule-engine view of it. */
type DerivedAlert = {
    readonly alert: PlatformAlert
    readonly signal: AlertSignal
}

/** The result of one evaluation pass, before it is written to the heartbeat. */
type EvaluationRun = {
    readonly matches: readonly AlertRuleMatch[]
    readonly evaluatedRules: number
    readonly notChecked: readonly AlertEvaluatorNotChecked[]
    readonly platformNotChecked: readonly string[]
    readonly platformDenied: readonly string[]
}

const EMPTY_RUN: EvaluationRun = {
    matches: [],
    evaluatedRules: 0,
    notChecked: [],
    platformNotChecked: [],
    platformDenied: [],
}

const emptySnapshot = (): {
    readonly notChecked: readonly string[]
    readonly denied: readonly string[]
} => ({ notChecked: [], denied: [] })

function errorText(cause: unknown): string {
    if (Cause.isCause(cause)) {
        const squashed = Cause.squash(cause)
        if (squashed !== cause) return errorText(squashed)
    }
    if (cause !== null && typeof cause === 'object') {
        const nested = (cause as { readonly cause?: unknown }).cause
        if (nested !== undefined && nested !== null && nested !== cause)
            return errorText(nested)
    }
    if (cause instanceof Error) return cause.message
    return String(cause)
}

function metricConditionOfRow(row: AlertRuleConditionRow): MetricCondition {
    return {
        id: row.id,
        position: row.position,
        kind: row.kind,
        metric: row.metric,
        comparator: row.comparator,
        threshold: row.threshold,
        durationSeconds: row.durationSeconds,
        enabled: row.enabled,
    }
}

function enabledConditions(
    conditions: readonly AlertRuleConditionRow[]
): readonly AlertRuleConditionRow[] {
    return conditions.filter((condition) => condition.enabled)
}

/** One resolved rule subject evaluation used by both the tick and dry-run. */
export type AlertRulePreviewSubject = {
    readonly subject: AlertRuleSubject
    readonly evaluation: MetricRuleEvaluation
}

/** Read-only preview result returned by `AlertEvaluationService.preview`. */
export type AlertRulePreviewResult = {
    readonly subjects: readonly AlertRulePreviewSubject[]
    readonly notChecked: readonly AlertEvaluatorNotChecked[]
    readonly held: boolean
    readonly firing: boolean
    readonly conditionSince: Date | null
    readonly missing: readonly string[]
}

type RuleEntry = {
    readonly rule: AlertRuleRow
    readonly conditions: readonly AlertRuleConditionRow[]
}

type LoadedTargets = {
    readonly services: readonly AlertSignalTarget[]
    readonly projects: readonly string[]
    readonly servicesError: string | null
    readonly projectsError: string | null
    readonly servicesAvailable: boolean
    readonly projectsAvailable: boolean
}

const emptyTargets: LoadedTargets = {
    services: [],
    projects: [],
    servicesError: null,
    projectsError: null,
    servicesAvailable: true,
    projectsAvailable: true,
}

type LoadedSignals = {
    readonly data: AlertRuleSignalData
    readonly subjectsByRule: ReadonlyMap<string, readonly AlertRuleSubject[]>
}

/**
 * Evaluate the stored alert rules and deliver what fired.
 *
 * ── WHY THIS IS A WORKER NOW ────────────────────────────────────────────────
 * Platform alerts are DERIVED from several services; a multi-condition rule
 * reads real signal adapters (metric samples, health checks, SLO/budget and
 * engine from the platform snapshot). Neither is an outbox row, so a leased
 * background tick is the producer. The alerts page only reads the persisted
 * snapshot, which is what makes the screen honest: opening it never writes,
 * never pages and never restarts a duration clock.
 *
 * ── WHY MULTI-CONDITION RULES RUN FIRST ─────────────────────────────────────
 * A background tick has no request identity: `PlatformMetricsService.snapshot`
 * reports the fleet/runtime/identity legs as `notChecked`/`denied`. That must
 * not hide the DB-backed rules, so each adapter catches its own read failure
 * into a typed `notChecked` instead of failing the tick. The platform pass is
 * wrapped in a `catchAllCause` and records the sources it could not read on the
 * heartbeat.
 *
 * ── DURATION AND DEDUPE ─────────────────────────────────────────────────────
 * Per-condition state (`alert_rule_condition_states`, now keyed by
 * rule+condition+subject) is what makes a condition duration real across ticks;
 * the rule-level clock is the earliest condition start for display only.
 * Unreadable (`notChecked`) sources keep their previous state untouched; an
 * absent/stale reading clears it. Recovery is skipped whenever any enabled
 * condition is missing or notChecked, so an outage never closes an incident.
 * Delivery still goes through the dispatcher's maintenance/silence/incident/
 * cooldown path, so a still-firing rule pages once per cooldown instead of once
 * per tick.
 */
export type AlertEvaluationServiceShape =
    ServiceLifecycleShape<AlertEvaluationRequirements> & {
        /** Evaluate + deliver once; no lease, used by tests and an operator call. */
        readonly evaluate: () => Effect.Effect<
            readonly AlertRuleMatch[],
            StorageFailure,
            AlertEvaluationRequirements
        >
        /** Read-only preview of one rule/condition list; never writes or dispatches. */
        readonly preview: (input: {
            readonly rule: AlertRuleRow
            readonly conditions: readonly AlertRuleConditionRow[]
            readonly saved: boolean
            readonly at?: Date
        }) => Effect.Effect<
            AlertRulePreviewResult,
            StorageFailure,
            AlertPreviewRequirements
        >
        readonly status: () => Effect.Effect<
            AlertEvaluatorStatus,
            never,
            AlertEvaluatorRepository | DatabasePort
        >
    }

export class AlertEvaluationService extends Context.Service<
    AlertEvaluationService,
    AlertEvaluationServiceShape
>()('bff/AlertEvaluationService') {
    static readonly live = class AlertEvaluationServiceImpl implements AlertEvaluationServiceShape {
        /**
         * The source lists of the most recent platform snapshot. Process-local
         * on purpose as a fallback for a row written before 0260; the persisted
         * `last_platform_not_checked`/`last_platform_denied` columns are the
         * source of truth once the evaluator has completed a tick.
         */
        constructor(
            private readonly options: AlertEvaluationServiceOptions = {},
            private lastSnapshot: {
                readonly notChecked: readonly string[]
                readonly denied: readonly string[]
            } = emptySnapshot()
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private intervalMs(): number {
            return Math.max(
                1_000,
                this.options.intervalMs ?? ALERT_EVALUATOR_INTERVAL_MS
            )
        }

        private staleAfterMs(): number {
            return Math.max(
                0,
                this.options.staleAfterMs ?? ALERT_METRIC_STALE_AFTER_MS
            )
        }

        private owner(): string {
            return this.options.owner ?? `${hostname()}:${String(process.pid)}`
        }

        /**
         * The background loop.
         *
         * A failed tick is logged and the loop continues; the failure is also
         * persisted as `last_error` by `evaluateOnce`, so the screen names the
         * reason instead of a silent green dot.
         */
        run(): Effect.Effect<void, never, AlertEvaluationRequirements> {
            return Effect.repeat(
                Effect.suspend(() => this.evaluateOnce()).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `alert evaluator tick failed: ${errorText(cause)}`
                        )
                    )
                ),
                Schedule.spaced(this.intervalMs())
            ).pipe(Effect.asVoid)
        }

        /** The manual/test entry point: the full body, without a lease. */
        evaluate(): ReturnType<AlertEvaluationServiceShape['evaluate']> {
            return Effect.gen({ self: this }, function* () {
                const run = yield* this.evaluatePipeline(this.now())
                return run.matches
            })
        }

        /**
         * The leased tick: claim, evaluate, write the heartbeat, release.
         *
         * If another replica holds a live lease this returns `[]` without
         * writing anything — a peer's tick owns the singleton.
         */
        evaluateOnce(
            at: Date = this.now()
        ): Effect.Effect<
            readonly AlertRuleMatch[],
            StorageFailure,
            AlertEvaluationRequirements
        > {
            const startedAt = at
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AlertEvaluatorRepository
                const owner = this.owner()
                const claimed = yield* repository.claimEvaluatorLease({
                    owner,
                    ttlMs: this.intervalMs() * 3,
                })
                if (!claimed) return []

                return yield* this.evaluatePipeline(at).pipe(
                    Effect.tap((run) =>
                        this.finish(owner, startedAt, run, null)
                    ),
                    Effect.map((run) => run.matches),
                    Effect.catchCause((cause) =>
                        Effect.gen({ self: this }, function* () {
                            yield* this.finish(
                                owner,
                                startedAt,
                                EMPTY_RUN,
                                errorText(cause).slice(0, 2_000)
                            ).pipe(Effect.catch(() => Effect.void))
                            return yield* Effect.failCause(cause)
                        })
                    )
                )
            })
        }

        /** The heartbeat the screen reads; a missing row is "never ran". */
        status(): ReturnType<AlertEvaluationServiceShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AlertEvaluatorRepository
                const row = yield* repository
                    .readEvaluatorState()
                    .pipe(Effect.catch(() => Effect.succeed(null)))
                const at = this.now()
                const leaseExpiresAt = row?.leaseExpiresAt ?? null
                const running =
                    leaseExpiresAt !== null &&
                    leaseExpiresAt.getTime() > at.getTime()
                const persistedNotChecked: readonly AlertEvaluatorNotCheckedView[] =
                    row?.lastNotChecked ?? []
                const platformNotChecked =
                    row === null
                        ? [...this.lastSnapshot.notChecked]
                        : [...row.lastPlatformNotChecked]
                const platformDenied =
                    row === null
                        ? [...this.lastSnapshot.denied]
                        : [...row.lastPlatformDenied]
                const credential = alertEvaluatorCredentialStatusOf({
                    env: this.options.env,
                    now: at,
                })
                const credentialEntry =
                    alertEvaluatorCredentialNotChecked(credential)
                const notCheckedEntries = persistedNotChecked
                    .map((entry) => ({
                        source: entry.source,
                        reason: entry.reason,
                        ruleId: entry.ruleId,
                        conditionId: entry.conditionId,
                        subjectKey: entry.subjectKey,
                        kind: entry.kind,
                    }))
                    .filter(
                        (entry) =>
                            credentialEntry === null ||
                            !(
                                entry.source === credentialEntry.source &&
                                entry.subjectKey ===
                                    credentialEntry.subjectKey &&
                                entry.ruleId === credentialEntry.ruleId
                            )
                    )
                if (credentialEntry !== null) {
                    notCheckedEntries.push({
                        source: credentialEntry.source,
                        reason: credentialEntry.reason,
                        ruleId: credentialEntry.ruleId,
                        conditionId: credentialEntry.conditionId,
                        subjectKey: credentialEntry.subjectKey,
                        kind: credentialEntry.kind,
                    })
                }
                const withCredentialPlatformNotChecked =
                    credential.status === 'configured' ||
                    platformNotChecked.includes(credential.envVar)
                        ? platformNotChecked
                        : [...platformNotChecked, credential.envVar]
                return {
                    running,
                    leaseHeld: running,
                    intervalSeconds: Math.max(
                        1,
                        Math.round(this.intervalMs() / 1_000)
                    ),
                    lastStartedAt: row?.lastStartedAt?.toISOString() ?? null,
                    lastFinishedAt: row?.lastFinishedAt?.toISOString() ?? null,
                    lastSuccessAt: row?.lastSuccessAt?.toISOString() ?? null,
                    lastError: row?.lastError ?? null,
                    evaluatedRules: row?.evaluatedRules ?? 0,
                    activeMatches: row?.activeMatches ?? 0,
                    platformNotChecked: withCredentialPlatformNotChecked,
                    platformDenied,
                    notChecked: notCheckedEntries,
                    credential,
                    generatedAt: at.toISOString(),
                }
            })
        }

        /*
         * ── READ-ONLY PREVIEW (dry-run) ────────────────────────────────────
         * Loads the same real signal data as a tick and evaluates the rule's
         * conditions per subject, reading persisted condition states only if
         * the rule is saved. It never reconciles state, writes history,
         * dispatches or resolves anything; AlertRulesService persists the test
         * run row separately.
         */
        preview(input: {
            readonly rule: AlertRuleRow
            readonly conditions: readonly AlertRuleConditionRow[]
            readonly saved: boolean
            readonly at?: Date
        }): ReturnType<AlertEvaluationServiceShape['preview']> {
            return Effect.gen({ self: this }, function* () {
                const at = input.at ?? this.now()
                const evaluator = yield* AlertEvaluatorRepository
                const loaded = yield* this.loadSignalData(
                    evaluator,
                    [{ rule: input.rule, conditions: input.conditions }],
                    at
                )
                const subjects = loaded.subjectsByRule.get(input.rule.id) ?? []
                const states =
                    input.saved && input.conditions.length > 0
                        ? yield* evaluator.listConditionStatesFor([
                              input.rule.id,
                          ])
                        : []
                const results = evaluateRuleSubjects({
                    rule: input.rule,
                    conditions: input.conditions,
                    subjects,
                    states,
                    data: loaded.data,
                })
                const notChecked: AlertEvaluatorNotChecked[] = []
                const seen = new Set<string>()
                const missing = new Set<string>()
                for (const result of results) {
                    for (const entry of notCheckedEntries({
                        ruleId: input.saved ? input.rule.id : null,
                        subjectKey: result.subject.subjectKey,
                        evaluation: result.evaluation,
                    })) {
                        const key = `${entry.ruleId ?? ''}:${entry.conditionId ?? ''}:${entry.subjectKey ?? ''}:${entry.source}:${entry.reason}`
                        if (seen.has(key)) continue
                        seen.add(key)
                        notChecked.push(entry)
                    }
                    for (const metric of result.evaluation.missing)
                        missing.add(metric)
                }
                const held = results.some((result) => result.evaluation.held)
                const firing = results.some(
                    (result) => result.evaluation.firing
                )
                const sinceValues = results
                    .map((result) => result.evaluation.conditionSince)
                    .filter((value): value is Date => value !== null)
                const conditionSince =
                    sinceValues.length === 0
                        ? null
                        : sinceValues.reduce((earliest, entry) =>
                              entry.getTime() < earliest.getTime()
                                  ? entry
                                  : earliest
                          )
                return {
                    subjects: results.map((result) => ({
                        subject: result.subject,
                        evaluation: result.evaluation,
                    })),
                    notChecked,
                    held,
                    firing,
                    conditionSince,
                    missing: [...missing],
                }
            })
        }

        /**
         * Load the real signal data once for one tick/dry-run: targets, metric
         * samples per service + platform, latest health probes and the platform
         * operational snapshot. Each adapter read is isolated; a failed read
         * becomes a typed error string consumed by that condition kind only.
         */
        private loadSignalData(
            evaluator: AlertEvaluatorRepositoryShape,
            entries: readonly RuleEntry[],
            at: Date
        ): Effect.Effect<
            LoadedSignals,
            StorageFailure,
            AlertPreviewRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const metrics = yield* PlatformMetricsService
                const targets: LoadedTargets = entries.some(
                    (entry) => entry.rule.scope !== 'service'
                )
                    ? yield* evaluator.listSignalTargets().pipe(
                          Effect.map((loaded): LoadedTargets => ({
                              services: loaded.services,
                              projects: loaded.projects,
                              servicesError: null,
                              projectsError: null,
                              servicesAvailable: true,
                              projectsAvailable: true,
                          })),
                          Effect.catchCause((cause) =>
                              Effect.sync((): LoadedTargets => {
                                  const reason = errorText(cause)
                                  return {
                                      services: [],
                                      projects: [],
                                      servicesError: reason,
                                      projectsError: reason,
                                      servicesAvailable: false,
                                      projectsAvailable: false,
                                  }
                              })
                          )
                      )
                    : emptyTargets

                const subjectsByRule = new Map<
                    string,
                    readonly AlertRuleSubject[]
                >()
                for (const entry of entries) {
                    subjectsByRule.set(
                        entry.rule.id,
                        resolveAlertRuleSubjects({
                            rule: entry.rule,
                            conditions: entry.conditions,
                            services: targets.services,
                            projects: targets.projects,
                            servicesAvailable: targets.servicesAvailable,
                            projectsAvailable: targets.projectsAvailable,
                        })
                    )
                }

                const metricConditionEntries = entries.filter((entry) =>
                    enabledConditions(entry.conditions).some(
                        (condition) => condition.kind === 'metric'
                    )
                )
                const metricNames = [
                    ...new Set(
                        metricConditionEntries.flatMap((entry) =>
                            enabledConditions(entry.conditions)
                                .filter(
                                    (condition) => condition.kind === 'metric'
                                )
                                .map((condition) => condition.metric)
                        )
                    ),
                ]
                const metricServiceIds = [
                    ...new Set(
                        metricConditionEntries.flatMap((entry) =>
                            (subjectsByRule.get(entry.rule.id) ?? [])
                                .filter(
                                    (subject) =>
                                        subject.type === 'service' &&
                                        subject.serviceId !== null
                                )
                                .map((subject) => subject.serviceId ?? '')
                        )
                    ),
                ].filter((id) => id !== '')
                const needsPlatformMetrics = metricConditionEntries.some(
                    (entry) =>
                        (subjectsByRule.get(entry.rule.id) ?? []).some(
                            (subject) => subject.type === 'platform'
                        )
                )

                const metricsByService = new Map<
                    string,
                    ReadonlyMap<string, AlertMetricReading>
                >()
                const metricsErrors = new Map<string, string>()
                if (metricNames.length > 0) {
                    for (const serviceId of metricServiceIds) {
                        const values = yield* evaluator
                            .latestMetricValues({
                                serviceId,
                                metrics: metricNames,
                                at,
                                maxAgeMs: this.staleAfterMs(),
                            })
                            .pipe(
                                Effect.catchCause((cause) =>
                                    Effect.sync(() => {
                                        metricsErrors.set(
                                            serviceId,
                                            errorText(cause)
                                        )
                                        return null
                                    })
                                )
                            )
                        if (values !== null)
                            metricsByService.set(serviceId, values)
                    }
                }
                let platformMetrics: ReadonlyMap<string, AlertMetricReading> =
                    new Map()
                if (metricNames.length > 0 && needsPlatformMetrics) {
                    const values = yield* evaluator
                        .latestPlatformMetricValues({
                            metrics: metricNames,
                            at,
                            maxAgeMs: this.staleAfterMs(),
                        })
                        .pipe(
                            Effect.catchCause((cause) =>
                                Effect.sync(() => {
                                    metricsErrors.set(
                                        'platform',
                                        errorText(cause)
                                    )
                                    return null
                                })
                            )
                        )
                    if (values !== null) platformMetrics = values
                }

                const healthGroups = new Map<
                    string,
                    {
                        readonly environmentId: string | null
                        readonly serviceIds: Set<string>
                    }
                >()
                for (const entry of entries) {
                    const wantsHealth = enabledConditions(
                        entry.conditions
                    ).some((condition) => condition.kind === 'health')
                    if (!wantsHealth) continue
                    const environmentId = entry.rule.environmentId ?? null
                    const envKey = environmentId ?? ''
                    let group = healthGroups.get(envKey)
                    if (group === undefined) {
                        group = {
                            environmentId,
                            serviceIds: new Set<string>(),
                        }
                        healthGroups.set(envKey, group)
                    }
                    for (const subject of subjectsByRule.get(entry.rule.id) ??
                        []) {
                        if (
                            subject.type === 'service' &&
                            subject.serviceId !== null
                        )
                            group.serviceIds.add(subject.serviceId)
                    }
                }
                const healthReadings = new Map<
                    string,
                    AlertHealthProbeReading
                >()
                let healthError: string | null = null
                for (const group of healthGroups.values()) {
                    const serviceIds = [...group.serviceIds].sort()
                    if (serviceIds.length === 0) continue
                    const values = yield* evaluator
                        .latestHealthChecks({
                            serviceIds,
                            environmentId: group.environmentId,
                            at,
                            maxAgeMs: this.staleAfterMs(),
                        })
                        .pipe(
                            Effect.catchCause((cause) =>
                                Effect.sync(() => {
                                    healthError = errorText(cause)
                                    return null
                                })
                            )
                        )
                    if (values === null) continue
                    for (const [serviceId, probe] of values)
                        healthReadings.set(
                            `${serviceId}:${group.environmentId ?? ''}`,
                            probe
                        )
                }
                const healthByService: ReadonlyMap<
                    string,
                    AlertHealthProbeReading
                > = healthReadings

                let snapshotError: string | null = null
                const summary = yield* metrics.snapshot(at.getTime()).pipe(
                    Effect.catchCause((cause) =>
                        Effect.gen(function* () {
                            snapshotError = errorText(cause)
                            yield* Effect.logWarning(
                                `alert evaluator platform snapshot failed: ${snapshotError}`
                            )
                            return null
                        })
                    )
                )

                return {
                    data: {
                        at,
                        staleAfterMs: this.staleAfterMs(),
                        summary,
                        snapshotError,
                        services: targets.services,
                        projects: targets.projects,
                        servicesError: targets.servicesError,
                        projectsError: targets.projectsError,
                        metricsByService,
                        platformMetrics,
                        metricsErrors,
                        healthByService,
                        healthError,
                    },
                    subjectsByRule,
                }
            })
        }

        /**
         * Multi-condition rules first (real adapters), then the platform/legacy
         * pass over single-condition rules. Adapter failures never fail the
         * tick; they become typed notChecked facts persisted on the heartbeat.
         */
        private evaluatePipeline(
            at: Date
        ): Effect.Effect<
            EvaluationRun,
            StorageFailure,
            AlertEvaluationRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const evaluator = yield* AlertEvaluatorRepository
                const rules = yield* evaluator.listRulesWithConditions()
                const credential = alertEvaluatorCredentialStatusOf({
                    env: this.options.env,
                    now: at,
                })
                if (typeof evaluator.recordCredentialStatus === 'function') {
                    yield* evaluator
                        .recordCredentialStatus({
                            envVar: credential.envVar,
                            status: credential.status,
                            checked: credential.checked,
                            reason: credential.reason,
                            manualPath: credential.manualPath,
                            checkedAt: new Date(credential.checkedAt),
                        })
                        .pipe(Effect.catch(() => Effect.void))
                }
                const credentialEntry =
                    alertEvaluatorCredentialNotChecked(credential)
                const isPlatformAlertEntry = (
                    entry: AlertRuleWithConditions
                ): boolean =>
                    entry.subjectKind === 'platform_alert' ||
                    platformAlertCodeOfMetric(entry.rule.metric) !== null
                const conditionRules = rules.filter(
                    (entry) =>
                        enabledConditions(entry.conditions).length > 0 &&
                        !isPlatformAlertEntry(entry)
                )
                const activeConditionRules = conditionRules.filter(
                    (entry) => entry.rule.enabled
                )
                const disabledConditionRuleIds = conditionRules
                    .filter((entry) => !entry.rule.enabled)
                    .map((entry) => entry.rule.id)
                const legacyRules = rules.filter(
                    (entry) =>
                        enabledConditions(entry.conditions).length === 0 ||
                        isPlatformAlertEntry(entry)
                )

                const conditionStates =
                    activeConditionRules.length > 0
                        ? yield* evaluator.listConditionStatesFor(
                              activeConditionRules.map((entry) => entry.rule.id)
                          )
                        : []
                const conditionStatesByRule = new Map<
                    string,
                    AlertRuleConditionStateRow[]
                >()
                for (const state of conditionStates) {
                    const list = conditionStatesByRule.get(state.ruleId)
                    if (list === undefined)
                        conditionStatesByRule.set(state.ruleId, [state])
                    else list.push(state)
                }

                const loaded = yield* this.loadSignalData(
                    evaluator,
                    activeConditionRules,
                    at
                )

                const matches: AlertRuleMatch[] = []
                const historyRows: AlertRuleMatchHistoryInsert[] = []
                const allNotChecked: AlertEvaluatorNotChecked[] = []
                const metricResults = new Map<
                    string,
                    {
                        readonly entry: AlertRuleWithConditions
                        readonly results: readonly {
                            readonly subject: AlertRuleSubject
                            readonly evaluation: MetricRuleEvaluation
                        }[]
                    }
                >()

                for (const entry of activeConditionRules) {
                    const subjects =
                        loaded.subjectsByRule.get(entry.rule.id) ?? []
                    const results = evaluateRuleSubjects({
                        rule: entry.rule,
                        conditions: entry.conditions,
                        subjects,
                        states: conditionStatesByRule.get(entry.rule.id) ?? [],
                        data: loaded.data,
                    })
                    metricResults.set(entry.rule.id, { entry, results })

                    const active: AlertRuleConditionObservation[] = []
                    const retain: AlertRuleConditionRetain[] = []
                    for (const result of results) {
                        for (const condition of result.evaluation.evaluations) {
                            if (!condition.condition.enabled) continue
                            if (condition.notChecked !== null) {
                                retain.push({
                                    ruleId: entry.rule.id,
                                    conditionId: condition.condition.id,
                                    subjectKey: result.subject.subjectKey,
                                })
                                continue
                            }
                            if (
                                condition.held &&
                                condition.conditionSince !== null
                            ) {
                                active.push({
                                    ruleId: entry.rule.id,
                                    conditionId: condition.condition.id,
                                    subjectKey: result.subject.subjectKey,
                                    conditionSince: condition.conditionSince,
                                    lastValue: condition.lastValue,
                                    lastSeenAt: at,
                                })
                            }
                        }
                        allNotChecked.push(
                            ...notCheckedEntries({
                                ruleId: entry.rule.id,
                                subjectKey: result.subject.subjectKey,
                                evaluation: result.evaluation,
                            })
                        )
                    }

                    // Persist what was seen before delivering: a delivery
                    // failure must not restart the duration clock, and an
                    // unreadable source retains its previous state.
                    yield* evaluator.reconcileConditionStates({
                        ruleIds: [entry.rule.id],
                        active,
                        ...(retain.length > 0 ? { retain } : {}),
                    })

                    const conditionText = alertRuleConditionText(
                        entry.conditions.map((condition) =>
                            metricConditionOfRow(condition)
                        ),
                        conditionWords(
                            alertRuleDefinitionOfRow(entry.rule).condition
                        )
                    )
                    for (const result of results) {
                        const match = this.multiConditionMatch(
                            entry,
                            result,
                            at
                        )
                        matches.push(match)
                        const definitelyHeld =
                            result.evaluation.held &&
                            result.evaluation.missing.length === 0 &&
                            result.evaluation.notChecked.length === 0
                        if (definitelyHeld) {
                            const primary = result.evaluation.evaluations.find(
                                (condition) => condition.condition.enabled
                            )?.condition
                            historyRows.push({
                                ruleId: entry.rule.id,
                                ruleName: entry.rule.name,
                                ruleScope: entry.rule.scope,
                                severity: entry.rule.severity,
                                source: alertRuleHistorySource(
                                    primary?.kind ?? 'metric'
                                ),
                                condition: conditionText,
                                subjectKey: result.subject.subjectKey,
                                resourceKey: result.subject.resourceKey,
                                title: match.signal.title,
                                message: match.signal.message,
                                since: match.conditionSince,
                                fired: result.evaluation.firing,
                                evaluatedAt: at,
                            })
                        }
                        if (
                            definitelyHeld &&
                            result.evaluation.firing &&
                            match.fired
                        )
                            yield* this.deliverMetric(match, at)
                    }
                }

                yield* this.recoverMetricCleared(metricResults, at)

                // Disabled rules clear their duration clocks, but their open
                // incidents are intentionally not auto-resolved: disabling a
                // rule is not evidence the signal cleared (never false recovery).
                if (disabledConditionRuleIds.length > 0)
                    yield* evaluator.reconcileConditionStates({
                        ruleIds: disabledConditionRuleIds,
                        active: [],
                    })

                const platform = yield* this.platformPass(
                    legacyRules.map((entry) => entry.rule),
                    loaded.data.summary,
                    loaded.data.snapshotError,
                    at
                )
                matches.push(...platform.matches)
                historyRows.push(...platform.history)
                allNotChecked.push(...platform.notChecked)

                if (historyRows.length > 0)
                    yield* evaluator.recordMatchHistory(historyRows)

                if (
                    typeof evaluator.listDueDigestQueueRows === 'function' &&
                    typeof evaluator.listDigestRetryRows === 'function' &&
                    typeof evaluator.findDigestChannel === 'function' &&
                    typeof evaluator.persistDigestRetryOutcome === 'function'
                ) {
                    const dispatcher = yield* NotificationDispatcher
                    yield* flushAlertDigestRetries({
                        at,
                        repository: evaluator,
                        dispatcher,
                    }).pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `alert digest retry flush failed: ${errorText(cause)}`
                            )
                        )
                    )
                }

                if (credentialEntry !== null)
                    allNotChecked.push(credentialEntry)
                const platformNotChecked = [...this.lastSnapshot.notChecked]
                if (
                    credential.status !== 'configured' &&
                    !platformNotChecked.includes(credential.envVar)
                )
                    platformNotChecked.push(credential.envVar)
                return {
                    matches,
                    evaluatedRules: rules.length,
                    notChecked: allNotChecked,
                    platformNotChecked,
                    platformDenied: this.lastSnapshot.denied,
                }
            })
        }

        /** The synthesized signal one multi-condition subject evaluation becomes. */
        private multiConditionMatch(
            entry: AlertRuleWithConditions,
            result: {
                readonly subject: AlertRuleSubject
                readonly evaluation: MetricRuleEvaluation
            },
            at: Date
        ): AlertRuleMatch {
            const rule = alertRuleDefinitionOfRow(entry.rule)
            const enabled = result.evaluation.evaluations.filter(
                (condition) => condition.condition.enabled
            )
            const primary = enabled[0]?.condition ?? null
            const primaryEvaluation = enabled[0] ?? null
            const value = primaryEvaluation?.lastValue ?? null
            const parts = enabled.map((condition) => {
                if (condition.notChecked !== null)
                    return `${condition.condition.metric} not checked (${condition.notChecked.source})`
                if (condition.missing)
                    return `${condition.condition.metric} has no data`
                return `${condition.condition.metric} is ${
                    condition.lastValue === null
                        ? 'unknown'
                        : String(condition.lastValue)
                } (${condition.condition.comparator} ${String(
                    condition.condition.threshold
                )})`
            })
            const message =
                parts.length === 0
                    ? `${rule.name}: no enabled condition.`
                    : `${rule.name}: ${parts.join('; ')}.`
            const signal: AlertSignal = {
                kind: primary?.kind ?? 'metric',
                name: primary?.metric ?? 'metric.rule',
                subjectKey: result.subject.resourceKey,
                projectId: rule.projectId,
                serviceId: result.subject.serviceId ?? rule.serviceId,
                environmentId: rule.environmentId,
                severity: rule.severity,
                value,
                since: result.evaluation.conditionSince,
                labels: {
                    ...rule.labels,
                    'metric.rule': rule.id,
                    subject: result.subject.subjectKey,
                },
                title: rule.name,
                message,
                occurredAt: at.toISOString(),
            }
            return {
                rule,
                signal,
                conditionSince: result.evaluation.conditionSince ?? at,
                fired: result.evaluation.firing,
            }
        }

        /** Deliver one fired match; a failed channel is swallowed. */
        private deliverMetric(
            match: AlertRuleMatch,
            at: Date
        ): Effect.Effect<
            void,
            StorageFailure,
            NotificationDispatcher | AlertRuleRepository
        > {
            return Effect.gen(function* () {
                const dispatcher = yield* NotificationDispatcher
                yield* dispatcher
                    .dispatchAlert({
                        message: {
                            eventId: randomUUID(),
                            eventType: METRIC_RULE_EVENT_TYPE,
                            severity: match.rule.severity,
                            title: match.rule.name,
                            body: match.signal.message,
                            resourceKey: match.signal.subjectKey,
                            projectId: match.rule.projectId,
                            occurredAt: at.toISOString(),
                            link: '/dashboard/operations',
                        },
                        ruleId: match.rule.id,
                        channelIds: alertRuleChannelIds(match.rule),
                        cooldownMs: match.rule.cooldownSeconds * 1000,
                        severity: match.rule.severity,
                        projectId: match.rule.projectId,
                        serviceId: match.signal.serviceId,
                        labels: match.signal.labels,
                    })
                    .pipe(Effect.catch(() => Effect.void))
            })
        }

        /**
         * Resolve open rule incidents whose subject is definitely false.
         *
         * A missing reading or unavailable (`notChecked`) source is NOT a
         * recovery: "could not read" and "is false" are different facts, so a
         * subject with any missing/notChecked enabled condition keeps its
         * incident open. Resolution follows a delivered recovery only.
         */
        private recoverMetricCleared(
            results: ReadonlyMap<
                string,
                {
                    readonly entry: AlertRuleWithConditions
                    readonly results: readonly {
                        readonly subject: AlertRuleSubject
                        readonly evaluation: MetricRuleEvaluation
                    }[]
                }
            >,
            at: Date
        ): Effect.Effect<
            void,
            StorageFailure,
            AlertRuleRepository | NotificationDispatcher
        > {
            return Effect.gen(function* () {
                const repository = yield* AlertRuleRepository
                const dispatcher = yield* NotificationDispatcher
                for (const group of results.values()) {
                    for (const result of group.results) {
                        if (result.evaluation.held) continue
                        if (result.evaluation.missing.length > 0) continue
                        if (result.evaluation.notChecked.length > 0) continue
                        const resourceKey = result.subject.resourceKey
                        const open =
                            yield* repository.listOpenIncidentsByResourcePrefix(
                                resourceKey
                            )
                        for (const incident of open) {
                            if (incident.resourceKey !== resourceKey) continue
                            const eventId = randomUUID()
                            const outcome = yield* dispatcher
                                .deliverToChannel({
                                    channelId: incident.channelId,
                                    eventId,
                                    incidentId: incident.id,
                                    message: {
                                        eventId,
                                        eventType: METRIC_RULE_RECOVERY_TYPE,
                                        severity: 'resolved',
                                        title: `Alert recovered — ${group.entry.rule.name}`,
                                        body: `The condition behind ${incident.resourceKey} no longer holds.`,
                                        resourceKey: incident.resourceKey,
                                        projectId: group.entry.rule.projectId,
                                        occurredAt: at.toISOString(),
                                        link: '/dashboard/operations',
                                    },
                                })
                                .pipe(Effect.catch(() => Effect.void))
                            if (outcome?.delivered === true)
                                yield* repository.resolveIncident(incident.id)
                        }
                    }
                }
            })
        }

        /**
         * The platform/derived pass over the legacy single-condition rules.
         *
         * Uses the snapshot already loaded by `loadSignalData`; a snapshot
         * failure is reported as `platform` not checked and never resolves
         * platform incidents. A failure later in the pass is caught the same
         * way and never undoes the multi-condition pass that already ran.
         */
        private platformPass(
            legacyRules: readonly AlertRuleRow[],
            summary: PlatformOperationalSummary | null,
            snapshotError: string | null,
            at: Date
        ): Effect.Effect<
            {
                readonly matches: readonly AlertRuleMatch[]
                readonly history: readonly AlertRuleMatchHistoryInsert[]
                readonly notChecked: readonly AlertEvaluatorNotChecked[]
            },
            never,
            AlertEvaluationRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                if (summary === null) {
                    this.lastSnapshot = {
                        notChecked: ['platform'],
                        denied: [],
                    }
                    yield* Effect.logWarning(
                        `alert evaluator platform pass failed: ${snapshotError ?? 'snapshot unavailable'}`
                    )
                    return {
                        matches: [],
                        history: [],
                        notChecked: [],
                    }
                }
                const repository = yield* AlertRuleRepository
                this.lastSnapshot = {
                    notChecked: [...summary.notChecked],
                    denied: [...summary.denied],
                }
                const derived: readonly DerivedAlert[] = summary.alerts.map(
                    (alert) => ({
                        alert,
                        signal: platformAlertSignal(alert, at),
                    })
                )
                const signals = derived.map((entry) => entry.signal)
                const stateRows = yield* repository.listAlertRuleStates()
                const rules = legacyRules.map((row) => {
                    const definition = alertRuleDefinitionOfRow(row)
                    const code = platformAlertCodeKnown(
                        definition.condition.metric
                    )
                    if (code === null) return definition
                    // Runtime compatibility for legacy `platform.alert.*` rows
                    // whose condition_kind was stored as `metric`: evaluate them
                    // through the proper platform-alert signal kind/name.
                    return {
                        ...definition,
                        condition: {
                            ...definition.condition,
                            kind: platformAlertConditionKind(code),
                            metric: platformAlertMetric(code),
                        },
                    }
                })
                const matches = evaluateAlertRules({
                    rules,
                    signals,
                    states: stateRows.map(alertRuleStateOfRow),
                    at,
                })
                yield* repository.reconcileAlertRuleStates({
                    at,
                    ruleIds: rules.map((rule) => rule.id),
                    active: matches.map((match) => ({
                        ruleId: match.rule.id,
                        subjectKey: match.signal.subjectKey,
                        conditionSince: match.conditionSince,
                        lastValue: match.signal.value,
                        lastSeenAt: at,
                    })),
                })
                yield* this.deliverSignals(derived, matches, at)
                yield* this.recoverCleared(signals, summary, at)
                return {
                    matches,
                    history: matches.map((match) => ({
                        ruleId: match.rule.id,
                        ruleName: match.rule.name,
                        ruleScope: match.rule.scope,
                        severity: match.rule.severity,
                        source: alertRuleHistorySource(match.signal.kind),
                        condition: conditionWords(match.rule.condition),
                        subjectKey: match.signal.subjectKey,
                        resourceKey: match.signal.subjectKey,
                        title: match.signal.title,
                        message: match.signal.message,
                        since: match.conditionSince,
                        fired: match.fired,
                        evaluatedAt: at,
                    })),
                    notChecked: [],
                }
            }).pipe(
                Effect.catchCause((cause) =>
                    Effect.gen({ self: this }, function* () {
                        this.lastSnapshot = {
                            notChecked: ['platform'],
                            denied: [],
                        }
                        yield* Effect.logWarning(
                            `alert evaluator platform pass failed: ${errorText(
                                cause
                            )}`
                        )
                        return {
                            matches: [],
                            history: [],
                            notChecked: [],
                        }
                    })
                )
            )
        }

        /** Write the tick's outcome and release the lease. */
        private finish(
            owner: string,
            startedAt: Date,
            run: EvaluationRun,
            error: string | null
        ): Effect.Effect<
            void,
            StorageFailure,
            AlertEvaluatorRepository | DatabasePort
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AlertEvaluatorRepository
                const fired = run.matches.filter((match) => match.fired)
                const lastMatches = fired
                    .slice(0, this.options.maxMatches ?? MAX_LAST_MATCHES)
                    .map(toAlertRuleMatchView)
                yield* repository.finishEvaluatorRun({
                    owner,
                    startedAt,
                    finishedAt: this.now(),
                    error,
                    evaluatedRules: run.evaluatedRules,
                    activeMatches: fired.length,
                    lastMatches,
                    notChecked: run.notChecked,
                    platformNotChecked: run.platformNotChecked,
                    platformDenied: run.platformDenied,
                })
            })
        }

        /**
         * Deliver one message per platform signal.
         *
         * A signal with no matching rule is still delivered: the platform alert
         * existed before rules did, and an operator who has not written a rule
         * must not silently stop hearing about a dead node. A rule that matched
         * but has not held long enough suppresses the delivery until the duration
         * elapses.
         */
        private deliverSignals(
            derived: readonly DerivedAlert[],
            matches: readonly AlertRuleMatch[],
            at: Date
        ): Effect.Effect<void, StorageFailure, NotificationDispatcher> {
            return Effect.gen(function* () {
                const dispatcher = yield* NotificationDispatcher
                for (const entry of derived) {
                    const candidates = matches.filter(
                        (match) =>
                            match.signal.subjectKey === entry.signal.subjectKey
                    )
                    const chosen = selectAlertRule(candidates)
                    if (candidates.length > 0 && chosen === null) continue

                    const message = platformAlertMessage({
                        alert: entry.alert,
                        eventId: platformAlertEventId(entry.alert, at),
                        now: at,
                    })
                    yield* dispatcher
                        .dispatchAlert({
                            message,
                            ruleId: chosen?.rule.id ?? null,
                            channelIds:
                                chosen === null ||
                                chosen.rule.routing.allChannels
                                    ? null
                                    : chosen.rule.routing.channelIds,
                            cooldownMs:
                                chosen === null
                                    ? null
                                    : chosen.rule.cooldownSeconds * 1000,
                            severity: chosen?.rule.severity ?? null,
                            projectId: null,
                            serviceId: null,
                            labels: {
                                ...entry.signal.labels,
                                ...(chosen?.rule.labels ?? {}),
                            },
                        })
                        .pipe(Effect.catch(() => Effect.void))
                }
            })
        }

        /**
         * Close the incidents whose platform alert is gone.
         *
         * The recovery goes through `deliverToChannel` (the incident's own channel)
         * and only resolves the incident when the recovery was actually accepted:
         * a failed or silenced recovery leaves the incident open for the next read.
         */
        private recoverCleared(
            signals: readonly AlertSignal[],
            summary: PlatformOperationalSummary,
            at: Date
        ): Effect.Effect<
            void,
            StorageFailure,
            AlertRuleRepository | NotificationDispatcher
        > {
            return Effect.gen(function* () {
                const repository = yield* AlertRuleRepository
                const dispatcher = yield* NotificationDispatcher
                const active = new Set(
                    signals.map((signal) => signal.subjectKey)
                )
                const open =
                    yield* repository.listOpenIncidentsByResourcePrefix(
                        PLATFORM_ALERT_RESOURCE_PREFIX
                    )
                for (const incident of open) {
                    if (active.has(incident.resourceKey)) continue
                    const code = platformAlertCodeOfResourceKey(
                        incident.resourceKey
                    )
                    if (code === null) continue
                    // A source that was not read (or was denied) makes its alerts
                    // disappear from the snapshot; that is not a recovery.
                    const source = platformAlertSource(code)
                    if (
                        summary.notChecked.includes(source) ||
                        summary.denied.includes(source)
                    )
                        continue
                    const eventType = platformAlertRecoveryType(
                        platformAlertEventType(code)
                    )
                    const eventId = randomUUID()
                    const outcome = yield* dispatcher
                        .deliverToChannel({
                            channelId: incident.channelId,
                            eventId,
                            incidentId: incident.id,
                            message: {
                                eventId,
                                eventType,
                                severity: 'resolved',
                                title: `Platform alert recovered — ${code}`,
                                body: `The condition behind ${incident.resourceKey} is no longer reported.`,
                                resourceKey: incident.resourceKey,
                                projectId: null,
                                occurredAt: at.toISOString(),
                                link: '/dashboard/operations',
                            },
                        })
                        .pipe(Effect.catch(() => Effect.void))
                    if (outcome?.delivered === true)
                        yield* repository.resolveIncident(incident.id)
                }
            })
        }
    }
}
