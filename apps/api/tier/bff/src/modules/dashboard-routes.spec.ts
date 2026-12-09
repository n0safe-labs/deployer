import { describe, expect, it } from 'vitest'

import { toDashboardRoute } from './dashboard-routes'

describe('toDashboardRoute', () => {
    it('sends an old operations link to the inbox, query string and all', () => {
        expect(toDashboardRoute('/dashboard/operations?type=approval')).toBe(
            '/inbox'
        )
        expect(toDashboardRoute('/dashboard/operations')).toBe('/inbox')
    })

    it('translates a legacy node link to the fleet screen', () => {
        expect(toDashboardRoute('/dashboard/nodes/n1')).toBe('/fleet')
    })

    it('leaves a v2 route exactly as written', () => {
        expect(toDashboardRoute('/releases?run=run-1')).toBe(
            '/releases?run=run-1'
        )
    })

    it('answers the root for a link it cannot place, never guessing a screen', () => {
        expect(toDashboardRoute('/dashboard/unknown')).toBe('/')
    })
})
