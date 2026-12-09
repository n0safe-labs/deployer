import { describe, expect, it } from 'vitest'

import {
    incidentListQuery,
    sinceForWindow,
    type IncidentFilterState,
} from './incident-list-query'

const NOW = new Date('2026-12-09T12:00:00.000Z')

const filters = (
    overrides: Partial<IncidentFilterState> = {}
): IncidentFilterState => ({
    state: 'all',
    severity: 'all',
    service: '',
    window: '30d',
    ...overrides,
})

describe('sinceForWindow', () => {
    it('turns a preset into a start time on the caller clock', () => {
        expect(sinceForWindow('7d', NOW)).toBe('2026-12-02T12:00:00.000Z')
        expect(sinceForWindow('30d', NOW)).toBe('2026-11-09T12:00:00.000Z')
        expect(sinceForWindow('90d', NOW)).toBe('2026-09-10T12:00:00.000Z')
    })

    it('asks for every retained row when the operator picks all history', () => {
        expect(sinceForWindow('all', NOW)).toBe('1970-01-01T00:00:00.000Z')
    })
})

describe('incidentListQuery', () => {
    it('omits the all dimensions instead of sending the word all', () => {
        expect(incidentListQuery(filters(), NOW)).toEqual({
            since: '2026-11-09T12:00:00.000Z',
        })
    })

    it('maps state, severity and the service picker to the contract fields', () => {
        expect(
            incidentListQuery(
                filters({
                    state: 'open',
                    severity: 'blocking',
                    service: '11111111-1111-4111-8111-111111111111',
                    window: '7d',
                }),
                NOW
            )
        ).toEqual({
            state: 'open',
            severity: 'blocking',
            serviceId: '11111111-1111-4111-8111-111111111111',
            since: '2026-12-02T12:00:00.000Z',
        })
    })
})
