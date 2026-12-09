import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type {
    PlatformAlert,
    PlatformOperationalSummary,
} from '@deployer/bff-contracts'
import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    AlertRuleRepository,
    alertRuleDefinitionOfRow,
    alertRuleStateOfRow,
    evaluateAlertRules,
    selectAlertRule,
} from '@deployer/shared/core/modules/notifications/index'
import { NotificationDispatcher } from '@deployer/shared/core/modules/notifications/index'
import type {
    AlertRuleMatch,
    AlertSignal,
} from '@deployer/shared/core/modules/notifications/index'

import { PlatformMetricsService } from '../../platform-metrics/services/platform-metrics.service'
import {
    PLATFORM_ALERT_RESOURCE_PREFIX,
    platformAlertCodeOfResourceKey,
    platformAlertEventId,
    platformAlertEventType,
    platformAlertMessage,
    platformAlertRecoveryType,
    platformAlertSignal,
    platformAlertSource,
} from '../alerts.model'

import type { PlatformMetricsClientsPort } from '../../platform-metrics/platform-metrics.ports'
import type { PlatformMetricsRepository } from '../../platform-metrics/repositories/platform-metrics.repository'

/**
 * Evaluate the stored alert rules against the platform's own metrics/health/
 * engine snapshot, then deliver what fired through the ordinary dispatcher.
 *
 * ── WHY THIS IS IN THE BFF ──────────────────────────────────────────────────
 * Platform alerts are DERIVED on read from several services (`fleet`, `runtime`,
 * `identity`, the global tables). There is no outbox row to consume, so the
 * screen-shaped read is the producer: the alerts overview composes the snapshot
 * and hands the derived signals to the same dispatcher, ledger, incident and
 * cooldown path every other notification uses.
 *
 * ── DEDUPE WITHOUT A CRON ───────────────────────────────────────────────────
 * A read can happen twice a second. The event id is bucketed
 * (`PLATFORM_ALERT_EVENT_BUCKET_MS`), so the delivery memo sees the same event
 * inside a bucket, and the incident cooldown suppresses the next buckets until
 * the rule (or channel) cooldown expires. No background worker is required for
 * the platform to page; a read is enough.
 */
export type AlertEvaluationServiceShape = {
    readonly evaluate: () => Effect.Effect<
        readonly AlertRuleMatch[],
        StorageFailure,
        | PlatformMetricsService
        | AlertRuleRepository
        | NotificationDispatcher
        | PlatformMetricsClientsPort
        | PlatformMetricsRepository
        | DatabasePort
    >
}

/** One derived alert and the rule-engine view of it. */
type DerivedAlert = {
    readonly alert: PlatformAlert
    readonly signal: AlertSignal
}

export class AlertEvaluationService extends Context.Service<
    AlertEvaluationService,
    AlertEvaluationServiceShape
>()('bff/AlertEvaluationService') {
    static readonly live = class AlertEvaluationServiceImpl implements AlertEvaluationServiceShape {
        evaluate(): ReturnType<AlertEvaluationServiceShape['evaluate']> {
            return Effect.gen({ self: this }, function* () {
                const metrics = yield* PlatformMetricsService
                const repository = yield* AlertRuleRepository
                const now = new Date()
                const summary = yield* metrics.snapshot(now.getTime())
                const derived: readonly DerivedAlert[] = summary.alerts.map(
                    (alert) => ({
                        alert,
                        signal: platformAlertSignal(alert, now),
                    })
                )
                const signals = derived.map((entry) => entry.signal)

                const [ruleRows, stateRows] = yield* Effect.all(
                    [
                        repository.listAlertRules(),
                        repository.listAlertRuleStates(),
                    ],
                    { concurrency: 2 }
                )
                const rules = ruleRows.map(alertRuleDefinitionOfRow)
                const matches = evaluateAlertRules({
                    rules,
                    signals,
                    states: stateRows.map(alertRuleStateOfRow),
                    at: now,
                })

                // Persist what was seen before delivering: a delivery failure must
                // not restart the duration clock on the next read.
                yield* repository.reconcileAlertRuleStates({
                    at: now,
                    ruleIds: rules.map((rule) => rule.id),
                    active: matches.map((match) => ({
                        ruleId: match.rule.id,
                        subjectKey: match.signal.subjectKey,
                        conditionSince: match.conditionSince,
                        lastValue: match.signal.value,
                    })),
                })

                yield* this.deliverSignals(derived, matches, now)
                yield* this.recoverCleared(signals, summary, now)
                return matches
            })
        }

        /**
         * Deliver one message per signal.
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
            now: Date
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
                        eventId: platformAlertEventId(entry.alert, now),
                        now,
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
         * Close the incidents whose alert is gone.
         *
         * The recovery goes through `deliverToChannel` (the incident's own channel)
         * and only resolves the incident when the recovery was actually accepted:
         * a failed or silenced recovery leaves the incident open for the next read.
         */
        private recoverCleared(
            signals: readonly AlertSignal[],
            summary: PlatformOperationalSummary,
            now: Date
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
                                occurredAt: now.toISOString(),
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
