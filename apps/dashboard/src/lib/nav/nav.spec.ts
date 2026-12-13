import { describe, expect, it } from 'vitest'

import { ADMIN, WORK, activeNavHref } from './nav'

const NAV = [...WORK, ...ADMIN]

describe('activeNavHref', () => {
    it('lights the Groups tree on the service index and service detail', () => {
        expect(activeNavHref('/services', NAV)).toBe('/groups')
        expect(activeNavHref('/services/abc', NAV)).toBe('/groups')
        expect(activeNavHref('/services/abc/runtime', NAV)).toBe('/groups')
    })

    it('keeps the group tree active on its own routes', () => {
        expect(activeNavHref('/groups', NAV)).toBe('/groups')
        expect(activeNavHref('/groups/acme/web', NAV)).toBe('/groups')
    })

    it('prefers the most specific section', () => {
        expect(activeNavHref('/settings/webhooks', NAV)).toBe(
            '/settings/webhooks'
        )
        expect(activeNavHref('/settings', NAV)).toBe('/settings')
    })

    it('does not confuse fleet services with the service tree', () => {
        expect(activeNavHref('/fleet/services', NAV)).toBe('/fleet')
        expect(activeNavHref('/fleet/services/api', NAV)).toBe('/fleet')
    })

    it('matches the board only at the root', () => {
        expect(activeNavHref('/', NAV)).toBe('/')
        expect(activeNavHref('/unknown', NAV)).toBeUndefined()
    })
})
