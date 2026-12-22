import { describe, expect, it } from 'vitest'

import type { StatusPageCheckService } from '@deployer/bff-contracts'

import { STATUS_PAGE_ADMIN_COPY } from './admin-copy'
import {
    activeByServiceId,
    buildStatusAdminSubscriberQuery,
    buildStatusCheckRows,
    certificateMark,
    checkStateMark,
    normalizeStatusPageDraft,
    publicCertificateWarning,
    readStatusPageDraft,
    sameStatusPageDraft,
    statusPageDraftProblems,
    subscriberActions,
    subscriberChannelWord,
    subscriberStatusMark,
    subscriberSuppressionDetail,
    subscriberSuppressionMark,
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

describe('subscriber administration model', () => {
    const subscriber = {
        id: '11111111-1111-4111-8111-111111111111',
        statusPageId: '22222222-2222-4222-8222-222222222222',
        channel: 'email' as const,
        maskedAddress: 'o***@example.com',
        addressHash: 'a'.repeat(64),
        status: 'pending' as const,
        suppression: {
            suppressed: false,
            reason: null,
            createdBy: null,
            createdAt: null,
            updatedAt: null,
        },
        confirmExpiresAt: '2026-12-17T00:00:00.000Z',
        confirmedAt: null,
        unsubscribedAt: null,
        createdAt: '2026-12-16T00:00:00.000Z',
        updatedAt: '2026-12-16T00:00:00.000Z',
    }

    it('labels channel and status with the copy module and honest tones', () => {
        expect(subscriberChannelWord('email')).toBe(
            STATUS_PAGE_ADMIN_COPY.channel.email
        )
        expect(subscriberChannelWord('webhook')).toBe(
            STATUS_PAGE_ADMIN_COPY.channel.webhook
        )
        expect(subscriberStatusMark('pending')).toEqual({
            word: STATUS_PAGE_ADMIN_COPY.status.pending,
            tone: 'motion',
        })
        expect(subscriberStatusMark('confirmed').tone).toBe('live')
        expect(subscriberStatusMark('unsubscribed').tone).toBe('idle')
        expect(subscriberSuppressionMark(true)).toEqual({
            word: STATUS_PAGE_ADMIN_COPY.suppression.active,
            tone: 'fault',
        })
        expect(subscriberSuppressionMark(false).tone).toBe('idle')
    })

    it('derives action availability from channel, status and suppression', () => {
        expect(subscriberActions(subscriber)).toEqual({
            canVerify: true,
            canRemove: true,
            canResend: true,
            canSuppress: true,
            canUnsuppress: false,
        })
        expect(
            subscriberActions({ ...subscriber, status: 'confirmed' })
        ).toMatchObject({ canVerify: false, canRemove: true })
        expect(
            subscriberActions({ ...subscriber, status: 'unsubscribed' })
        ).toMatchObject({ canVerify: true, canRemove: false })
        expect(
            subscriberActions({ ...subscriber, channel: 'webhook' })
        ).toMatchObject({ canResend: false })
        const suppressed = subscriberActions({
            ...subscriber,
            suppression: {
                suppressed: true,
                reason: 'hard bounce',
                createdBy: 'user-1',
                createdAt: '2026-12-16T00:00:00.000Z',
                updatedAt: '2026-12-16T00:00:00.000Z',
            },
        })
        expect(suppressed).toEqual({
            canVerify: false,
            canRemove: true,
            canResend: false,
            canSuppress: false,
            canUnsuppress: true,
        })
    })

    it('builds a bounded list query and omits empty or all filters', () => {
        const rootId = '33333333-3333-4333-8333-333333333333'
        expect(buildStatusAdminSubscriberQuery(rootId)).toEqual({
            rootId,
            limit: 50,
            offset: 0,
        })
        expect(
            buildStatusAdminSubscriberQuery(rootId, {
                query: '  ops@example.com  ',
                status: 'confirmed',
                channel: 'email',
                limit: 25,
                offset: 10,
            })
        ).toEqual({
            rootId,
            query: 'ops@example.com',
            status: 'confirmed',
            channel: 'email',
            limit: 25,
            offset: 10,
        })
        expect(
            buildStatusAdminSubscriberQuery(rootId, {
                query: '   ',
                status: 'all',
                channel: 'all',
            })
        ).toEqual({ rootId, limit: 50, offset: 0 })
    })

    it('renders suppression detail only while suppressed', () => {
        expect(subscriberSuppressionDetail(subscriber)).toBeNull()
        const detail = subscriberSuppressionDetail({
            ...subscriber,
            suppression: {
                suppressed: true,
                reason: 'hard bounce',
                createdBy: 'user-1',
                createdAt: '2026-12-16T00:00:00.000Z',
                updatedAt: '2026-12-16T00:00:00.000Z',
            },
        })
        expect(detail).toContain('hard bounce')
        expect(detail).toContain('user-1')
        expect(
            subscriberSuppressionDetail({
                ...subscriber,
                suppression: {
                    suppressed: true,
                    reason: '',
                    createdBy: null,
                    createdAt: '2026-12-16T00:00:00.000Z',
                    updatedAt: '2026-12-16T00:00:00.000Z',
                },
            })
        ).toBe(STATUS_PAGE_ADMIN_COPY.suppression.by(null))
    })
})
