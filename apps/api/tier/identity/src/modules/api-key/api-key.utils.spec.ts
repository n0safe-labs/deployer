import { describe, expect, it } from 'vitest'

import {
    credentialRoleOf,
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
        expect(scopesOfStatement(statement).sort()).toEqual(
            [...scopes].sort()
        )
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
})
