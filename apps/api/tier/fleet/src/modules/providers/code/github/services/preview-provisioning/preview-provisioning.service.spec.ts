import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { resolvePreviewPolicy } from '@deployer/runtime-contracts'

/** The store returns the canonical policy with the legacy numeric TTL attached. */
const resolvedPreviewPolicy = (
    input: Parameters<typeof resolvePreviewPolicy>[0]
) => {
    const policy = resolvePreviewPolicy(input)
    return {
        ...policy,
        ttlHours: policy.ttlHours ?? policy.autoCleanupDays * 24,
    }
}
import { DomainRoutingFailure } from '@deployer/shared/core/modules/domain/errors/index'

import {
    DomainRouting,
    type DomainRoutingShape,
} from '@/core/ports/domain-routing.port'
import {
    PublicAccessPoint,
    type PublicAccessPointShape,
} from '@/core/ports/public-access-point.port'
import {
    CloudflareDnsProviderService,
    type CloudflareDnsProviderServiceShape,
} from '@/modules/providers/dns/cloudflare/services/cloudflare-dns-provider/cloudflare-dns-provider.service'

import {
    PreviewEnvironmentStore,
    type PreviewEnvironmentStoreShape,
} from '../../repositories/preview-environment.repository'
import {
    DeploymentTriggerGateway,
    type DeploymentTriggerGatewayShape,
} from '../deployment-trigger/deployment-trigger.gateway'

import { PreviewProvisioningService } from './preview-provisioning.service'

const input = {
    serviceId: 'svc-1',
    previewName: 'pr-7',
    prNumber: 7,
    branchName: 'feat/x',
    deliveryId: 'd-1',
}
const account = { providerId: 'p1', providerType: 'cloudflare' }

function setup() {
    const store = {
        deactivateByFullDomain: vi.fn(() => Effect.void),
        findExpired: vi.fn(() =>
            Effect.succeed(
                [] as {
                    id: string
                    serviceId: string
                    subdomain: string
                    fullDomain: string
                }[]
            )
        ),
        findOrphaned: vi.fn(() =>
            Effect.succeed(
                [] as {
                    id: string
                    serviceId: string
                    subdomain: string
                    fullDomain: string
                }[]
            )
        ),
        findLatestDeploymentByService: vi.fn(() =>
            Effect.succeed<{ id: string } | null>({ id: 'dep-1' })
        ),
        upsertPreview: vi.fn(() => Effect.void),
        // PROJ-071 / DEPLOY-108: project policy, quota and the managed row actions.
        findPolicyForService: vi.fn(() =>
            Effect.succeed(
                resolvedPreviewPolicy({
                    legacyProjectSettings: { maxPreviewEnvironments: 5 },
                })
            )
        ),
        findActiveBySubdomain: vi.fn(() =>
            Effect.succeed<{
                id: string
                deploymentId: string
                serviceId: string
                fullDomain: string
            } | null>({
                id: 'pv-1',
                deploymentId: 'dep-1',
                serviceId: 'svc-1',
                fullDomain: 'pr-7.example.com',
            })
        ),
        countActiveForServiceProject: vi.fn(() => Effect.succeed(0)),
        findById: vi.fn(() =>
            Effect.succeed<{
                id: string
                deploymentId: string
                serviceId: string
                subdomain: string
                fullDomain: string
                expiresAt: Date | null
                isActive: boolean
            } | null>({
                id: 'pv-1',
                deploymentId: 'dep-1',
                serviceId: 'svc-1',
                subdomain: 'pr-7',
                fullDomain: 'pr-7.example.com',
                expiresAt: new Date('2030-01-08T00:00:00Z'),
                isActive: true,
            })
        ),
        extendExpiry: vi.fn(() => Effect.succeed({ id: 'pv-1' })),
        markProvisioningStatus: vi.fn(() => Effect.succeed('pv-1')),
        deactivateById: vi.fn(() => Effect.void),
        listByProject: vi.fn(() => Effect.succeed([])),
    }
    const gateway = {
        relay: vi.fn(),
        teardownPreview: vi.fn(() =>
            Effect.succeed({
                deploymentId: 'dep-1',
                cancelled: true,
                resourceRemoved: true,
                alreadyGone: false,
            })
        ),
    }
    const routing = {
        resolveServiceUrls: vi.fn(() =>
            Effect.succeed<object[]>([
                { domain: 'example.com', isPrimary: true },
            ])
        ),
        addPreviewRoute: vi.fn(
            (): Effect.Effect<object | null, DomainRoutingFailure> =>
                Effect.succeed({})
        ),
        removePreviewRoute: vi.fn(
            (): Effect.Effect<boolean, DomainRoutingFailure> =>
                Effect.succeed(true)
        ),
    }
    const accessPoint = {
        getAccessPoint: vi.fn(() =>
            Effect.succeed({
                kind: 'tunnel',
                address: 'tun.cfargotunnel.com',
                configured: true,
            })
        ),
    }
    const dns = {
        findFirstActiveProvider: vi.fn(() =>
            Effect.succeed<typeof account | null>(account)
        ),
        findZoneForHostname: vi.fn(() =>
            Effect.succeed<{ zoneId: string; zoneName: string } | null>({
                zoneId: 'z1',
                zoneName: 'example.com',
            })
        ),
        createRecord: vi.fn(
            (
                _account: unknown,
                record: { name: string; type: string; content: string }
            ) => Effect.succeed({ ...record, id: 'rec-1' })
        ),
        listRecords: vi.fn(() => Effect.succeed([])),
        deleteRecord: vi.fn(() => Effect.void),
    }
    // The fakes need nothing from the context beyond what is provided here.
    const service = provideTo(
        new PreviewProvisioningService.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    PreviewEnvironmentStore,
                    store as unknown as PreviewEnvironmentStoreShape
                ),
                Effect.provideService(
                    DomainRouting,
                    routing as unknown as DomainRoutingShape
                ),
                Effect.provideService(
                    PublicAccessPoint,
                    accessPoint as unknown as PublicAccessPointShape
                ),
                Effect.provideService(
                    CloudflareDnsProviderService,
                    dns as unknown as CloudflareDnsProviderServiceShape
                ),
                Effect.provideService(
                    DeploymentTriggerGateway,
                    gateway as unknown as DeploymentTriggerGatewayShape
                )
            ) as Effect.Effect<unknown>
    )
    return { service, store, routing, accessPoint, dns, gateway }
}

