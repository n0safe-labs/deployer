import { describe, expect, it } from 'vitest'

import {
    FAILOVER_DNS_SWITCH_DEPENDENCY,
    FAILOVER_DNS_SWITCH_MANUAL_PATH,
    FAILOVER_DNS_SWITCH_UNAVAILABLE_CODE,
    FAILOVER_RUNBOOK,
    evaluatePreflight,
    refusalFromError,
    switchHealthRefusal,
    type FailoverFacts,
    type FailoverRefusal,
    type FailoverSwitchAvailability,
} from './failover-execution.rules'

const CHECKED_AT = '2026-12-23T00:00:00.000Z'

function availableFact<T>(
    value: T,
    source = 'rules-spec-source'
): { readonly available: true; readonly source: string; readonly value: T } {
    return { available: true, source, value }
}

function unavailableFact(
    dependency: string,
    reason = `${dependency} source is unavailable`
): {
    readonly available: false
    readonly source: string
    readonly dependency: string
    readonly reason: string
} {
    return {
        available: false,
        source: 'rules-spec-source',
        dependency,
        reason,
    }
}

function goodFacts(over: Partial<FailoverFacts> = {}): FailoverFacts {
    return {
        targetRegion: availableFact({
            region: 'us-1',
            available: true,
            ready: true,
            detail: 'Target region us-1 is ready.',
        }),
        sourcePrimary: availableFact({
            region: 'eu-1',
            alive: true,
            leaseHeld: false,
            detail: 'Source primary eu-1 is alive.',
        }),
        quorum: availableFact({
            healthy: true,
            managerCount: 3,
            detail: 'Swarm quorum is healthy.',
        }),
        replication: availableFact({
            lagSeconds: 12,
            dependentResourcesReady: true,
            detail: 'Replication lag 12s is within limits.',
        }),
        ...over,
    }
}

const goodSwitch: FailoverSwitchAvailability = {
    available: true,
    dependency: 'global-dns-switch',
    detail: 'Global DNS switch is available.',
}

function preflightInput(
    over: Partial<{
        mode: 'live' | 'drill'
        facts: FailoverFacts
        switchAvailability: FailoverSwitchAvailability | null
        fromRegion: string
        toRegion: string
        maxReplicationLagSeconds: number
        checkedAt: string
    }> = {}
) {
    return {
        mode: 'live' as const,
        facts: goodFacts(),
        switchAvailability: goodSwitch,
        fromRegion: 'eu-1',
        toRegion: 'us-1',
        maxReplicationLagSeconds: 300,
        checkedAt: CHECKED_AT,
        ...over,
    }
}

function expectTypedRefusal(refusal: FailoverRefusal | null): void {
    expect(refusal).not.toBeNull()
    if (refusal === null) return
    expect(typeof refusal.code).toBe('string')
    expect(refusal.code.length).toBeGreaterThan(0)
    expect(typeof refusal.dependency).toBe('string')
    expect(refusal.dependency.length).toBeGreaterThan(0)
    expect(typeof refusal.reason).toBe('string')
    expect(refusal.reason.length).toBeGreaterThan(0)
    expect(typeof refusal.manualPath).toBe('string')
    expect(refusal.manualPath.length).toBeGreaterThan(0)
}

