import { randomUUID } from 'node:crypto'
import { hostname } from 'node:os'

import { Context, Effect, Schedule } from 'effect'

import type {
    AlertEvaluatorStatus,
    PlatformAlert,
    PlatformOperationalSummary,
} from '@deployer/bff-contracts'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import {
    evaluateMetricConditions,
    type MetricCondition,
    type MetricConditionReading,
    type MetricConditionState,
    type MetricRuleEvaluation,
} from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import type {
    AlertRuleMatch,
    AlertSignal,
} from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import {
    alertRuleChannelIds,
    evaluateAlertRules,
    selectAlertRule,
} from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'
import type { ServiceClients } from '@deployer/shared/server'

import { NotificationDispatcher } from '../../notifications/remote/dispatcher'
import {
    alertRuleDefinitionOfRow,
    alertRuleStateOfRow,
} from '../../notifications/remote/mappers'
import { MetricStoreRepository } from '../../platform-metrics/repositories/metric-store.repository'
import { PlatformMetricsService } from '../../platform-metrics/services/platform-metrics/platform-metrics.service'
import {
    PLATFORM_ALERT_RESOURCE_PREFIX,
    platformAlertCodeOfResourceKey,
    platformAlertEventId,
    platformAlertEventType,
    platformAlertMessage,
    platformAlertRecoveryType,
    platformAlertSignal,
    platformAlertSource,
    toAlertRuleMatchView,
} from '../alerts.model'
import { AlertRuleRepository } from '../remote/alert-rule.repository'
import type { AlertRuleRow } from '../remote/types'
import {
    AlertEvaluatorRepository,
    type AlertEvaluatorRunResult,
    type AlertRuleConditionRow,
    type AlertRuleWithConditions,
} from '../repositories/alert-evaluator.repository'

import type { PlatformMetricsClientsPort } from '../../platform-metrics/domain/platform-metrics.clients.port'
import type { PlatformMetricsRepository } from '../../platform-metrics/repositories/platform-metrics.repository'

/** The default tick: every minute is fast enough to page and cheap for the DB. */
export const ALERT_EVALUATOR_INTERVAL_MS = 60_000

/** A reading older than this is "no data", not a measured value. */
export const ALERT_METRIC_STALE_AFTER_MS = 5 * 60 * 1000

/** The resource key a metric-condition rule opens and recovers. */
export const METRIC_RULE_RESOURCE_PREFIX = 'metric-rule:'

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
}

type AlertEvaluationRequirements =
    | PlatformMetricsService
    | PlatformSecret
    | ServiceClients
    | AlertRuleRepository
    | AlertEvaluatorRepository
    | NotificationDispatcher
    | PlatformMetricsClientsPort
    | PlatformMetricsRepository
    | MetricStoreRepository
// The platform snapshot reads health's SLO rows through a signed call.

/** One derived platform alert and the rule-engine view of it. */
type DerivedAlert = {
    readonly alert: PlatformAlert
    readonly signal: AlertSignal
}

/** The result of one evaluation pass, before it is written to the heartbeat. */
type EvaluationRun = {
    readonly matches: readonly AlertRuleMatch[]
    readonly evaluatedRules: number
}

const EMPTY_RUN: EvaluationRun = { matches: [], evaluatedRules: 0 }

const emptySnapshot = (): {
    readonly notChecked: readonly string[]
    readonly denied: readonly string[]
} => ({ notChecked: [], denied: [] })

const metricResourceKey = (ruleId: string): string =>
    `${METRIC_RULE_RESOURCE_PREFIX}${ruleId}`

