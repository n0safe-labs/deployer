import { describe, expect, it } from 'vitest'

import type { CdnStatus } from '@deployer/bff-contracts/modules/cdn'

import {
    cacheRuleSummary,
    cdnConfigurationState,
    parsePurgeTargets,
    parseVaryHeaders,
    providerLabel,
    publishedHostSummary,
    purgeBodyFromDraft,
    purgeDraftIssue,
    purgeLedgerText,
    purgeOutcomeText,
    purgeOutcomeTone,
    ttlLabel,
    varyHeadersText,
} from './model'

describe('cdnConfigurationState', () => {
    it('calls provider:none declarative — never active', () => {
        expect(
            cdnConfigurationState(
                { provider: 'none', enabled: true, hostPublished: true },
                true
            )
        ).toMatchObject({ tone: 'idle', word: 'Declarative' })
    })

    it('does not show active when the HTTP provider has no credentials', () => {
        expect(
            cdnConfigurationState(
                { provider: 'http', enabled: true, hostPublished: true },
                false
            )
        ).toMatchObject({ tone: 'idle', word: 'No credentials' })
    })

    it('marks a stored policy for an unpublished host as not published', () => {
        expect(
            cdnConfigurationState(
                { provider: 'http', enabled: true, hostPublished: false },
                true
            )
        ).toMatchObject({ tone: 'motion', word: 'Host not published' })
    })

    it('is live only when enabled, credentialed and published', () => {
        expect(
            cdnConfigurationState(
                { provider: 'http', enabled: true, hostPublished: true },
                true
            )
        ).toMatchObject({ tone: 'live', word: 'Configured' })
    })

    it('is disabled before any provider consideration', () => {
        expect(
            cdnConfigurationState(
                { provider: 'http', enabled: false, hostPublished: true },
                true
            )
        ).toMatchObject({ tone: 'idle', word: 'Disabled' })
    })
})

describe('ttlLabel', () => {
    it('names zero as not cached', () => {
        expect(ttlLabel(0)).toBe('Not cached')
    })

    it('uses whole days, hours and minutes where possible', () => {
        expect(ttlLabel(86_400)).toBe('1d')
        expect(ttlLabel(7_200)).toBe('2h')
        expect(ttlLabel(300)).toBe('5m')
        expect(ttlLabel(45)).toBe('45s')
    })
})

describe('cacheRuleSummary', () => {
    it('counts the rules and names the default TTL', () => {
        expect(
            cacheRuleSummary({
                defaultTtlSeconds: 300,
                cacheRules: [
                    { pattern: '/assets', ttlSeconds: 60, cacheable: true },
                ],
            })
        ).toBe('1 rule · default 5m')
    })
})

describe('purgeOutcomeText', () => {
    it('says a missing provider was NOT sent', () => {
        const text = purgeOutcomeText({
            outcome: 'refused',
            reasonCode: 'not_configured',
            detail: {},
        })
        expect(text).toContain('Not sent')
        expect(text).toContain('cache is unchanged')
    })

    it('carries the runtime reason for an invalid target', () => {
        expect(
            purgeOutcomeText({
                outcome: 'refused',
                reasonCode: 'invalid_target',
                detail: { reason: 'Host is not published.' },
            })
        ).toBe('Not sent: Host is not published.')
    })

    it('says a provider 2xx was accepted', () => {
        expect(
            purgeOutcomeText({
                outcome: 'purged',
                reasonCode: null,
                detail: { statusCode: 200 },
            })
        ).toBe('Purge accepted by the provider.')
    })

    it('does not claim a rejection purged anything', () => {
        const text = purgeOutcomeText({
            outcome: 'failed',
            reasonCode: 'provider_rejected',
            detail: { statusCode: 500 },
        })
        expect(text).toContain('HTTP 500')
        expect(text).toContain('Nothing is claimed purged')
    })

    it('uses idle for refusal and fault for failure', () => {
        expect(purgeOutcomeTone({ outcome: 'refused' })).toBe('idle')
        expect(purgeOutcomeTone({ outcome: 'failed' })).toBe('fault')
        expect(purgeOutcomeTone({ outcome: 'purged' })).toBe('live')
    })
})

describe('purge ledger', () => {
    it('says not sent for a refusal', () => {
        expect(
            purgeLedgerText({
                id: 'purge-1',
                configId: 'config-1',
                kind: 'all',
                targets: [],
                outcome: 'refused',
                reasonCode: 'not_configured',
                detail: { reason: 'declarative' },
                actor: 'user-1',
                createdAt: '2026-12-09T12:00:00.000Z',
            })
        ).toBe('Not sent: declarative')
    })
})

describe('purge drafts', () => {
    it('parses one target per line or comma and keeps duplicates', () => {
        expect(parsePurgeTargets('/a, /b\n/a')).toEqual(['/a', '/b', '/a'])
    })

    it('takes no targets for an all-purge', () => {
        expect(purgeBodyFromDraft('all', '/ignored')).toEqual({
            kind: 'all',
            targets: [],
        })
    })

    it('refuses a path draft that does not start with /', () => {
        expect(purgeDraftIssue('path', 'assets/*')).toContain(
            'must start with /'
        )
    })

    it('refuses a duplicate target', () => {
        expect(purgeDraftIssue('tag', 'release-1, release-1')).toContain(
            'only once'
        )
    })

    it('accepts a valid tag draft', () => {
        expect(purgeDraftIssue('tag', 'release-1, release-2')).toBeNull()
    })
})

describe('vary headers', () => {
    it('round-trips a comma-separated list of names', () => {
        const headers = parseVaryHeaders('accept-encoding, accept-language')
        expect(headers).toEqual(['accept-encoding', 'accept-language'])
        expect(parseVaryHeaders(varyHeadersText(headers))).toEqual(headers)
    })
})

describe('labels and summaries', () => {
    it('names the providers', () => {
        expect(providerLabel('none')).toBe('Declarative only')
        expect(providerLabel('http')).toBe('HTTP purge provider')
    })

    it('reports an unknown publication read instead of zero hosts', () => {
        const status: CdnStatus = {
            providerConfigured: false,
            provider: 'none',
            hosts: [],
            publishedHostsKnown: false,
            generatedAt: '2026-12-09T12:00:00.000Z',
        }
        expect(publishedHostSummary(status)).toBe(
            'Published ingress hosts could not be read.'
        )
    })

    it('counts published hosts only', () => {
        const status: CdnStatus = {
            providerConfigured: true,
            provider: 'http',
            hosts: [
                {
                    host: 'a.example.com',
                    published: true,
                    configurationId: null,
                },
                {
                    host: 'b.example.com',
                    published: false,
                    configurationId: 'config-1',
                },
            ],
            publishedHostsKnown: true,
            generatedAt: '2026-12-09T12:00:00.000Z',
        }
        expect(publishedHostSummary(status)).toBe('1 published host')
    })
})
