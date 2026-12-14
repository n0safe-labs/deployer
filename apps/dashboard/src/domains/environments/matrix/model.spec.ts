import { describe, expect, it } from 'vitest'

import type { EnvironmentMatrixView } from './model'
import {
    cellDisplay,
    defaultDisplay,
    findCell,
    formatReplicaBounds,
    groupMatrixRows,
    inheritLabel,
    isMaskedCell,
    isValidReplicaBounds,
    isValidVariableKey,
    parseReplicaBounds,
} from './model'

const view: EnvironmentMatrixView = {
    projectId: 'p1',
    defaults: {
        variables: { LOG_LEVEL: 'info', API_KEY: 'default-key' },
        replicas: { min: 1, max: 2 },
    },
    environments: [
        { id: 'env-prod', name: 'production', kind: 'stable', paused: false },
        { id: 'env-staging', name: 'staging', kind: 'stable', paused: true },
    ],
    rows: [
        {
            key: 'LOG_LEVEL',
            kind: 'variable',
            defaultDisplay: 'info',
            cells: [
                {
                    environmentId: 'env-prod',
                    inherited: false,
                    value: 'debug',
                    effectiveDisplay: 'debug',
                    stored: true,
                },
                {
                    environmentId: 'env-staging',
                    inherited: true,
                    value: null,
                    effectiveDisplay: 'info',
                    stored: false,
                },
            ],
        },
        {
            key: 'API_KEY',
            kind: 'variable',
            defaultDisplay: 'default-key',
            cells: [
                {
                    environmentId: 'env-prod',
                    inherited: false,
                    value: null,
                    effectiveDisplay: '***',
                    stored: true,
                },
                {
                    environmentId: 'env-staging',
                    inherited: true,
                    value: null,
                    effectiveDisplay: 'default-key',
                    stored: false,
                },
            ],
        },
        {
            key: 'replicas',
            kind: 'replicas',
            defaultDisplay: '1..2',
            cells: [
                {
                    environmentId: 'env-prod',
                    inherited: false,
                    value: '{"min":2,"max":5}',
                    effectiveDisplay: '2..5',
                    stored: true,
                },
                {
                    environmentId: 'env-staging',
                    inherited: true,
                    value: null,
                    effectiveDisplay: '1..2',
                    stored: false,
                },
            ],
        },
    ],
    generatedAt: '2026-01-01T00:00:00.000Z',
}

describe('inheritance labels and effective display', () => {
    it('labels a stored cell Override and an inherited cell Inherit', () => {
        const prod = findCell(view, 'LOG_LEVEL', 'env-prod')
        const staging = findCell(view, 'LOG_LEVEL', 'env-staging')
        expect(prod && inheritLabel(prod.cell)).toBe('Override')
        expect(staging && inheritLabel(staging.cell)).toBe('Inherit')
    })

    it('shows the server effective value, never a re-derived one', () => {
        const prod = findCell(view, 'LOG_LEVEL', 'env-prod')
        const staging = findCell(view, 'LOG_LEVEL', 'env-staging')
        expect(prod && cellDisplay(prod.cell)).toBe('debug')
        expect(staging && cellDisplay(staging.cell)).toBe('info')
    })

    it('shows the placeholder for an empty default', () => {
        const row = { ...view.rows[0]!, defaultDisplay: '' }
        expect(defaultDisplay(row)).toBe('—')
        const cell = { ...view.rows[0]!.cells[0]!, effectiveDisplay: '' }
        expect(cellDisplay(cell)).toBe('—')
    })
})

describe('masked secrets', () => {
    it('detects a masked secret cell and shows only the mask', () => {
        const prod = findCell(view, 'API_KEY', 'env-prod')
        expect(prod && isMaskedCell(prod.cell)).toBe(true)
        expect(prod && cellDisplay(prod.cell)).toBe('***')
        expect(prod?.cell.value).toBeNull()
        expect(prod?.cell.stored).toBe(true)
    })

    it('leaves an inherited default display unmasked', () => {
        const staging = findCell(view, 'API_KEY', 'env-staging')
        expect(staging && isMaskedCell(staging.cell)).toBe(false)
        expect(staging && cellDisplay(staging.cell)).toBe('default-key')
    })
})

describe('groupMatrixRows', () => {
    it('orders variables (sorted by key) before replica bounds', () => {
        const groups = groupMatrixRows(view)
        expect(groups.map((group) => group.kind)).toEqual([
            'variable',
            'replicas',
        ])
        expect(groups[0]?.rows.map((row) => row.key)).toEqual([
            'API_KEY',
            'LOG_LEVEL',
        ])
        expect(groups[1]?.rows.map((row) => row.key)).toEqual(['replicas'])
    })

    it('drops empty groups', () => {
        const empty: EnvironmentMatrixView = { ...view, rows: [] }
        expect(groupMatrixRows(empty)).toEqual([])
    })
})

describe('replica bounds grammar', () => {
    it('formats and parses min..max, and a single count', () => {
        expect(formatReplicaBounds({ min: 2, max: 5 })).toBe('2..5')
        expect(parseReplicaBounds('2..5')).toEqual({ min: 2, max: 5 })
        expect(parseReplicaBounds(' 3 ')).toEqual({ min: 3, max: 3 })
        expect(parseReplicaBounds('two..five')).toBeNull()
        expect(parseReplicaBounds('')).toBeNull()
    })

    it('mirrors the service range rule', () => {
        expect(isValidReplicaBounds({ min: 0, max: 100 })).toBe(true)
        expect(isValidReplicaBounds({ min: 3, max: 1 })).toBe(false)
        expect(isValidReplicaBounds({ min: -1, max: 1 })).toBe(false)
        expect(isValidReplicaBounds({ min: 0, max: 101 })).toBe(false)
    })
})

describe('isValidVariableKey', () => {
    it('accepts POSIX-style names and refuses the rest', () => {
        expect(isValidVariableKey('LOG_LEVEL')).toBe(true)
        expect(isValidVariableKey('_x9')).toBe(true)
        expect(isValidVariableKey('9LIVES')).toBe(false)
        expect(isValidVariableKey('has-dash')).toBe(false)
        expect(isValidVariableKey('')).toBe(false)
    })
})
