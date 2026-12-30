import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { ServiceClient } from '../../../../../server/service-client/service-client'
import { PlatformSecret } from '../../../auth/orpc/secrets'
import { TraefikRepository } from '../../../traefik/repositories/traefik.repository'
import { TraefikSyncService } from '../../../traefik/services/traefik-sync/traefik-sync.service'
import { TraefikVariableResolverService } from '../../../traefik/services/traefik-variable-resolver.service'
import { TraefikService } from '../../../traefik/services/traefik.service'
import { CustomCertificateService } from '../../certificates/custom-certificate.service'
import { ServiceDomainMappingRepository } from '../../repositories/service-domain-mapping.repository'

import { DomainRoutingService } from './domain-routing.service'

const urlRow = {
    mappingId: 'm1',
    subdomain: 'api',
    basePath: '/v1',
    isPrimary: true,
    sslEnabled: true,
    sslProvider: 'letsencrypt' as const,
    orgDomain: 'example.com',
}

/** The live class over the tags each method yields — the shape channels, exercised. */
const routing = (
    mappings: Partial<ServiceDomainMappingRepository['Service']>,
    traefik: Partial<TraefikRepository['Service']> = {},
    sync: Partial<TraefikSyncService['Service']> = {},
    extras: {
        readonly traefikService?: Record<string, unknown>
        readonly customCertificates?: Record<string, unknown>
        readonly client?: { provisionCertificate: ReturnType<typeof vi.fn> }
        readonly secret?: string | null
    } = {}
) =>
    provideTo(
        new DomainRoutingService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    ServiceDomainMappingRepository,
                    mappings as ServiceDomainMappingRepository['Service']
                ),
                Effect.provideService(
                    TraefikRepository,
                    traefik as TraefikRepository['Service']
                ),
                Effect.provideService(
                    TraefikSyncService,
                    sync as TraefikSyncService['Service']
                ),
                Effect.provideService(
                    TraefikVariableResolverService,
                    TraefikVariableResolverService.live
                ),
                Effect.provideService(
                    TraefikService,
                    (extras.traefikService ?? {}) as never
                ),
                Effect.provideService(
                    CustomCertificateService,
                    (extras.customCertificates ?? {}) as never
                ),
                Effect.provideService(ServiceClient, {
                    systemActorClientFor: () => extras.client ?? {},
                } as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed(extras.secret ?? 'secret'),
                    accepted: () => Effect.succeed(['secret']),
                } as never)
            ) as Effect.Effect<unknown>
    )

