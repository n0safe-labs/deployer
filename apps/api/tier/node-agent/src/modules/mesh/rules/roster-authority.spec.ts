import { describe, expect, it } from 'vitest'

import {
    CAP_ADMIT,
    CAP_REVOKE,
    ROSTER_AUTHORITY_SETTING,
    capabilitiesOf,
    blockEntryAuthorized,
    cosignVerdict,
    mayInitiateRevoke,
    mayWriteSetting,
    parseRosterAuthority,
    revocationQuorum,
    settingCapability,
} from './roster-authority'

const policy = (overrides: Record<string, unknown> = {}) =>
    parseRosterAuthority(
        JSON.stringify({
            version: 1,
            capabilities: {
                admin: [CAP_ADMIT, CAP_REVOKE, 'settings:*'],
                operator: [CAP_REVOKE, 'settings:node'],
                worker: ['settings:node'],
            },
            quorum: { revoke: 2 },
            ...overrides,
        })
    )

describe('roster authority (IDEA-004)', () => {
    it('treats an absent policy as a legacy roster: everything is allowed', () => {
        const state = parseRosterAuthority(undefined)
        expect(state).toEqual({ kind: 'absent' })
        expect(mayWriteSetting(state, 'anyone', 'node.doors')).toBe(true)
        expect(mayInitiateRevoke(state, 'anyone', 'someone')).toBe(true)
        expect(revocationQuorum(state, 'someone')).toBe(1)
        expect(cosignVerdict(state, 'anyone', 'anyone', 'someone')).toEqual({
            approve: true,
            reason: null,
        })
    })

    it('fails closed on malformed or unreadable policy', () => {
        const state = parseRosterAuthority('{not-json')
        expect(state.kind).toBe('invalid')
        expect(mayWriteSetting(state, 'admin', 'node.doors')).toBe(false)
        expect(mayInitiateRevoke(state, 'admin', 'worker')).toBe(false)
        expect(cosignVerdict(state, 'admin', 'admin', 'worker')).toEqual({
            approve: false,
            reason: 'roster authority is unreadable',
        })
    })

    it('maps a setting to its prefix capability', () => {
        expect(settingCapability('node.doors')).toBe('settings:node')
        expect(settingCapability('roster.authority')).toBe('settings:roster')
        expect(settingCapability('node')).toBe('settings:node')
    })

    it('lets a member write only the prefixes its capability names', () => {
        const state = policy()
        expect(mayWriteSetting(state, 'operator', 'node.doors')).toBe(true)
        expect(mayWriteSetting(state, 'worker', 'node.doors')).toBe(true)
        expect(mayWriteSetting(state, 'worker', 'ingress.lanes')).toBe(false)
        expect(mayWriteSetting(state, 'admin', 'ingress.lanes')).toBe(true)
        expect(mayWriteSetting(state, 'admin', ROSTER_AUTHORITY_SETTING)).toBe(
            true
        )
        expect(
            mayWriteSetting(state, 'operator', ROSTER_AUTHORITY_SETTING)
        ).toBe(false)
        expect(capabilitiesOf(state, 'nobody')).toEqual([])
    })

    it('requires admit to revoke an admitter, and a quorum only then', () => {
        const state = policy()
        // An operator may revoke a worker directly.
        expect(mayInitiateRevoke(state, 'operator', 'worker')).toBe(true)
        expect(revocationQuorum(state, 'worker')).toBe(1)
        // An operator may NOT revoke an admin.
        expect(mayInitiateRevoke(state, 'operator', 'admin')).toBe(false)
        expect(revocationQuorum(state, 'admin')).toBe(2)
        // A worker may not revoke anyone.
        expect(mayInitiateRevoke(state, 'worker', 'worker')).toBe(false)
        expect(mayInitiateRevoke(state, 'admin', 'admin')).toBe(true)
    })

    it('refuses a cosign from a member that holds no revoke capability', () => {
        const state = policy()
        expect(cosignVerdict(state, 'worker', 'admin', 'admin')).toEqual({
            approve: false,
            reason: 'worker holds no revoke capability',
        })
        expect(cosignVerdict(state, 'operator', 'operator', 'worker')).toEqual({
            approve: true,
            reason: null,
        })
        expect(cosignVerdict(state, 'operator', 'operator', 'admin')).toEqual({
            approve: false,
            reason: 'operator may not revoke admin',
        })
    })

    describe('replicated block entries (F-11)', () => {
        const entry = (overrides: Record<string, unknown> = {}) => ({
            nodeId: 'worker',
            by: 'operator',
            approvedBy: [] as readonly string[],
            ...overrides,
        })

        it('applies whatever a legacy roster carries, and refuses everything when the policy is invalid', () => {
            expect(
                blockEntryAuthorized(parseRosterAuthority(undefined), entry())
            ).toBe(true)
            expect(
                blockEntryAuthorized(parseRosterAuthority('{not-json'), entry())
            ).toBe(false)
        })

        it('accepts a block from a writer allowed to revoke the subject, and refuses one from a member that is not', () => {
            const state = policy()
            expect(blockEntryAuthorized(state, entry())).toBe(true)
            expect(blockEntryAuthorized(state, entry({ by: 'worker' }))).toBe(
                false
            )
        })

        it('needs the policy quorum of distinct capable cosigners to block an admitter', () => {
            const state = policy()
            // A single operator may not cut off an admin, whatever it claims.
            expect(
                blockEntryAuthorized(
                    state,
                    entry({ nodeId: 'admin', by: 'admin', approvedBy: [] })
                )
            ).toBe(false)
            // One capable cosigner makes the quorum of two: the writer plus the operator.
            expect(
                blockEntryAuthorized(
                    state,
                    entry({
                        nodeId: 'admin',
                        by: 'admin',
                        approvedBy: ['operator'],
                    })
                )
            ).toBe(true)
            // A cosigner that holds no revoke capability does not count.
            expect(
                blockEntryAuthorized(
                    state,
                    entry({
                        nodeId: 'admin',
                        by: 'admin',
                        approvedBy: ['worker'],
                    })
                )
            ).toBe(false)
        })

        it('lets the same authority lift a block, and nobody else', () => {
            const state = policy()
            // Unblocking is authorized by the same rule: a member may only lift what it could have written.
            expect(mayInitiateRevoke(state, 'operator', 'worker')).toBe(true)
            expect(mayInitiateRevoke(state, 'worker', 'worker')).toBe(false)
            expect(
                mayInitiateRevoke(
                    parseRosterAuthority(undefined),
                    'anyone',
                    'x'
                )
            ).toBe(true)
            expect(
                mayInitiateRevoke(
                    parseRosterAuthority('{not-json'),
                    'admin',
                    'x'
                )
            ).toBe(false)
        })
    })
})
