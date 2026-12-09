import { describe, expect, it } from 'vitest'

import {
    resolveRuntimeLogRetention,
    RUNTIME_LOG_MAX_ROWS,
    RUNTIME_LOG_MAX_ROWS_ENV,
    RUNTIME_LOG_RETENTION_DAYS,
    RUNTIME_LOG_RETENTION_DAYS_ENV,
} from './logs.parse'

describe('the runtime log retention resolution', () => {
    it('uses the default window when no row and no environment value exist', () => {
        expect(resolveRuntimeLogRetention(null, {})).toEqual({
            enabled: true,
            days: RUNTIME_LOG_RETENTION_DAYS,
            maxRows: RUNTIME_LOG_MAX_ROWS,
            source: 'default',
            configurationError: null,
        })
    })

    it('lets a stored row win over the environment', () => {
        const resolved = resolveRuntimeLogRetention(
            { enabled: true, retentionDays: 30, maxRows: 50_000 },
            {
                [RUNTIME_LOG_RETENTION_DAYS_ENV]: '90',
                [RUNTIME_LOG_MAX_ROWS_ENV]: '100000',
            }
        )
        expect(resolved).toMatchObject({
            source: 'policy',
            enabled: true,
            days: 30,
            maxRows: 50_000,
            configurationError: null,
        })
    })

    it('uses the environment only when the row is absent', () => {
        expect(
            resolveRuntimeLogRetention(null, {
                [RUNTIME_LOG_RETENTION_DAYS_ENV]: '14',
                [RUNTIME_LOG_MAX_ROWS_ENV]: '250000',
            })
        ).toMatchObject({
            source: 'environment',
            days: 14,
            maxRows: 250_000,
            configurationError: null,
        })
    })

    it('falls back to defaults and reports an out-of-bounds stored row', () => {
        const resolved = resolveRuntimeLogRetention(
            { enabled: true, retentionDays: 6, maxRows: 9_000 },
            {}
        )
        expect(resolved).toMatchObject({
            source: 'policy',
            days: RUNTIME_LOG_RETENTION_DAYS,
            maxRows: RUNTIME_LOG_MAX_ROWS,
        })
        expect(resolved.configurationError).toContain('between 7 and 3650')
        expect(resolved.configurationError).toContain(
            'between 10000 and 5000000'
        )
    })

    it('keeps a disabled row disabled without changing its parsed window', () => {
        expect(
            resolveRuntimeLogRetention(
                { enabled: false, retentionDays: 30, maxRows: 100_000 },
                {}
            )
        ).toMatchObject({
            source: 'policy',
            enabled: false,
            days: 30,
            maxRows: 100_000,
        })
    })

    it('reports a malformed environment value and keeps the default', () => {
        const resolved = resolveRuntimeLogRetention(null, {
            [RUNTIME_LOG_RETENTION_DAYS_ENV]: 'soon',
        })
        expect(resolved).toMatchObject({
            source: 'environment',
            days: RUNTIME_LOG_RETENTION_DAYS,
            maxRows: RUNTIME_LOG_MAX_ROWS,
        })
        expect(resolved.configurationError).toContain('whole number')
    })
})
