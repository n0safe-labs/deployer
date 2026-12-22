import { describe, expect, it } from 'vitest'

import { ABSENT } from '../json/json'

import { explainSetting, resolveSettings, type SettingLayer } from './resolve'

import type { SettingSpec } from '../spec/spec'

const spec = (overrides: Partial<SettingSpec> = {}): SettingSpec => ({
    key: 'runtime.replicas',
    section: 'runtime',
    label: 'Replicas',
    control: { kind: 'number', min: 0 },
    mode: 'override',
    scope: 'service',
    binding: { consumer: 'plan', target: 'replicas' },
    ...overrides,
})

const layer = (
    input: Partial<SettingLayer> & { id: SettingLayer['id'] }
): SettingLayer => ({
    values: {},
    ...input,
})

const resolveOne = (
    layers: readonly SettingLayer[],
    overrides: Partial<SettingSpec> = {}
) => {
    const one = spec(overrides)
    return resolveSettings({ specs: [one], layers }).settings.get(one.key)!
}

describe('resolveSettings', () => {
    it('takes the highest override', () => {
        const resolved = resolveOne([
            layer({ id: 'project', values: { 'runtime.replicas': 2 } }),
            layer({ id: 'service', values: { 'runtime.replicas': 3 } }),
        ])

        expect(resolved.value).toBe(3)
        expect(resolved.source).toBe('service')
    })

    it('locks an enforced value and reports a removal attempt', () => {
        const result = resolveSettings({
            specs: [spec()],
            layers: [
                layer({
                    id: 'group',
                    values: { 'runtime.replicas': 2 },
                    enforced: ['runtime.replicas'],
                }),
                layer({ id: 'service', values: { 'runtime.replicas': 3 } }),
            ],
        })
        const resolved = result.settings.get('runtime.replicas')!

        expect(resolved.value).toBe(2)
        expect(resolved.locked).toBe(true)
        expect(resolved.lockedBy).toBe('group')
        expect(result.issues.map((issue) => issue.code)).toContain('enforced')
    })

    it('applies a default only when nothing sets the key', () => {
        const withDefault = resolveOne(
            [layer({ id: 'project', values: { 'runtime.replicas': 5 } })],
            { mode: 'default' }
        )

        expect(withDefault.value).toBe(5)
        expect(withDefault.source).toBe('project')

        const overridden = resolveOne(
            [
                layer({ id: 'project', values: { 'runtime.replicas': 5 } }),
                layer({ id: 'service', values: { 'runtime.replicas': 3 } }),
            ],
            { mode: 'default' }
        )

        expect(overridden.value).toBe(3)
    })

    it('unions arrays for a merge key', () => {
        const resolved = resolveOne(
            [
                layer({ id: 'group', values: { 'build.args': ['A'] } }),
                layer({ id: 'service', values: { 'build.args': ['B'] } }),
            ],
            {
                key: 'build.args',
                mode: 'merge',
                control: {
                    kind: 'rows',
                    columns: [
                        {
                            key: 'name',
                            label: 'Name',
                            control: { kind: 'text' },
                        },
                    ],
                },
                binding: { consumer: 'plan', target: 'build.args' },
            }
        )

        expect(resolved.value).toEqual(['A', 'B'])
    })

    it('refuses a service-scoped key in the environment layer', () => {
        const result = resolveSettings({
            specs: [spec()],
            layers: [
                layer({ id: 'service', values: { 'runtime.replicas': 1 } }),
                layer({ id: 'environment', values: { 'runtime.replicas': 4 } }),
            ],
        })

        expect(result.settings.get('runtime.replicas')?.value).toBe(1)
        expect(result.issues.map((issue) => issue.code)).toContain(
            'wrong-scope'
        )
    })

    it('lets an environment set an environment-scoped key', () => {
        const resolved = resolveOne(
            [
                layer({ id: 'service', values: { 'runtime.cpuCores': 1 } }),
                layer({ id: 'environment', values: { 'runtime.cpuCores': 2 } }),
            ],
            {
                key: 'runtime.cpuCores',
                scope: 'environment',
            }
        )

        expect(resolved.value).toBe(2)
        expect(resolved.source).toBe('environment')
    })

    it('reports a narrowing violation without hiding the value', () => {
        const result = resolveSettings({
            specs: [spec()],
            layers: [
                layer({
                    id: 'group',
                    values: {},
                    allows: {
                        'runtime.replicas': {
                            kind: 'values',
                            values: [1, 2],
                        },
                    },
                }),
                layer({ id: 'service', values: { 'runtime.replicas': 4 } }),
            ],
        })

        expect(result.settings.get('runtime.replicas')?.value).toBe(4)
        expect(result.issues.map((issue) => issue.code)).toContain(
            'not-allowed'
        )
    })

    it('reports an unknown key instead of dropping it', () => {
        const result = resolveSettings({
            specs: [spec()],
            layers: [layer({ id: 'service', values: { 'runtime.typo': 1 } })],
        })

        expect(result.issues).toContainEqual(
            expect.objectContaining({
                key: 'runtime.typo',
                code: 'unknown-key',
            })
        )
    })

    it('leaves a key absent when no layer sets it', () => {
        expect(resolveOne([]).value).toBe(ABSENT)
    })
})

describe('explainSetting', () => {
    it('returns the steps that produced the value', () => {
        const explanation = explainSetting(
            'runtime.replicas',
            [
                layer({
                    id: 'group',
                    values: { 'runtime.replicas': 2 },
                    enforced: ['runtime.replicas'],
                }),
                layer({ id: 'service', values: { 'runtime.replicas': 3 } }),
            ],
            [spec()]
        )

        expect(explanation.value).toBe(2)
        expect(explanation.source).toBe('group')
        expect(explanation.steps).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ layer: 'group', action: 'set' }),
                expect.objectContaining({
                    layer: 'service',
                    action: 'skip-locked',
                }),
            ])
        )
    })
})
