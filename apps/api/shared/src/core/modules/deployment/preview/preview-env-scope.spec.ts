import { describe, expect, it } from 'vitest'

import {
    selectPreviewEnvironmentVariables,
    type PreviewScopedRow,
} from './preview-env-scope'

function row(
    overrides: Partial<PreviewScopedRow> & Pick<PreviewScopedRow, 'key'>
) {
    return {
        value: '',
        isSecret: false,
        previewValue: null,
        isPreview: false,
        ...overrides,
    } satisfies PreviewScopedRow
}

describe('PROJ-034 preview variable scoping', () => {
    const rows = [
        row({ key: 'PROD_URL', value: 'https://prod.example.com' }),
        row({
            key: 'DATABASE_URL',
            value: 'postgres://prod',
            isSecret: true,
            previewValue: 'postgres://preview',
        }),
        row({ key: 'PREVIEW_ONLY', value: 'only-preview', isPreview: true }),
    ]

    it('a stable environment never sees a preview-only row or an override', () => {
        const selected = selectPreviewEnvironmentVariables(rows, {
            preview: false,
        })
        expect(selected.map((entry) => [entry.row.key, entry.value])).toEqual(
            [
                ['PROD_URL', 'https://prod.example.com'],
                ['DATABASE_URL', 'postgres://prod'],
            ]
        )
        expect(selected.every((entry) => !entry.preview)).toBe(true)
    })

    it('a preview gets the override, keeps the base when there is none, and adds preview-only rows', () => {
        const selected = selectPreviewEnvironmentVariables(rows, {
            preview: true,
        })
        const values = Object.fromEntries(
            selected.map((entry) => [entry.row.key, entry.value])
        )
        expect(values).toEqual({
            PROD_URL: 'https://prod.example.com',
            DATABASE_URL: 'postgres://preview',
            PREVIEW_ONLY: 'only-preview',
        })
        expect(
            selected.filter((entry) => entry.preview).map((e) => e.row.key)
        ).toEqual(['DATABASE_URL', 'PREVIEW_ONLY'])
    })

    it('a fork preview inherits no production value, not even a preview override of one', () => {
        const selected = selectPreviewEnvironmentVariables(rows, {
            preview: true,
            fork: true,
        })
        // The production secret and its override are both gone: the row is not
        // preview-only, so untrusted code gets nothing from it.
        expect(selected.map((entry) => entry.row.key)).toEqual([
            'PREVIEW_ONLY',
        ])
        expect(JSON.stringify(selected)).not.toContain('postgres://')
    })
})
