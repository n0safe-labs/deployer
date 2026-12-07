import { describe, expect, it } from 'vitest'

import { runnerConfigSchemaById } from '../entities/service/runner-config.schema'

/**
 * FEAT-045: a saved `builderConfig` must accept the scheduler keys the BFF
 * writes. Every runner object is `.strict()`, so a missing key here rejects the
 * whole save at the project service's write gate.
 */
const PLACEMENT = {
    constraints: ['node.labels.zone == eu-west', 'node.role != manager'],
    strategy: 'spread' as const,
}

const UPDATE_CONFIG = {
    parallelism: 2,
    delayMs: 1000,
    monitorMs: 500,
    order: 'stop-first' as const,
    failureAction: 'pause' as const,
    maxFailureRatio: 0.25,
}

type SchedulingRunnerId =
    | 'manual'
    | 'compose'
    | 'orchestrator'
    | 'kubernetes'
    | 'worker-runtime'
    | 'nomad'
    | 'static'

const BASE: Record<SchedulingRunnerId, Record<string, unknown>> = {
    manual: {},
    compose: {},
    orchestrator: {},
    kubernetes: {},
    'worker-runtime': {},
    nomad: {},
    // A static site has no rolling sequence to configure.
    static: { strategy: 'recreate' },
}

describe('advanced scheduling in saved runner configs (FEAT-045)', () => {
    it('accepts placement and updateConfig on every runner that stores a builderConfig', () => {
        for (const [runnerId, base] of Object.entries(BASE) as [
            keyof typeof BASE,
            Record<string, unknown>,
        ][]) {
            const parsed = runnerConfigSchemaById[runnerId].safeParse({
                strategy: 'rolling',
                networkMode: 'bridge',
                gracefulShutdownSeconds: 30,
                ...base,
                placement: PLACEMENT,
                updateConfig: UPDATE_CONFIG,
            })

            expect(parsed.success, runnerId).toBe(true)
        }
    })

    it('refuses the same bounds the save contract enforces', () => {
        const schema = runnerConfigSchemaById.manual
        const base = {
            strategy: 'rolling',
            networkMode: 'bridge',
            gracefulShutdownSeconds: 30,
        }

        expect(
            schema.safeParse({
                ...base,
                placement: {
                    constraints: Array.from(
                        { length: 21 },
                        (_, index) => `node.labels.x${String(index)} == y`
                    ),
                },
            }).success
        ).toBe(false)
        expect(
            schema.safeParse({
                ...base,
                updateConfig: { maxFailureRatio: 1.5 },
            }).success
        ).toBe(false)
        // Absent keys are the historical shape and must keep parsing.
        expect(schema.safeParse(base).success).toBe(true)
    })
})
