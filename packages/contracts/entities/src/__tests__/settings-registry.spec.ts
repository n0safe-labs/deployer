import { describe, expect, it } from 'vitest'

import { validateRegistry } from '../entities/settings/registry'
import { SETTING_SPEC_BY_KEY, SETTING_SPECS } from '../entities/settings/specs'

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
})
