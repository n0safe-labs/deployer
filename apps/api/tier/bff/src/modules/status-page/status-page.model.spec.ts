import { describe, expect, it } from 'vitest'

import type {
    InboxIncident,
    StatusPageCheckService,
} from '@deployer/bff-contracts'

import {
    composeStatusPageView,
    deriveOverallState,
    publicIncidentTitle,
    toPublicService,
} from './status-page.model'

const NOW = new Date('2026-12-08T12:00:00.000Z')

function check(
    over: Partial<StatusPageCheckService> = {}
): StatusPageCheckService {
    return {
        serviceId: '11111111-1111-4111-8111-111111111111',
        serviceName: 'Web',
        serviceActive: true,
        enabled: true,
        state: 'operational',
        availability: 'available',
        availabilityReason: null,
        target: {
            host: 'internal.example.com',
            path: null,
            url: 'https://internal.example.com/',
        },
        last: {
            observedAt: NOW.toISOString(),
            outcome: 'up',
            latencyMs: 40,
            statusCode: 200,
            error: null,
        },
        uptime: {
            day: { percentage: 99.9, samples: 24, state: 'known' },
            week: { percentage: 99.5, samples: 168, state: 'known' },
            month: { percentage: 99.1, samples: 720, state: 'known' },
        },
        certificate: {
            state: 'expiring',
            issuer: 'Example CA',
            expiresAt: '2026-12-15T00:00:00.000Z',
            checkedAt: NOW.toISOString(),
        },
        reasons: ['The TLS certificate expires within 14 days.'],
        ...over,
    }
}

const service = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Web',
    active: true,
}

function incident(over: Partial<InboxIncident> = {}): InboxIncident {
    return {
        id: 'incident-1',
        key: 'service:11111111-1111-4111-8111-111111111111',
        resourceType: 'service',
        resourceId: '11111111-1111-4111-8111-111111111111',
        serviceId: '11111111-1111-4111-8111-111111111111',
        severity: 'action',
        state: 'open',
        title: 'Deployment failed for 11111111',
        openedAt: '2026-12-08T11:00:00.000Z',
        closedAt: null,
        ownerId: 'user-1',
        acknowledgedAt: null,
        noteCount: 0,
        channelCount: 1,
        notifyCount: 0,
        ...over,
    }
}

describe('public service mapping', () => {
    it('uses the real check state, uptime and certificate', () => {
        const view = toPublicService(service, check())
        expect(view).toEqual({
            name: 'Web',
            state: 'operational',
            uptime: { day: 99.9, week: 99.5, month: 99.1 },
            certificate: {
                state: 'expiring',
                expiresAt: '2026-12-15T00:00:00.000Z',
            },
        })
    })

    it('is not-checked when no check row exists, never operational by default', () => {
        expect(toPublicService(service, undefined)).toEqual({
            name: 'Web',
            state: 'not-checked',
            uptime: { day: null, week: null, month: null },
            certificate: { state: 'unknown', expiresAt: null },
        })
    })

    it('keeps a paused service degraded even when its route answers', () => {
        expect(
            toPublicService({ ...service, active: false }, check()).state
        ).toBe('degraded')
    })

    it('never leaks an internal id, host, issuer or error to the anonymous payload', () => {
        const payload = JSON.stringify(toPublicService(service, check()))
        for (const secret of [
            '11111111-1111-4111-8111-111111111111',
            'internal.example.com',
            'Example CA',
            'The TLS certificate expires within 14 days.',
        ]) {
            expect(payload).not.toContain(secret)
        }
    })
})

