import { describe, expect, it } from 'vitest'

import {
    maskEnvironmentVariable,
    resolveEnvironmentVariables,
} from './environment-variable-resolution'

/**
 * The resolution order is a product rule, not an implementation detail: it is what
 * the editor's "source" column claims. These asserts pin the order and the
 * guarantee that a secret's plaintext never appears in a resolution.
 */
describe('resolveEnvironmentVariables', () => {
    it('resolves project → environment → service, last layer wins, with its source', () => {
        const resolved = resolveEnvironmentVariables({
            project: {
                SHARED: 'from-project',
                PROJECT_ONLY: 'p',
            },
            environment: [
                { key: 'SHARED', value: 'from-environment' },
                { key: 'ENV_ONLY', value: 'e' },
            ],
            service: {
                SHARED: 'from-service',
                SERVICE_ONLY: 's',
            },
        })

        const byKey = Object.fromEntries(
            resolved.map((entry) => [entry.key, entry])
        )

        expect(byKey.SHARED).toEqual({
            key: 'SHARED',
            value: 'from-service',
            isSecret: false,
            source: 'service',
        })
        expect(byKey.PROJECT_ONLY?.source).toBe('project')
        expect(byKey.ENV_ONLY?.source).toBe('environment')
        expect(byKey.SERVICE_ONLY?.source).toBe('service')
        // Sorted by key: the editor table renders it, so the order is part of the answer.
        expect(resolved.map((entry) => entry.key)).toEqual([
            'ENV_ONLY',
            'PROJECT_ONLY',
            'SERVICE_ONLY',
            'SHARED',
        ])
    })

    it('answers the environment view when no service layer is given', () => {
        const resolved = resolveEnvironmentVariables({
            project: { SHARED: 'from-project' },
            environment: [{ key: 'SHARED', value: 'from-environment' }],
        })

        expect(resolved).toEqual([
            {
                key: 'SHARED',
                value: 'from-environment',
                isSecret: false,
                source: 'environment',
            },
        ])
    })

    it('never carries a secret value, in any layer', () => {
        const resolved = resolveEnvironmentVariables({
            environment: [
                {
                    key: 'DATABASE_URL',
                    value: 'postgres://user:pw@db',
                    isSecret: true,
                },
                { key: 'LOG_LEVEL', value: 'debug' },
            ],
        })

        const byKey = Object.fromEntries(
            resolved.map((entry) => [entry.key, entry])
        )
        expect(byKey.DATABASE_URL).toEqual({
            key: 'DATABASE_URL',
            value: null,
            isSecret: true,
            source: 'environment',
        })
        expect(JSON.stringify(resolved)).not.toContain('postgres://user:pw@db')
    })

    it('treats an empty environment as empty, not as a hole in the chain', () => {
        expect(
            resolveEnvironmentVariables({ project: null, environment: [] })
        ).toEqual([])
    })
})

describe('maskEnvironmentVariable', () => {
    const updatedAt = new Date('2026-11-18T10:00:00.000Z')

    it('returns the plaintext of a non-secret row', () => {
        expect(
            maskEnvironmentVariable({
                id: 'var-1',
                key: 'LOG_LEVEL',
                value: 'debug',
                isSecret: false,
                description: null,
                category: null,
                updatedAt,
            })
        ).toEqual({
            id: 'var-1',
            key: 'LOG_LEVEL',
            value: 'debug',
            isSecret: false,
            hasValue: true,
            description: null,
            category: null,
            updatedAt: '2026-11-18T10:00:00.000Z',
        })
    })

    it('returns null instead of a secret, and still says it is set', () => {
        const masked = maskEnvironmentVariable({
            id: 'var-2',
            key: 'DATABASE_URL',
            value: 'postgres://user:pw@db',
            isSecret: true,
            description: 'primary',
            category: 'database',
            updatedAt,
        })

        expect(masked.value).toBeNull()
        expect(masked.isSecret).toBe(true)
        expect(masked.hasValue).toBe(true)
        expect(JSON.stringify(masked)).not.toContain('postgres://user:pw@db')
    })
})