function errorText(cause: unknown): string {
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

/**
 * Evaluate the stored alert rules and deliver what fired.
 *
 * ── WHY THIS IS A WORKER NOW ────────────────────────────────────────────────
 * Platform alerts are DERIVED from several services; a metric-condition rule
 * reads `metric_samples`, which the sampler writes. Neither is an outbox row,
 * so a leased background tick is the producer. The alerts page only reads the
 * persisted snapshot, which is what makes the screen honest: opening it never
 * writes, never pages and never restarts a duration clock.
 *
 * ── WHY METRIC RULES RUN FIRST ──────────────────────────────────────────────
 * A background tick has no request identity: `PlatformMetricsService.snapshot`
 * reports the fleet/runtime/identity legs as `notChecked`/`denied`. That must
 * not hide the DB-backed metric rules, so they are evaluated before (and
 * independently of) the platform pass. The platform pass is wrapped in a
 * `catchAllCause` and records the sources it could not read on the heartbeat.
 *
 * ── DURATION AND DEDUPE ─────────────────────────────────────────────────────
 * Per-condition state (`alert_rule_condition_states`) is what makes a condition
 * duration real across ticks; the rule-level clock is the earliest condition
 * start for display only. Delivery still goes through the dispatcher's
 * maintenance/silence/incident/cooldown path, so a still-firing rule pages once
 * per cooldown instead of once per tick.
 */
export type AlertEvaluationServiceShape =
    ServiceLifecycleShape<AlertEvaluationRequirements> & {
        /** Evaluate + deliver once; no lease, used by tests and an operator call. */
        readonly evaluate: () => Effect.Effect<
            readonly AlertRuleMatch[],
            StorageFailure,
            AlertEvaluationRequirements
        >
        /** The leased background tick: claim, evaluate, write the heartbeat, release. */
        readonly evaluateOnce: (
            at?: Date
        ) => Effect.Effect<
            readonly AlertRuleMatch[],
            StorageFailure,
            AlertEvaluationRequirements
        >
        readonly status: () => Effect.Effect<
            AlertEvaluatorStatus,
            never,
            AlertEvaluatorRepository | ServiceClients | PlatformSecret
        >
    }

export class AlertEvaluationService extends Context.Service<
    AlertEvaluationService,
    AlertEvaluationServiceShape
>()('bff/AlertEvaluationService') {
    static readonly live = class AlertEvaluationServiceImpl implements AlertEvaluationServiceShape {
        /**
         * The source lists of the most recent platform snapshot. Process-local
         * on purpose: the heartbeat table has no column for them, and after a
         * restart "no snapshot yet" is the honest answer. A constructor
         * argument with a default, so a spec can seed it and the module wires
         * nothing.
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
         * The legacy background loop; the standalone platform worker schedules
         * `evaluateOnce()` via `platform.alerts.evaluate`.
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
        ): ReturnType<AlertEvaluationServiceShape['evaluateOnce']> {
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
                    platformNotChecked: [...this.lastSnapshot.notChecked],
                    platformDenied: [...this.lastSnapshot.denied],
                    generatedAt: at.toISOString(),
                }
            })
        }

        /**
         * Metric rules first (DB + samples only), then the platform/legacy pass.
         *
         * The platform pass cannot fail the tick: a snapshot source that is
         * unavailable is recorded on `lastSnapshot`, not turned into "no alert".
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

                const metricRules = rules.filter(
                    (entry) =>
                        entry.rule.enabled &&
                        entry.rule.scope === 'service' &&
                        entry.rule.serviceId !== null &&
                        enabledConditions(entry.conditions).length > 0
                )
                const metricStateRows = yield* evaluator.listConditionStatesFor(
                    metricRules.map((entry) => entry.rule.id)
                )
                const statesByCondition = new Map<string, MetricConditionState>(
                    metricStateRows.map((row) => [
                        row.conditionId,
                        {
                            conditionSince: row.conditionSince,
                            lastValue: row.lastValue,
                        },
                    ])
                )

                const metricMatches: AlertRuleMatch[] = []
                const metricResults = new Map<
                    string,
                    {
                        readonly entry: AlertRuleWithConditions
                        readonly evaluation: MetricRuleEvaluation
                    }
                >()

                for (const entry of metricRules) {
                    const serviceId = entry.rule.serviceId
                    if (serviceId === null) continue
                    const conditions =
                        entry.conditions.map(metricConditionOfRow)
                    const metrics = conditions
                        .filter((condition) => condition.enabled)
                        .map((condition) => condition.metric)
                    const readings = yield* evaluator.latestMetricValues({
                        serviceId,
                        metrics,
                        at,
                        maxAgeMs: this.staleAfterMs(),
                    })
                    // The engine keys readings by condition id; the store
                    // returns them by metric (one metric may appear in several
                    // rules, and a rule may use it once).
                    const readingsByCondition = new Map<
                        string,
                        MetricConditionReading
                    >()
                    for (const condition of conditions) {
                        const reading = readings.get(condition.metric)
                        if (reading !== undefined)
                            readingsByCondition.set(condition.id, reading)
                    }
                    const evaluation = evaluateMetricConditions({
                        conditions,
                        readings: readingsByCondition,
                        states: statesByCondition,
                        at,
                        staleAfterMs: this.staleAfterMs(),
                    })
                    metricResults.set(entry.rule.id, { entry, evaluation })

                    // Persist what was seen before delivering: a delivery
                    // failure must not restart the duration clock.
                    const active = evaluation.evaluations
                        .filter(
                            (condition) =>
                                condition.condition.enabled &&
                                condition.held &&
                                condition.conditionSince !== null
                        )
                        .map((condition) => ({
                            ruleId: entry.rule.id,
                            conditionId: condition.condition.id,
                            conditionSince: condition.conditionSince ?? at,
                            lastValue: condition.lastValue,
                            lastSeenAt: at,
                        }))
                    yield* evaluator.reconcileConditionStates({
                        ruleIds: [entry.rule.id],
                        active,
                    })

                    const match = this.metricMatch(entry, evaluation, at)
                    metricMatches.push(match)
                    if (match.fired) yield* this.deliverMetric(match, at)
                }

                // Recovery after delivery: only a group that is genuinely not
                // held (all readings present, at least one condition false).
                yield* this.recoverMetricCleared(metricResults, at)

                // A disabled rule is not evaluated, but its old duration state
                // must not survive: re-enabling would otherwise fire on a hold
                // observed before the operator switched it off.
                const disabledMetricRuleIds = rules
                    .filter(
                        (entry) =>
                            !entry.rule.enabled &&
                            entry.rule.scope === 'service' &&
                            entry.rule.serviceId !== null &&
                            enabledConditions(entry.conditions).length > 0
                    )
                    .map((entry) => entry.rule.id)
                if (disabledMetricRuleIds.length > 0)
                    yield* evaluator.reconcileConditionStates({
                        ruleIds: disabledMetricRuleIds,
                        active: [],
                    })
                const legacyRules = rules.filter(
                    (entry) => enabledConditions(entry.conditions).length === 0
                )
                const platformMatches = yield* this.platformPass(
                    legacyRules.map((entry) => entry.rule),
                    at
                )

                return {
                    matches: [...metricMatches, ...platformMatches],
                    evaluatedRules: rules.length,
                }
            })
        }

        /** The synthesized signal one metric rule becomes; one match per rule. */
        private metricMatch(
            entry: AlertRuleWithConditions,
            evaluation: MetricRuleEvaluation,
            at: Date
        ): AlertRuleMatch {
            const rule = alertRuleDefinitionOfRow(entry.rule)
            const enabled = evaluation.evaluations.filter(
                (condition) => condition.condition.enabled
            )
            const primary = enabled[0]?.condition ?? null
            const primaryEvaluation = enabled[0] ?? null
            const value = primaryEvaluation?.lastValue ?? null
            const message =
                primary === null
                    ? `${rule.name}: no enabled condition.`
                    : `${rule.name}: ${String(enabled.length)} condition${
                          enabled.length === 1 ? '' : 's'
                      } held; ${primary.metric} is ${
                          value === null ? 'unknown' : String(value)
                      } (${primary.comparator} ${String(primary.threshold)}).`
            const signal: AlertSignal = {
                kind: 'metric',
                name: primary?.metric ?? 'metric.rule',
                subjectKey: metricResourceKey(rule.id),
                projectId: rule.projectId,
                serviceId: rule.serviceId,
                environmentId: rule.environmentId,
                severity: rule.severity,
                value,
                since: evaluation.conditionSince,
                labels: { ...rule.labels, 'metric.rule': rule.id },
                title: rule.name,
                message,
                occurredAt: at.toISOString(),
            }
            return {
                rule,
                signal,
                conditionSince: evaluation.conditionSince ?? at,
                fired: evaluation.firing,
            }
        }

        /** Deliver one fired metric match; a failed channel is swallowed. */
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
                            resourceKey: metricResourceKey(match.rule.id),
                            projectId: match.rule.projectId,
                            occurredAt: at.toISOString(),
                            link: '/dashboard/operations',
                        },
                        ruleId: match.rule.id,
                        channelIds: alertRuleChannelIds(match.rule),
                        cooldownMs: match.rule.cooldownSeconds * 1000,
                        severity: match.rule.severity,
                        projectId: match.rule.projectId,
                        serviceId: match.rule.serviceId,
                        labels: match.signal.labels,
                    })
                    .pipe(Effect.catch(() => Effect.void))
            })
        }

        /**
         * Resolve open metric-rule incidents whose conjunction no longer holds.
         *
         * A missing reading is NOT a recovery: "could not read" and "is false"
         * are different facts, so a rule with any missing metric keeps its
         * incident open. Resolution follows a delivered message only.
         */
        private recoverMetricCleared(
            results: ReadonlyMap<
                string,
                {
                    readonly entry: AlertRuleWithConditions
                    readonly evaluation: MetricRuleEvaluation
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
                for (const [ruleId, result] of results) {
                    if (result.evaluation.held) continue
                    if (result.evaluation.missing.length > 0) continue
                    const open =
                        yield* repository.listOpenIncidentsByResourcePrefix(
                            metricResourceKey(ruleId)
                        )
                    for (const incident of open) {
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
                                    title: `Alert recovered — ${result.entry.rule.name}`,
                                    body: `The metric condition behind ${incident.resourceKey} no longer holds.`,
                                    resourceKey: incident.resourceKey,
                                    projectId: result.entry.rule.projectId,
                                    occurredAt: at.toISOString(),
                                    link: '/dashboard/operations',
                                },
                            })
                            .pipe(Effect.catch(() => Effect.void))
                        if (outcome?.delivered === true)
                            yield* repository.resolveIncident(incident.id)
                    }
                }
            })
        }

        /**
         * The platform/derived pass over the legacy single-condition rules.
         *
         * `snapshot()` already turns a dead source into `notChecked`/`denied`;
         * this records both lists for the screen. A throw from the pass (a DB
         * read, a delivery) is logged and reported as `platform` not checked —
         * it never undoes the metric pass that already ran.
         */
        private platformPass(
            legacyRules: readonly AlertRuleRow[],
            at: Date
        ): Effect.Effect<
            readonly AlertRuleMatch[],
            never,
            AlertEvaluationRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const metrics = yield* PlatformMetricsService
                const repository = yield* AlertRuleRepository
                const summary = yield* metrics.snapshot(at.getTime())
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
                const rules = legacyRules.map(alertRuleDefinitionOfRow)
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
                    })),
                })
                yield* this.deliverSignals(derived, matches, at)
                yield* this.recoverCleared(signals, summary, at)
                return matches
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
                        return [] as readonly AlertRuleMatch[]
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
            AlertEvaluatorRepository | ServiceClients | PlatformSecret
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* AlertEvaluatorRepository
                const fired = run.matches.filter((match) => match.fired)
                const lastMatches = fired
                    .slice(0, this.options.maxMatches ?? MAX_LAST_MATCHES)
                    .map(toAlertRuleMatchView)
                const result: AlertEvaluatorRunResult = {
                    owner,
                    startedAt,
                    finishedAt: this.now(),
                    error,
                    evaluatedRules: run.evaluatedRules,
                    activeMatches: fired.length,
                    lastMatches,
                }
                yield* repository.finishEvaluatorRun(result)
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
