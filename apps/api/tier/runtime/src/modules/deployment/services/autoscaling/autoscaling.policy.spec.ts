import { describe, expect, it } from 'vitest'

import type { AutoscalingPolicy } from '@deployer/contracts-entities'

import {
    autoscalingEngineForRunner,
    decideAutoscaling,
    type AutoscalingEngine,
    type AutoscalingMetrics,
} from './autoscaling.policy'

const NOW = new Date('2026-01-05T12:00:00.000Z')

function policy(overrides: Partial<AutoscalingPolicy> = {}): AutoscalingPolicy {
    return {
        enabled: true,
        minReplicas: 1,
        maxReplicas: 5,
        targetCpuPercent: 70,
        cooldownSeconds: 60,
        ...overrides,
    }
}

function metrics(overrides: Partial<AutoscalingMetrics> = {}) {
    return {
        cpuPercent: 10,
        memoryPercent: null,
        sampleCount: 1,
        ...overrides,
    }
}

function decide(input: {
    policy?: AutoscalingPolicy
    engine?: AutoscalingEngine
    currentReplicas?: number
    metrics?: AutoscalingMetrics
    lastScaleAt?: string | null
}) {
    return decideAutoscaling({
        policy: input.policy ?? policy(),
        engine: input.engine ?? 'swarm',
        currentReplicas: input.currentReplicas ?? 2,
        metrics: input.metrics ?? metrics(),
        lastScaleAt: input.lastScaleAt ?? null,
        now: NOW,
    })
}

describe('autoscalingEngineForRunner', () => {
    it('maps the sealed runner to what can actually scale', () => {
        expect(autoscalingEngineForRunner('swarm')).toBe('swarm')
        expect(autoscalingEngineForRunner('docker')).toBe('docker')
        expect(autoscalingEngineForRunner('dockerfile')).toBe('docker')
        expect(autoscalingEngineForRunner('docker_compose')).toBe('compose')
        expect(autoscalingEngineForRunner('static')).toBe('static')
        expect(autoscalingEngineForRunner('kubernetes')).toBe('unsupported')
        expect(autoscalingEngineForRunner(null)).toBe('unsupported')
    })
})

describe('decideAutoscaling', () => {
    it('scales up when a configured target is reached', () => {
        const decision = decide({
            metrics: metrics({ cpuPercent: 85 }),
        })

        expect(decision).toMatchObject({
            action: 'scale',
            direction: 'up',
            desiredReplicas: 3,
        })
    })

    it('scales up on the memory target as well as CPU', () => {
        const decision = decide({
            policy: policy({
                targetCpuPercent: undefined,
                targetMemoryPercent: 80,
            }),
            metrics: metrics({ cpuPercent: null, memoryPercent: 90 }),
        })

        expect(decision).toMatchObject({
            action: 'scale',
            direction: 'up',
            desiredReplicas: 3,
        })
    })

    it('scales down only when every configured target is half-spare', () => {
        const decision = decide({
            policy: policy({
                targetCpuPercent: 70,
                targetMemoryPercent: 80,
            }),
            metrics: metrics({ cpuPercent: 20, memoryPercent: 20 }),
        })

        expect(decision).toMatchObject({
            action: 'scale',
            direction: 'down',
            desiredReplicas: 1,
        })

        const notYet = decide({
            policy: policy({
                targetCpuPercent: 70,
                targetMemoryPercent: 80,
            }),
            metrics: metrics({ cpuPercent: 20, memoryPercent: 60 }),
        })
        expect(notYet.action).toBe('hold')
    })

    it('holds while the cooldown has not elapsed', () => {
        const decision = decide({
            metrics: metrics({ cpuPercent: 95 }),
            lastScaleAt: new Date(NOW.getTime() - 10_000).toISOString(),
        })

        expect(decision).toMatchObject({
            action: 'hold',
            desiredReplicas: 2,
        })
        expect(decision.reason).toContain('cooldown')
    })

    it('respects the upper and lower bounds', () => {
        expect(
            decide({
                currentReplicas: 5,
                metrics: metrics({ cpuPercent: 99 }),
            })
        ).toMatchObject({
            action: 'hold',
            desiredReplicas: 5,
        })

        expect(
            decide({
                currentReplicas: 1,
                metrics: metrics({ cpuPercent: 1 }),
            })
        ).toMatchObject({
            action: 'hold',
            desiredReplicas: 1,
        })
    })

    it('clamps a scale-up request into the configured range', () => {
        const decision = decide({
            policy: policy({ minReplicas: 3, maxReplicas: 4 }),
            currentReplicas: 1,
            metrics: metrics({ cpuPercent: 90 }),
        })

        expect(decision).toMatchObject({
            action: 'scale',
            desiredReplicas: 3,
        })
    })

    it('holds instead of treating missing metrics as zero', () => {
        const decision = decide({
            metrics: {
                cpuPercent: null,
                memoryPercent: null,
                sampleCount: 0,
            },
        })

        expect(decision).toMatchObject({
            action: 'hold',
            desiredReplicas: 2,
        })
        expect(decision.reason).toContain('No running task metrics')
    })

    it('holds when the configured target has no sample', () => {
        const decision = decide({
            metrics: metrics({ cpuPercent: null, memoryPercent: 10 }),
        })

        expect(decision.action).toBe('hold')
        expect(decision.reason).toContain('missing its metric')
    })

    it('reports unsupported engines instead of silently doing nothing', () => {
        for (const engine of [
            'docker',
            'compose',
            'static',
            'unsupported',
        ] as const) {
            const decision = decide({
                engine,
                metrics: metrics({ cpuPercent: 99 }),
            })
            expect(decision.action).toBe('unsupported')
            expect(decision.reason).toContain('unsupported')
        }
    })

    it('holds when the policy is disabled or has no target', () => {
        expect(decide({ policy: policy({ enabled: false }) }).action).toBe(
            'hold'
        )
        expect(
            decide({
                policy: policy({
                    targetCpuPercent: undefined,
                    targetMemoryPercent: undefined,
                }),
            }).action
        ).toBe('hold')
    })
})