describe('PreviewProvisioningService', () => {
    let t: ReturnType<typeof setup>
    beforeEach(() => {
        vi.clearAllMocks()
        t = setup()
    })

    describe('provisionPreview', () => {
        it("creates the DNS record, the route and the preview row on the service's primary domain", async () => {
            const result = await Effect.runPromise(
                t.service.provisionPreview(input)
            )

            expect(result).toEqual({
                action: 'provisioned',
                reason: 'preview_provisioned',
                host: 'pr-7.example.com',
                dnsRecord: {
                    name: 'pr-7.example.com',
                    type: 'CNAME',
                    content: 'tun.cfargotunnel.com',
                },
                routeApplied: true,
                recorded: true,
            })
            expect(t.routing.addPreviewRoute).toHaveBeenCalledWith(
                'svc-1',
                'pr-7.example.com',
                { sslEnabled: true }
            )
            expect(t.store.upsertPreview).toHaveBeenCalledWith(
                expect.objectContaining({
                    deploymentId: 'dep-1',
                    subdomain: 'pr-7',
                    fullDomain: 'pr-7.example.com',
                    branchName: 'feat/x',
                })
            )
        })

        it('is skipped when the service has no domain mapping', async () => {
            t.routing.resolveServiceUrls.mockReturnValue(Effect.succeed([]))

            const result = await Effect.runPromise(
                t.service.provisionPreview(input)
            )

            expect(result).toMatchObject({
                action: 'skipped',
                reason: 'no_domain_mapping',
                host: null,
            })
            expect(t.routing.addPreviewRoute).not.toHaveBeenCalled()
        })

        it('points an IP access point at an A record', async () => {
            t.accessPoint.getAccessPoint.mockReturnValue(
                Effect.succeed({
                    kind: 'ip',
                    address: '203.0.113.9',
                    configured: true,
                })
            )

            const result = await Effect.runPromise(
                t.service.provisionPreview(input)
            )

            expect(t.dns.createRecord).toHaveBeenCalledWith(
                account,
                expect.objectContaining({ type: 'A', content: '203.0.113.9' })
            )
            expect(result).toMatchObject({ dnsRecord: { type: 'A' } })
        })

        it('creates no record when no DNS provider covers the zone, and still routes', async () => {
            t.dns.findZoneForHostname.mockReturnValue(Effect.succeed(null))

            const result = await Effect.runPromise(
                t.service.provisionPreview(input)
            )

            expect(t.dns.createRecord).not.toHaveBeenCalled()
            expect(result).toMatchObject({
                action: 'provisioned',
                dnsRecord: null,
                routeApplied: true,
            })
        })

        it('keeps going when the DNS step fails: the route and the row are still provisioned', async () => {
            t.dns.createRecord.mockReturnValue(
                Effect.fail(new Error('cloudflare down')) as never
            )

            const result = await Effect.runPromise(
                t.service.provisionPreview(input)
            )

            expect(result).toMatchObject({
                dnsRecord: null,
                routeApplied: true,
                recorded: true,
            })
        })

        it('keeps going when the route step fails', async () => {
            t.routing.addPreviewRoute.mockReturnValue(
                Effect.fail(
                    new DomainRoutingFailure({ operation: 'traefik down' })
                )
            )

            const result = await Effect.runPromise(
                t.service.provisionPreview(input)
            )

            expect(result).toMatchObject({
                routeApplied: false,
                recorded: true,
            })
        })

        it('records a branch preview like a pull request, and no row without a deployment', async () => {
            const branch = await Effect.runPromise(
                t.service.provisionPreview({ ...input, prNumber: null })
            )
            expect(branch).toMatchObject({ recorded: true })
            expect(t.store.upsertPreview).toHaveBeenCalledWith(
                expect.objectContaining({ subdomain: 'pr-7' })
            )

            t.store.upsertPreview.mockClear()
            t.store.findLatestDeploymentByService.mockReturnValue(
                Effect.succeed(null)
            )
            const result = await Effect.runPromise(
                t.service.provisionPreview(input)
            )
            expect(result).toMatchObject({ recorded: false })
            expect(t.store.upsertPreview).not.toHaveBeenCalled()
        })

        it('writes the row before the steps run and settles it ready', async () => {
            const result = await Effect.runPromise(
                t.service.provisionPreview(input)
            )

            expect(result).toMatchObject({ recorded: true })
            expect(t.store.upsertPreview).toHaveBeenCalledWith(
                expect.objectContaining({
                    subdomain: 'pr-7',
                    provisioningStatus: 'provisioning',
                })
            )
            expect(t.store.markProvisioningStatus).toHaveBeenCalledWith(
                'pr-7',
                'ready',
                undefined
            )
        })

        it('retries a failing step and settles the row failed with the reason', async () => {
            t.dns.createRecord.mockReturnValue(
                Effect.fail(new Error('cloudflare down')) as never
            )

            const result = await Effect.runPromise(
                t.service.provisionPreview(input)
            )

            expect(result).toMatchObject({
                reason: 'preview_provisioning_failed',
                dnsRecord: null,
                routeApplied: true,
            })
            // Three attempts: the first plus the two bounded retries.
            expect(t.dns.createRecord).toHaveBeenCalledTimes(3)
            expect(t.store.markProvisioningStatus).toHaveBeenCalledWith(
                'pr-7',
                'failed',
                expect.stringContaining('cloudflare down')
            )
        })

        it('refuses a NEW preview above the project cap before provisioning anything', async () => {
            t.store.findActiveBySubdomain.mockReturnValue(Effect.succeed(null))
            t.store.findPolicyForService.mockReturnValue(
                Effect.succeed(
                    resolvedPreviewPolicy({
                        legacyProjectSettings: { maxPreviewEnvironments: 3 },
                    })
                )
            )
            t.store.countActiveForServiceProject.mockReturnValue(
                Effect.succeed(3)
            )

            const result = await Effect.runPromise(
                t.service.provisionPreview(input)
            )

            expect(result).toMatchObject({
                action: 'skipped',
                reason: 'preview_cap_reached',
                host: null,
            })
            expect(t.routing.addPreviewRoute).not.toHaveBeenCalled()
            expect(t.dns.createRecord).not.toHaveBeenCalled()
            expect(t.store.upsertPreview).not.toHaveBeenCalled()
        })

        it('refuses provisioning when the policy disables previews or has problems', async () => {
            t.store.findPolicyForService.mockReturnValue(
                Effect.succeed(
                    resolvedPreviewPolicy({
                        groupSettings: { 'previews.enabled': false },
                    })
                )
            )
            const disabled = await Effect.runPromise(
                t.service.provisionPreview(input)
            )
            expect(disabled).toMatchObject({
                action: 'skipped',
                reason: 'previews_disabled',
            })
            expect(t.routing.addPreviewRoute).not.toHaveBeenCalled()

            t.store.findPolicyForService.mockReturnValue(
                Effect.succeed(
                    resolvedPreviewPolicy({
                        groupSettings: {
                            'previews.baseline': 'production',
                            'previews.dependencies': 'read-write',
                        },
                    })
                )
            )
            const refused = await Effect.runPromise(
                t.service.provisionPreview(input)
            )
            expect(refused).toMatchObject({
                action: 'skipped',
                reason: 'preview_policy_production_write_refused',
            })
        })

        it('writes no expiry for a merged TTL policy and renders a custom url pattern', async () => {
            t.store.findPolicyForService.mockReturnValue(
                Effect.succeed(
                    resolvedPreviewPolicy({
                        groupSettings: {
                            'previews.ttl': 'merged',
                            'previews.urlPattern':
                                'pr-{number}-{branch}.{domain}',
                        },
                    })
                )
            )
            const result = await Effect.runPromise(
                t.service.provisionPreview(input)
            )
            expect(result).toMatchObject({
                action: 'provisioned',
                host: 'pr-7-feat-x.example.com',
            })
            expect(t.store.upsertPreview).toHaveBeenCalledWith(
                expect.objectContaining({
                    fullDomain: 'pr-7-feat-x.example.com',
                    ttlHours: null,
                })
            )
            expect(t.routing.addPreviewRoute).toHaveBeenCalledWith(
                'svc-1',
                'pr-7-feat-x.example.com',
                { sslEnabled: true }
            )
        })

        it('admits a refresh of an existing preview even at the cap', async () => {
            t.store.findPolicyForService.mockReturnValue(
                Effect.succeed(
                    resolvedPreviewPolicy({
                        legacyProjectSettings: { maxPreviewEnvironments: 3 },
                    })
                )
            )
            t.store.countActiveForServiceProject.mockReturnValue(
                Effect.succeed(3)
            )

            const result = await Effect.runPromise(
                t.service.provisionPreview(input)
            )

            expect(result).toMatchObject({ action: 'provisioned' })
            expect(t.store.countActiveForServiceProject).not.toHaveBeenCalled()
        })
    })

    describe('enqueuePreview', () => {
        it('answers accepted and settles the row in the background', async () => {
            const enqueued = await Effect.runPromise(
                t.service.enqueuePreview(input)
            )
            expect(enqueued).toEqual({
                accepted: true,
                reason: 'preview_provisioning_queued',
            })

            await new Promise((resolve) => setTimeout(resolve, 0))
            expect(t.store.markProvisioningStatus).toHaveBeenCalledWith(
                'pr-7',
                'ready',
                undefined
            )
        })

        it('does not queue a preview the quota refuses', async () => {
            t.store.findActiveBySubdomain.mockReturnValue(Effect.succeed(null))
            t.store.findPolicyForService.mockReturnValue(
                Effect.succeed(
                    resolvedPreviewPolicy({
                        legacyProjectSettings: { maxPreviewEnvironments: 3 },
                    })
                )
            )
            t.store.countActiveForServiceProject.mockReturnValue(
                Effect.succeed(3)
            )

            const enqueued = await Effect.runPromise(
                t.service.enqueuePreview(input)
            )

            expect(enqueued).toEqual({
                accepted: false,
                reason: 'preview_cap_reached',
            })
            expect(t.routing.addPreviewRoute).not.toHaveBeenCalled()
        })
    })

    describe('cleanupPreview', () => {
        const dnsRecord = {
            id: 'rec-1',
            zoneId: 'z1',
            name: 'pr-7.example.com',
            type: 'CNAME',
            content: 'tun.cfargotunnel.com',
            ttl: 1,
            proxied: true,
        }

        it('removes the route and the DNS record and marks the row inactive', async () => {
            t.dns.listRecords.mockReturnValue(
                Effect.succeed([dnsRecord]) as never
            )
            const result = await Effect.runPromise(
                t.service.cleanupPreview({ ...input, reason: 'pr_closed' })
            )

            expect(result).toEqual({
                action: 'cleaned',
                reason: 'pr_closed',
                host: 'pr-7.example.com',
                dnsRecord: {
                    name: 'pr-7.example.com',
                    type: 'CNAME',
                    content: 'tun.cfargotunnel.com',
                },
                routeApplied: true,
                recorded: false,
                resourceRemoved: true,
            })
            expect(t.dns.deleteRecord).toHaveBeenCalledWith(
                account,
                'z1',
                'rec-1'
            )
            expect(t.store.deactivateByFullDomain).toHaveBeenCalledWith(
                'pr-7.example.com'
            )
            expect(t.gateway.teardownPreview).toHaveBeenCalledWith('dep-1')
        })

        it('still marks the row inactive when the route and the DNS cleanup fail', async () => {
            t.routing.removePreviewRoute.mockReturnValue(
                Effect.fail(
                    new DomainRoutingFailure({ operation: 'traefik down' })
                )
            )
            t.dns.deleteRecord.mockReturnValue(
                Effect.fail(new Error('cloudflare down')) as never
            )

            const result = await Effect.runPromise(
                t.service.cleanupPreview(input)
            )

            expect(result).toMatchObject({
                action: 'cleaned',
                routeApplied: false,
            })
            expect(t.store.deactivateByFullDomain).toHaveBeenCalledWith(
                'pr-7.example.com'
            )
        })

        it('is skipped when the service has no domain mapping', async () => {
            t.routing.resolveServiceUrls.mockReturnValue(Effect.succeed([]))

            expect(
                await Effect.runPromise(t.service.cleanupPreview(input))
            ).toMatchObject({ action: 'skipped' })
            expect(t.store.deactivateByFullDomain).not.toHaveBeenCalled()
        })
    })

    describe('expiry', () => {
        it('lists the expired previews under the names the cleanup uses', async () => {
            t.store.findExpired.mockReturnValue(
                Effect.succeed([
                    {
                        id: 'e1',
                        serviceId: 'svc-1',
                        subdomain: 'pr-7',
                        fullDomain: 'pr-7.example.com',
                    },
                ])
            )

            expect(
                await Effect.runPromise(t.service.findExpiredPreviews())
            ).toEqual([
                {
                    id: 'e1',
                    serviceId: 'svc-1',
                    previewName: 'pr-7',
                    fullDomain: 'pr-7.example.com',
                },
            ])
        })

        it('lists the orphaned previews (failed deployment, no expiry) for the daily GC', async () => {
            t.store.findOrphaned.mockReturnValue(
                Effect.succeed([
                    {
                        id: 'o1',
                        serviceId: 'svc-1',
                        subdomain: 'pr-9',
                        fullDomain: 'pr-9.example.com',
                    },
                ])
            )

            expect(
                await Effect.runPromise(t.service.findOrphanedPreviews())
            ).toEqual([
                {
                    id: 'o1',
                    serviceId: 'svc-1',
                    previewName: 'pr-9',
                    fullDomain: 'pr-9.example.com',
                },
            ])
        })

        it('extends from the current expiry when it is still in the future', async () => {
            const result = await Effect.runPromise(
                t.service.extendPreview('pv-1', 24)
            )
            const expected = new Date(
                new Date('2030-01-08T00:00:00Z').getTime() + 24 * 3_600_000
            ).toISOString()
            expect(result).toMatchObject({
                previewId: 'pv-1',
                expiresAt: expected,
                alreadyGone: false,
            })
            expect(t.store.extendExpiry).toHaveBeenCalledWith(
                'pv-1',
                new Date(expected)
            )
        })

        it('destroys idempotently: second call answers alreadyGone', async () => {
            const first = await Effect.runPromise(
                t.service.destroyPreview('pv-1')
            )
            expect(first).toMatchObject({
                destroyed: true,
                resourceRemoved: true,
                alreadyGone: false,
            })
            expect(t.gateway.teardownPreview).toHaveBeenCalledWith('dep-1')

            t.store.findById.mockReturnValue(Effect.succeed(null))
            expect(
                await Effect.runPromise(t.service.destroyPreview('pv-1'))
            ).toMatchObject({ destroyed: false, alreadyGone: true })
        })

        it('expires a preview through the same cleanup, with the TTL reason', async () => {
            const result = await Effect.runPromise(
                t.service.expirePreview('e1', 'svc-1', 'pr-7')
            )

            expect(result).toMatchObject({
                action: 'cleaned',
                reason: 'preview_ttl_expired',
                host: 'pr-7.example.com',
            })
        })
    })
})
