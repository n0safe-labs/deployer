import { describe, expect, it } from 'vitest'

import {
    sloRollbackPolicyCreateBodySchema,
    sloRollbackPolicyUpdateBodySchema,
} from '@deployer/runtime-contracts/modules/observability/slo-rollback'

import {
    evaluateSloRollbackWindows,
    isGoodSample,
    isSloRollbackCoolingDown,
    resolveSloRollbackWorkerConfig,
    sloRollbackBurnRate,
    validateSloRollbackPolicyConfig,
} from './slo-rollback.rules'

const objective = {
    metric: 'http.request.good',
    comparator: 'gte' as const,
    threshold: 1,
    target: 0.999,
}

const windows = [
    { windowSeconds: 3_600, burnRateThreshold: 14.4 },
    { windowSeconds: 21_600, burnRateThreshold: 6 },
]

describe('SLO rollback policy validation and contract shape', () => {
    it('applies defaults, constrains maxRollbacksPerDeployment to 1 and rejects duplicate windows', () => {
        const parsed = sloRollbackPolicyCreateBodySchema.parse({
            organizationId: 'org-a',
            serviceId: '11111111-1111-4111-8111-111111111111',
            environment: 'production',
            objective,
            windows,
        })
        expect(parsed.enabled).toBe(true)
        expect(parsed.cooldownSeconds).toBe(1_800)
        expect(parsed.minRequests).toBe(50)
        expect(parsed.maxRollbacksPerDeployment).toBe(1)

        expect(
            sloRollbackPolicyCreateBodySchema.safeParse({
                organizationId: 'org-a',
                serviceId: '11111111-1111-4111-8111-111111111111',
                environment: 'production',
                objective,
                windows,
                maxRollbacksPerDeployment: 2,
            }).success
        ).toBe(false)
        expect(
            sloRollbackPolicyCreateBodySchema.safeParse({
                organizationId: 'org-a',
                serviceId: '11111111-1111-4111-8111-111111111111',
                environment: 'production',
                objective,
                windows: [
                    { windowSeconds: 3_600, burnRateThreshold: 14.4 },
                    { windowSeconds: 3_600, burnRateThreshold: 6 },
                ],
            }).success
        ).toBe(false)
        expect(
            sloRollbackPolicyCreateBodySchema.safeParse({
                organizationId: 'org-a',
                serviceId: '11111111-1111-4111-8111-111111111111',
                environment: 'production',
                objective: { ...objective, target: 1 },
                windows,
            }).success
        ).toBe(false)
        expect(
            sloRollbackPolicyUpdateBodySchema.safeParse({
                organizationId: 'org-a',
            }).success
        ).toBe(false)
        expect(
            sloRollbackPolicyUpdateBodySchema.safeParse({
                organizationId: 'org-a',
                enabled: false,
            }).success
        ).toBe(true)
    })

    it('semantic validation rejects target/window/cooldown/max rollbacks violations', () => {
        const base = {
            enabled: true,
            objective,
            windows,
            cooldownSeconds: 60,
            minRequests: 10,
            maxRollbacksPerDeployment: 1,
        }
        expect(validateSloRollbackPolicyConfig(base)).toBeNull()
        expect(
            validateSloRollbackPolicyConfig({
                ...base,
                objective: { ...objective, target: 1 },
            })
        ).toContain('target')
        expect(
            validateSloRollbackPolicyConfig({
                ...base,
                maxRollbacksPerDeployment: 2,
            })
        ).toContain('maxRollbacksPerDeployment')
        expect(
            validateSloRollbackPolicyConfig({
                ...base,
                cooldownSeconds: -1,
            })
        ).toContain('cooldownSeconds')
        expect(
            validateSloRollbackPolicyConfig({
                ...base,
                windows: [],
            })
        ).toContain('windows')
    })

    it('resolves worker config from env and defaults', () => {
        expect(resolveSloRollbackWorkerConfig({})).toEqual({
            enabled: true,
            intervalMs: 60_000,
            limit: 100,
        })
        expect(
            resolveSloRollbackWorkerConfig({
                OBSERVABILITY_SLO_ROLLBACK_ENABLED: 'false',
                OBSERVABILITY_SLO_ROLLBACK_INTERVAL_MS: '15000',
                OBSERVABILITY_SLO_ROLLBACK_LIMIT: '5',
            })
        ).toEqual({ enabled: false, intervalMs: 15_000, limit: 5 })
    })
})

