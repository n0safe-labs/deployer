import { describe, expect, it } from 'vitest'

import {
    buildSettingsPatch,
    formRows,
    isCleanPatch,
    issuesByKey,
} from './model'

import type { SettingsView } from './model'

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
