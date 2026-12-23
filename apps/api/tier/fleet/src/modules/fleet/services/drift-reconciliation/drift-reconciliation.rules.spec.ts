import { describe, expect, it } from 'vitest'

import {
    DEFAULT_DRIFT_COOLDOWN_SECONDS,
    DEFAULT_DRIFT_POLICY_MODE,
    DRIFT_DEPLOYMENT_ID_LABEL,
    DRIFT_ENVIRONMENT_LABEL,
    DRIFT_IMAGE_REF_LABEL,
    DRIFT_MANAGED_LABEL,
    DRIFT_MANAGED_REASON_LABEL,
    DRIFT_PROJECT_ID_LABEL,
    DRIFT_SERVICE_ID_LABEL,
    addSeconds,
    assertDriftCooldownSeconds,
    assertDriftPauseSeconds,
    driftScopeKeyOf,
    isPauseActive,
    mapActualStates,
    observationFromLabels,
    policyDecisionOf,
    reportStatusForOutcomes,
} from './drift-reconciliation.rules'
import { DriftReconciliationBoundsError } from './drift-reconciliation.errors'

const SERVICE = '11111111-1111-4111-8111-111111111111'
const DEPLOYMENT = '22222222-2222-4222-8222-222222222222'
const PROJECT = '33333333-3333-4333-8333-333333333333'