describe('evaluatePreflight live dependency refusals', () => {
    it('passes live preflight when switch and all facts are healthy', () => {
        const result = evaluatePreflight(preflightInput())
        expect(result.status).toBe('passed')
        expect(result.refusal).toBeNull()
        expect(result.checkedAt).toBe(CHECKED_AT)
        expect(result.steps.map((step) => step.key)).toEqual([
            'dns-switch',
            'target-region',
            'source-primary',
            'quorum-health',
            'replication-lag',
        ])
        expect(result.steps.every((step) => step.status === 'passed')).toBe(
            true
        )
        expect(result.steps.every((step) => step.refusal === null)).toBe(true)
    })

    it('refuses an unavailable dns switch with typed refusal and manual path', () => {
        const unavailable: FailoverSwitchAvailability = {
            available: false,
            code: 'switch_missing',
            dependency: 'global-dns-switch',
            reason: 'No switch configured.',
            manualPath: FAILOVER_DNS_SWITCH_MANUAL_PATH,
        }
        for (const switchAvailability of [null, unavailable] as const) {
            const result = evaluatePreflight(
                preflightInput({ switchAvailability })
            )
            expect(result.status).toBe('refused')
            expect(result.refusal).toMatchObject({
                code:
                    switchAvailability === null
                        ? FAILOVER_DNS_SWITCH_UNAVAILABLE_CODE
                        : 'switch_missing',
                dependency: FAILOVER_DNS_SWITCH_DEPENDENCY,
                manualPath: FAILOVER_DNS_SWITCH_MANUAL_PATH,
            })
            expectTypedRefusal(result.refusal)
            const dnsStep = result.steps.find(
                (step) => step.key === 'dns-switch'
            )
            expect(dnsStep).toMatchObject({
                status: 'blocked',
                refusal: result.refusal,
            })
        }
    })

    it('refuses each unavailable fact dependency with its typed code and dependency', () => {
        const cases: {
            readonly key: string
            readonly over: Partial<FailoverFacts>
            readonly code: string
            readonly dependency: string
        }[] = [
            {
                key: 'target-region',
                over: {
                    targetRegion: unavailableFact(
                        'node-inventory',
                        'Node inventory is unavailable.'
                    ),
                },
                code: 'target_region_facts_unavailable',
                dependency: 'node-inventory',
            },
            {
                key: 'source-primary',
                over: {
                    sourcePrimary: unavailableFact(
                        'primary-lease',
                        'Primary lease source is unavailable.'
                    ),
                },
                code: 'source_primary_facts_unavailable',
                dependency: 'primary-lease',
            },
            {
                key: 'quorum-health',
                over: {
                    quorum: unavailableFact(
                        'swarm-quorum',
                        'Swarm quorum snapshot is unavailable.'
                    ),
                },
                code: 'quorum_facts_unavailable',
                dependency: 'swarm-quorum',
            },
            {
                key: 'replication-lag',
                over: {
                    replication: unavailableFact(
                        'replication-lag',
                        'Replication lag source is unavailable.'
                    ),
                },
                code: 'replication_facts_unavailable',
                dependency: 'replication-lag',
            },
        ]
        for (const testCase of cases) {
            const result = evaluatePreflight(
                preflightInput({ facts: goodFacts(testCase.over) })
            )
            expect(result.status).toBe('refused')
            expect(result.refusal).toMatchObject({
                code: testCase.code,
                dependency: testCase.dependency,
                manualPath: FAILOVER_RUNBOOK,
            })
            expectTypedRefusal(result.refusal)
            const step = result.steps.find(
                (candidate) => candidate.key === testCase.key
            )
            expect(step).toMatchObject({
                status: 'blocked',
                dependency: testCase.dependency,
                refusal: result.refusal,
            })
        }
    })

    it('returns the first blocked or failed step as the overall refusal', () => {
        const result = evaluatePreflight(
            preflightInput({
                facts: goodFacts({
                    targetRegion: availableFact({
                        region: 'us-1',
                        available: true,
                        ready: false,
                        detail: 'Target nodes are drained.',
                    }),
                    sourcePrimary: unavailableFact(
                        'primary-lease',
                        'Primary lease unavailable.'
                    ),
                    quorum: unavailableFact(
                        'swarm-quorum',
                        'Quorum unavailable.'
                    ),
                }),
            })
        )
        expect(result.status).toBe('refused')
        expect(result.refusal).toMatchObject({
            code: 'target_region_not_ready',
            dependency: 'region:us-1',
            reason: 'Target nodes are drained.',
        })
        expect(
            result.steps
                .filter((step) => step.status === 'blocked')
                .map((step) => step.key)
        ).toEqual(['source-primary', 'quorum-health'])
    })
})

