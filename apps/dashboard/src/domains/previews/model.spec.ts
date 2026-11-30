import { describe, expect, it } from 'vitest'

import {
    diffVariables,
    expiryTone,
    formatCountdown,
    isExpiringSoon,
    isPastExpiry,
    matchesAnyBranch,
    matchesBranch,
    msUntilExpiry,
    overridesToRecord,
    parseTtl,
    prNumberFromHost,
    prNumberFromUrl,
    remainingPercent,
    renderUrlPattern,
    slugify,
    validateUrlPattern,
} from './model'

const HOUR = 3_600_000
const NOW = Date.parse('2026-11-25T12:00:00Z')
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString()

describe('parseTtl', () => {
    it('reads hours and days', () => {
        expect(parseTtl('6h')).toBe(6)
        expect(parseTtl('24h')).toBe(24)
        expect(parseTtl('3d')).toBe(72)
        expect(parseTtl('7d')).toBe(168)
    })
    it('has no clock for "until merged" or garbage', () => {
        expect(parseTtl('merged')).toBeNull()
        expect(parseTtl('')).toBeNull()
        expect(parseTtl('soon')).toBeNull()
    })
})

describe('expiry math', () => {
    it('counts down and goes negative', () => {
        expect(msUntilExpiry(at(HOUR), NOW)).toBe(HOUR)
        expect(msUntilExpiry(at(-HOUR), NOW)).toBe(-HOUR)
        expect(msUntilExpiry(null, NOW)).toBeNull()
        expect(msUntilExpiry('not a date', NOW)).toBeNull()
    })
    it('knows past and soon', () => {
        expect(isPastExpiry(at(-1), NOW)).toBe(true)
        expect(isPastExpiry(at(HOUR), NOW)).toBe(false)
        expect(isPastExpiry(null, NOW)).toBe(false)
        expect(isExpiringSoon(at(HOUR), NOW)).toBe(true)
        expect(isExpiringSoon(at(3 * HOUR), NOW)).toBe(false)
        expect(isExpiringSoon(at(-HOUR), NOW)).toBe(false)
        expect(isExpiringSoon(null, NOW)).toBe(false)
    })
    it('computes the remaining share', () => {
        expect(remainingPercent(at(-3 * HOUR), at(HOUR), NOW)).toBe(25)
        expect(remainingPercent(at(-HOUR), at(-1), NOW)).toBe(0)
        expect(remainingPercent(at(-HOUR), null, NOW)).toBeNull()
    })
    it('picks a tone', () => {
        expect(expiryTone(80)).toBe('motion')
        expect(expiryTone(25)).toBe('idle')
        expect(expiryTone(9)).toBe('fault')
    })
    it('formats a countdown', () => {
        expect(formatCountdown(null)).toBe('No expiry')
        expect(formatCountdown(0)).toBe('Expired')
        expect(formatCountdown(30_000)).toBe('30 s')
        expect(formatCountdown(5 * 60_000)).toBe('5m')
        expect(formatCountdown(5 * HOUR + 12 * 60_000)).toBe('5h 12m')
        expect(formatCountdown(50 * HOUR)).toBe('2d 2h')
    })
})

describe('url pattern', () => {
    const values = { number: 123, service: 'Web App', branch: 'feature/Login', domain: 'example.com' }
    it('renders tokens', () => {
        expect(renderUrlPattern('pr-{number}.{service}.{domain}', values)).toBe(
            'pr-123.web-app.example.com'
        )
        expect(renderUrlPattern('{branch}.{domain}', values)).toBe('feature-login.example.com')
    })
    it('leaves unknown tokens alone', () => {
        expect(renderUrlPattern('{nope}.{domain}', values)).toBe('{nope}.example.com')
    })
    it('slugifies', () => {
        expect(slugify('  Feature/Add Login!! ')).toBe('feature-add-login')
    })
    it('validates', () => {
        expect(validateUrlPattern('pr-{number}.{service}.{domain}')).toBeNull()
        expect(validateUrlPattern('')).not.toBeNull()
        expect(validateUrlPattern('pr-{number}.{service}')).toMatch(/domain/)
        expect(validateUrlPattern('{service}.{domain}')).toMatch(/number/)
        expect(validateUrlPattern('pr-{id}.{domain}')).toMatch(/not a known token/)
        expect(validateUrlPattern('PR {number}.{domain}')).toMatch(/lowercase/)
    })
})

describe('branch globs', () => {
    it('matches inside a segment with *', () => {
        expect(matchesBranch('feature/*', 'feature/login')).toBe(true)
        expect(matchesBranch('feature/*', 'feature/a/b')).toBe(false)
        expect(matchesBranch('feature/*', 'main')).toBe(false)
    })
    it('matches across segments with **', () => {
        expect(matchesBranch('feature/**', 'feature/a/b')).toBe(true)
    })
    it('treats dots literally and ignores blank globs', () => {
        expect(matchesBranch('release-1.0', 'release-1x0')).toBe(false)
        expect(matchesBranch('release-1.0', 'release-1.0')).toBe(true)
        expect(matchesBranch('  ', 'main')).toBe(false)
    })
    it('matches any of several', () => {
        expect(matchesAnyBranch(['fix/*', 'feature/*'], 'feature/x')).toBe(true)
        expect(matchesAnyBranch([], 'feature/x')).toBe(false)
    })
})

describe('pull request numbers', () => {
    it('reads them from urls and hosts', () => {
        expect(prNumberFromUrl('https://github.com/acme/web/pull/42')).toBe(42)
        expect(prNumberFromUrl('https://gitlab.com/acme/web/-/merge_requests/7')).toBe(7)
        expect(prNumberFromUrl('https://github.com/acme/web')).toBeNull()
        expect(prNumberFromUrl(null)).toBeNull()
        expect(prNumberFromHost('pr-12.web.example.com')).toBe(12)
        expect(prNumberFromHost('web.example.com')).toBeNull()
    })
})

describe('diffVariables', () => {
    const production = { A: '1', B: '2' }
    it('marks inherited, overridden and added', () => {
        const rows = diffVariables(production, { B: 'x', C: '3' }, true)
        expect(rows.map((row) => [row.key, row.state])).toEqual([
            ['A', 'inherited'],
            ['B', 'overridden'],
            ['C', 'added'],
        ])
    })
    it('marks production keys not copied when inheritance is off', () => {
        const rows = diffVariables(production, {}, false)
        expect(rows.every((row) => row.state === 'not-copied' && row.preview === null)).toBe(true)
    })
    it('turns form rows into a record', () => {
        expect(
            overridesToRecord([
                { key: ' A ', value: '1' },
                { key: '', value: 'skip' },
                { key: 'A', value: '2' },
            ])
        ).toEqual({ A: '2' })
    })
})
