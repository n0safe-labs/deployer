import { describe, expect, it } from 'vitest'

import { PERMISSIONS, capabilitiesOfRole, roleGrants } from './definition'

const PROJECT_ROLES = ['owner', 'maintainer', 'deployer'] as const

describe('deployment:promote', () => {
    it('is declared as a destructive deployment action', () => {
        expect(PERMISSIONS).toHaveProperty('deployment:promote')
        expect(PERMISSIONS['deployment:promote'].risk).toBe('destructive')
    })

    it('is granted to the roles that carry the deploy bundle', () => {
        for (const role of PROJECT_ROLES) {
            expect(roleGrants(role, 'deployment:promote')).toBe(true)
            expect(capabilitiesOfRole(role)).toContain('deployment:promote')
        }
    })

    it('is not granted to a read-only member', () => {
        expect(roleGrants('member', 'deployment:promote')).toBe(false)
        expect(capabilitiesOfRole('member')).not.toContain('deployment:promote')
    })
})
