import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { PlatformOperationalSummary } from '@deployer/bff-contracts'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    AlertRuleRepository,
    NotificationDispatcher,
} from '@deployer/shared/core/modules/notifications/index'
import type { AlertRuleRow } from '@deployer/shared/core/modules/notifications/index'

import { PlatformMetricsClientsPort } from '../../platform-metrics/domain/platform-metrics.clients.port'
import { PlatformMetricsRepository } from '../../platform-metrics/repositories/platform-metrics.repository'
import { PlatformMetricsService } from '../../platform-metrics/services/platform-metrics/platform-metrics.service'
import { AlertEvaluatorRepository } from '../repositories/alert-evaluator.repository'

import {
    ALERT_EVALUATOR_CREDENTIAL_ENV,
    alertEvaluatorCredentialStatusOf,
} from './alert-credential-status'
import { AlertEvaluationService } from './alert-evaluation.service'

const NOW = new Date('2026-12-15T12:00:00.000Z')
const RULE_ID = '11111111-1111-4111-8111-111111111111'

function summary(
    overrides: Partial<PlatformOperationalSummary> = {}
): PlatformOperationalSummary {
    return {
        alerts: [],
        notChecked: [],
        denied: [],
        fleet: { registry: null, engine: null },
        slo: null,
        generatedAt: NOW.toISOString(),
        ...overrides,
    } as PlatformOperationalSummary
}

