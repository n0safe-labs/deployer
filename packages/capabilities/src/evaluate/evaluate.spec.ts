import { describe, expect, it } from 'vitest'

import { evaluate, truthy, type EvaluationContext } from './evaluate'

import type { CapabilityFacts } from '../ids'

const FACTS: CapabilityFacts = {
    runner: 'swarm',
    builder: 'dockerfile',
    stack: 'compose',
    primitive: 'api',
    environmentKind: 'production',
    swarm: true,
    tls: true,
    traefikVersion: '3.6.10',
    nodeCount: 2,
    providers: ['github'],
    requesterRole: 'operator',
    soleMember: false,
}

const context = (
    values: EvaluationContext['values'] = {},
    facts: Partial<CapabilityFacts> = {}
): EvaluationContext => ({ values, facts: { ...FACTS, ...facts } })

describe('evaluate', () => {
    it('composes with all, any and not', () => {
        const values = { 'runtime.replicas': 2, 'build.cache': true }

        expect(
            evaluate(
                {
                    all: [
                        { op: 'eq', key: 'runtime.replicas', value: 2 },
                        { op: 'truthy', key: 'build.cache' },
                    ],
                },
                context(values)
            )
        ).toBe(true)
        expect(
            evaluate(
                { any: [{ op: 'eq', key: 'runtime.replicas', value: 3 }] },
                context(values)
            )
        ).toBe(false)
        expect(
            evaluate(
                { not: { op: 'eq', key: 'runtime.replicas', value: 3 } },
                context(values)
            )
        ).toBe(true)
    })

    it('distinguishes absent from null and compares deeply', () => {
        const values = {
            'a.rows': [{ name: 'PORT', value: '3000' }],
            'a.null': null,
        }

        expect(
            evaluate({ op: 'eq', key: 'a.null', value: null }, context(values))
        ).toBe(true)
        expect(
            evaluate({ op: 'unset', key: 'a.missing' }, context(values))
        ).toBe(true)
        expect(evaluate({ op: 'set', key: 'a.missing' }, context(values))).toBe(
            false
        )
        expect(
            evaluate(
                {
                    op: 'eq',
                    key: 'a.rows',
                    value: [{ value: '3000', name: 'PORT' }],
                },
                context(values)
            )
        ).toBe(true)
    })

    it('compares numbers, counts and identities', () => {
        const values = {
            'health.timeoutSeconds': 5,
            'health.intervalSeconds': '10',
            'build.args': ['A', 'B'],
            'runtime.min': 1,
        }

        expect(
            evaluate(
                { op: 'lt', key: 'health.timeoutSeconds', value: 10 },
                context(values)
            )
        ).toBe(true)
        expect(
            evaluate(
                { op: 'gte', key: 'health.intervalSeconds', value: 10 },
                context(values)
            )
        ).toBe(true)
        expect(
            evaluate(
                { op: 'count', key: 'build.args', cmp: 'eq', value: 2 },
                context(values)
            )
        ).toBe(true)
        expect(
            evaluate(
                { op: 'same', keys: ['runtime.min', 'health.timeoutSeconds'] },
                context(values)
            )
        ).toBe(false)
    })

    it('matches patterns and never throws on a bad one', () => {
        const values = { 'build.image': 'ghcr.io/acme/api:1.2.3' }

        expect(
            evaluate(
                { op: 'matches', key: 'build.image', pattern: '^ghcr\\.io/' },
                context(values)
            )
        ).toBe(true)
        expect(
            evaluate(
                { op: 'matches', key: 'build.image', pattern: '([' },
                context(values)
            )
        ).toBe(false)
    })

    it('tests profile facts, never a literal from the form', () => {
        expect(evaluate({ op: 'runner', values: ['swarm'] }, context())).toBe(
            true
        )
        expect(
            evaluate({ op: 'env-kind', values: ['staging'] }, context())
        ).toBe(false)
        expect(
            evaluate({ op: 'has-provider', provider: 'github' }, context())
        ).toBe(true)
        expect(evaluate({ op: 'stack', values: ['compose'] }, context())).toBe(
            true
        )
        expect(
            evaluate({ op: 'provider', values: ['gitlab'] }, context())
        ).toBe(false)
    })

    it('treats requires-key as validation: satisfied when the rule does not apply', () => {
        const rule = {
            op: 'requires-key' as const,
            key: 'runtime.health.path',
            when: {
                op: 'eq' as const,
                key: 'runtime.health.enabled',
                value: true,
            },
        }

        expect(
            evaluate(rule, context({ 'runtime.health.enabled': false }))
        ).toBe(true)
        expect(
            evaluate(rule, context({ 'runtime.health.enabled': true }))
        ).toBe(false)
        expect(
            evaluate(
                rule,
                context({
                    'runtime.health.enabled': true,
                    'runtime.health.path': '/healthz',
                })
            )
        ).toBe(true)
    })

    it('reads position facts', () => {
        expect(
            evaluate(
                { op: 'is-service', value: true },
                {
                    ...context(),
                    service: true,
                }
            )
        ).toBe(true)
        expect(
            evaluate(
                { op: 'is-group', value: true },
                {
                    ...context(),
                    service: true,
                }
            )
        ).toBe(false)
    })
})

describe('truthy', () => {
    it('treats empty collections and zero as false', () => {
        expect(truthy(0)).toBe(false)
        expect(truthy('')).toBe(false)
        expect(truthy([])).toBe(false)
        expect(truthy({})).toBe(false)
        expect(truthy(1)).toBe(true)
        expect(truthy('false')).toBe(true)
        expect(truthy(['x'])).toBe(true)
    })
})
