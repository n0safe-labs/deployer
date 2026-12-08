import { describe, expect, it } from 'vitest'

import {
    credentialRoleOf,
    credentialScopeOf,
    scopesOfStatement,
    statementOfScopes,
} from './api-key.utils'

describe('api key scope encoding', () => {
    it('round-trips catalogue permissions through Better Auth’s statement map', () => {
        const scopes = ['project:read', 'project:deploy', 'service:read']
        const statement = statementOfScopes(scopes)

        expect(statement).toEqual({
            project: ['read', 'deploy'],
            service: ['read'],
        })
        expect(scopesOfStatement(statement).sort()).toEqual([...scopes].sort())
    })

    it('drops malformed entries instead of widening the key', () => {
        expect(statementOfScopes(['deploy', ':read', 'project:'])).toEqual({})
        expect(scopesOfStatement({ project: 'read' })).toEqual([])
        expect(scopesOfStatement(null)).toEqual([])
    })

    it('reads the capability ceiling, and treats a legacy row as having none', () => {
        expect(
            credentialRoleOf(JSON.parse('{"credentialRole":"viewer"}'))
        ).toBe('viewer')
        expect(credentialRoleOf(null)).toBeNull()
        expect(credentialRoleOf('not json')).toBeNull()
        expect(credentialRoleOf({})).toBeNull()
    })

    it('reads a project/environment label and falls back to platform', () => {
        expect(
            credentialScopeOf({
                credentialScope: { type: 'project', projectId: 'p1' },
            })
        ).toEqual({ type: 'project', projectId: 'p1', environmentId: null })
        expect(
            credentialScopeOf({
                credentialScope: {
                    type: 'environment',
                    projectId: 'p1',
                    environmentId: 'e1',
                },
            })
        ).toEqual({
            type: 'environment',
            projectId: 'p1',
            environmentId: 'e1',
        })
        expect(credentialScopeOf({})).toEqual({
            type: 'platform',
            projectId: null,
            environmentId: null,
        })
        // A scope without its id cannot narrow anything; it reads as platform.
        expect(
            credentialScopeOf({
                credentialScope: { type: 'environment', projectId: 'p1' },
            }).type
        ).toBe('platform')
    })
})
