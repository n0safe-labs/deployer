import { describe, expect, it } from 'vitest'

import { matchesRequestFilters } from './requests.filters'
import { statusClassOf, type RequestEventRecord } from './requests.types'

const EVENT: RequestEventRecord = {
    id: '8f3f8d6e-0000-4000-8000-000000000001',
    occurredAt: new Date('2026-12-08T12:00:00.000Z'),
    method: 'GET',
    host: 'api.example.com',
    path: '/v1/Items/42',
    status: 404,
    statusClass: statusClassOf(404),
    durationMs: 12,
    bytes: 100,
    clientAddress: '203.0.113.7',
    userAgent: null,
    router: 'api@docker',
    service: 'api-svc@docker',
    entryPoint: 'public',
    requestId: null,
    capture: null,
    captured: false,
}

const FROM = new Date('2026-12-08T11:59:00.000Z')
const TO = new Date('2026-12-08T12:01:00.000Z')

describe('matchesRequestFilters', () => {
    it('matches the window and every exact filter case-insensitively', () => {
        expect(
            matchesRequestFilters(EVENT, {
                from: FROM,
                to: TO,
                host: 'API.EXAMPLE.COM',
                method: 'get',
                status: 404,
                statusClass: '4xx',
                service: 'API-SVC@DOCKER',
                router: 'API@DOCKER',
            })
        ).toBe(true)
    })

    it('treats path as a literal case-insensitive substring', () => {
        expect(
            matchesRequestFilters(EVENT, {
                from: FROM,
                to: TO,
                path: 'items/4',
            })
        ).toBe(true)
        expect(
            matchesRequestFilters(EVENT, {
                from: FROM,
                to: TO,
                path: '%',
            })
        ).toBe(false)
    })

    it('applies the keyset page cursor with an id tie-break', () => {
        expect(
            matchesRequestFilters(EVENT, {
                from: FROM,
                to: TO,
                before: EVENT.occurredAt,
                beforeId: '8f3f8d6e-0000-4000-8000-000000000002',
            })
        ).toBe(true)
        expect(
            matchesRequestFilters(EVENT, {
                from: FROM,
                to: TO,
                before: EVENT.occurredAt,
                beforeId: EVENT.id,
            })
        ).toBe(false)
        expect(
            matchesRequestFilters(EVENT, {
                from: FROM,
                to: TO,
                before: new Date('2026-12-08T11:59:59.000Z'),
            })
        ).toBe(false)
    })

    it('rejects an event outside the window and a different status class', () => {
        expect(
            matchesRequestFilters(EVENT, {
                from: new Date('2026-12-08T12:00:01.000Z'),
                to: TO,
            })
        ).toBe(false)
        expect(
            matchesRequestFilters(EVENT, {
                from: FROM,
                to: TO,
                statusClass: '5xx',
            })
        ).toBe(false)
    })
})
