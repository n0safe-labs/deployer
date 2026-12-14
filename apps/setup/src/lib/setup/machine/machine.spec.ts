import { describe, expect, it } from 'vitest'

import {
    buildTrigger,
    draftFromSaved,
    emptyDraft,
    initialState,
    reduce,
    startBlockers,
    stepProblem,
    stepsFor,
    type Draft,
    type State,
} from './machine'

const completeLocal = (): Draft => ({
    ...emptyDraft(),
    mode: 'local',
    account: {
        username: 'admin',
        email: 'admin@example.com',
        password: 'Tr0ub4dor&3x',
    },
})

const at = (step: State['step'], draft: Draft): State => ({ draft, step })

describe('stepsFor', () => {
    it('knows only the first step until a path is chosen', () => {
        expect(stepsFor(null)).toEqual(['start'])
    })

    it('lists each path in order', () => {
        expect(stepsFor('local')).toEqual([
            'start',
            'server',
            'database',
            'account',
            'review',
        ])
        expect(stepsFor('remote')).toEqual(['start', 'join', 'review'])
    })
})

describe('reduce: moving between steps', () => {
    it('does not leave the first step without a choice', () => {
        const state = reduce(initialState(), { type: 'next' })
        expect(state.step).toBe('start')
    })

    it('follows the chosen path', () => {
        let state = initialState()
        state = reduce(state, { type: 'choose-mode', mode: 'remote' })
        state = reduce(state, { type: 'next' })
        expect(state.step).toBe('join')
    })

    it('gives each path its own default role', () => {
        const remote = reduce(initialState(), {
            type: 'choose-mode',
            mode: 'remote',
        })
        expect(remote.draft.policy).toBe('worker')
        const local = reduce(remote, { type: 'choose-mode', mode: 'local' })
        expect(local.draft.policy).toBe('auto')
    })

    it('refuses to advance past the account step while it is incomplete', () => {
        const draft = completeLocal()
        draft.account.password = 'short'
        const state = reduce(at('account', draft), { type: 'next' })
        expect(state.step).toBe('account')
    })

    it('advances once the account is complete', () => {
        const state = reduce(at('account', completeLocal()), { type: 'next' })
        expect(state.step).toBe('review')
    })

    it('refuses an empty or malformed existing database', () => {
        const draft = completeLocal()
        draft.database = { mode: 'existing', url: '  ' }
        expect(reduce(at('database', draft), { type: 'next' }).step).toBe(
            'database'
        )
        draft.database = { mode: 'existing', url: 'mysql://h/db' }
        expect(reduce(at('database', draft), { type: 'next' }).step).toBe(
            'database'
        )
        draft.database = { mode: 'existing', url: 'postgresql://u:p@h/db' }
        expect(reduce(at('database', draft), { type: 'next' }).step).toBe(
            'account'
        )
    })

    it('needs a join token that survives a basic check', () => {
        const draft: Draft = { ...emptyDraft(), mode: 'remote', token: '' }
        expect(reduce(at('join', draft), { type: 'next' }).step).toBe('join')
        draft.token = 'two words'
        expect(reduce(at('join', draft), { type: 'next' }).step).toBe('join')
        // The token and the role share one screen, so a valid token goes straight to the review.
        draft.token = 'SWMTKN-1-abcdefghijklmnopqrstuvwxyz'
        expect(reduce(at('join', draft), { type: 'next' }).step).toBe('review')
    })

    it('goes back, and never past the first step', () => {
        const state = reduce(at('server', completeLocal()), { type: 'back' })
        expect(state.step).toBe('start')
        expect(reduce(state, { type: 'back' }).step).toBe('start')
    })

    it('only jumps backwards', () => {
        const draft = completeLocal()
        const back = reduce(at('account', draft), {
            type: 'go',
            step: 'server',
        })
        expect(back.step).toBe('server')
        const forward = reduce(at('server', draft), {
            type: 'go',
            step: 'review',
        })
        expect(forward.step).toBe('server')
    })

    it('keeps the answers when the operator goes back', () => {
        const draft = completeLocal()
        const state = reduce(at('review', draft), { type: 'go', step: 'start' })
        expect(state.draft).toEqual(draft)
    })
})

