import { describe, expect, it } from 'vitest'

import { capabilitiesOfRole } from '@deployer/auth/authz'

import {
    catalogueCapabilities,
    resolveCapabilities,
    sessionCapabilities,
    sessionRoleName,
} from './capabilities'

/**
 * The resolution order that fixes `P1-21`: a custom role must resolve its real grants instead of `[]`.
 *
 * These are the exact inputs the hook builds from `useSession()` and `GET /roles`, so the order is asserted without
 * React or a network call.
 */
describe('sessionRoleName', () => {
    it('reads the role the API stored on the user', () => {
        expect(sessionRoleName({ user: { role: 'auditor' } })).toBe('auditor')
    })

    it('answers null for no session, no role, or a non-string role', () => {
        expect(sessionRoleName(undefined)).toBeNull()
        expect(sessionRoleName(null)).toBeNull()
        expect(sessionRoleName({ user: {} })).toBeNull()
        expect(sessionRoleName({ user: { role: '' } })).toBeNull()
        expect(sessionRoleName({ user: { role: 42 } })).toBeNull()
    })
})

describe('sessionCapabilities', () => {
    it('accepts grants on the session and on the user', () => {
        expect(
            sessionCapabilities({ session: { permissions: ['user:ban'] } })
        ).toEqual(['user:ban'])
        expect(
            sessionCapabilities({ user: { permissions: ['user:ban'] } })
        ).toEqual(['user:ban'])
    })

    /** An empty array is the server saying "nothing", which must not fall through to the catalogue. */
    it('distinguishes an empty grant set from an absent one', () => {
        expect(sessionCapabilities({ user: { permissions: [] } })).toEqual([])
        expect(sessionCapabilities({ user: { role: 'admin' } })).toBeNull()
    })

    it('drops strings the catalog does not define', () => {
        expect(
            sessionCapabilities({
                user: { permissions: ['user:ban', 'made:up', 7] },
            })
        ).toEqual(['user:ban'])
    })
})

describe('catalogueCapabilities', () => {
    it('returns the row grants, filtered to the catalog', () => {
        expect(
            catalogueCapabilities(
                [{ name: 'auditor', permissions: ['audit:read', 'nope:read'] }],
                'auditor'
            )
        ).toEqual(['audit:read'])
    })

    it('answers null when the catalogue has no such role', () => {
        expect(catalogueCapabilities([], 'auditor')).toBeNull()
    })
})

describe('resolveCapabilities', () => {
    it('prefers the session grants over the catalogue and the declaration', () => {
        expect(
            resolveCapabilities({
                session: {
                    user: { role: 'admin', permissions: ['audit:read'] },
                },
                roles: [{ name: 'admin', permissions: ['user:ban'] }],
            })
        ).toEqual(['audit:read'])
    })

    /**
     * The defect: the old resolver asked `capabilitiesOfRole('auditor')` and got `[]` while the API granted these.
     */
    it('resolves a custom role through the catalogue row', () => {
        expect(
            resolveCapabilities({
                session: { user: { role: 'auditor' } },
                roles: [
                    {
                        name: 'auditor',
                        permissions: [
                            'settings:read',
                            'role:read',
                            'audit:read',
                        ],
                    },
                ],
            })
        ).toEqual(['settings:read', 'role:read', 'audit:read'])
    })

    it('falls back to the built-in declaration for a built-in role', () => {
        expect(
            resolveCapabilities({
                session: { user: { role: 'admin' } },
                roles: undefined,
            })
        ).toEqual(capabilitiesOfRole('admin'))
    })

    it('resolves a custom role to nothing while the catalogue is unavailable', () => {
        expect(
            resolveCapabilities({
                session: { user: { role: 'auditor' } },
                roles: undefined,
            })
        ).toEqual([])
    })

    it('resolves no session to no capabilities', () => {
        expect(
            resolveCapabilities({ session: null, roles: undefined })
        ).toEqual([])
    })
})
