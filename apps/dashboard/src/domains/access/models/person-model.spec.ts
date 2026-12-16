import { describe, expect, it } from 'vitest'

import {
    mayAdministerPerson,
    mayImpersonatePerson,
    mayRevokeAllSessions,
} from './person-model'

const admin = { role: 'admin', rank: 2, administrator: true }

describe('mayAdministerPerson', () => {
    it('refuses anyone who is not a platform administrator', () => {
        expect(
            mayAdministerPerson(
                { role: 'operator', rank: 1, administrator: false },
                { roleRank: 0, isYou: false }
            )
        ).toBe(false)
        expect(
            mayAdministerPerson(undefined, { roleRank: 0, isYou: false })
        ).toBe(true)
    })

    it('requires a strictly lower target rank for a non-root administrator', () => {
        expect(mayAdministerPerson(admin, { roleRank: 1, isYou: false })).toBe(
            true
        )
        expect(mayAdministerPerson(admin, { roleRank: 2, isYou: false })).toBe(
            false
        )
        expect(mayAdministerPerson(admin, { roleRank: 3, isYou: false })).toBe(
            false
        )
    })

    it('lets the root role act on a peer, matching the server rule', () => {
        expect(
            mayAdministerPerson(
                { role: 'superAdmin', rank: 3, administrator: true },
                { roleRank: 3, isYou: false }
            )
        ).toBe(true)
    })

    it('never offers a person an action on themselves', () => {
        expect(
            mayAdministerPerson(
                { role: 'superAdmin', rank: 3, administrator: true },
                { roleRank: 3, isYou: true }
            )
        ).toBe(false)
    })

    it('keeps the control when a rank could not be read', () => {
        expect(
            mayAdministerPerson(
                { role: 'admin', rank: null, administrator: true },
                { roleRank: 1, isYou: false }
            )
        ).toBe(true)
        expect(
            mayAdministerPerson(admin, { roleRank: null, isYou: false })
        ).toBe(true)
    })
})

describe('mayRevokeAllSessions', () => {
    it('needs the session:delete capability, rank over the target and step-up', () => {
        expect(
            mayRevokeAllSessions({
                viewer: admin,
                target: { roleRank: 1, isYou: false },
                canDeleteSessions: true,
                blocked: false,
            })
        ).toBe(true)
        expect(
            mayRevokeAllSessions({
                viewer: admin,
                target: { roleRank: 1, isYou: false },
                canDeleteSessions: false,
                blocked: false,
            })
        ).toBe(false)
        expect(
            mayRevokeAllSessions({
                viewer: admin,
                target: { roleRank: 1, isYou: false },
                canDeleteSessions: true,
                blocked: true,
            })
        ).toBe(false)
        expect(
            mayRevokeAllSessions({
                viewer: admin,
                target: { roleRank: 2, isYou: false },
                canDeleteSessions: true,
                blocked: false,
            })
        ).toBe(false)
        expect(
            mayRevokeAllSessions({
                viewer: admin,
                target: { roleRank: 0, isYou: true },
                canDeleteSessions: true,
                blocked: false,
            })
        ).toBe(false)
    })
})

describe('mayImpersonatePerson', () => {
    it('never offers impersonation of a peer, even to the root role', () => {
        expect(
            mayImpersonatePerson(
                { role: 'superAdmin', rank: 3, administrator: true },
                { roleRank: 3, isYou: false }
            )
        ).toBe(false)
        expect(
            mayImpersonatePerson(
                { role: 'admin', rank: 2, administrator: true },
                { roleRank: 2, isYou: false }
            )
        ).toBe(false)
    })

    it('offers it only for a target the caller outranks', () => {
        expect(mayImpersonatePerson(admin, { roleRank: 1, isYou: false })).toBe(
            true
        )
        expect(
            mayImpersonatePerson(
                { role: 'superAdmin', rank: 3, administrator: true },
                { roleRank: 2, isYou: false }
            )
        ).toBe(true)
    })
})
