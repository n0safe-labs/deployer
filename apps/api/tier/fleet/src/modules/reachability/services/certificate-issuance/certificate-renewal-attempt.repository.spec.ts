import { describe, expect, it } from 'vitest'

import { toCertificateRenewalAttemptView } from './certificate-renewal-attempt.repository'

const startedAt = new Date('2026-12-15T10:00:00.000Z')
const finishedAt = new Date('2026-12-15T10:00:05.000Z')

describe('toCertificateRenewalAttemptView', () => {
    it('maps dates to ISO strings and keeps the persisted checklist', () => {
        const checklist = {
            host: 'example.com',
            wildcard: true,
            checkedAt: startedAt.toISOString(),
            ready: true,
            checks: [],
        }
        const view = toCertificateRenewalAttemptView({
            id: 'attempt-1',
            host: 'example.com',
            domains: ['example.com', '*.example.com'],
            trigger: 'auto',
            challenge: 'dns-01',
            ca: 'letsencrypt',
            status: 'succeeded',
            failureCode: null,
            detail: null,
            checklist,
            certificateId: 'cert-1',
            startedAt,
            finishedAt,
            createdBy: null,
        } as never)
        expect(view).toEqual({
            id: 'attempt-1',
            host: 'example.com',
            domains: ['example.com', '*.example.com'],
            trigger: 'auto',
            challenge: 'dns-01',
            ca: 'letsencrypt',
            status: 'succeeded',
            failureCode: null,
            detail: null,
            checklist,
            certificateId: 'cert-1',
            startedAt: startedAt.toISOString(),
            finishedAt: finishedAt.toISOString(),
        })
    })

    it('keeps a null finishedAt for a running attempt', () => {
        const view = toCertificateRenewalAttemptView({
            id: 'attempt-2',
            host: 'example.com',
            domains: ['example.com'],
            trigger: 'manual',
            challenge: 'http-01',
            ca: 'letsencrypt',
            status: 'running',
            failureCode: null,
            detail: null,
            checklist: null,
            certificateId: null,
            startedAt,
            finishedAt: null,
            createdBy: 'u1',
        } as never)
        expect(view.finishedAt).toBeNull()
        expect(view.certificateId).toBeNull()
        expect(view.checklist).toBeNull()
    })
})
