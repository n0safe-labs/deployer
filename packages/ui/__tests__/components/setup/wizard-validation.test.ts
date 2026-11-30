import { describe, expect, it } from 'vitest'

import {
    accountProblems,
    sentence,
    startBlockers,
    type StartInput,
} from '@deployer/ui/components/setup/wizard-validation'

const validLocal: StartInput['local'] = {
    username: 'admin',
    email: 'admin@example.com',
    password: 'Tr0ub4dor&3x',
    dbMode: 'managed',
    dbUrl: '',
}

describe('accountProblems', () => {
    it('names everything missing from an empty account', () => {
        expect(
            accountProblems({ username: '', email: '', password: '' })
        ).toEqual([
            'a username (3+ characters)',
            'a valid email',
            'a password (8+ characters)',
        ])
    })

    it('is empty for a complete account', () => {
        expect(
            accountProblems({
                username: 'admin',
                email: 'admin@example.com',
                password: 'longenough',
            })
        ).toEqual([])
    })

    it('does not count surrounding spaces as a username', () => {
        expect(
            accountProblems({
                username: '  a ',
                email: 'admin@example.com',
                password: 'longenough',
            })
        ).toEqual(['a username (3+ characters)'])
    })

    it('rejects an email without a domain', () => {
        expect(
            accountProblems({
                username: 'admin',
                email: 'admin@',
                password: 'longenough',
            })
        ).toEqual(['a valid email'])
    })
})

describe('startBlockers', () => {
    it('blocks until a mode is chosen', () => {
        expect(
            startBlockers({ mode: null, remoteToken: '', local: validLocal })
        ).toEqual(['a choice of how to start'])
    })

    it('needs a join token to join a cluster', () => {
        expect(
            startBlockers({
                mode: 'remote',
                remoteToken: '   ',
                local: validLocal,
            })
        ).toEqual(['the join token'])
        expect(
            startBlockers({
                mode: 'remote',
                remoteToken: 'SWMTKN-1-abc',
                local: validLocal,
            })
        ).toEqual([])
    })

    it('does not ask a joining node for an admin account', () => {
        expect(
            startBlockers({
                mode: 'remote',
                remoteToken: 'SWMTKN-1-abc',
                local: { ...validLocal, username: '', email: '', password: '' },
            })
        ).toEqual([])
    })

    it('lets a complete local install start', () => {
        expect(
            startBlockers({ mode: 'local', remoteToken: '', local: validLocal })
        ).toEqual([])
    })

    it('blocks a local install with a missing account field', () => {
        expect(
            startBlockers({
                mode: 'local',
                remoteToken: '',
                local: { ...validLocal, password: 'short' },
            })
        ).toEqual(['a password (8+ characters)'])
    })

    it('needs a connection string for an existing database', () => {
        expect(
            startBlockers({
                mode: 'local',
                remoteToken: '',
                local: { ...validLocal, dbMode: 'existing', dbUrl: '  ' },
            })
        ).toEqual(['the database connection string'])
    })
})

describe('sentence', () => {
    it('joins a list the way a person would say it', () => {
        expect(sentence([])).toBe('')
        expect(sentence(['a'])).toBe('a')
        expect(sentence(['a', 'b'])).toBe('a and b')
        expect(sentence(['a', 'b', 'c'])).toBe('a, b and c')
    })
})