describe('overall state', () => {
    const base = {
        services: [service],
        incidents: [],
        openTotal: 0,
        checksUnread: false,
        checkedServices: 1,
        degradedChecks: 0,
    }

    it('is major for a blocking incident, whatever the checks say', () => {
        expect(
            deriveOverallState({
                ...base,
                incidents: [incident({ severity: 'blocking' })],
                degradedChecks: 1,
            })
        ).toBe('major')
    })

    it('is degraded for an action incident, a paused service or a degraded check', () => {
        expect(
            deriveOverallState({
                ...base,
                incidents: [incident()],
            })
        ).toBe('degraded')
        expect(
            deriveOverallState({
                ...base,
                services: [{ ...service, active: false }],
            })
        ).toBe('degraded')
        expect(deriveOverallState({ ...base, degradedChecks: 1 })).toBe(
            'degraded'
        )
    })

    it('says not-checked when the ledger or the checks could not be read', () => {
        expect(deriveOverallState({ ...base, openTotal: null })).toBe(
            'not-checked'
        )
        expect(deriveOverallState({ ...base, checksUnread: true })).toBe(
            'not-checked'
        )
    })

    it('is not-checked when no service has a check verdict yet', () => {
        expect(deriveOverallState({ ...base, checkedServices: 0 })).toBe(
            'not-checked'
        )
    })

    it('is no-services before claiming anything is operational', () => {
        expect(
            deriveOverallState({
                ...base,
                services: [],
                checkedServices: 0,
            })
        ).toBe('no-services')
    })

    it('is operational only with a readable ledger and at least one verdict', () => {
        expect(deriveOverallState(base)).toBe('operational')
    })
})

describe('incident redaction', () => {
    it('replaces the resource id and short id with the public service name', () => {
        const names = new Map([['11111111-1111-4111-8111-111111111111', 'Web']])
        const title = publicIncidentTitle(
            incident({
                title: 'Deployment failed for 11111111-1111-4111-8111-111111111111 (11111111)',
            }),
            names
        )
        expect(title).toContain('Web')
        expect(title).not.toContain('11111111')
    })
})

describe('the one status-page projection', () => {
    const base = {
        title: 'Acme status',
        message: '',
        settingsUpdatedAt: new Date('2026-12-08T11:55:00.000Z'),
        services: [service],
        incidents: [],
        openTotal: 0,
        checks: [check()],
        checksGeneratedAt: '2026-12-08T12:00:00.000Z',
        checksUnread: false,
        notChecked: [],
    }

    it('derives the verdict and every component from the checks, like the public page', () => {
        const view = composeStatusPageView({
            ...base,
            checks: [check({ state: 'degraded' })],
        })
        expect(view.overall).toBe('degraded')
        expect(view.services[0]?.state).toBe('degraded')
        expect(view.generatedAt).toBe('2026-12-08T12:00:00.000Z')
        expect(view.notChecked).toEqual([])
    })

    it('keeps the answer honest when the check read failed', () => {
        const view = composeStatusPageView({
            ...base,
            checks: [],
            checksGeneratedAt: null,
            checksUnread: true,
            notChecked: ['checks'],
        })
        expect(view.overall).toBe('not-checked')
        expect(view.services[0]?.state).toBe('not-checked')
        expect(view.notChecked).toEqual(['checks'])
    })

    it('counts only the published services the ledger scoped to this page', () => {
        const sibling = incident({
            id: 'incident-2',
            key: 'service:22222222-2222-4222-8222-222222222222',
            resourceId: '22222222-2222-4222-8222-222222222222',
            serviceId: '22222222-2222-4222-8222-222222222222',
        })
        const view = composeStatusPageView({
            ...base,
            incidents: [incident(), sibling],
            openTotal: 2,
            checks: [check({ state: 'operational' })],
        })
        // The caller supplied the page-scoped page; the projection never widens it.
        expect(view.incidents).toHaveLength(2)
        expect(view.overall).toBe('degraded')
    })

    it('never carries a service id, host, issuer or error to the visitor', () => {
        const payload = JSON.stringify(composeStatusPageView(base))
        for (const secret of [
            '11111111-1111-4111-8111-111111111111',
            'internal.example.com',
            'Example CA',
            'The TLS certificate expires within 14 days.',
        ]) {
            expect(payload).not.toContain(secret)
        }
    })
})
