import { describe, expect, it } from 'vitest'

import { validateSettings } from '@deployer/capabilities'
import type { CapabilityFacts } from '@deployer/capabilities'

import { validateRegistry } from '../entities/settings/registry'
import { SETTING_SPEC_BY_KEY, SETTING_SPECS } from '../entities/settings/specs'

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

const validatePromotion = (values: Record<string, unknown>) =>
    validateSettings({
        specs: SETTING_SPECS,
        values: values as never,
        context: { values: {}, facts: FACTS },
    }).filter((issue) => issue.key.startsWith('promotion.'))

describe('settings registry', () => {
    it('is internally consistent', () => {
        expect(validateRegistry(SETTING_SPECS)).toEqual([])
    })

    it('refuses a key nothing consumes as settable', () => {
        const none = [...SETTING_SPEC_BY_KEY.values()].filter(
            (spec) => spec.binding.consumer === 'none'
        )

        expect(none.length).toBeGreaterThan(0)
        for (const spec of none) expect(spec.binding.reason).toBeTruthy()
    })

    it('reports an undeclared reference instead of hiding it', () => {
        const problems = validateRegistry([
            {
                key: 'a.one',
                section: 'runtime',
                label: 'One',
                control: { kind: 'text' },
                mode: 'override',
                scope: 'service',
                appliesWhen: { op: 'eq', key: 'missing.key', value: 1 },
                binding: { consumer: 'display' },
            },
        ])

        expect(problems.join('\n')).toMatch(/undeclared 'missing.key'/)
    })

    it('expresses the health timeout rule key-to-key', () => {
        const spec = SETTING_SPEC_BY_KEY.get('runtime.health.timeoutSeconds')
        const check = spec?.checks?.[0]

        expect(check?.when).toMatchObject({
            op: 'compare',
            keys: [
                'runtime.health.timeoutSeconds',
                'runtime.health.intervalSeconds',
            ],
            cmp: 'gte',
        })
    })

    it('declares the promotion policy as settable deploy settings', () => {
        const keys = [
            'promotion.enabled',
            'promotion.allowedRoles',
            'promotion.targetKinds',
        ] as const

        for (const key of keys) {
            const spec = SETTING_SPEC_BY_KEY.get(key)
            expect(spec?.section).toBe('deploy')
            expect(spec?.scope).toBe('service')
            expect(spec?.enforceable).toBe(true)
            expect(spec?.binding.consumer).not.toBe('none')
        }

        for (const key of [
            'promotion.allowedRoles',
            'promotion.targetKinds',
        ] as const) {
            expect(SETTING_SPEC_BY_KEY.get(key)?.appliesWhen).toEqual({
                op: 'truthy',
                key: 'promotion.enabled',
            })
        }
    })

    it('keeps promotion off by default, with owner and maintainer allowed', () => {
        expect(SETTING_SPEC_BY_KEY.get('promotion.enabled')?.default).toBe(
            false
        )
        expect(
            SETTING_SPEC_BY_KEY.get('promotion.allowedRoles')?.default
        ).toEqual(['owner', 'maintainer'])
        expect(
            SETTING_SPEC_BY_KEY.get('promotion.targetKinds')?.default
        ).toEqual([])
    })

    it('accepts the promotion values the gate reads', () => {
        expect(
            validatePromotion({
                'promotion.enabled': true,
                'promotion.allowedRoles': ['owner', 'deployer'],
                'promotion.targetKinds': ['stable'],
            })
        ).toEqual([])
    })
})
