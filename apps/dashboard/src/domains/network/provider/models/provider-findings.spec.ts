import { describe, expect, it } from 'vitest'

import type {
    NetworkDnsZones,
    NetworkOverview,
    NetworkTunnel,
    NetworkTunnels,
} from '@deployer/bff-contracts'

import {
    accountFindings,
    attentionOf,
    capabilityChecks,
    findingsOf,
    laneRecordFindings,
    listNames,
    providersSummary,
    recordIsInZones,
    tunnelFindings,
    zoneFindings,
    type ProviderFacts,
    type Source,
} from './provider-findings'

const provider: ProviderFacts = {
    id: 'p1',
    name: 'Acme',
    providerType: 'cloudflare',
    isActive: true,
    status: 'connected',
    tokenState: 'accepted',
    error: null,
    dnsManagement: true,
    tunnelManagement: true,
    zoneBrowsable: true,
}

function tunnel(patch: Partial<NetworkTunnel>): NetworkTunnel {
    return {
        id: 't1',
        name: 'edge',
        status: 'healthy',
        connections: 2,
        createdAt: null,
        usedByStack: false,
        ...patch,
    }
}

function tunnelsOf(
    tunnels: NetworkTunnel[],
    readError: string | null = null
): Source<NetworkTunnels> {
    return {
        state: 'ready',
        data: {
            accounts: [
                { providerId: 'p1', providerName: 'Acme', tunnels, readError },
            ],
            excluded: [],
            notChecked: [],
            generatedAt: '',
        },
    }
}

function zonesOf(
    zones: { name: string; status: string }[],
    notChecked: 'zones'[] = [],
    detail: string | null = null
): Source<NetworkDnsZones> {
    return {
        state: 'ready',
        data: {
            zones: zones.map((zone, index) => ({
                id: `z${String(index)}`,
                nameServers: [],
                ...zone,
            })),
            total: zones.length,
            notChecked,
            detail,
        },
    }
}

function overviewOf(
    laneRecords: NetworkOverview['laneRecords'],
    notChecked: 'ingress'[] = []
): Source<NetworkOverview> {
    return {
        state: 'ready',
        data: { laneRecords, notChecked } as unknown as NetworkOverview,
    }
}

const healthyZones = zonesOf([{ name: 'example.com', status: 'active' }])
const healthyTunnels = tunnelsOf([tunnel({})])
const healthyOverview = overviewOf([])