describe('evaluatePreflight malformed and missing runtime facts', () => {
    it('never throws when the facts object or entries are missing', () => {
        for (const facts of [null, undefined, {}, 'corrupt'] as unknown[]) {
            const result = evaluatePreflight(
                preflightInput({ facts: facts as FailoverFacts })
            )
            expect(result.status).toBe('refused')
            expect(result.refusal).toMatchObject({
                code: 'target_region_facts_unavailable',
                dependency: 'target-region-facts',
                manualPath: FAILOVER_RUNBOOK,
            })
            expectTypedRefusal(result.refusal)
            expect(
                result.steps
                    .filter((step) => step.status === 'blocked')
                    .map((step) => step.key)
            ).toEqual([
                'target-region',
                'source-primary',
                'quorum-health',
                'replication-lag',
            ])
        }
    })

    it('never throws on malformed availability/value shapes and blocks each step', () => {
        const malformedCases: {
            readonly key: string
            readonly over: Record<string, unknown>
            readonly code: string
            readonly dependency: string
        }[] = [
            {
                key: 'target-region',
                over: { targetRegion: { available: 'yes' } },
                code: 'target_region_facts_unavailable',
                dependency: 'target-region-facts',
            },
            {
                key: 'target-region',
                over: {
                    targetRegion: { available: true, source: 'x', value: null },
                },
                code: 'target_region_facts_unavailable',
                dependency: 'target-region-facts',
            },
            {
                key: 'target-region',
                over: {
                    targetRegion: {
                        available: true,
                        source: 'x',
                        value: { available: 'true', ready: true },
                    },
                },
                code: 'target_region_facts_unavailable',
                dependency: 'target-region-facts',
            },
            {
                key: 'source-primary',
                over: {
                    sourcePrimary: {
                        available: true,
                        source: 'x',
                        value: { alive: 'yes', leaseHeld: null },
                    },
                },
                code: 'source_primary_facts_unavailable',
                dependency: 'source-primary-facts',
            },
            {
                key: 'source-primary',
                over: {
                    sourcePrimary: {
                        available: true,
                        source: 'x',
                        value: { alive: true, leaseHeld: 'no' },
                    },
                },
                code: 'source_primary_facts_unavailable',
                dependency: 'source-primary-facts',
            },
            {
                key: 'quorum-health',
                over: {
                    quorum: {
                        available: true,
                        source: 'x',
                        value: { healthy: 'yes', managerCount: 3 },
                    },
                },
                code: 'quorum_facts_unavailable',
                dependency: 'quorum-facts',
            },
            {
                key: 'quorum-health',
                over: {
                    quorum: {
                        available: true,
                        source: 'x',
                        value: { healthy: true, managerCount: Number.NaN },
                    },
                },
                code: 'quorum_facts_unavailable',
                dependency: 'quorum-facts',
            },
            {
                key: 'replication-lag',
                over: {
                    replication: {
                        available: true,
                        source: 'x',
                        value: {
                            lagSeconds: Number.NaN,
                            dependentResourcesReady: true,
                        },
                    },
                },
                code: 'replication_facts_unavailable',
                dependency: 'replication-facts',
            },
            {
                key: 'replication-lag',
                over: {
                    replication: {
                        available: true,
                        source: 'x',
                        value: {
                            lagSeconds: -1,
                            dependentResourcesReady: true,
                        },
                    },
                },
                code: 'replication_facts_unavailable',
                dependency: 'replication-facts',
            },
            {
                key: 'replication-lag',
                over: {
                    replication: {
                        available: true,
                        source: 'x',
                        value: {
                            lagSeconds: 1,
                            dependentResourcesReady: 'yes',
                        },
                    },
                },
                code: 'replication_facts_unavailable',
                dependency: 'replication-facts',
            },
        ]
        for (const testCase of malformedCases) {
            const result = evaluatePreflight(
                preflightInput({
                    facts: {
                        ...goodFacts(),
                        ...testCase.over,
                    } as unknown as FailoverFacts,
                })
            )
            expect(result.status).toBe('refused')
            const step = result.steps.find(
                (candidate) => candidate.key === testCase.key
            )
            expect(step).toMatchObject({
                status: 'blocked',
                dependency: testCase.dependency,
                refusal: expect.objectContaining({
                    code: testCase.code,
                    dependency: testCase.dependency,
                    manualPath: FAILOVER_RUNBOOK,
                }),
            })
            expectTypedRefusal(step?.refusal ?? null)
            expectTypedRefusal(result.refusal)
        }
    })

    it('fills missing unavailable-fact dependency/reason and blocks malformed switch availability', () => {
        const result = evaluatePreflight(
            preflightInput({
                switchAvailability: {
                    available: 'yes',
                } as unknown as FailoverSwitchAvailability,
                facts: {
                    ...goodFacts(),
                    replication: {
                        available: false,
                        source: 'x',
                    } as unknown as FailoverFacts['replication'],
                },
            })
        )
        expect(result.status).toBe('refused')
        expect(result.refusal).toMatchObject({
            code: FAILOVER_DNS_SWITCH_UNAVAILABLE_CODE,
            dependency: FAILOVER_DNS_SWITCH_DEPENDENCY,
            manualPath: FAILOVER_DNS_SWITCH_MANUAL_PATH,
        })
        expectTypedRefusal(result.refusal)
        const replicationStep = result.steps.find(
            (step) => step.key === 'replication-lag'
        )
        expect(replicationStep).toMatchObject({
            status: 'blocked',
            refusal: expect.objectContaining({
                code: 'replication_facts_unavailable',
                dependency: 'replication-facts',
                manualPath: FAILOVER_RUNBOOK,
            }),
        })
        expectTypedRefusal(replicationStep?.refusal ?? null)
    })
})

