import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import {
    defaultIngressLanes,
    type IngressLanes,
} from '@deployer/contracts-entities/entities/ingress/index'

import {
    DnsProviderRegistryService,
    type DnsProviderRegistryServiceShape,
} from '@/modules/providers/dns/shared/dns-provider-registry.service'
import {
    DEPLOYER_DNS_COMMENT,
    type DnsProviderRecord,
} from '@/modules/providers/dns/shared/dns-provider.interface'

import { EdgeDnsService } from './edge-dns.service'
import {
    isPubliclyResolvable,
    planLaneDnsRecords,
    recordTypeForProvider,
} from './lane-dns-plan'

const tunnelRecord = {
    name: '*.apps.example.com',
    type: 'CNAME' as const,
    contents: ['tun-1.cfargotunnel.com'],
    proxied: true,
    preferredAccountId: 'acc-1',
}
const meshAddresses = ['100.88.0.2', '100.88.0.1']
const publicLanes: IngressLanes = {
    ...defaultIngressLanes(),
    public: {
        enabled: true,
        provider: 'cloudflare-tunnel',
        domain: 'apps.example.com',
        acknowledgedInboundPorts: false,
        options: {},
    },
}

describe('planLaneDnsRecords', () => {
    it('plans nothing for a local-only install — *.localhost needs no DNS', () => {
        expect(
            planLaneDnsRecords(defaultIngressLanes(), {
                publicEdgeRecords: [],
                meshAddresses,
            })
        ).toEqual([])
    })

    it("takes the public lane's records from its edge provider, tagged with the lane", () => {
        expect(
            planLaneDnsRecords(publicLanes, {
                publicEdgeRecords: [tunnelRecord],
                meshAddresses,
            })
        ).toEqual([{ ...tunnelRecord, lane: 'public' }])
    })

    it('plans ONE record set when both lanes name the same wildcard', () => {
        const lanes: IngressLanes = {
            ...publicLanes,
            private: {
                enabled: true,
                domain: 'apps.example.com',
                exposeOnLan: false,
            },
        }
        expect(
            planLaneDnsRecords(lanes, {
                publicEdgeRecords: [tunnelRecord],
                meshAddresses,
            })
        ).toEqual([{ ...tunnelRecord, lane: 'public' }])
    })

    it('points a publicly resolvable private wildcard at every mesh address', () => {
        const lanes: IngressLanes = {
            ...defaultIngressLanes(),
            private: {
                enabled: true,
                domain: 'mesh.example.com',
                exposeOnLan: false,
            },
        }
        expect(
            planLaneDnsRecords(lanes, { publicEdgeRecords: [], meshAddresses })
        ).toEqual([
            {
                lane: 'private',
                name: '*.mesh.example.com',
                type: 'A',
                contents: ['100.88.0.1', '100.88.0.2'],
                proxied: false,
                preferredAccountId: null,
            },
        ])
    })

    it('never plans a private domain no public provider can serve', () => {
        const lanes: IngressLanes = {
            ...defaultIngressLanes(),
            private: {
                enabled: true,
                domain: 'deployer.internal',
                exposeOnLan: false,
            },
        }
        expect(
            planLaneDnsRecords(lanes, { publicEdgeRecords: [], meshAddresses })
        ).toEqual([])
        expect(isPubliclyResolvable('deployer.internal')).toBe(false)
        expect(isPubliclyResolvable('mesh.example.com')).toBe(true)
    })
})

function registry(
    records: DnsProviderRecord[],
    zoneFor: string | null = 'example.com'
) {
    const created: unknown[] = []
    const deleted: string[] = []
    const service = {
        listProviderTypes: () => Effect.succeed(['cloudflare']),
        listAccounts: vi.fn(() =>
            Effect.succeed([{ providerId: 'p1', providerType: 'cloudflare' }])
        ),
        findZoneForHostname: vi.fn(() =>
            Effect.succeed(
                zoneFor === null ? null : { zoneId: 'z1', zoneName: zoneFor }
            )
        ),
        listRecords: vi.fn(() => Effect.succeed(records)),
        createRecord: vi.fn((_account: unknown, input: unknown) => {
            created.push(input)
            const expected = input as {
                type: string
                name: string
                content: string
                proxied?: boolean
            }
            const record = {
                id: `created-${String(created.length)}`,
                zoneId: 'z1',
                name: expected.name,
                type: expected.type,
                content: expected.content,
                ttl: 1,
                proxied: expected.proxied ?? false,
            } satisfies DnsProviderRecord
            // A real provider makes the record readable right after the create; the fake does too, so
            // the reconcile's read-back check means something.
            records.push(record)
            return Effect.succeed(record)
        }),
        deleteRecord: vi.fn((_account: unknown, _zone: string, id: string) => {
            deleted.push(id)
            const at = records.findIndex((record) => record.id === id)
            if (at >= 0) records.splice(at, 1)
            return Effect.void
        }),
    } as unknown as DnsProviderRegistryServiceShape
    return { service, created, deleted }
}

const record = (
    id: string,
    type: string,
    content: string,
    proxied = false
): DnsProviderRecord => ({
    id,
    zoneId: 'z1',
    name: '*.apps.example.com',
    type,
    content,
    ttl: 1,
    proxied,
})

