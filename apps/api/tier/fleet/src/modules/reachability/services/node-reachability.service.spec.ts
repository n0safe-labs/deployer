import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'
import { NodeConfigRepository } from '@deployer/node-state'
import { EdgeProviderRegistry } from '@deployer/shared/core/modules/edge/edge-provider.registry'
import {
    EgressRequestError,
    EgressService,
} from '@deployer/shared/core/modules/egress/egress.service'
import { ClusterSettings } from '@deployer/shared/core/modules/mesh-node/cluster-settings'
import { IngressLanesService } from '@deployer/shared/core/modules/platform-ingress/services/ingress-lanes.service'
import { NodeNetworkConfigRepository } from '@deployer/shared/core/modules/reachability/repositories/node-network-config.repository'
import { PublicAccessPointService } from '@deployer/shared/core/modules/reachability/services/public-access-point.service'
import { PublicEdgeService } from '@deployer/shared/core/modules/reachability/services/public-edge.service'
import { ReachabilityService } from '@deployer/shared/core/modules/reachability/services/reachability.service'
import { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher.service'

import { NodeReachabilityService } from './node-reachability.service'

describe('NodeReachabilityService outbound probes', () => {
    let egress: { operator: ReturnType<typeof vi.fn> }
    let reachability: {
        getNodePublicUrl: ReturnType<typeof vi.fn>
        updateNodeNetworkConfig: ReturnType<typeof vi.fn>
    }
    let refresher: { refresh: ReturnType<typeof vi.fn> }
    let service: ReturnType<
        typeof provideTo<InstanceType<typeof NodeReachabilityService.live>>
    >

    const res = (status: number) => ({
        status,
        headers: {},
        body: new Uint8Array(),
        url: '',
    })

    beforeEach(() => {
        egress = { operator: vi.fn() }
        reachability = {
            getNodePublicUrl: vi.fn(() => Effect.succeed(null)),
            updateNodeNetworkConfig: vi.fn(),
        }
        refresher = { refresh: vi.fn() }
        service = provideTo(new NodeReachabilityService.live(), (effect) =>
            effect.pipe(
                Effect.provideService(
                    ReachabilityService,
                    reachability as never
                ),
                Effect.provideService(PublicAccessPointService, {} as never),
                Effect.provideService(EgressService, egress as never),
                Effect.provideService(
                    TraefikConfigRefresher,
                    refresher as never
                ),
                // The methods' public types carry what the shared collaborators' own methods
                // declare; the fakes above answer every call, so these are never yielded.
                Effect.provideService(ClusterSettings, {} as never),
                Effect.provideService(IngressLanesService, {} as never),
                Effect.provideService(EdgeProviderRegistry, {} as never),
                Effect.provideService(PublicEdgeService, {} as never),
                Effect.provideService(NodeConfigRepository, {} as never),
                Effect.provideService(NodeNetworkConfigRepository, {} as never)
            )
        )
    })

    describe('check', () => {
        it('probes {url}/mesh/ping through the operator policy and reports the status', async () => {
            egress.operator.mockReturnValue(Effect.succeed(res(200)))
            const result = await Effect.runPromise(
                service.check('http://10.0.0.5:3005/')
            )
            expect(egress.operator).toHaveBeenCalledWith({
                url: 'http://10.0.0.5:3005/mesh/ping',
            })
            expect(result).toMatchObject({ reachable: true, statusCode: 200 })
        })

        it('reports a non-2xx as unreachable', async () => {
            egress.operator.mockReturnValue(Effect.succeed(res(502)))
            const result = await Effect.runPromise(
                service.check('http://10.0.0.5:3005')
            )
            expect(result).toMatchObject({
                reachable: false,
                statusCode: 502,
                error: 'HTTP 502',
            })
        })

        it('a refused target returns the generic reason: an authenticated user cannot use this as a port scanner', async () => {
            egress.operator.mockReturnValue(
                Effect.fail(
                    new EgressRequestError({
                        target: 'operator',
                        reason: 'Target not allowed by the network policy',
                        failure: 'denied',
                    })
                )
            )
            const result = await Effect.runPromise(
                service.check('http://169.254.169.254')
            )
            expect(result).toMatchObject({
                reachable: false,
                error: 'Target not allowed by the network policy',
            })
        })

        it('a transport failure is a category, not the raw error', async () => {
            egress.operator.mockReturnValue(
                Effect.fail(
                    new EgressRequestError({
                        target: 'operator',
                        reason: 'Connection failed',
                        failure: 'failed',
                        cause: new Error('ECONNREFUSED 10.1.2.3:3005'),
                    })
                )
            )
            const result = await Effect.runPromise(
                service.check('http://10.1.2.3:3005')
            )
            expect(result.error).toBe('Connection failed')
        })
    })

    describe("probePublicUrl (the node's own public URL)", () => {
        it('probes /health through the operator policy', async () => {
            reachability.getNodePublicUrl.mockReturnValue(
                Effect.succeed('https://api.example.com')
            )
            egress.operator.mockReturnValue(Effect.succeed(res(200)))
            const result = await Effect.runPromise(service.probePublicUrl())
            expect(egress.operator).toHaveBeenCalledWith({
                url: 'https://api.example.com/health',
            })
            expect(result).toMatchObject({
                reachable: true,
                lastStatus: 'reachable',
            })
        })

        it('makes no request when there is no public URL', async () => {
            reachability.getNodePublicUrl.mockReturnValue(Effect.succeed(null))
            const result = await Effect.runPromise(service.probePublicUrl())
            expect(egress.operator).not.toHaveBeenCalled()
            expect(result).toMatchObject({ publicUrl: null, reachable: null })
        })

        it('reports an unreachable URL as the answer, not as a failure', async () => {
            reachability.getNodePublicUrl.mockReturnValue(
                Effect.succeed('https://api.example.com')
            )
            egress.operator.mockReturnValue(Effect.fail(new Error('timeout')))
            const result = await Effect.runPromise(service.probePublicUrl())
            expect(result).toMatchObject({
                reachable: false,
                lastStatus: 'timeout',
            })
        })
    })

    describe('updateNodeNetworkConfig', () => {
        it("re-converges Traefik after the address changed, and returns only the node's own view", async () => {
            reachability.updateNodeNetworkConfig.mockReturnValue(
                Effect.succeed({
                    nodeId: 'n1',
                    publicAddress: '1.2.3.4',
                    addressKind: 'ipv4',
                    updatedAt: '2026-10-27T00:00:00.000Z',
                    tunnel: 'must-not-leak',
                })
            )
            const view = await Effect.runPromise(
                service.updateNodeNetworkConfig({
                    nodeId: 'n1',
                    publicAddress: '1.2.3.4',
                })
            )
            expect(refresher.refresh).toHaveBeenCalledOnce()
            expect(view).toEqual({
                nodeId: 'n1',
                publicAddress: '1.2.3.4',
                addressKind: 'ipv4',
                updatedAt: '2026-10-27T00:00:00.000Z',
            })
        })
    })
})