describe('evaluatePreflight drill mode', () => {
    it('simulates dns-switch without consulting switch availability even when it is missing or unavailable', () => {
        const switchVariants = [
            null,
            {
                available: false,
                code: 'dns_switch_unavailable',
                dependency: 'global-dns-switch',
                reason: 'No switch.',
                manualPath: FAILOVER_DNS_SWITCH_MANUAL_PATH,
            },
            { available: true, dependency: 'global-dns-switch' },
            'corrupt',
        ] as unknown as (FailoverSwitchAvailability | null)[]
        for (const switchAvailability of switchVariants) {
            const result = evaluatePreflight(
                preflightInput({ mode: 'drill', switchAvailability })
            )
            expect(result.status).toBe('passed')
            expect(result.refusal).toBeNull()
            const dnsStep = result.steps.find(
                (step) => step.key === 'dns-switch'
            )
            expect(dnsStep).toMatchObject({
                status: 'simulated',
                dependency: null,
                refusal: null,
            })
        }
    })

    it('still blocks drill preflight on unavailable or malformed facts without blaming dns-switch', () => {
        const result = evaluatePreflight(
            preflightInput({
                mode: 'drill',
                switchAvailability: null,
                facts: goodFacts({
                    targetRegion: unavailableFact(
                        'node-inventory',
                        'Node inventory unavailable.'
                    ),
                }),
            })
        )
        expect(result.status).toBe('refused')
        expect(result.refusal).toMatchObject({
            code: 'target_region_facts_unavailable',
            dependency: 'node-inventory',
            manualPath: FAILOVER_RUNBOOK,
        })
        const dnsStep = result.steps.find((step) => step.key === 'dns-switch')
        expect(dnsStep?.status).toBe('simulated')
    })
})

describe('switchHealthRefusal hardening', () => {
    it('returns null for healthy facts and allows a dead source primary', () => {
        expect(switchHealthRefusal(goodFacts(), 'eu-1', 'us-1', 300)).toBeNull()
        expect(
            switchHealthRefusal(
                goodFacts({
                    sourcePrimary: availableFact({
                        region: 'eu-1',
                        alive: false,
                        leaseHeld: null,
                    }),
                }),
                'eu-1',
                'us-1',
                300
            )
        ).toBeNull()
    })

    it('maps every unavailable dependency and unhealthy fact to typed refusals', () => {
        const cases: {
            readonly name: string
            readonly facts: Partial<FailoverFacts>
            readonly code: string
            readonly dependency: string
        }[] = [
            {
                name: 'target unavailable',
                facts: {
                    targetRegion: unavailableFact(
                        'node-inventory',
                        'Inventory unavailable.'
                    ),
                },
                code: 'target_region_facts_unavailable',
                dependency: 'node-inventory',
            },
            {
                name: 'source unavailable',
                facts: {
                    sourcePrimary: unavailableFact(
                        'primary-lease',
                        'Lease unavailable.'
                    ),
                },
                code: 'source_primary_facts_unavailable',
                dependency: 'primary-lease',
            },
            {
                name: 'quorum unavailable',
                facts: {
                    quorum: unavailableFact(
                        'swarm-quorum',
                        'Quorum unavailable.'
                    ),
                },
                code: 'quorum_facts_unavailable',
                dependency: 'swarm-quorum',
            },
            {
                name: 'quorum unhealthy',
                facts: {
                    quorum: availableFact({
                        healthy: false,
                        managerCount: 1,
                    }),
                },
                code: 'quorum_unhealthy',
                dependency: 'swarm-quorum',
            },
            {
                name: 'replication unavailable',
                facts: {
                    replication: unavailableFact(
                        'replication-lag',
                        'Lag unavailable.'
                    ),
                },
                code: 'replication_facts_unavailable',
                dependency: 'replication-lag',
            },
            {
                name: 'dependent resources not ready',
                facts: {
                    replication: availableFact({
                        lagSeconds: 1,
                        dependentResourcesReady: false,
                    }),
                },
                code: 'dependent_resources_not_ready',
                dependency: 'dependent-resources',
            },
            {
                name: 'lag exceeded',
                facts: {
                    replication: availableFact({
                        lagSeconds: 999,
                        dependentResourcesReady: true,
                    }),
                },
                code: 'replication_lag_exceeded',
                dependency: 'replication-lag',
            },
        ]
        for (const testCase of cases) {
            const refusal = switchHealthRefusal(
                goodFacts(testCase.facts),
                'eu-1',
                'us-1',
                300
            )
            expect(refusal).toMatchObject({
                code: testCase.code,
                dependency: testCase.dependency,
                manualPath: FAILOVER_RUNBOOK,
            })
            expectTypedRefusal(refusal)
        }
    })

    it('never throws on missing or malformed facts and produces a typed refusal', () => {
        const cases: unknown[] = [
            null,
            undefined,
            {},
            {
                targetRegion: {
                    available: true,
                    source: 'x',
                    value: { available: true, ready: true },
                },
                sourcePrimary: {
                    available: true,
                    source: 'x',
                    value: { alive: 'yes', leaseHeld: null },
                },
            },
            {
                ...goodFacts(),
                quorum: {
                    available: true,
                    source: 'x',
                    value: {
                        healthy: true,
                        managerCount: Number.POSITIVE_INFINITY,
                    },
                },
            },
            {
                ...goodFacts(),
                replication: {
                    available: true,
                    source: 'x',
                    value: {
                        lagSeconds: Number.NaN,
                        dependentResourcesReady: true,
                    },
                },
            },
        ]
        for (const facts of cases) {
            const refusal = switchHealthRefusal(
                facts as FailoverFacts,
                'eu-1',
                'us-1',
                300
            )
            expectTypedRefusal(refusal)
            expect(refusal?.manualPath).toBe(FAILOVER_RUNBOOK)
        }
        const badLimit = switchHealthRefusal(
            goodFacts(),
            'eu-1',
            'us-1',
            Number.NaN
        )
        expect(badLimit).toMatchObject({
            code: 'replication_lag_limit_invalid',
            dependency: 'replication-lag',
            manualPath: FAILOVER_RUNBOOK,
        })
        expectTypedRefusal(badLimit)
    })
})

