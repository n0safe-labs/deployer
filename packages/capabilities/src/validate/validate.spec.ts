import { describe, expect, it } from 'vitest'

import { validateSettings } from './validate'

import type { EvaluationContext } from '../evaluate/evaluate'
import type { CapabilityFacts } from '../ids'
import type { SettingSpec } from '../spec/spec'

const FACTS: CapabilityFacts = {
    runner: 'swarm',
    builder: 'dockerfile',
    stack: 'compose',
    primitive: 'api',
    environmentKind: 'production',
    swarm: true,
    tls: true,
    traefikVersion: '3.6.10',
    nodeCount: 1,
    providers: ['github'],
    requesterRole: 'owner',
    soleMember: false,
}

const context = (facts: Partial<CapabilityFacts> = {}): EvaluationContext => ({
    values: {},
    facts: { ...FACTS, ...facts },
})

const base = (overrides: Partial<SettingSpec>): SettingSpec => ({
    key: 'runtime.replicas',
    section: 'runtime',
    label: 'Replicas',
    control: { kind: 'number', min: 1, max: 10 },
    mode: 'override',
    scope: 'service',
    binding: { consumer: 'plan', target: 'replicas' },
    ...overrides,
})

const codes = (
    specs: readonly SettingSpec[],
    values: Record<string, unknown>,
    facts: Partial<CapabilityFacts> = {}
) =>
    validateSettings({
        specs,
        values: values as never,
        context: context(facts),
    }).map((issue) => issue.code)

describe('validateSettings', () => {
    it('reports an undeclared key', () => {
        expect(codes([base({})], { 'runtime.typo': 1 })).toContain(
            'unknown-key'
        )
    })

    it('checks the control type and range', () => {
        expect(codes([base({})], { 'runtime.replicas': '3' })).toContain('type')
        expect(codes([base({})], { 'runtime.replicas': 0 })).toContain('range')
        expect(codes([base({})], { 'runtime.replicas': 3 })).toEqual([])
    })

    it('checks select options and row uniqueness', () => {
        const spec = base({
            key: 'build.args',
            control: {
                kind: 'rows',
                columns: [
                    { key: 'name', label: 'Name', control: { kind: 'text' } },
                ],
                uniqueBy: 'name',
            },
        })

        expect(
            codes([spec], {
                'build.args': [{ name: 'A' }, { name: 'A' }],
            })
        ).toContain('duplicate')
    })

    it('refuses a key nothing consumes', () => {
        const spec = base({
            binding: { consumer: 'none', reason: 'Nothing reads it.' },
        })

        expect(codes([spec], { 'runtime.replicas': 2 })).toContain(
            'not-settable'
        )
    })

    it('refuses a value the current runner cannot honour', () => {
        const spec = base({ supports: { runner: ['docker'] } })

        expect(codes([spec], { 'runtime.replicas': 2 })).toContain(
            'not-supported'
        )
        expect(
            codes([spec], { 'runtime.replicas': 2 }, { runner: 'docker' })
        ).toEqual([])
    })

    it('fails a cross-key check when its condition holds', () => {
        const timeout = base({
            key: 'runtime.health.timeoutSeconds',
            control: { kind: 'quantity', unit: 'seconds' },
            checks: [
                {
                    code: 'timeout',
                    message: 'Timeout must be shorter than the interval.',
                    path: 'runtime.health.timeoutSeconds',
                    when: {
                        op: 'compare',
                        keys: [
                            'runtime.health.timeoutSeconds',
                            'runtime.health.intervalSeconds',
                        ],
                        cmp: 'gte',
                    },
                },
            ],
        })

        const interval = base({
            key: 'runtime.health.intervalSeconds',
            control: { kind: 'quantity', unit: 'seconds' },
        })

        expect(
            codes([timeout, interval], {
                'runtime.health.timeoutSeconds': 10,
                'runtime.health.intervalSeconds': 5,
            })
        ).toContain('check')
        expect(
            codes([timeout, interval], {
                'runtime.health.timeoutSeconds': 3,
                'runtime.health.intervalSeconds': 5,
            })
        ).toEqual([])
    })
})

describe('validateSettings per-key rules', () => {
    it('runs the spec validator on the proposed values and maps its problems', () => {
        const spec = base({
            key: 'runtime.health.path',
            control: { kind: 'text' },
            validate: (value, values) =>
                typeof values['runtime.health.command'] === 'string' &&
                values['runtime.health.command'] !== ''
                    ? []
                    : typeof value === 'string' && value.startsWith('/')
                      ? []
                      : [
                            {
                                path: 'runtime.health.path',
                                message: 'The health path must start with "/".',
                            },
                        ],
        })

        expect(
            validateSettings({
                specs: [spec],
                values: { 'runtime.health.path': 'health' },
                context: { values: {}, facts: FACTS },
            }).map((issue) => issue.message)
        ).toContain('The health path must start with "/".')

        expect(
            validateSettings({
                specs: [spec],
                values: { 'runtime.health.path': 'health' },
                context: {
                    values: {
                        'runtime.health.path': 'health',
                        'runtime.health.command': 'curl -f localhost',
                    },
                    facts: FACTS,
                },
            })
        ).toEqual([])
    })

    it('does not run the validator for an absent value', () => {
        let called = false
        const spec = base({
            key: 'runtime.health.path',
            control: { kind: 'text' },
            validate: () => {
                called = true
                return []
            },
        })

        validateSettings({
            specs: [spec],
            values: {},
            context: { values: {}, facts: FACTS },
        })
        expect(called).toBe(false)
    })
})
