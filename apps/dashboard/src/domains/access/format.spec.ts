import { describe, expect, it } from 'vitest'

import {
    auditExportFilename,
    describeDevice,
    expiryChoices,
    isForbiddenError,
    ROLE_NAME_PATTERN,
    roleSlug,
} from './format'

describe('describeDevice', () => {
    it('names a browser and a system', () => {
        expect(
            describeDevice(
                'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36'
            )
        ).toBe('Chrome on Linux')
        expect(
            describeDevice('Mozilla/5.0 (Windows NT 10.0) Firefox/128.0')
        ).toBe('Firefox on Windows')
    })

    it('says so when there is no user agent, and keeps an unknown one', () => {
        expect(describeDevice(null)).toBe('Unknown device')
        expect(describeDevice('curl/8.0')).toBe('curl/8.0')
    })
})

describe('export and expiry helpers', () => {
    it('dates the export file', () => {
        expect(auditExportFilename(new Date('2026-11-20T23:00:00Z'))).toBe(
            'audit-2026-11-20.csv'
        )
    })

    it('tells a denial apart from a retryable read failure', () => {
        expect(isForbiddenError({ code: 'FORBIDDEN' })).toBe(true)
        expect(isForbiddenError({ status: 403 })).toBe(true)
        expect(isForbiddenError({ data: { status: 403 } })).toBe(true)
        expect(isForbiddenError({ data: { code: 'FORBIDDEN' } })).toBe(true)
        expect(isForbiddenError({ code: 'INTERNAL_SERVER_ERROR' })).toBe(false)
        expect(isForbiddenError('FORBIDDEN')).toBe(false)
        expect(isForbiddenError(null)).toBe(false)
    })

    it('never offers a lifetime longer than the server allows', () => {
        expect(expiryChoices(365)).toEqual([7, 30, 90, 180, 365])
        expect(expiryChoices(30)).toEqual([7, 30])
    })

    it('accepts lowercase slugs only', () => {
        expect(ROLE_NAME_PATTERN.test('release-manager')).toBe(true)
        expect(ROLE_NAME_PATTERN.test('Release')).toBe(false)
        expect(ROLE_NAME_PATTERN.test('a')).toBe(false)
    })
})

describe('roleSlug', () => {
    it('drafts a name from a label', () => {
        expect(roleSlug('Release manager')).toBe('release-manager')
        expect(roleSlug('  QA / Staging  ')).toBe('qa-staging')
    })

    it('always gives a name the service accepts, or nothing', () => {
        expect(roleSlug('')).toBe('')
        expect(roleSlug('7')).toBe('')
        expect(roleSlug('x'.repeat(60))).toMatch(ROLE_NAME_PATTERN)
        expect(roleSlug('9 lives')).toBe('lives')
    })
})
