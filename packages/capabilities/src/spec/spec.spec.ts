import { describe, expect, it } from 'vitest'

import { availabilityOf, isSettable, type SettingSpec } from './spec'

import type { EvaluationContext } from '../evaluate/evaluate'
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
    nodeCount: 1,
    providers: ['github'],
    requesterRole: 'owner',
    soleMember: false,
}

const context = (facts: Partial<CapabilityFacts> = {}): EvaluationContext => ({
    values: {},
    facts: { ...FACTS, ...facts },
})

const spec = (overrides: Partial<SettingSpec>): SettingSpec => ({
    key: 'runtime.replicas',
    section: 'runtime',
    label: 'Replicas',
    control: { kind: 'number', min: 1 },
    mode: 'override',
    scope: 'service',
    binding: { consumer: 'plan', target: 'replicas' },
    ...overrides,
})

describe('availabilityOf', () => {
    it('hides a field whose predicate fails', () => {
        const result = availabilityOf(
            spec({
                appliesWhen: {
                    op: 'runner',
                    values: ['compose'],
                },
            }),
            context()
        )

        expect(result).toEqual({ visible: false })
    })

    it('shows a capability refusal instead of hiding the field', () => {
        const result = availabilityOf(
            spec({ supports: { runner: ['docker'] } }),
            context()
        )

        expect(result).toEqual({
            visible: true,
            enabled: false,
            reason: 'Only on runner docker',
        })
    })

    it('disables a value fixed by a rule', () => {
        const result = availabilityOf(
            spec({
                disabledWhen: {
                    op: 'eq',
                    key: 'runtime.scaling',
                    value: 'manual',
                },
            }),
            { ...context(), values: { 'runtime.scaling': 'manual' } }
        )

        expect(result.visible).toBe(true)
        expect(result.visible && result.enabled).toBe(false)
    })

    it('allows a supported field', () => {
        expect(
            availabilityOf(spec({ supports: { runner: ['swarm'] } }), context())
        ).toEqual({ visible: true, enabled: true })
    })
})

describe('isSettable', () => {
    it('refuses a key nothing consumes', () => {
        expect(isSettable(spec({}))).toBe(true)
        expect(
            isSettable(
                spec({ binding: { consumer: 'none', reason: 'not read' } })
            )
        ).toBe(false)
    })
})
