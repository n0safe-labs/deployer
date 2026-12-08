import { describe, expect, it } from 'vitest'

import { certificateFailure, DAY_MS, daysLeft, STATUS } from './model'

const NOW = Date.parse('2026-01-01T00:00:00.000Z')

describe('daysLeft', () => {
    it('counts whole days, and calls today zero rather than one', () => {
        expect(daysLeft('2026-01-11T00:00:00.000Z', NOW)).toBe(10)
        expect(daysLeft(new Date(NOW + DAY_MS - 1).toISOString(), NOW)).toBe(0)
    })

    it('is negative once the certificate has expired', () => {
        expect(daysLeft('2025-12-30T00:00:00.000Z', NOW)).toBe(-2)
    })

    it('reports nothing when there is no usable date', () => {
        expect(daysLeft(null, NOW)).toBeNull()
        expect(daysLeft('not-a-date', NOW)).toBeNull()
    })
})

describe('certificate status words', () => {
    it('maps every status to a word and a tone', () => {
        expect(STATUS.valid.word).toBe('Valid')
        expect(STATUS.expiring.word).toBe('Expiring')
        expect(STATUS.expired.word).toBe('Expired')
        expect(STATUS.missing.word).toBe('No certificate')
        expect(STATUS.expired.tone).toBe('fault')
        expect(STATUS.missing.tone).toBe('idle')
    })
})

describe('certificateFailure', () => {
    it('has no cause on a healthy row, even if an old error is still stored', () => {
        expect(
            certificateFailure({ status: 'valid', lastError: 'old refusal' })
        ).toBeNull()
        expect(
            certificateFailure({ status: 'expiring', lastError: null })
        ).toBeNull()
    })

    it('names ACME rate limits and CAA separately from a TLS failure', () => {
        expect(
            certificateFailure({
                status: 'missing',
                lastError: 'too many certificates already issued for this name',
            })
        ).toMatchObject({ cause: 'acme-rate-limit' })
        expect(
            certificateFailure({
                status: 'missing',
                lastError: 'CAA record forbids issuance',
            })
        ).toMatchObject({ cause: 'acme-caa' })
        expect(
            certificateFailure({
                status: 'missing',
                lastError: 'self-signed certificate in chain',
            })
        ).toMatchObject({ cause: 'tls' })
    })

    it('keeps a missing row honest when the reason is a connection failure', () => {
        expect(
            certificateFailure({
                status: 'missing',
                lastError: 'connect ECONNREFUSED 203.0.113.10:443',
            })
        ).toMatchObject({ cause: 'connection' })
    })

    it('falls back to the recorded reason instead of inventing a cause', () => {
        expect(
            certificateFailure({
                status: 'missing',
                lastError: 'the proxy said no',
            })
        ).toMatchObject({
            cause: 'unreadable',
            hint: 'the proxy said no',
        })
        expect(
            certificateFailure({ status: 'missing', lastError: null })
        ).toMatchObject({ cause: 'unreadable' })
    })
})