/** The service over a fake registry. */
const makeEdgeDnsService = (registry: DnsProviderRegistryServiceShape) =>
    // The fake registry reads nothing from the context, so the adapters' requirements are discharged.
    provideTo(
        new EdgeDnsService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(DnsProviderRegistryService, registry)
            ) as Effect.Effect<unknown>
    )

describe('EdgeDnsService', () => {
    const plan = {
        lane: 'public' as const,
        name: '*.apps.example.com',
        type: 'A' as const,
        contents: ['1.1.1.1', '2.2.2.2'],
        proxied: false,
        preferredAccountId: null,
    }

    it('converges the record set to exactly the planned contents', async () => {
        const { service, created, deleted } = registry([
            record('keep', 'A', '1.1.1.1'),
            record('stale', 'A', '9.9.9.9'),
            record('old-cname', 'CNAME', 'x.cfargotunnel.com', true),
        ])
        const [result] = await Effect.runPromise(
            makeEdgeDnsService(service).reconcile([plan])
        )
        expect(result?.status).toBe('synced')
        expect(deleted.sort()).toEqual(['old-cname', 'stale'])
        expect(created).toEqual([
            {
                zoneId: 'z1',
                type: 'A',
                name: '*.apps.example.com',
                content: '2.2.2.2',
                ttl: 1,
                proxied: false,
                comment: DEPLOYER_DNS_COMMENT,
            },
        ])
    })

    it('reports `manual` with the exact record when no provider owns the zone', async () => {
        const { service } = registry([], null)
        const [result] = await Effect.runPromise(
            makeEdgeDnsService(service).reconcile([plan])
        )
        expect(result).toMatchObject({ status: 'manual' })
        expect(result?.detail).toContain(
            'A *.apps.example.com → 1.1.1.1, 2.2.2.2'
        )
    })

    it('reports provider failures per record instead of throwing', async () => {
        const { service } = registry([])
        ;(
            service.listRecords as unknown as {
                mockReturnValueOnce(e: Effect.Effect<never, Error>): void
            }
        ).mockReturnValueOnce(Effect.fail(new Error('rate limited')))
        const dns = makeEdgeDnsService(service)
        const [result] = await Effect.runPromise(dns.reconcile([plan]))
        expect(result).toMatchObject({
            status: 'error',
            detail: 'rate limited',
        })
        expect(await Effect.runPromise(dns.results())).toEqual([result])
    })

    it('reports `error`, not `manual`, when the provider cannot answer at all', async () => {
        const { service } = registry([])
        ;(
            service.listAccounts as unknown as {
                mockReturnValueOnce(e: Effect.Effect<never, Error>): void
            }
        ).mockReturnValueOnce(Effect.fail(new Error('invalid token')))
        const [result] = await Effect.runPromise(
            makeEdgeDnsService(service).reconcile([plan])
        )
        expect(result).toMatchObject({
            status: 'error',
            detail: 'invalid token',
        })
    })

    it('does not claim `synced` when the provider does not serve the record afterwards', async () => {
        const { service } = registry([record('keep', 'A', '1.1.1.1')])
        const before = [record('keep', 'A', '1.1.1.1')]
        ;(
            service.listRecords as unknown as {
                mockImplementation(
                    fn: () => Effect.Effect<DnsProviderRecord[]>
                ): void
            }
        ).mockImplementation(() => Effect.succeed(before))
        const [result] = await Effect.runPromise(
            makeEdgeDnsService(service).reconcile([plan])
        )
        expect(result?.status).toBe('error')
        expect(result?.detail).toContain('does not serve')
    })

    it('reports an error when a write is accepted without a record coming back', async () => {
        const { service } = registry([])
        ;(
            service.createRecord as unknown as {
                mockReturnValueOnce(e: Effect.Effect<DnsProviderRecord>): void
            }
        ).mockReturnValueOnce(Effect.succeed({ id: '' } as DnsProviderRecord))
        const [result] = await Effect.runPromise(
            makeEdgeDnsService(service).reconcile([plan])
        )
        expect(result?.status).toBe('error')
        expect(result?.detail).toContain('returned no record')
    })
})

describe('recordTypeForProvider', () => {
    it('keeps a subdomain CNAME as a CNAME for every provider', () => {
        expect(
            recordTypeForProvider({
                name: 'www.example.com',
                type: 'CNAME',
                zoneName: 'example.com',
                providerType: 'route53',
            })
        ).toBe('CNAME')
    })

    it('keeps an apex CNAME on Cloudflare, which flattens it', () => {
        expect(
            recordTypeForProvider({
                name: 'example.com',
                type: 'CNAME',
                zoneName: 'example.com',
                providerType: 'cloudflare',
            })
        ).toBe('CNAME')
    })

    it('turns an apex CNAME into ALIAS on Route 53', () => {
        expect(
            recordTypeForProvider({
                name: 'example.com.',
                type: 'CNAME',
                zoneName: 'example.com',
                providerType: 'route53',
            })
        ).toBe('ALIAS')
    })
})