describe('drift reconciliation rules', () => {
    it('maps managed deployment-execution labels into an observation and ignores other managed reasons', () => {
        const observation = observationFromLabels({
            labels: {
                [DRIFT_MANAGED_LABEL]: 'true',
                [DRIFT_MANAGED_REASON_LABEL]: 'deployment_execution',
                [DRIFT_DEPLOYMENT_ID_LABEL]: DEPLOYMENT,
                [DRIFT_SERVICE_ID_LABEL]: SERVICE,
                [DRIFT_ENVIRONMENT_LABEL]: 'production',
                [DRIFT_IMAGE_REF_LABEL]: 'ghcr.io/acme/api:v2',
                [DRIFT_PROJECT_ID_LABEL]: PROJECT,
            },
            image: 'sha256:ignored',
            source: 'container',
        })
        expect(observation).toEqual({
            serviceId: SERVICE,
            environment: 'production',
            deploymentId: DEPLOYMENT,
            imageRef: 'ghcr.io/acme/api:v2',
            projectId: PROJECT,
            source: 'container',
        })

        expect(
            observationFromLabels({
                labels: {
                    [DRIFT_MANAGED_LABEL]: 'true',
                    [DRIFT_MANAGED_REASON_LABEL]: 'runtime_app_child',
                    [DRIFT_SERVICE_ID_LABEL]: SERVICE,
                },
                source: 'container',
            })
        ).toBeNull()

        expect(
            observationFromLabels({
                labels: {
                    [DRIFT_MANAGED_LABEL]: 'true',
                    [DRIFT_MANAGED_REASON_LABEL]: 'deployment_execution',
                },
                source: 'swarm_service',
            })
        ).toBeNull()
    })

    it('falls back to the container image when image_ref label is absent', () => {
        const observation = observationFromLabels({
            labels: {
                [DRIFT_MANAGED_LABEL]: 'true',
                [DRIFT_MANAGED_REASON_LABEL]: 'deployment_execution',
                [DRIFT_SERVICE_ID_LABEL]: SERVICE,
                [DRIFT_ENVIRONMENT_LABEL]: 'staging',
            },
            image: 'ghcr.io/acme/api:v1',
            source: 'swarm_service',
        })
        expect(observation?.imageRef).toBe('ghcr.io/acme/api:v1')
        expect(observation?.environment).toBe('staging')
        expect(observation?.deploymentId).toBeUndefined()
    })

    it('joins desired with actual for the environment, preferring the expected deployment during rollout overlap', () => {
        const desired = [
            {
                serviceId: SERVICE,
                expectedDeploymentId: DEPLOYMENT,
                expectedImageRef: 'img:v2',
            },
        ]
        const oldObservation = {
            serviceId: SERVICE,
            environment: 'production',
            deploymentId: 'old-deployment',
            imageRef: 'img:v1',
            projectId: PROJECT,
            source: 'container' as const,
        }
        const expectedObservation = {
            serviceId: SERVICE,
            environment: 'production',
            deploymentId: DEPLOYMENT,
            imageRef: 'img:v2',
            projectId: PROJECT,
            source: 'container' as const,
        }
        const otherEnvironment = {
            ...expectedObservation,
            environment: 'staging',
        }
        const mapped = mapActualStates(
            [oldObservation, otherEnvironment, expectedObservation],
            desired,
            'production'
        )
        expect(mapped.selected.get(SERVICE)?.deploymentId).toBe(DEPLOYMENT)
        expect(mapped.actualStates).toEqual([
            {
                serviceId: SERVICE,
                currentDeploymentId: DEPLOYMENT,
                currentImageRef: 'img:v2',
                lastStatus: 'success',
            },
        ])
    })

    it('omits an actual state when no observation matches the environment', () => {
        const mapped = mapActualStates(
            [
                {
                    serviceId: SERVICE,
                    environment: 'staging',
                    deploymentId: DEPLOYMENT,
                    imageRef: 'img:v1',
                    projectId: null,
                    source: 'container',
                },
            ],
            [
                {
                    serviceId: SERVICE,
                    expectedDeploymentId: DEPLOYMENT,
                    expectedImageRef: 'img:v1',
                },
            ],
            'production'
        )
        expect(mapped.actualStates).toEqual([])
        expect(mapped.selected.size).toBe(0)
    })

    it('evaluates policy mode, pause lease and cooldown decision', () => {
        const now = new Date('2026-12-22T10:00:00.000Z')
        const future = new Date('2026-12-22T10:05:00.000Z')
        const past = new Date('2026-12-22T09:55:00.000Z')
        expect(
            policyDecisionOf({
                mode: 'ignore',
                pausedUntil: future,
                cooldownUntil: future,
                now,
            })
        ).toBe('ignored')
        expect(
            policyDecisionOf({
                mode: 'alert',
                pausedUntil: future,
                cooldownUntil: future,
                now,
            })
        ).toBe('alert')
        expect(
            policyDecisionOf({
                mode: 'reconcile',
                pausedUntil: future,
                cooldownUntil: null,
                now,
            })
        ).toBe('skipped_paused')
        expect(
            policyDecisionOf({
                mode: 'reconcile',
                pausedUntil: past,
                cooldownUntil: future,
                now,
            })
        ).toBe('skipped_cooldown')
        expect(
            policyDecisionOf({
                mode: 'reconcile',
                pausedUntil: past,
                cooldownUntil: past,
                now,
            })
        ).toBe('reconcile')
    })

    it('derives the report status from mode and action outcomes', () => {
        expect(
            reportStatusForOutcomes({
                driftDetected: false,
                mode: 'reconcile',
                triggeredCount: 0,
                refusedCount: 0,
            })
        ).toBe('clean')
        expect(
            reportStatusForOutcomes({
                driftDetected: true,
                mode: 'ignore',
                triggeredCount: 0,
                refusedCount: 0,
            })
        ).toBe('ignored')
        expect(
            reportStatusForOutcomes({
                driftDetected: true,
                mode: 'alert',
                triggeredCount: 0,
                refusedCount: 0,
            })
        ).toBe('drifted')
        expect(
            reportStatusForOutcomes({
                driftDetected: true,
                mode: 'reconcile',
                triggeredCount: 1,
                refusedCount: 0,
            })
        ).toBe('reconciled')
        expect(
            reportStatusForOutcomes({
                driftDetected: true,
                mode: 'reconcile',
                triggeredCount: 1,
                refusedCount: 1,
            })
        ).toBe('partial')
        expect(
            reportStatusForOutcomes({
                driftDetected: true,
                mode: 'reconcile',
                triggeredCount: 0,
                refusedCount: 1,
            })
        ).toBe('refused')
        expect(
            reportStatusForOutcomes({
                driftDetected: true,
                mode: 'reconcile',
                triggeredCount: 0,
                refusedCount: 0,
            })
        ).toBe('drifted')
    })

    it('uses a stable org|environment scope key and documented defaults', () => {
        expect(driftScopeKeyOf('org-a', 'production')).toBe('org-a|production')
        expect(DEFAULT_DRIFT_POLICY_MODE).toBe('alert')
        expect(DEFAULT_DRIFT_COOLDOWN_SECONDS).toBe(300)
    })

    it('validates policy cooldown and pause bounds with typed errors', () => {
        expect(assertDriftCooldownSeconds(0)).toBe(0)
        expect(assertDriftCooldownSeconds(86_400)).toBe(86_400)
        expect(assertDriftPauseSeconds(1)).toBe(1)
        expect(assertDriftPauseSeconds(604_800)).toBe(604_800)

        for (const value of [
            -1,
            86_401,
            Number.NaN,
            Number.POSITIVE_INFINITY,
            Number.NEGATIVE_INFINITY,
            1.5,
            '60',
        ]) {
            let caught: unknown = null
            try {
                assertDriftCooldownSeconds(value)
            } catch (error) {
                caught = error
            }
            expect(caught).toBeInstanceOf(DriftReconciliationBoundsError)
            expect(caught).toMatchObject({
                code: 'drift_policy_cooldown_out_of_bounds',
                field: 'cooldownSeconds',
                reason: expect.any(String),
            })
        }

        for (const value of [
            0,
            -1,
            604_801,
            Number.NaN,
            Number.POSITIVE_INFINITY,
            Number.NEGATIVE_INFINITY,
            1.5,
            '60',
        ]) {
            let caught: unknown = null
            try {
                assertDriftPauseSeconds(value)
            } catch (error) {
                caught = error
            }
            expect(caught).toBeInstanceOf(DriftReconciliationBoundsError)
            expect(caught).toMatchObject({
                code: 'drift_policy_pause_out_of_bounds',
                field: 'durationSeconds',
                reason: expect.any(String),
            })
        }
    })

    it('hardens time arithmetic and policy decisions against invalid dates and overflow', () => {
        const base = new Date('2026-12-22T10:00:00.000Z')
        expect(addSeconds(base, 60).toISOString()).toBe(
            '2026-12-22T10:01:00.000Z'
        )
        expect(addSeconds(base, 0).toISOString()).toBe(base.toISOString())
        expect(addSeconds(base, -60).toISOString()).toBe(
            '2026-12-22T09:59:00.000Z'
        )

        const invalidDate = new Date(Number.NaN)
        const maxDate = new Date(8_640_000_000_000_000)
        const overflows: [Date, number, string][] = [
            [invalidDate, 60, 'drift_time_invalid_date'],
            [maxDate, 1, 'drift_time_overflow'],
            [base, Number.NaN, 'drift_time_invalid_seconds'],
            [base, Number.POSITIVE_INFINITY, 'drift_time_invalid_seconds'],
            [base, Number.MAX_SAFE_INTEGER, 'drift_time_overflow'],
        ]
        for (const [date, seconds, code] of overflows) {
            let caught: unknown = null
            try {
                addSeconds(date, seconds)
            } catch (error) {
                caught = error
            }
            expect(caught).toBeInstanceOf(DriftReconciliationBoundsError)
            expect(caught).toMatchObject({
                code,
                reason: expect.any(String),
            })
        }

        const now = new Date('2026-12-22T10:00:00.000Z')
        const future = new Date('2026-12-22T10:05:00.000Z')
        expect(isPauseActive(invalidDate, now)).toBe(false)
        expect(isPauseActive(future, invalidDate)).toBe(false)
        expect(isPauseActive('not-a-date' as unknown as Date, now)).toBe(false)
        expect(isPauseActive(future, now)).toBe(true)

        expect(
            policyDecisionOf({
                mode: 'reconcile',
                pausedUntil: null,
                cooldownUntil: null,
                now: invalidDate,
            })
        ).toBe('skipped_paused')
        expect(
            policyDecisionOf({
                mode: 'reconcile',
                pausedUntil: invalidDate,
                cooldownUntil: null,
                now,
            })
        ).toBe('skipped_paused')
        expect(
            policyDecisionOf({
                mode: 'reconcile',
                pausedUntil: null,
                cooldownUntil: invalidDate,
                now,
            })
        ).toBe('skipped_cooldown')
        expect(
            policyDecisionOf({
                mode: 'reconcile',
                pausedUntil: 'corrupt' as unknown as Date,
                cooldownUntil: null,
                now,
            })
        ).toBe('skipped_paused')
        expect(
            policyDecisionOf({
                mode: 'ignore',
                pausedUntil: invalidDate,
                cooldownUntil: invalidDate,
                now: invalidDate,
            })
        ).toBe('ignored')
        expect(
            policyDecisionOf({
                mode: 'alert',
                pausedUntil: invalidDate,
                cooldownUntil: invalidDate,
                now: invalidDate,
            })
        ).toBe('alert')
    })
})