describe('refusalFromError', () => {
    const fallback = {
        code: 'fallback_code',
        dependency: 'fallback-dependency',
        reason: 'Fallback reason.',
    }

    it('preserves typed refusal fields and manual path', () => {
        expect(
            refusalFromError(
                {
                    code: 'typed_code',
                    dependency: 'typed-dependency',
                    reason: 'Typed reason.',
                    manualPath: 'docs/manual.md',
                },
                fallback
            )
        ).toEqual({
            code: 'typed_code',
            dependency: 'typed-dependency',
            reason: 'Typed reason.',
            manualPath: 'docs/manual.md',
        })
        expect(
            refusalFromError(
                {
                    code: 'typed_code',
                    dependency: 'typed-dependency',
                    reason: 'Typed reason.',
                },
                fallback
            )
        ).toEqual({
            code: 'typed_code',
            dependency: 'typed-dependency',
            reason: 'Typed reason.',
            manualPath: FAILOVER_RUNBOOK,
        })
    })

    it('uses publicMessage and message fallbacks and never throws on hostile errors', () => {
        expect(
            refusalFromError(
                {
                    code: 'x',
                    publicMessage() {
                        return 'from public message'
                    },
                },
                fallback
            )
        ).toEqual({
            code: 'fallback_code',
            dependency: 'fallback-dependency',
            reason: 'from public message',
            manualPath: FAILOVER_RUNBOOK,
        })
        expect(refusalFromError(new Error('plain failure'), fallback)).toEqual({
            code: 'fallback_code',
            dependency: 'fallback-dependency',
            reason: 'plain failure',
            manualPath: FAILOVER_RUNBOOK,
        })
        expect(
            refusalFromError(
                {
                    publicMessage() {
                        throw new Error('boom')
                    },
                    message: 'readable message',
                },
                fallback
            )
        ).toMatchObject({
            reason: 'readable message',
            manualPath: FAILOVER_RUNBOOK,
        })
        const hostile = {}
        Object.defineProperty(hostile, 'code', {
            get() {
                throw new Error('getter exploded')
            },
        })
        expect(refusalFromError(hostile, fallback)).toEqual({
            code: 'fallback_code',
            dependency: 'fallback-dependency',
            reason: 'Fallback reason.',
            manualPath: FAILOVER_RUNBOOK,
        })
        expect(refusalFromError(null, fallback)).toEqual({
            code: 'fallback_code',
            dependency: 'fallback-dependency',
            reason: 'Fallback reason.',
            manualPath: FAILOVER_RUNBOOK,
        })
        expect(refusalFromError('string failure', fallback)).toEqual({
            code: 'fallback_code',
            dependency: 'fallback-dependency',
            reason: 'string failure',
            manualPath: FAILOVER_RUNBOOK,
        })
        expect(
            refusalFromError(undefined, {
                code: '',
                dependency: '',
                reason: '',
            })
        ).toMatchObject({
            code: 'failover_refused',
            dependency: 'failover-execution',
            reason: 'The failover capability refused.',
            manualPath: FAILOVER_RUNBOOK,
        })
    })
})