describe('stepProblem', () => {
    it('explains what the account step still needs', () => {
        expect(stepProblem('account', completeLocal())).toBeNull()
        const draft = completeLocal()
        draft.account = { username: '', email: '', password: '' }
        expect(stepProblem('account', draft)).toBe(
            'Still needed: a username (3+ characters), a valid email, a password (8+ characters).'
        )
    })
})

describe('startBlockers and buildTrigger', () => {
    it('blocks an install with nothing chosen', () => {
        expect(startBlockers(emptyDraft())).toEqual([
            'a choice of how to start',
        ])
        expect(buildTrigger(emptyDraft(), 'http://setup.test')).toBeNull()
    })

    it('blocks a local install with a missing account field', () => {
        const draft = completeLocal()
        draft.account.email = ''
        expect(startBlockers(draft)).toEqual(['a valid email'])
        expect(buildTrigger(draft, 'http://setup.test')).toBeNull()
    })

    it('builds a founding trigger for a complete local draft', () => {
        const trigger = buildTrigger(completeLocal(), 'http://setup.test')
        expect(trigger).toMatchObject({
            strategy: 'local',
            name: 'admin',
            email: 'admin@example.com',
            serverUrl: 'http://setup.test',
            existingDatabaseUrl: undefined,
            managedWeb: 'managed',
            swarm: { mode: 'create', policy: 'auto', advertiseAddr: null },
        })
    })

    it('passes an existing database through, trimmed', () => {
        const draft = completeLocal()
        draft.database = { mode: 'existing', url: ' postgresql://u:p@h/db ' }
        expect(buildTrigger(draft, 'http://setup.test')).toMatchObject({
            existingDatabaseUrl: 'postgresql://u:p@h/db',
        })
    })

    it('builds a join trigger from the token and role', () => {
        const draft: Draft = {
            ...emptyDraft(),
            mode: 'remote',
            policy: 'worker',
            token: '  SWMTKN-1-abcdefghijklmnopqrstuvwxyz ',
        }
        expect(buildTrigger(draft, 'http://setup.test')).toEqual({
            strategy: 'remote',
            token: 'SWMTKN-1-abcdefghijklmnopqrstuvwxyz',
            serverUrl: 'http://setup.test',
            swarm: { policy: 'worker', joinToken: null },
            managedWeb: 'managed',
        })
    })

    it('does not ask a joining node for an admin account', () => {
        const draft: Draft = {
            ...emptyDraft(),
            mode: 'remote',
            token: 'SWMTKN-1-abcdefghijklmnopqrstuvwxyz',
        }
        expect(startBlockers(draft)).toEqual([])
    })
})

describe('draftFromSaved', () => {
    it('starts empty when nothing was saved', () => {
        expect(draftFromSaved(null)).toEqual(emptyDraft())
    })

    it('restores the non-secret answers and never a password or token', () => {
        const draft = draftFromSaved({
            strategy: 'local',
            adminName: 'admin',
            adminEmail: 'admin@example.com',
            database: { mode: 'existing' },
            cluster: { policy: 'manager', advertiseAddr: '10.0.0.5:2377' },
            managedWeb: 'api-only',
        })
        expect(draft).toMatchObject({
            mode: 'local',
            policy: 'manager',
            advertiseAddr: '10.0.0.5:2377',
            dashboard: 'api-only',
            database: { mode: 'existing', url: '' },
            account: {
                username: 'admin',
                email: 'admin@example.com',
                password: '',
            },
            token: '',
        })
    })

    it('ignores a role it does not know', () => {
        const draft = draftFromSaved({
            strategy: 'remote',
            cluster: { policy: 'overlord', advertiseAddr: null },
        })
        expect(draft.policy).toBe('worker')
    })
})