describe('DomainRoutingService', () => {
    it('maps url rows to reachable URLs, base path normalized', async () => {
        const service = routing({
            findServiceUrlRows: () =>
                Effect.succeed([{ ...urlRow, basePath: 'v1/' }]),
        })
        const urls = await Effect.runPromise(service.resolveServiceUrls('s1'))
        expect(urls).toEqual([
            {
                mappingId: 'm1',
                host: 'api.example.com',
                domain: 'example.com',
                subdomain: 'api',
                basePath: '/v1',
                fullUrl: 'https://api.example.com/v1',
                isPrimary: true,
                sslEnabled: true,
                sslProvider: 'letsencrypt',
            },
        ])
    })

    it('resolves the primary URL', async () => {
        const service = routing({
            findServiceUrlRows: () => Effect.succeed([urlRow]),
        })
        expect(await Effect.runPromise(service.resolvePrimaryUrl('s1'))).toBe(
            'https://api.example.com/v1'
        )
    })

    it('answers null when the service has no mapping', async () => {
        const service = routing({
            findServiceUrlRows: () => Effect.succeed([]),
        })
        expect(
            await Effect.runPromise(service.resolvePrimaryUrl('s1'))
        ).toBeNull()
    })

    it('returns false when a preview route has no config', async () => {
        const service = routing(
            {},
            { getServiceConfigByServiceId: () => Effect.succeed(undefined) }
        )
        expect(
            await Effect.runPromise(service.removePreviewRoute('s1', 'p.x.com'))
        ).toBe(false)
    })

    it('retires the routes when the service has no mapping left', async () => {
        const retired: string[] = []
        const service = routing(
            { findServiceUrlRows: () => Effect.succeed([]) },
            {
                getServiceConfigByServiceId: () =>
                    Effect.succeed({ id: 'c1' } as never),
                getDomainRoutesByConfigId: () =>
                    Effect.succeed([{ id: 'r1' }, { id: 'r2' }] as never),
                updateDomainRoute: (id: string) => {
                    retired.push(id)
                    return Effect.succeed({} as never)
                },
            },
            { syncServiceConfiguration: () => Effect.void as never }
        )
        const result = await Effect.runPromise(service.syncServiceRoutes('s1'))
        expect(result).toMatchObject({
            success: false,
            reason: 'no_domain_mappings',
        })
        // Both hosts the config still carried are retired, not just the primary.
        expect(retired).toEqual(['r1', 'r2'])
    })

    it('surfaces the storage failure of the mapping read', async () => {
        const service = routing({
            findServiceUrlRows: () =>
                Effect.fail({ _tag: 'StorageFailure' } as never),
        })
        await expect(
            Effect.runPromise(service.resolveServiceUrls('s1'))
        ).rejects.toMatchObject({ _tag: 'StorageFailure' })
    })

    describe('provisionTlsCertificate', () => {
        const issued = {
            id: 'cert-1',
            host: 'api.example.com',
            domains: ['api.example.com', 'example.com'],
            version: 1,
            source: 'acme' as const,
            status: 'active' as const,
            fingerprintSha256: 'ab',
            serialNumber: '01',
            issuer: 'CN=Test CA',
            subject: 'CN=api.example.com',
            notBefore: '2026-12-01T00:00:00.000Z',
            notAfter: '2027-03-01T00:00:00.000Z',
            supersedesId: null,
            revokedAt: null,
            revokedReason: null,
            createdAt: '2026-12-01T00:00:00.000Z',
        }

        it('requests a real certificate through fleet issuance and records its metadata via TraefikService', async () => {
            const provisionCertificate = vi.fn(() =>
                Promise.resolve({
                    attempt: { id: 'a1', status: 'succeeded' },
                    certificate: issued,
                })
            )
            const addSSLCertificate = vi.fn(
                (_configId: string, _cert: unknown) =>
                    Effect.succeed({ id: 'row-1' })
            )
            const service = routing(
                {
                    findServiceUrlRows: () =>
                        Effect.succeed([{ ...urlRow, basePath: null }]),
                },
                {
                    getServiceConfigByServiceId: () =>
                        Effect.succeed({ id: 'c1' } as never),
                    getSSLCertificatesByConfigId: () =>
                        Effect.succeed([] as never),
                },
                {},
                {
                    traefikService: { addSSLCertificate },
                    customCertificates: {
                        listCertificates: () => Effect.succeed([]),
                    },
                    client: { provisionCertificate },
                }
            )
            const result = await Effect.runPromise(
                service.provisionTlsCertificate('s1')
            )
            expect(result).toEqual({
                provisioned: true,
                host: 'api.example.com',
            })
            expect(provisionCertificate).toHaveBeenCalledWith(
                { domain: 'api.example.com', wildcard: false },
                expect.anything()
            )
            expect(addSSLCertificate).toHaveBeenCalledWith('c1', {
                domain: 'api.example.com',
                subjectAltNames: ['example.com'],
                issuer: 'CN=Test CA',
                serialNumber: '01',
                fingerprint: 'ab',
                notBefore: new Date('2026-12-01T00:00:00.000Z'),
                notAfter: new Date('2027-03-01T00:00:00.000Z'),
                certificateData: undefined,
                autoRenew: true,
                renewalThreshold: 30,
                isActive: true,
            })
        })

        it('reuses an already stored active certificate without calling issuance', async () => {
            const provisionCertificate = vi.fn()
            const addSSLCertificate = vi.fn(() =>
                Effect.succeed({ id: 'row-1' })
            )
            const service = routing(
                {
                    findServiceUrlRows: () =>
                        Effect.succeed([{ ...urlRow, basePath: null }]),
                },
                {
                    getServiceConfigByServiceId: () =>
                        Effect.succeed({ id: 'c1' } as never),
                    getSSLCertificatesByConfigId: () =>
                        Effect.succeed([] as never),
                },
                {},
                {
                    traefikService: { addSSLCertificate },
                    customCertificates: {
                        listCertificates: () => Effect.succeed([issued]),
                    },
                    client: { provisionCertificate },
                }
            )
            const result = await Effect.runPromise(
                service.provisionTlsCertificate('s1')
            )
            expect(result.provisioned).toBe(true)
            expect(provisionCertificate).not.toHaveBeenCalled()
            expect(addSSLCertificate).toHaveBeenCalledTimes(1)
        })

        it('does not fabricate a certificate when the pipeline returns none', async () => {
            const addSSLCertificate = vi.fn()
            const service = routing(
                {
                    findServiceUrlRows: () =>
                        Effect.succeed([{ ...urlRow, basePath: null }]),
                },
                {
                    getServiceConfigByServiceId: () =>
                        Effect.succeed({ id: 'c1' } as never),
                    getSSLCertificatesByConfigId: () =>
                        Effect.succeed([] as never),
                },
                {},
                {
                    traefikService: { addSSLCertificate },
                    customCertificates: {
                        listCertificates: () => Effect.succeed([]),
                    },
                    client: {
                        provisionCertificate: vi.fn(() =>
                            Promise.resolve({
                                attempt: { id: 'a1', status: 'refused' },
                                certificate: null,
                            })
                        ),
                    },
                }
            )
            await expect(
                Effect.runPromise(service.provisionTlsCertificate('s1'))
            ).rejects.toMatchObject({ _tag: 'DomainRoutingFailure' })
            expect(addSSLCertificate).not.toHaveBeenCalled()
        })

        it('refuses a custom provider with no uploaded certificate', async () => {
            const addSSLCertificate = vi.fn()
            const service = routing(
                {
                    findServiceUrlRows: () =>
                        Effect.succeed([
                            {
                                ...urlRow,
                                basePath: null,
                                sslProvider: 'custom' as const,
                            },
                        ]),
                },
                {
                    getServiceConfigByServiceId: () =>
                        Effect.succeed({ id: 'c1' } as never),
                    getSSLCertificatesByConfigId: () =>
                        Effect.succeed([] as never),
                },
                {},
                {
                    traefikService: { addSSLCertificate },
                    customCertificates: {
                        listCertificates: () => Effect.succeed([]),
                    },
                    client: { provisionCertificate: vi.fn() },
                }
            )
            const result = await Effect.runPromise(
                service.provisionTlsCertificate('s1')
            )
            expect(result).toEqual({
                provisioned: false,
                host: 'api.example.com',
                reason: 'custom_certificate_not_uploaded',
            })
            expect(addSSLCertificate).not.toHaveBeenCalled()
        })
    })
})
