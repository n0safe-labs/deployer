import { describe, expect, it } from 'vitest'

import {
    providerReferencesInValues,
    referenceGuardMessage,
} from './secrets-provider.reference-index'

describe('secrets provider reference index', () => {
    it('finds only parsed references for the named provider', () => {
        const found = providerReferencesInValues(
            {
                source: 'service',
                id: 'service-1',
                name: 'web',
                values: {
                    DATABASE_PASSWORD: 'vault://secret/prod/database#password',
                    API_TOKEN: 'infisical://prod/api/API_TOKEN',
                    LOOKS_LIKE: 'vault://secret#missing-mount-path',
                    LEGACY: 'secret://vault/prod/database#password',
                    PLAIN: 'hunter2',
                },
            },
            'vault'
        )
        expect(found).toHaveLength(1)
        expect(found[0]).toMatchObject({
            source: 'service',
            id: 'service-1',
            name: 'web',
            key: 'DATABASE_PASSWORD',
            reference: {
                provider: 'vault',
                mount: 'secret',
                path: 'prod/database',
                key: 'password',
            },
        })
    })

    it('finds Infisical references independently', () => {
        const found = providerReferencesInValues(
            {
                source: 'environment-variable',
                id: 'variable-1',
                name: 'all services (API_TOKEN)',
                values: {
                    API_TOKEN: 'infisical://prod/api/API_TOKEN',
                    DATABASE_PASSWORD: 'vault://secret/prod/database#password',
                },
            },
            'infisical'
        )
        expect(found).toHaveLength(1)
        expect(found[0]?.reference).toEqual({
            provider: 'infisical',
            path: '/prod/api',
            key: 'API_TOKEN',
        })
    })

    it('names the dependants in a refusal and never a value', () => {
        const found = providerReferencesInValues(
            {
                source: 'service',
                id: 'service-1',
                name: 'web',
                values: {
                    DATABASE_PASSWORD: 'vault://secret/prod/database#password',
                    API_TOKEN: 'vault://secret/prod/api#token',
                },
            },
            'vault'
        )
        const message = referenceGuardMessage('vault', found)
        expect(message).toContain("service 'web' variable 'DATABASE_PASSWORD'")
        expect(message).toContain("service 'web' variable 'API_TOKEN'")
        expect(message).not.toContain('hunter2')
    })
})
