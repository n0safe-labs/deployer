import { describe, expect, it } from 'vitest'

import {
    purgeOutcomeOf,
    publishedHostsOf,
    validateCacheRules,
    validatePurgeTargets,
} from './cdn.rules'

describe('validateCacheRules', () => {
    it('accepts path rules with a bounded TTL and no duplicate pattern', () => {
        expect(
            validateCacheRules([
                { pattern: '/assets', ttlSeconds: 3600, cacheable: true },
                {
                    pattern: '/api',
                    ttlSeconds: 0,
                    cacheable: false,
                    varyHeaders: ['accept-encoding'],
                },
            ])
        ).toEqual({
            ok: true,
            rules: [
                { pattern: '/assets', ttlSeconds: 3600, cacheable: true },
                {
                    pattern: '/api',
                    ttlSeconds: 0,
                    cacheable: false,
                    varyHeaders: ['accept-encoding'],
                },
            ],
        })
    })

    it('refuses a pattern that is not a path', () => {
        expect(
            validateCacheRules([
                { pattern: 'assets', ttlSeconds: 60, cacheable: true },
            ])
        ).toEqual({ ok: false, reason: "Rule 'assets' must start with /" })
    })

    it('refuses a TTL outside one year', () => {
        expect(
            validateCacheRules([
                { pattern: '/', ttlSeconds: 31_536_001, cacheable: true },
            ])
        ).toEqual({
            ok: false,
            reason: "Rule '/' has a TTL outside 0..31536000 seconds",
        })
    })

    it('refuses a TTL that is not a whole number of seconds', () => {
        expect(
            validateCacheRules([
                { pattern: '/', ttlSeconds: 1.5, cacheable: true },
            ])
        ).toEqual({
            ok: false,
            reason: "Rule '/' has a TTL outside 0..31536000 seconds",
        })
    })

    it('refuses the same pattern twice', () => {
        expect(
            validateCacheRules([
                { pattern: '/assets', ttlSeconds: 60, cacheable: true },
                { pattern: '/assets', ttlSeconds: 120, cacheable: true },
            ])
        ).toEqual({
            ok: false,
            reason: "Rule '/assets' appears more than once",
        })
    })

    it('refuses a vary header that is not a header name', () => {
        expect(
            validateCacheRules([
                {
                    pattern: '/',
                    ttlSeconds: 60,
                    cacheable: true,
                    varyHeaders: ['not a header'],
                },
            ])
        ).toEqual({
            ok: false,
            reason: "'not a header' is not a valid header name",
        })
    })
})

describe('validatePurgeTargets', () => {
    it('accepts an all-purge with no targets', () => {
        expect(validatePurgeTargets({ kind: 'all', targets: [] })).toBeNull()
    })

    it('refuses an all-purge that names targets', () => {
        expect(validatePurgeTargets({ kind: 'all', targets: ['/'] })).toContain(
            'takes no targets'
        )
    })

    it('refuses a path purge without targets', () => {
        expect(validatePurgeTargets({ kind: 'path', targets: [] })).toContain(
            'needs at least one target'
        )
    })

    it('refuses a path target that does not start with /', () => {
        expect(
            validatePurgeTargets({ kind: 'path', targets: ['assets/*'] })
        ).toContain('must start with /')
    })

    it('refuses a duplicate target', () => {
        expect(
            validatePurgeTargets({
                kind: 'tag',
                targets: ['release-1', 'release-1'],
            })
        ).toContain('only once')
    })
})

describe('purgeOutcomeOf', () => {
    it('maps a provider 2xx to purged with no reason', () => {
        expect(
            purgeOutcomeOf({ status: 'purged', detail: { statusCode: 200 } })
        ).toEqual({ outcome: 'purged', reasonCode: null })
    })

    it('keeps a missing provider a refusal', () => {
        expect(
            purgeOutcomeOf({
                status: 'refused',
                reasonCode: 'not_configured',
                detail: {},
            })
        ).toEqual({ outcome: 'refused', reasonCode: 'not_configured' })
    })

    it('keeps a provider failure distinct from a refusal', () => {
        expect(
            purgeOutcomeOf({
                status: 'failed',
                reasonCode: 'provider_rejected',
                detail: { statusCode: 500 },
            })
        ).toEqual({ outcome: 'failed', reasonCode: 'provider_rejected' })
    })
})

describe('publishedHostsOf', () => {
    it('reads Host() from every active lane document and lowercases it', () => {
        expect(
            publishedHostsOf([
                {
                    http: {
                        routers: {
                            web: {
                                rule: 'Host(`API.example.com`) && PathPrefix(`/`)',
                            },
                            docs: {
                                rule: 'Host(`docs.example.com`)',
                            },
                        },
                    },
                },
            ])
        ).toEqual(['api.example.com', 'docs.example.com'])
    })

    it('ignores a malformed document instead of inventing a host', () => {
        expect(publishedHostsOf([null, 42, { http: {} }])).toEqual([])
    })
})
