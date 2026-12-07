import { describe, expect, it } from 'vitest'

import { toSetupDraft } from './draft'

/**
 * The draft is written to `sessionStorage`, so this is the one thing that must
 * never be wrong: a password kept here outlives the install in a tab the
 * operator may leave open. These tests pin the redaction, not the formatting.
 */
describe('toSetupDraft', () => {
    it('keeps the choice and drops every secret', () => {
        const draft = toSetupDraft({
            strategy: 'local',
            name: 'ada',
            email: 'ada@example.com',
            password: 'correct horse battery staple',
            existingDatabaseUrl:
                'postgres://admin:s3cret@db.internal:5432/workspace?sslmode=require',
            serverUrl: 'https://setup.example.com',
            swarm: {
                mode: 'create',
                policy: 'auto',
                joinToken: 'swmtkn-1-secret',
                joinAddrs: [],
                advertiseAddr: '10.0.0.5',
            },
            managedWeb: 'managed',
        })

        const serialised = JSON.stringify(draft)
        expect(serialised).not.toContain('correct horse')
        expect(serialised).not.toContain('s3cret')
        expect(serialised).not.toContain('swmtkn-1-secret')
        expect(serialised).not.toContain('admin:')

        expect(draft.adminEmail).toBe('ada@example.com')
        expect(draft.database).toEqual({
            mode: 'existing',
            host: 'db.internal:5432',
            database: 'workspace',
        })
        expect(draft.cluster).toMatchObject({
            mode: 'create',
            policy: 'auto',
            advertiseAddr: '10.0.0.5',
        })
        expect(draft.managedWeb).toBe('managed')
    })

    it('a remote join brings a role, never the join token', () => {
        const draft = toSetupDraft({
            strategy: 'remote',
            token: 'grant-token',
            meshJoinToken: 'agent-token',
            serverUrl: 'https://setup.example.com',
            swarm: { policy: 'worker', joinToken: 'swmtkn-join' },
        })

        expect(JSON.stringify(draft)).not.toContain('grant-token')
        expect(JSON.stringify(draft)).not.toContain('agent-token')
        expect(JSON.stringify(draft)).not.toContain('swmtkn-join')
        expect(draft.strategy).toBe('remote')
        expect(draft.cluster).toMatchObject({ mode: 'join', policy: 'worker' })
        expect(draft.adminEmail).toBeUndefined()
    })

    it('leaves the managed database unnamed rather than inventing a host', () => {
        const draft = toSetupDraft({
            strategy: 'local',
            name: 'ada',
            email: 'ada@example.com',
            password: 'password123',
            serverUrl: 'https://setup.example.com',
        })

        expect(draft.database).toEqual({
            mode: 'managed',
            host: 'managed',
            database: '',
        })
        expect(draft.managedWeb).toBeUndefined()
    })
})
