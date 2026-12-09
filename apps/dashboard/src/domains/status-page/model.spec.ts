import { describe, expect, it } from 'vitest'

import type { StatusPageCheckService } from '@deployer/bff-contracts'

import {
    activeByServiceId,
    buildStatusCheckRows,
    certificateMark,
    checkStateMark,
    normalizeStatusPageDraft,
    publicCertificateWarning,
    readStatusPageDraft,
    sameStatusPageDraft,
    statusPageDraftProblems,
    uptimePercentLabel,
    uptimeTone,
    uptimeTripletLabel,
} from './model'

const now = '2026-12-08T12:00:00.000Z'

function check(
    over: Partial<StatusPageCheckService> = {}
): StatusPageCheckService {
    return {
        serviceId: 'web',
        serviceName: 'Web',
        serviceActive: true,
        enabled: true,
        state: 'operational',
        availability: 'available',
        availabilityReason: null,
        target: null,
        last: null,
        uptime: {
            day: { percentage: 99.9, samples: 24, state: 'known' },
            week: { percentage: 98.5, samples: 168, state: 'known' },
            month: { percentage: 90.2, samples: 720, state: 'known' },
        },
        certificate: {
            state: 'valid',
            issuer: null,
            expiresAt: '2027-01-01T00:00:00.000Z',
            checkedAt: now,
        },
        reasons: [],
        ...over,
    }
}

describe('check model', () => {
    it('never renders an unknown uptime as 0%', () => {
        expect(uptimePercentLabel(null)).toBe('Unknown')
        expect(uptimePercentLabel(99.9)).toBe('99.9%')
        expect(uptimePercentLabel(90.24)).toBe('90.2%')
    })

    it('tones unknown as idle and low uptime as a fault', () => {
        expect(uptimeTone(null)).toBe('idle')
        expect(uptimeTone(100)).toBe('live')
        expect(uptimeTone(97)).toBe('motion')
        expect(uptimeTone(94.9)).toBe('fault')
    })

    it('uses the same words for the console and the public component', () => {
        expect(checkStateMark('operational')).toEqual({
            word: 'Operational',
            tone: 'live',
        })
        expect(checkStateMark('degraded')).toEqual({
            word: 'Degraded',
            tone: 'fault',
        })
        expect(checkStateMark('not-checked')).toEqual({
            word: 'Not checked',
            tone: 'idle',
        })
    })

    it('marks a certificate by its state, not by a stored verdict', () => {
        expect(certificateMark({ state: 'valid' })).toEqual({
            word: 'Valid',
            tone: 'live',
        })
        expect(certificateMark({ state: 'expiring' }).tone).toBe('fault')
        expect(certificateMark({ state: 'expired' }).word).toBe('Expired')
        expect(certificateMark({ state: 'unknown' }).tone).toBe('idle')
    })

    it('renders one uptime line for the table', () => {
        expect(uptimeTripletLabel(check().uptime)).toBe('99.9% / 98.5% / 90.2%')
        expect(
            uptimeTripletLabel({
                day: { percentage: null, samples: 0, state: 'unknown' },
                week: { percentage: null, samples: 0, state: 'unknown' },
                month: { percentage: null, samples: 0, state: 'unknown' },
            })
        ).toBe('Unknown / Unknown / Unknown')
    })

    it('keeps a service with no check row, and sorts by name', () => {
        const rows = buildStatusCheckRows(
            [
                { id: 'web', name: 'Web' },
                { id: 'api', name: 'Api' },
                { id: 'worker', name: 'Worker' },
            ],
            [check()]
        )
        expect(rows.map((row) => row.serviceId)).toEqual([
            'api',
            'web',
            'worker',
        ])
        expect(
            rows.find((row) => row.serviceId === 'web')?.check
        ).not.toBeNull()
        expect(rows.find((row) => row.serviceId === 'api')?.check).toBeNull()
    })

    it('warns only for an expiring or expired certificate', () => {
        expect(
            publicCertificateWarning({ state: 'valid', expiresAt: null })
        ).toBeNull()
        expect(
            publicCertificateWarning({ state: 'unknown', expiresAt: null })
        ).toBeNull()
        expect(
            publicCertificateWarning({
                state: 'expiring',
                expiresAt: now,
            })
        ).toBe('expiring')
        expect(
            publicCertificateWarning({
                state: 'expired',
                expiresAt: now,
            })
        ).toBe('expired')
    })

    it('derives every active flag from one checks list, not one read per service', () => {
        const active = activeByServiceId([
            check({ serviceId: 'web', serviceActive: true }),
            check({ serviceId: 'api', serviceActive: false }),
            check({ serviceId: 'worker', serviceActive: true }),
        ])

        expect([...active]).toEqual([
            ['web', true],
            ['api', false],
            ['worker', true],
        ])
        expect(activeByServiceId(undefined).size).toBe(0)
    })
})

describe('the publishing draft', () => {
    const base = { enabled: true, slug: 'status', title: '', message: '' }

    it('trims every value the save writes', () => {
        expect(
            normalizeStatusPageDraft({
                enabled: true,
                slug: '  status  ',
                title: '  Acme status ',
                message: ' Watching. ',
            })
        ).toEqual({
            enabled: true,
            slug: 'status',
            title: 'Acme status',
            message: 'Watching.',
        })
    })

    it('compares the normalized values, so a whitespace edit is not a publish', () => {
        expect(
            sameStatusPageDraft(base, {
                ...base,
                slug: ' status ',
            })
        ).toBe(true)
        expect(sameStatusPageDraft(base, { ...base, slug: 'other' })).toBe(
            false
        )
    })

    it('uses the one slug grammar the server also enforces', () => {
        expect(statusPageDraftProblems(base)).toEqual({})
        expect(
            statusPageDraftProblems({ ...base, slug: 'Status Page' }).slug
        ).toBe('Use lowercase letters, digits and dashes.')
        expect(statusPageDraftProblems({ ...base, slug: '' }).slug).toBe(
            'Enter the address the page answers on.'
        )
        expect(
            statusPageDraftProblems({
                ...base,
                title: 'x'.repeat(81),
            }).title
        ).toBe('Use at most 80 characters.')
    })
})
