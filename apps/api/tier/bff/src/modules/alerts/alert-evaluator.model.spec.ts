import { describe, expect, it } from 'vitest'

import {
    evaluateMetricCondition,
    evaluateMetricConditions,
    metricConditionProblems,
    type MetricCondition,
    type MetricConditionReading,
} from '@deployer/shared/core/modules/notifications/alert-rules/alert-rules'

const AT = new Date('2026-01-01T00:10:00.000Z')

function condition(overrides: Partial<MetricCondition> = {}): MetricCondition {
    return {
        id: 'condition-1',
        position: 0,
        kind: 'metric',
        metric: 'cpu.percent',
        comparator: 'gt',
        threshold: 90,
        durationSeconds: 0,
        enabled: true,
        ...overrides,
    }
}

function reading(value: number, observedAt: Date = AT): MetricConditionReading {
    return { value, observedAt }
}

function evaluate(
    conditions: readonly MetricCondition[],
    readings: ReadonlyMap<string, MetricConditionReading>,
    states: ReadonlyMap<
        string,
        {
            readonly conditionSince: Date | string
            readonly lastValue: number | null
        }
    > = new Map(),
    at: Date = AT,
    staleAfterMs = 5 * 60 * 1000
) {
    return evaluateMetricConditions({
        conditions,
        readings,
        states,
        at,
        staleAfterMs,
    })
}

describe('evaluateMetricCondition duration', () => {
    it('fires at once for a zero duration and starts the clock at the first read', () => {
        const result = evaluateMetricCondition({
            condition: condition(),
            reading: reading(95),
            state: null,
            at: AT,
            staleAfterMs: 300_000,
        })

        expect(result.held).toBe(true)
        expect(result.firing).toBe(true)
        expect(result.missing).toBe(false)
        expect(result.conditionSince?.toISOString()).toBe(AT.toISOString())
    })

    it('does not fire before the duration and fires once it elapses', () => {
        const before = evaluateMetricCondition({
            condition: condition({ durationSeconds: 60 }),
            reading: reading(95),
            state: null,
            at: AT,
            staleAfterMs: 300_000,
        })
        expect(before.held).toBe(true)
        expect(before.firing).toBe(false)

        const later = evaluateMetricCondition({
            condition: condition({ durationSeconds: 60 }),
            reading: reading(95),
            state: { conditionSince: AT, lastValue: 95 },
            at: new Date(AT.getTime() + 60_000),
            staleAfterMs: 300_000,
        })
        expect(later.firing).toBe(true)
        expect(later.conditionSince?.toISOString()).toBe(AT.toISOString())
    })

    it('never backdates a new hold to observedAt', () => {
        const observedAt = new Date(AT.getTime() - 60_000)
        const result = evaluateMetricCondition({
            condition: condition({ durationSeconds: 0 }),
            reading: reading(95, observedAt),
            state: null,
            at: AT,
            staleAfterMs: 300_000,
        })

        expect(result.conditionSince?.toISOString()).toBe(AT.toISOString())
    })

    it('treats an absent or stale reading as missing and resets the clock', () => {
        const absent = evaluateMetricCondition({
            condition: condition({ durationSeconds: 600 }),
            reading: null,
            state: { conditionSince: AT, lastValue: 95 },
            at: AT,
            staleAfterMs: 300_000,
        })
        expect(absent).toMatchObject({
            held: false,
            firing: false,
            conditionSince: null,
            missing: true,
        })

        const stale = evaluateMetricCondition({
            condition: condition({ durationSeconds: 600 }),
            reading: reading(95, new Date(AT.getTime() - 600_000)),
            state: { conditionSince: AT, lastValue: 95 },
            at: AT,
            staleAfterMs: 300_000,
        })
        expect(stale).toMatchObject({
            held: false,
            firing: false,
            conditionSince: null,
            missing: true,
        })
    })
})

