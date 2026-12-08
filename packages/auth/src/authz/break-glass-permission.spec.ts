import { describe, expect, it } from 'vitest'

import { PERMISSIONS, capabilitiesOfRole, roleGrants } from './definition'

describe('deployment:break-glass', () => {
    it('is declared as a destructive deployment action', () => {
        expect(PERMISSIONS).toHaveProperty('deployment:break-glass')
        expect(PERMISSIONS['deployment:break-glass'].risk).toBe('destructive')
    })

    it('is granted to project owners', () => {
        expect(roleGrants('owner', 'deployment:break-glass')).toBe(true)
        expect(capabilitiesOfRole('owner')).toContain('deployment:break-glass')
    })

    it('is not granted to maintainers', () => {
        expect(roleGrants('maintainer', 'deployment:break-glass')).toBe(false)
        expect(capabilitiesOfRole('maintainer')).not.toContain(
            'deployment:break-glass'
        )
    })
})
