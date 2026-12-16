import { describe, expect, it } from 'vitest'

import {
    buildSettingsPatch,
    formRows,
    isCleanPatch,
    issuesByKey,
    needsSaveConfirmation,
    originDisplay,
    previewBlocksSave,
    sameSettingsPatch,
} from './model'

import type { SettingsImpactReport, SettingsView } from './model'

const view = (overrides: Partial<SettingsView> = {}): SettingsView => ({
    etag: '1:1',
    issues: [],
    values: [
        {
            key: 'runtime.replicas',
            visible: true,
            set: true,
            value: 2,
            secret: false,
            source: 'service',
            locked: false,
        },
        {
            key: 'runtime.startCommand',
            visible: true,
            set: false,
            secret: false,
            source: null,
            locked: false,
        },
    ],
    ...overrides,
})

const impact = (
    overrides: Partial<SettingsImpactReport> = {}
): SettingsImpactReport => ({
    readyToSave: true,
    blocked: [],
    confirmations: [],
    notices: [],
    truncated: false,
    ...overrides,
})

describe('buildSettingsPatch', () => {
    it('sends only edited paths', () => {
        expect(
            buildSettingsPatch(view(), {
                'runtime.replicas': 3,
            })
        ).toEqual({ set: { 'runtime.replicas': 3 }, unset: [] })
    })

    it('drops a value equal to the effective one', () => {
        const patch = buildSettingsPatch(view(), {
            'runtime.replicas': 2,
        })

        expect(isCleanPatch(patch)).toBe(true)
    })

    it('translates null to unset only when something is set', () => {
        expect(
            buildSettingsPatch(view(), {
                'runtime.replicas': null,
                'runtime.startCommand': null,
            })
        ).toEqual({ set: {}, unset: ['runtime.replicas'] })
    })

    it('leaves an untouched field out of the write', () => {
        const patch = buildSettingsPatch(view(), {})

        expect(isCleanPatch(patch)).toBe(true)
    })
})

describe('formRows', () => {
    it('shows a registry key the read model omitted, as unset', () => {
        const rows = formRows(view())
        const dockerfile = rows.find(
            (row) => row.key === 'build.dockerfilePath'
        )

        expect(dockerfile?.set).toBe(false)
        expect(rows.some((row) => row.key === 'runtime.replicas')).toBe(true)
    })
})

describe('issuesByKey', () => {
    it('groups issues by their key', () => {
        const grouped = issuesByKey(
            view({
                issues: [
                    {
                        key: 'runtime.replicas',
                        code: 'range',
                        message: 'too many',
                    },
                ],
            })
        )

        expect(grouped.get('runtime.replicas')?.length).toBe(1)
    })
})

describe('sameSettingsPatch', () => {
    it('compares key and unset order insensitively', () => {
        expect(
            sameSettingsPatch(
                {
                    set: {
                        'runtime.replicas': 3,
                        'runtime.startCommand': 'node',
                    },
                    unset: ['runtime.healthCheck', 'runtime.ports'],
                },
                {
                    set: {
                        'runtime.startCommand': 'node',
                        'runtime.replicas': 3,
                    },
                    unset: ['runtime.ports', 'runtime.healthCheck'],
                }
            )
        ).toBe(true)
    })

    it('detects an added, a removed and an unset key', () => {
        const base = { set: { 'runtime.replicas': 3 }, unset: [] }

        expect(
            sameSettingsPatch(base, {
                set: { 'runtime.replicas': 3, 'runtime.startCommand': 'node' },
                unset: [],
            })
        ).toBe(false)
        expect(
            sameSettingsPatch(
                {
                    set: {
                        'runtime.replicas': 3,
                        'runtime.startCommand': 'node',
                    },
                    unset: [],
                },
                base
            )
        ).toBe(false)
        expect(
            sameSettingsPatch(base, { set: base.set, unset: ['runtime.ports'] })
        ).toBe(false)
    })

    it('detects a different value', () => {
        expect(
            sameSettingsPatch(
                { set: { 'runtime.replicas': 3 }, unset: [] },
                { set: { 'runtime.replicas': 4 }, unset: [] }
            )
        ).toBe(false)
    })

    it('treats a key set to undefined as present, not missing', () => {
        expect(
            sameSettingsPatch(
                { set: { 'runtime.startCommand': undefined }, unset: [] },
                { set: {}, unset: [] }
            )
        ).toBe(false)
    })

    it('treats two undefined values as the same', () => {
        expect(
            sameSettingsPatch(
                { set: { 'runtime.startCommand': undefined }, unset: [] },
                { set: { 'runtime.startCommand': undefined }, unset: [] }
            )
        ).toBe(true)
    })
})

describe('previewBlocksSave', () => {
    it('allows a ready report with no blockers', () => {
        expect(previewBlocksSave(impact())).toBe(false)
    })

    it('blocks a report that is not ready to save', () => {
        expect(previewBlocksSave(impact({ readyToSave: false }))).toBe(true)
    })

    it('blocks a report that lists a blocker, even when it claims to be ready', () => {
        expect(
            previewBlocksSave(
                impact({
                    readyToSave: true,
                    blocked: [
                        {
                            path: 'runtime.replicas',
                            code: 'refused',
                            message: 'This service cannot scale.',
                        },
                    ],
                })
            )
        ).toBe(true)
    })
})

describe('needsSaveConfirmation', () => {
    it('is false when the report lists no confirmation', () => {
        expect(needsSaveConfirmation(impact())).toBe(false)
    })

    it('is true when the report lists a confirmation', () => {
        expect(
            needsSaveConfirmation(
                impact({ confirmations: ['This recreates the container.'] })
            )
        ).toBe(true)
    })
})

describe('originDisplay', () => {
    const explanation = {
        key: 'runtime.replicas',
        value: 3,
        source: 'service',
        steps: [
            {
                layer: 'service',
                action: 'set',
                value: 3,
                why: 'set on this service',
            },
        ],
    } as const

    it('keeps non-secret values and every step', () => {
        expect(originDisplay(explanation, false)).toMatchObject({
            key: 'runtime.replicas',
            value: 3,
            source: 'service',
            steps: [
                {
                    layer: 'service',
                    action: 'set',
                    value: 3,
                    why: 'set on this service',
                },
            ],
        })
    })

    it('strips values for a secret setting even if a payload carried one', () => {
        const display = originDisplay(
            {
                key: 'runtime.startCommand',
                value: 'super-secret',
                source: 'group',
                steps: [
                    {
                        layer: 'group',
                        action: 'set',
                        value: 'super-secret',
                        why: 'from the group',
                    },
                    {
                        layer: 'service',
                        action: 'skip-locked',
                        why: 'locked above',
                    },
                ],
            },
            true
        )
        expect('value' in display).toBe(false)
        expect(display.steps.every((step) => !('value' in step))).toBe(true)
        expect(JSON.stringify(display)).not.toContain('super-secret')
        expect(display.steps).toHaveLength(2)
    })
})