describe('evaluateMetricConditions AND semantics', () => {
    it('is not held when any enabled condition is false', () => {
        const result = evaluate(
            [
                condition({ id: 'a', position: 0, metric: 'cpu.percent' }),
                condition({
                    id: 'b',
                    position: 1,
                    metric: 'mem.percent',
                    comparator: 'lt',
                    threshold: 80,
                }),
            ],
            new Map([
                ['a', reading(95)],
                ['b', reading(90)],
            ])
        )

        expect(result.held).toBe(false)
        expect(result.firing).toBe(false)
        expect(result.missing).toEqual([])
        expect(result.evaluations.map((entry) => entry.held)).toEqual([
            true,
            false,
        ])
    })

    it('uses the earliest start for display and fires only when every condition has fired', () => {
        const earlier = new Date(AT.getTime() - 120_000)
        const result = evaluate(
            [
                condition({ id: 'a', durationSeconds: 60 }),
                condition({
                    id: 'b',
                    metric: 'mem.percent',
                    durationSeconds: 300,
                }),
            ],
            new Map([
                ['a', reading(95)],
                ['b', reading(95)],
            ]),
            new Map([
                ['a', { conditionSince: earlier, lastValue: 95 }],
                ['b', { conditionSince: AT, lastValue: 95 }],
            ])
        )

        expect(result.held).toBe(true)
        expect(result.firing).toBe(false)
        expect(result.conditionSince?.toISOString()).toBe(earlier.toISOString())
    })

    it('lists a missing metric and never holds the group', () => {
        const result = evaluate(
            [
                condition({ id: 'a' }),
                condition({ id: 'b', metric: 'mem.percent' }),
            ],
            new Map([['a', reading(95)]])
        )

        expect(result.held).toBe(false)
        expect(result.firing).toBe(false)
        expect(result.missing).toEqual(['mem.percent'])
    })

    it('ignores disabled conditions, including their missing reading', () => {
        const result = evaluate(
            [
                condition({ id: 'a' }),
                condition({ id: 'b', metric: 'mem.percent', enabled: false }),
            ],
            new Map([['a', reading(95)]])
        )

        expect(result.held).toBe(true)
        expect(result.firing).toBe(true)
        expect(result.missing).toEqual([])
        const parked = result.evaluations.find(
            (entry) => entry.condition.id === 'b'
        )
        expect(parked).toMatchObject({ held: false, missing: false })
    })
})

describe('metricConditionProblems', () => {
    it('refuses an empty list and more than eight conditions', () => {
        expect(metricConditionProblems([])).toEqual([
            'a metric-condition rule needs at least one condition',
        ])
        const many = Array.from({ length: 9 }, (_, index) =>
            condition({ id: `c${String(index)}`, position: index })
        )
        expect(metricConditionProblems(many)).toContain(
            'a metric-condition rule may have at most 8 conditions'
        )
    })

    it('refuses a duplicate metric among enabled conditions', () => {
        const problems = metricConditionProblems([
            condition({ id: 'a', position: 0 }),
            condition({ id: 'b', position: 1 }),
        ])

        expect(problems).toContain(
            "the metric 'cpu.percent' appears twice in the rule"
        )
    })

    it('allows the same metric when one of the rows is parked', () => {
        const problems = metricConditionProblems([
            condition({ id: 'a', position: 0 }),
            condition({ id: 'b', position: 1, enabled: false }),
        ])

        expect(problems).toEqual([])
    })

    it('requires at least one enabled condition', () => {
        expect(
            metricConditionProblems([
                condition({ id: 'a', position: 0, enabled: false }),
            ])
        ).toContain(
            'a metric-condition rule needs at least one enabled condition'
        )
    })

    it('refuses an empty metric, a bad comparator, a non-finite threshold and a negative duration', () => {
        const problems = metricConditionProblems([
            condition({
                id: 'a',
                position: 0,
                metric: '   ',
                comparator: 'nope' as never,
                threshold: Number.NaN,
                durationSeconds: -1,
            }),
        ])

        expect(problems).toEqual(
            expect.arrayContaining([
                'a condition needs a metric or signal key',
                'a condition needs a known comparator',
                'a condition threshold must be a finite number',
                'a condition duration must be a whole number of seconds',
            ])
        )
    })
})
