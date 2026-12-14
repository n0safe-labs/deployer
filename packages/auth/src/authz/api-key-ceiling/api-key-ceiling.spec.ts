import { describe, expect, it } from 'vitest'

import {
    apiKeyCredential,
    cappedApiKeyRole,
    credentialAllows,
    credentialCeilingOf,
    credentialRoleOfMetadata,
    credentialScopeOfMetadata,
    permissionsOfStatement,
} from './api-key-ceiling'

describe('cappedApiKeyRole', () => {
    it('downgrades a key below its owner', () => {
        expect(cappedApiKeyRole('superAdmin', 'viewer')).toBe('viewer')
        expect(cappedApiKeyRole('admin', 'operator')).toBe('operator')
    })

    it('never widens the owner', () => {
        expect(cappedApiKeyRole('viewer', 'superAdmin')).toBeNull()
        expect(cappedApiKeyRole('viewer', 'viewer')).toBeNull()
    })

    it('caps a legacy key (no recorded ceiling) at the default role', () => {
        expect(cappedApiKeyRole('superAdmin', null)).toBe('user')
        expect(cappedApiKeyRole('operator', null)).toBe('user')
    })

    it('leaves an account already below the cap alone', () => {
        expect(cappedApiKeyRole('user', 'viewer')).toBeNull()
        expect(cappedApiKeyRole(null, null)).toBeNull()
    })
})

describe('api-key credential facts', () => {
    const metadata = {
        credentialRole: 'viewer',
        credentialScope: {
            type: 'environment',
            projectId: 'p-1',
            environmentId: 'e-1',
        },
    }

    it('reads the role and scope the identity service recorded', () => {
        expect(credentialRoleOfMetadata(metadata)).toBe('viewer')
        expect(credentialScopeOfMetadata(metadata)).toEqual({
            type: 'environment',
            projectId: 'p-1',
            environmentId: 'e-1',
        })
        expect(credentialScopeOfMetadata(null)).toEqual({ type: 'platform' })
    })

    it('flattens the stored statement map and drops unknown permissions', () => {
        expect(
            permissionsOfStatement({ project: ['read'], user: ['list'] })
        ).toEqual(['project:read', 'user:list'])

        const credential = apiKeyCredential({
            metadata,
            permissions: ['project:read', 'not:a:permission'],
        })
        expect(credential.permissions).toEqual(['project:read'])
    })

    it('allows only inside the recorded scope and permission set', () => {
        const credential = apiKeyCredential({
            metadata,
            permissions: ['project:read'],
        })

        expect(
            credentialAllows({
                credential,
                permission: 'project:read',
                scope: { kind: 'environment', id: 'e-1' },
            })
        ).toBe(true)
        expect(
            credentialAllows({
                credential,
                permission: 'project:read',
                scope: { kind: 'environment', id: 'e-2' },
            })
        ).toBe(false)
        expect(
            credentialAllows({
                credential,
                permission: 'user:list',
                scope: { kind: 'environment', id: 'e-1' },
            })
        ).toBe(false)
    })

    it('turns the credential into a ceiling with the matching scope', () => {
        expect(
            credentialCeilingOf(
                apiKeyCredential({
                    metadata: {
                        credentialScope: { type: 'project', projectId: 'p-1' },
                    },
                    permissions: ['project:read'],
                })
            )
        ).toEqual({
            kind: 'scoped',
            permissions: ['project:read'],
            scopes: [{ kind: 'project', id: 'p-1' }],
        })
    })
})
