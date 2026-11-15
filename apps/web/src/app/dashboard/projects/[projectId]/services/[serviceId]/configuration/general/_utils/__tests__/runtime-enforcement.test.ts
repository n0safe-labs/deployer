import { describe, expect, it } from 'vitest'

import {
    ENFORCED_RUNTIME_FIELDS,
    NOT_ENFORCED_LABEL,
    isRuntimeFieldEnforced,
    runtimeFieldRows,
} from '../runtime-enforcement'

describe('runtimeFieldRows', () => {
    it('covers exactly the runtime fields the service contract has', () => {
        const rows = runtimeFieldRows()
        expect(rows.map((row) => row.id)).toEqual([
            'memory',
            'cpu',
            'storage',
            'healthCheckPath',
            'healthCheckInterval',
            'healthCheckTimeout',
            'healthCheckRetries',
        ])
        // No restart policy: the contract has no such field.
        expect(rows.map((row) => row.id)).not.toContain('restartPolicy')
    })

    it('labels every stored field "Not enforced yet" by default', () => {
        const rows = runtimeFieldRows()

        expect(ENFORCED_RUNTIME_FIELDS).toEqual([])
        expect(NOT_ENFORCED_LABEL).toBe('Not enforced yet')
        expect(rows.every((row) => !row.enforced)).toBe(true)
        expect(rows.every((row) => row.reason.trim().length > 0)).toBe(true)
    })

    it('marks only the fields named as enforced', () => {
        const rows = runtimeFieldRows(['memory'])

        expect(rows.find((row) => row.id === 'memory')?.enforced).toBe(true)
        expect(
            rows
                .filter((row) => row.id !== 'memory')
                .every((row) => !row.enforced)
        ).toBe(true)
        expect(isRuntimeFieldEnforced('memory', ['memory'])).toBe(true)
        expect(isRuntimeFieldEnforced('cpu', ['memory'])).toBe(false)
    })
})