describe('provider findings', () => {
    it('finds nothing on a healthy account', () => {
        expect(
            findingsOf({
                provider,
                tunnels: healthyTunnels,
                zones: healthyZones,
                overview: healthyOverview,
            })
        ).toEqual([])
    })

    it('puts a rejected token first, with Replace the token, and does not repeat the failed reads', () => {
        const rejected = {
            ...provider,
            tokenState: 'rejected' as const,
            status: 'degraded' as const,
        }
        const found = findingsOf({
            provider: rejected,
            tunnels: { state: 'error', message: 'denied' },
            zones: { state: 'error', message: 'denied' },
            overview: healthyOverview,
        })
        expect(found.map((finding) => finding.id)).toEqual(['token-rejected'])
        expect(found[0]?.action).toEqual({
            kind: 'replaceToken',
            label: 'Replace the token',
        })
    })

    it('asks to verify when the token was never checked, and to switch on an inactive account', () => {
        const found = accountFindings({
            ...provider,
            tokenState: 'notChecked',
            status: 'unknown',
            isActive: false,
        })
        expect(
            found.map((finding) => [
                finding.id,
                finding.severity,
                finding.action?.kind,
            ])
        ).toEqual([
            ['token-not-checked', 'warning', 'verify'],
            ['inactive', 'warning', 'activate'],
        ])
    })

    it('says a failed check as a problem and quotes the reason', () => {
        const found = accountFindings({
            ...provider,
            status: 'error',
            error: 'timeout',
        })
        expect(found[0]?.sentence).toBe(
            'The last check of this account failed: timeout.'
        )
        expect(found[0]?.severity).toBe('problem')
    })

    it('flags the tunnel that carries the public lane with no connection as a problem, others by state', () => {
        const found = tunnelFindings(
            provider,
            tunnelsOf([
                tunnel({
                    id: 'a',
                    name: 'main',
                    connections: 0,
                    usedByStack: true,
                }),
                tunnel({
                    id: 'b',
                    name: 'old',
                    status: 'down',
                    connections: 0,
                }),
                tunnel({
                    id: 'c',
                    name: 'slow',
                    status: 'degraded',
                    connections: 1,
                }),
                tunnel({
                    id: 'd',
                    name: 'idle',
                    status: 'inactive',
                    connections: 0,
                }),
                tunnel({ id: 'e', name: 'fine' }),
                tunnel({
                    id: 'f',
                    name: 'unknown',
                    status: 'unknown',
                    connections: 0,
                }),
            ])
        )
        expect(found.map((finding) => [finding.id, finding.severity])).toEqual([
            ['tunnel:a', 'problem'],
            ['tunnel:b', 'problem'],
            ['tunnel:c', 'warning'],
            ['tunnel:d', 'warning'],
        ])
        expect(found[0]?.sentence).toBe(
            'Tunnel “main” carries the public lane and has no connections, so the public lane cannot be reached through it.'
        )
        expect(found[1]?.sentence).toBe('Tunnel “old” is down.')
        expect(found[2]?.sentence).toBe(
            'Tunnel “slow” is degraded, with 1 connection.'
        )
    })

    it('says "Could not check" for a tunnel read error and never reports it as healthy', () => {
        const found = tunnelFindings(provider, tunnelsOf([], 'forbidden'))
        expect(found).toHaveLength(1)
        expect(found[0]?.severity).toBe('unchecked')
        expect(found[0]?.sentence).toBe(
            'Could not check the tunnels: forbidden'
        )
        const failed = tunnelFindings(provider, {
            state: 'error',
            message: null,
        })
        expect(failed[0]?.sentence).toBe('Could not check the tunnels.')
        expect(tunnelFindings(provider, { state: 'loading' })).toEqual([])
        expect(
            tunnelFindings(
                { ...provider, tunnelManagement: false },
                { state: 'error', message: null }
            )
        ).toEqual([])
    })

    it('lists zones that are not active and says when the zones could not be read', () => {
        const found = zoneFindings(
            provider,
            zonesOf([
                { name: 'a.com', status: 'active' },
                { name: 'b.com', status: 'pending' },
                { name: 'c.com', status: 'moved' },
            ])
        )
        expect(found[0]?.sentence).toBe(
            '2 zones are not active: b.com (pending), c.com (moved).'
        )
        const unread = zoneFindings(
            provider,
            zonesOf([], ['zones'], 'no permission')
        )
        expect(unread[0]?.severity).toBe('unchecked')
        expect(unread[0]?.sentence).toBe(
            'Could not check the zones: no permission.'
        )
    })

    it('flags lane records written wrongly or left to do by hand, only inside this account’s zones', () => {
        const overview = overviewOf([
            {
                lane: 'public',
                name: '*.apps.example.com',
                type: 'CNAME',
                contents: [],
                status: 'error',
                detail: 'zone is locked',
            },
            {
                lane: 'public',
                name: 'web.example.com',
                type: 'CNAME',
                contents: [],
                status: 'manual',
                detail: null,
            },
            {
                lane: 'public',
                name: 'x.other.org',
                type: 'A',
                contents: [],
                status: 'error',
                detail: null,
            },
            {
                lane: 'private',
                name: 'ok.example.com',
                type: 'A',
                contents: [],
                status: 'synced',
                detail: null,
            },
        ])
        const found = laneRecordFindings(provider, healthyZones, overview)
        expect(found.map((finding) => [finding.id, finding.severity])).toEqual([
            ['records-error', 'problem'],
            ['records-manual', 'warning'],
        ])
        expect(found[0]?.sentence).toBe(
            '1 record the platform needs was not written: *.apps.example.com. zone is locked'
        )
        expect(found[1]?.sentence).toBe(
            '1 record in this account’s zones has to be created by hand: web.example.com.'
        )
    })

    it('does not guess which records are this account’s when the zones or the lanes were not read', () => {
        expect(
            laneRecordFindings(provider, { state: 'loading' }, healthyOverview)
        ).toEqual([])
        expect(
            laneRecordFindings(provider, healthyZones, {
                state: 'error',
                message: null,
            })[0]?.sentence
        ).toBe('Could not check the lane records.')
        expect(
            laneRecordFindings(
                provider,
                healthyZones,
                overviewOf([], ['ingress'])
            )[0]?.severity
        ).toBe('unchecked')
    })

    it('matches a record to a zone by suffix on a dot boundary', () => {
        expect(recordIsInZones('a.example.com', ['example.com'])).toBe(true)
        expect(recordIsInZones('EXAMPLE.com.', ['example.com'])).toBe(true)
        expect(recordIsInZones('badexample.com', ['example.com'])).toBe(false)
    })

    it('orders problems, then warnings, then what could not be checked', () => {
        const found = findingsOf({
            provider: { ...provider, isActive: true },
            tunnels: tunnelsOf([tunnel({ status: 'degraded' })]),
            zones: { state: 'error', message: 'boom' },
            overview: healthyOverview,
        })
        expect(found.map((finding) => finding.severity)).toEqual([
            'warning',
            'unchecked',
        ])
        const worse = findingsOf({
            provider: { ...provider, tokenState: 'notChecked' },
            tunnels: tunnelsOf([tunnel({ status: 'down', connections: 0 })]),
            zones: { state: 'error', message: 'boom' },
            overview: healthyOverview,
        })
        expect(worse.map((finding) => finding.severity)).toEqual([
            'problem',
            'warning',
            'unchecked',
        ])
    })
})

