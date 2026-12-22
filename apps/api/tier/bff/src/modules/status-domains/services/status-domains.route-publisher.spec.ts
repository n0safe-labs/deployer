import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    defaultIngressLanes,
    type IngressLanes,
} from '@deployer/contracts-entities/entities/ingress/index'
import { EdgeProviderRegistry } from '@deployer/shared/core/modules/edge/edge-provider.registry'
import { ClusterSettings } from '@deployer/shared/core/modules/mesh-node/cluster-settings/cluster-settings'
import { IngressLanesService } from '@deployer/shared/core/modules/platform-ingress/services/ingress-lanes/ingress-lanes.service'
import { PlatformConfigService } from '@deployer/shared/core/modules/platform-ingress/services/platform-config.service'
import { PlatformWebTargetService } from '@deployer/shared/core/modules/platform-ingress/services/platform-web-target/platform-web-target.service'

import { StatusDomainRoutePublisher } from './status-domains.route-publisher'

import type { StatusDomainRoutePublishServices } from '../status-domains.port'

const INPUT = {
    domainId: '11111111-1111-4111-8111-111111111111',
    hostname: 'status.example.test',
    pageSlug: 'acme-status',
}

function lanesWith(
    options: { readonly public?: 'acme' | 'edge' | 'paused' | 'none' } = {}
): IngressLanes {
    const base = defaultIngressLanes()
    if (options.public === undefined || options.public === 'none') {
        return base
    }
    return {
        ...base,
        public: {
            enabled: options.public !== 'paused',
            provider: 'direct',
            domain: 'apps.example.com',
            acknowledgedInboundPorts: true,
            options: {},
        },
    }
}

function run<A, E>(
    effect: Effect.Effect<A, E, StatusDomainRoutePublishServices>,
    options: {
        readonly lanes?: IngressLanes | null
        readonly tls?: 'acme' | 'edge' | 'none'
        readonly web?: string | null
    } = {}
): Promise<A> {
    const lanes =
        options.lanes === undefined
            ? lanesWith({ public: 'acme' })
            : options.lanes
    const effects = Effect.provideService(
        Effect.provideService(
            Effect.provideService(
                Effect.provideService(
                    Effect.provideService(effect, ClusterSettings, {} as never),
                    IngressLanesService,
                    {
                        getLanes: () =>
                            lanes === null
                                ? Effect.fail({
                                      publicMessage: () =>
                                          'lanes store unavailable',
                                  })
                                : Effect.succeed(lanes),
                        setLanes: () => Effect.die('unused'),
                    } as never
                ),
                EdgeProviderRegistry,
                {
                    ingressPlan: () => ({
                        publishedPorts: [],
                        tls: options.tls ?? 'acme',
                    }),
                } as never
            ),
            PlatformWebTargetService,
            {
                resolveWebTarget: () =>
                    Effect.succeed(
                        options.web === undefined
                            ? 'deployer-managed-web'
                            : options.web
                    ),
            } as never
        ),
        PlatformConfigService,
        {} as never
    )
    return Effect.runPromise(effects)
}

describe('StatusDomainRoutePublisher', () => {
    it('returns a real public-tls binding for an ACME public lane', async () => {
        const publisher = new StatusDomainRoutePublisher.live({ webPort: 3000 })
        const result = await run(publisher.publishRoute(INPUT))
        expect(result).toEqual({
            ok: true,
            provider: 'platform-routes',
            routeRef: 'status-status-example-test',
            target: {
                kind: 'container',
                name: 'deployer-managed-web',
                port: 3000,
            },
            tlsLane: 'public-tls',
            tlsMode: 'acme',
        })
    })

    it('binds an edge-terminated public lane to the plain public lane', async () => {
        const publisher = new StatusDomainRoutePublisher.live()
        const result = await run(publisher.publishRoute(INPUT), {
            lanes: lanesWith({ public: 'edge' }),
            tls: 'edge',
        })
        expect(result).toMatchObject({
            ok: true,
            tlsLane: 'public',
            tlsMode: 'edge',
            target: { port: 3000 },
        })
    })

    it('refuses honestly when the public lane is absent, paused or unreadable', async () => {
        const publisher = new StatusDomainRoutePublisher.live()
        for (const lanes of [
            lanesWith(),
            lanesWith({ public: 'paused' }),
            null,
        ]) {
            const result = await run(publisher.publishRoute(INPUT), {
                lanes: lanes,
            })
            expect(result).toMatchObject({
                ok: false,
                code: 'route_publish_failed',
                dependency: 'ingress-lanes',
            })
        }
    })

    it('refuses when no platform web target exists', async () => {
        const publisher = new StatusDomainRoutePublisher.live()
        const result = await run(publisher.publishRoute(INPUT), { web: null })
        expect(result).toMatchObject({
            ok: false,
            code: 'route_publish_failed',
            dependency: 'platform-web-target',
        })
        expect(
            await run(
                publisher.withdrawRoute({
                    domainId: INPUT.domainId,
                    hostname: INPUT.hostname,
                    provider: 'platform-routes',
                    routeRef: 'status-status-example-test',
                })
            )
        ).toEqual({ ok: true })
    })
})