function legacyPlatformRule(
    overrides: Partial<AlertRuleRow> = {}
): AlertRuleRow {
    return {
        id: RULE_ID,
        name: 'Legacy node down',
        description: null,
        scope: 'platform',
        projectId: null,
        serviceId: null,
        environmentId: null,
        conditionKind: 'metric',
        eventType: null,
        metric: 'platform.alert.node-down',
        comparator: null,
        threshold: null,
        durationSeconds: 0,
        severity: 'warning',
        routing: { channelIds: [], allChannels: true },
        labels: {},
        cooldownSeconds: 300,
        enabled: true,
        createdBy: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

describe('G09 evaluator background credential status', () => {
    it('reports missing credential as notChecked with manual path, never healthy', async () => {
        const service = new AlertEvaluationService.live({
            now: () => NOW,
            intervalMs: 60_000,
            owner: 'spec',
            env: {},
        })
        const status = await Effect.runPromise(
            service.status().pipe(
                Effect.provideService(AlertEvaluatorRepository, {
                    readEvaluatorState: () => Effect.succeed(null),
                } as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )
        expect(status.credential).toMatchObject({
            status: 'notChecked',
            envVar: ALERT_EVALUATOR_CREDENTIAL_ENV,
            checked: false,
            manualPath: 'scripts/provision-observability-key.ts',
        })
        expect(status.credential?.reason).toContain(
            ALERT_EVALUATOR_CREDENTIAL_ENV
        )
        expect(status.platformNotChecked).toContain(
            ALERT_EVALUATOR_CREDENTIAL_ENV
        )
        expect(
            status.notChecked.some(
                (entry) => entry.source === ALERT_EVALUATOR_CREDENTIAL_ENV
            )
        ).toBe(true)
    })

    it('reports present credential as configured without a missing entry', async () => {
        const credential = alertEvaluatorCredentialStatusOf({
            env: { OBSERVABILITY_BACKGROUND_API_KEY: 'dk_live_key' },
            now: NOW,
        })
        expect(credential).toMatchObject({
            status: 'configured',
            checked: true,
            reason: null,
            manualPath: 'scripts/provision-observability-key.ts',
        })
        const service = new AlertEvaluationService.live({
            now: () => NOW,
            intervalMs: 60_000,
            owner: 'spec',
            env: { OBSERVABILITY_BACKGROUND_API_KEY: 'dk_live_key' },
        })
        const status = await Effect.runPromise(
            service.status().pipe(
                Effect.provideService(AlertEvaluatorRepository, {
                    readEvaluatorState: () => Effect.succeed(null),
                } as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )
        expect(status.credential?.status).toBe('configured')
        expect(status.platformNotChecked).not.toContain(
            ALERT_EVALUATOR_CREDENTIAL_ENV
        )
        expect(
            status.notChecked.some(
                (entry) => entry.source === ALERT_EVALUATOR_CREDENTIAL_ENV
            )
        ).toBe(false)
    })

    it('persists credential status on the evaluator tick', async () => {
        const recordCredentialStatus = vi.fn(() => Effect.void)
        const finishEvaluatorRun = vi.fn(() => Effect.void)
        const service = new AlertEvaluationService.live({
            now: () => NOW,
            intervalMs: 60_000,
            owner: 'spec',
            env: {},
        })
        await Effect.runPromise(
            service.evaluateOnce(NOW).pipe(
                Effect.provideService(AlertEvaluatorRepository, {
                    claimEvaluatorLease: () => Effect.succeed(true),
                    listRulesWithConditions: () => Effect.succeed([]),
                    recordCredentialStatus,
                    finishEvaluatorRun,
                } as never),
                Effect.provideService(AlertRuleRepository, {} as never),
                Effect.provideService(NotificationDispatcher, {} as never),
                Effect.provideService(PlatformMetricsService, {
                    snapshot: () => Effect.succeed(summary()),
                } as never),
                Effect.provideService(PlatformMetricsClientsPort, {} as never),
                Effect.provideService(PlatformMetricsRepository, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )
        expect(recordCredentialStatus).toHaveBeenCalledWith(
            expect.objectContaining({
                envVar: ALERT_EVALUATOR_CREDENTIAL_ENV,
                status: 'notChecked',
                checked: false,
                manualPath: 'scripts/provision-observability-key.ts',
            })
        )
        expect(finishEvaluatorRun).toHaveBeenCalled()
    })
})

describe('G09 legacy platform.alert.* rule normalization', () => {
    it('evaluates a legacy metric-kind platform.alert.node-down rule on the platform pass', async () => {
        const dispatchAlert = vi.fn(
            (_input: {
                readonly ruleId?: string
                readonly message?: { readonly eventType?: string }
            }) => Effect.void
        )
        const service = new AlertEvaluationService.live({
            now: () => NOW,
            intervalMs: 60_000,
            owner: 'spec',
            env: { OBSERVABILITY_BACKGROUND_API_KEY: 'spec-key' },
            staleAfterMs: 300_000,
        })
        const status = await Effect.runPromise(
            service.evaluateOnce(NOW).pipe(
                Effect.provideService(AlertEvaluatorRepository, {
                    claimEvaluatorLease: () => Effect.succeed(true),
                    listRulesWithConditions: () =>
                        Effect.succeed([
                            {
                                rule: legacyPlatformRule(),
                                conditions: [],
                                escalationPolicyId: null,
                            },
                        ]),
                    finishEvaluatorRun: () => Effect.void,
                    recordMatchHistory: () => Effect.void,
                    listConditionStates: () => Effect.succeed([]),
                    recordCredentialStatus: () => Effect.void,
                } as never),
                Effect.provideService(AlertRuleRepository, {
                    listAlertRuleStates: () => Effect.succeed([]),
                    reconcileAlertRuleStates: () => Effect.void,
                    listOpenIncidentsByResourcePrefix: () => Effect.succeed([]),
                    resolveIncident: () => Effect.void,
                } as never),
                Effect.provideService(NotificationDispatcher, {
                    dispatchAlert,
                    deliverToChannel: () => Effect.void,
                } as never),
                Effect.provideService(PlatformMetricsService, {
                    snapshot: () =>
                        Effect.succeed(
                            summary({
                                alerts: [
                                    {
                                        code: 'node-down',
                                        severity: 'blocking',
                                        subject: 'node-1',
                                        message: 'node-1 is down',
                                        since: NOW.toISOString(),
                                    },
                                ],
                            })
                        ),
                } as never),
                Effect.provideService(PlatformMetricsClientsPort, {} as never),
                Effect.provideService(PlatformMetricsRepository, {} as never),
                Effect.provideService(DatabasePort, {} as never)
            )
        )
        expect(status).toHaveLength(1)
        expect(dispatchAlert).toHaveBeenCalledWith(
            expect.objectContaining({ ruleId: RULE_ID })
        )
        expect(dispatchAlert.mock.calls[0]?.[0]?.message?.eventType).toBe(
            'node.down'
        )
        expect(StorageFailure).toBeDefined()
    })
})
