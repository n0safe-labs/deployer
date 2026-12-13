import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'

import { testEnvService } from '../../../test-support/env'

import { ApiServiceProvisioner } from './api-service-provisioner.service'

import type { Mock } from 'vitest'

/**
 * The provisioner is the orchestrator's only writer of tier services, so the
 * assertions are about the order and the failure modes that are silent in
 * production:
 *
 *   1. the overlay exists BEFORE any service is scheduled — a swarm service name
 *      resolves only on a swarm-scoped network;
 *   2. a missing BFF image schedules NOTHING, instead of handing over to a name
 *      that never exists.
 */

type TierApp = { name: string; image: string; port: number }

function makeProvisioner(
    envOverrides: Record<string, string>,
    docker: Partial<DockerEngineShape> = {},
    tierApps: TierApp[] | null = null
): {
    provisioner: ApiServiceProvisioner['Service']
    docker: {
        ensureOverlayNetwork: Mock
        attachContainer: Mock
        createSwarmService: Mock
    }
    tier: { ensureTier: Mock }
} {
    // The provisioner creates the platform OVERLAY before scheduling the tier, because a
    // service name only resolves on a swarm-scoped network.
    const ensureOverlayNetwork = vi.fn((_request: unknown) => Effect.void)
    // The boot authority attaches ITSELF to the overlay so `svc-bff` resolves.
    const attachContainer = vi.fn(
        (_network: string, _container: string) => Effect.void
    )
    const createSwarmService = vi.fn()
    const service = {
        networks: {
            ensureOverlay: ensureOverlayNetwork,
            attachContainer,
        },
        swarmServices: { reconcile: createSwarmService },
        ...docker,
    }
    const prefix = envOverrides.DEPLOYER_PREFIX ?? ''
    const bffName = prefix === '' ? 'svc-bff' : `svc-bff-${prefix}`
    const tier = {
        ensureTier: vi.fn().mockResolvedValue(
            tierApps ?? [
                {
                    name: bffName,
                    image: envOverrides.DEPLOYER_BFF_IMAGE ?? 'svc-bff:local',
                    port: 3005,
                },
            ]
        ),
    }
    const provisioner = new ApiServiceProvisioner.live(
        testEnvService(envOverrides),
        // Partial double: the provisioner uses only a handful of the engine's methods.
        service as unknown as DockerEngineShape,
        tier as unknown as ConstructorParameters<
            typeof ApiServiceProvisioner.live
        >[2]
    )
    return {
        provisioner,
        docker: { ensureOverlayNetwork, attachContainer, createSwarmService },
        tier,
    }
}

describe('ApiServiceProvisioner', () => {
    describe('swarm — the orchestrator schedules the tier', () => {
        it('ensures the overlay, schedules the tier and hands over to the BFF', async () => {
            const { provisioner, docker, tier } = makeProvisioner({
                DEPLOYER_BFF_IMAGE: 'svc-bff:local',
            })

            const backend = await provisioner.ensureTier()

            expect(docker.ensureOverlayNetwork).toHaveBeenCalledOnce()
            // Without this the scheduled `svc-bff` is unroutable from here, and the
            // alias is what lets the BFF dial this process as `svc-orchestrator`.
            expect(docker.attachContainer).toHaveBeenCalledWith(
                'deployer-platform-overlay',
                expect.any(String),
                ['svc-orchestrator']
            )
            expect(tier.ensureTier).toHaveBeenCalledOnce()
            expect(backend).toMatchObject({
                serviceName: 'svc-bff',
                url: 'http://svc-bff:3005',
            })
            // The tier provisioner owns service creation; this class creates nothing itself.
            expect(docker.createSwarmService).not.toHaveBeenCalled()
        })

        it('REFUSES to hand over without a BFF image tag, and schedules nothing', async () => {
            const { provisioner, docker, tier } = makeProvisioner({})

            await expect(provisioner.ensureTier()).rejects.toThrow(
                /DEPLOYER_BFF_IMAGE/
            )
            expect(tier.ensureTier).not.toHaveBeenCalled()
            expect(docker.ensureOverlayNetwork).not.toHaveBeenCalled()
        })

        it('refuses to hand over when the tier was scheduled without a BFF', async () => {
            const { provisioner } = makeProvisioner(
                { DEPLOYER_BFF_IMAGE: 'svc-bff:local' },
                {},
                [{ name: 'svc-fleet', image: 'svc-fleet:local', port: 3104 }]
            )

            await expect(provisioner.ensureTier()).rejects.toThrow(
                /without a BFF/
            )
        })

        it("forwards the operator's dashboard answer to the tier", async () => {
            const { provisioner, tier } = makeProvisioner({
                DEPLOYER_BFF_IMAGE: 'svc-bff:local',
            })

            await provisioner.ensureTier(true)

            expect(tier.ensureTier).toHaveBeenCalledWith(true, {}, {})
        })

        it('forwards a single-service image override to the tier', async () => {
            const { provisioner, tier } = makeProvisioner({
                DEPLOYER_BFF_IMAGE: 'svc-bff:local',
            })

            await provisioner.ensureTier(null, { health: 'svc-health:next' })

            expect(tier.ensureTier).toHaveBeenCalledWith(
                null,
                { health: 'svc-health:next' },
                {}
            )
        })

        it('forwards single-service version overrides to the tier', async () => {
            const { provisioner, tier } = makeProvisioner({
                DEPLOYER_BFF_IMAGE: 'svc-bff:local',
            })

            await provisioner.ensureTier(null, {}, { health: 'health@3.0.0' })

            expect(tier.ensureTier).toHaveBeenCalledWith(
                null,
                {},
                { health: 'health@3.0.0' }
            )
        })

        it("honours a BFF override when this process carries no ambient tag", async () => {
            const { provisioner } = makeProvisioner({}, {}, [
                { name: 'svc-bff', image: 'svc-bff:next', port: 3005 },
            ])

            await expect(
                provisioner.ensureTier(null, { bff: 'svc-bff:next' })
            ).resolves.toMatchObject({ serviceName: 'svc-bff' })
        })

        it('prefixes the BFF name so tenants stay distinguishable, matching the tier provisioner', async () => {
            const { provisioner } = makeProvisioner({
                DEPLOYER_BFF_IMAGE: 'svc-bff:local',
                DEPLOYER_PREFIX: 'acme',
            })

            const backend = await provisioner.ensureTier()

            expect(backend).toMatchObject({
                serviceName: 'svc-bff-acme',
                url: 'http://svc-bff-acme:3005',
            })
        })

        it('schedules the overlay BEFORE the tier, so the services attach to a network that exists', async () => {
            const { provisioner, docker, tier } = makeProvisioner({
                DEPLOYER_BFF_IMAGE: 'svc-bff:local',
            })

            await provisioner.ensureTier()

            const overlayOrder =
                docker.ensureOverlayNetwork.mock.invocationCallOrder[0] ?? 0
            const tierOrder = tier.ensureTier.mock.invocationCallOrder[0] ?? 0
            expect(overlayOrder).toBeLessThan(tierOrder)
        })
    })

    describe('backend URL', () => {
        it('uses SETUP_API_PORT so dev and prod do not disagree', async () => {
            const { provisioner } = makeProvisioner({
                DEPLOYER_BFF_IMAGE: 'svc-bff:local',
                SETUP_API_PORT: '3001',
            })

            const backend = await provisioner.ensureTier()

            // A hardcoded port would be right in one mode and produce an unreachable ingress backend in the other.
            expect(backend.url).toBe('http://svc-bff:3001')
        })
    })
})