describe('burn-rate math and window evaluation', () => {
    it('classifies samples with every comparator', () => {
        expect(isGoodSample(100, 'lte', 100)).toBe(true)
        expect(isGoodSample(101, 'lte', 100)).toBe(false)
        expect(isGoodSample(100, 'gte', 100)).toBe(true)
        expect(isGoodSample(99, 'gte', 100)).toBe(false)
        expect(isGoodSample(99, 'lt', 100)).toBe(true)
        expect(isGoodSample(100, 'lt', 100)).toBe(false)
        expect(isGoodSample(101, 'gt', 100)).toBe(true)
        expect(isGoodSample(100, 'gt', 100)).toBe(false)
    })

    it('computes burn rate from bad ratio / allowed error budget and never fabricates a zero', () => {
        expect(
            sloRollbackBurnRate({ samples: 0, good: 0, target: 0.999 })
        ).toBeNull()
        expect(
            sloRollbackBurnRate({ samples: 1_000, good: 999, target: 0.999 })
        ).toBe(1)
        expect(
            sloRollbackBurnRate({ samples: 1_000, good: 998, target: 0.999 })
        ).toBe(2)
        expect(
            sloRollbackBurnRate({ samples: 100, good: 100, target: 0.999 })
        ).toBe(0)
    })

    it('returns insufficient_data for zero samples and min_requests_not_met below the gate', () => {
        const empty = evaluateSloRollbackWindows({
            objective,
            windows,
            observations: [
                { windowSeconds: 3_600, samples: 0, good: 0 },
                { windowSeconds: 21_600, samples: 0, good: 0 },
            ],
            minRequests: 50,
        })
        expect(empty.decision).toBe('insufficient_data')
        expect(empty.reason).toContain('No real metric samples')
        expect(empty.windows.every((window) => window.burnRate === null)).toBe(
            true
        )

        const low = evaluateSloRollbackWindows({
            objective,
            windows,
            observations: [
                { windowSeconds: 3_600, samples: 10, good: 0 },
                { windowSeconds: 21_600, samples: 20, good: 20 },
            ],
            minRequests: 50,
        })
        expect(low.decision).toBe('min_requests_not_met')
        expect(low.windows.every((window) => window.breached === false)).toBe(
            true
        )
    })

    it('detects a breach only in an eligible window and reports healthy no_breach honestly', () => {
        const breach = evaluateSloRollbackWindows({
            objective,
            windows,
            observations: [
                { windowSeconds: 3_600, samples: 50, good: 49 },
                { windowSeconds: 21_600, samples: 100, good: 100 },
            ],
            minRequests: 50,
        })
        expect(breach.decision).toBe('breach')
        expect(breach.windows[0]).toMatchObject({
            sufficient: true,
            breached: true,
            burnRate: 20,
        })

        const quiet = evaluateSloRollbackWindows({
            objective,
            windows,
            observations: [
                { windowSeconds: 3_600, samples: 1_000, good: 1_000 },
                { windowSeconds: 21_600, samples: 1_000, good: 999 },
            ],
            minRequests: 50,
        })
        expect(quiet.decision).toBe('no_breach')
        expect(quiet.windows.every((window) => window.breached === false)).toBe(
            true
        )
    })

    it('enforces cooldown window from the last rollback attempt timestamp', () => {
        const now = new Date('2026-12-16T12:00:00.000Z')
        expect(
            isSloRollbackCoolingDown({
                lastAttemptAt: null,
                now,
                cooldownSeconds: 1_800,
            })
        ).toBe(false)
        expect(
            isSloRollbackCoolingDown({
                lastAttemptAt: new Date('2026-12-16T11:45:00.000Z'),
                now,
                cooldownSeconds: 1_800,
            })
        ).toBe(true)
        expect(
            isSloRollbackCoolingDown({
                lastAttemptAt: new Date('2026-12-16T11:30:00.000Z'),
                now,
                cooldownSeconds: 1_800,
            })
        ).toBe(false)
        expect(
            isSloRollbackCoolingDown({
                lastAttemptAt: new Date('2026-12-16T11:59:00.000Z'),
                now,
                cooldownSeconds: 0,
            })
        ).toBe(false)
    })
})