describe('capability checks', () => {
    it('says Working, Cannot read, and Not checked from what the reads returned', () => {
        const ok = capabilityChecks({
            provider,
            tunnels: healthyTunnels,
            zones: healthyZones,
        })
        expect(
            ok.map((check) => [
                check.capability,
                check.state,
                check.summary,
                check.detail,
            ])
        ).toEqual([
            ['zones', 'working', 'Working', '1 zone read'],
            ['tunnels', 'working', 'Working', '1 tunnel listed'],
        ])
        const bad = capabilityChecks({
            provider,
            tunnels: tunnelsOf([], 'forbidden'),
            zones: zonesOf([], ['zones'], 'no permission'),
        })
        expect(bad.map((check) => [check.state, check.summary])).toEqual([
            ['cannot', 'Cannot read zones: no permission'],
            ['cannot', 'Cannot read tunnels: forbidden'],
        ])
        expect(bad[0]?.needs).toEqual(['Zone: read', 'DNS: edit'])
        expect(bad[1]?.needs).toEqual(['Account: Cloudflare Tunnel edit'])
        const waiting = capabilityChecks({
            provider,
            tunnels: { state: 'loading' },
            zones: { state: 'loading' },
        })
        expect(waiting.map((check) => check.summary)).toEqual([
            'Not checked yet',
            'Not checked yet',
        ])
    })

    it('only lists what the account claims', () => {
        const zonesOnly = capabilityChecks({
            provider: { ...provider, tunnelManagement: false },
            tunnels: { state: 'loading' },
            zones: healthyZones,
        })
        expect(zonesOnly.map((check) => check.capability)).toEqual(['zones'])
        const nothing = capabilityChecks({
            provider: {
                ...provider,
                tunnelManagement: false,
                dnsManagement: false,
                zoneBrowsable: false,
            },
            tunnels: { state: 'loading' },
            zones: { state: 'loading' },
        })
        expect(nothing).toEqual([])
    })
})

describe('the providers list', () => {
    it('counts what needs attention from the account and its tunnels', () => {
        expect(attentionOf(provider, healthyTunnels)).toEqual({
            level: 'ok',
            needsAttention: false,
            reasons: [],
        })
        const down = attentionOf(
            provider,
            tunnelsOf([tunnel({ status: 'down' })])
        )
        expect(down.level).toBe('problem')
        expect(down.needsAttention).toBe(true)
        const unread = attentionOf(provider, { state: 'error', message: null })
        expect(unread).toEqual({
            level: 'unchecked',
            needsAttention: false,
            reasons: [],
        })
        expect(
            attentionOf(
                { ...provider, tokenState: 'rejected' },
                { state: 'error', message: null }
            ).level
        ).toBe('problem')
    })

    it('says the summary in words', () => {
        expect(providersSummary(0, 0)).toBe('No accounts')
        expect(providersSummary(1, 0)).toBe(
            '1 account, nothing needs attention'
        )
        expect(providersSummary(3, 1)).toBe('3 accounts, 1 needs attention')
        expect(providersSummary(3, 2)).toBe('3 accounts, 2 need attention')
    })

    it('shortens a long list of names', () => {
        expect(listNames(['a', 'b', 'c'])).toBe('a, b, c')
        expect(listNames(['a', 'b', 'c', 'd', 'e'])).toBe('a, b, c and 2 more')
    })
})
