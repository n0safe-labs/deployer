import { Effect } from 'effect'

import { EdgeProviderRegistry } from '@deployer/shared/core/modules/edge/edge-provider.registry'
import { publicLaneServing } from '@deployer/contracts-entities/entities/ingress/index'
import { IngressLanesService } from '@deployer/shared/core/modules/platform-ingress/services/ingress-lanes/ingress-lanes.service'
import { PLATFORM_WEB_INTERNAL_PORT } from '@deployer/shared/core/modules/platform-ingress/services/platform-names'
import { PlatformWebTargetService } from '@deployer/shared/core/modules/platform-ingress/services/platform-web-target/platform-web-target.service'
import { statusPageRouteName } from '@deployer/shared/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service'

import {
    StatusDomainRoutePort,
    type StatusDomainRoutePortShape,
    type StatusDomainRoutePublishInput,
    type StatusDomainRoutePublishResult,
    type StatusDomainRouteWithdrawInput,
    type StatusDomainRouteWithdrawResult,
} from '../status-domains.port'

export const STATUS_DOMAIN_ROUTE_PROVIDER = 'platform-routes'
export const STATUS_DOMAIN_ROUTE_DEPENDENCY = 'status-domain-route-publisher'
export const STATUS_DOMAIN_ROUTE_MANUAL_PATH =
    'Enable the public lane in Network → Ingress & edge, confirm the status page has a web target, then publish the custom domain again.'

function refusal(
    dependency: string,
    message: string,
    manualPath = STATUS_DOMAIN_ROUTE_MANUAL_PATH
): StatusDomainRoutePublishResult {
    return {
        ok: false,
        code: 'route_publish_failed',
        dependency,
        manualPath,
        message,
    }
}

function bound(value: string, max: number): string {
    return value.replace(/\s+/g, ' ').trim().slice(0, max)
}

export type StatusDomainRoutePublisherOptions = {
    /** Port of the web container on the platform network; defaults to the managed web port. */
    readonly webPort?: number
}

/**
 * Live status-page custom-domain route publisher.
 *
 * Publishing is real: it resolves the enabled public ingress lane, the active
 * edge TLS mode (`public-tls` + ACME resolver, or `public` for an edge that
 * terminates TLS itself) and the platform web target, then returns the exact
 * route binding the BFF persists and `PlatformRoutesSource` publishes. Every
 * missing dependency is a typed refusal — it never fabricates a published route.
 */
export class StatusDomainRoutePublisher implements StatusDomainRoutePortShape {
    static readonly live = class StatusDomainRoutePublisherImpl implements StatusDomainRoutePortShape {
        constructor(
            private readonly options: StatusDomainRoutePublisherOptions = {}
        ) {}

        private webPort(): number {
            const port = this.options.webPort ?? PLATFORM_WEB_INTERNAL_PORT
            return Number.isInteger(port) && port >= 1 && port <= 65_535
                ? port
                : PLATFORM_WEB_INTERNAL_PORT
        }

        publishRoute(
            input: StatusDomainRoutePublishInput
        ): ReturnType<StatusDomainRoutePortShape['publishRoute']> {
            return Effect.gen({ self: this }, function* () {
                const lanesService = yield* IngressLanesService
                const lanes = yield* lanesService.getLanes().pipe(
                    Effect.match({
                        onFailure: (error) => ({
                            ok: false as const,
                            message: bound(error.publicMessage(), 900),
                        }),
                        onSuccess: (value) => ({ ok: true as const, value }),
                    })
                )
                if (!lanes.ok) {
                    return refusal(
                        'ingress-lanes',
                        `The ingress lanes could not be read: ${lanes.message}`
                    )
                }
                if (!publicLaneServing(lanes.value)) {
                    return refusal(
                        'ingress-lanes',
                        'The public ingress lane is not configured or is paused; a custom domain cannot be published until it serves.'
                    )
                }

                const webTargets = yield* PlatformWebTargetService
                const webTarget = yield* webTargets.resolveWebTarget().pipe(
                    Effect.match({
                        onFailure: (error) => ({
                            ok: false as const,
                            message: bound(
                                error instanceof Error
                                    ? error.message
                                    : 'platform web target lookup failed',
                                900
                            ),
                        }),
                        onSuccess: (value) => ({ ok: true as const, value }),
                    })
                )
                if (!webTarget.ok) {
                    return refusal(
                        'platform-web-target',
                        `The platform web target could not be resolved: ${webTarget.message}`
                    )
                }
                const webName = webTarget.value?.trim() ?? ''
                if (webName === '') {
                    return refusal(
                        'platform-web-target',
                        'No platform web target is configured; the status page has no container to route to.'
                    )
                }

                const edges = yield* EdgeProviderRegistry
                const plan = edges.ingressPlan(lanes.value)
                const tlsMode = plan.tls
                const tlsLane = tlsMode === 'acme' ? 'public-tls' : 'public'
                const routeName = statusPageRouteName(input.hostname)
                return {
                    ok: true as const,
                    provider: STATUS_DOMAIN_ROUTE_PROVIDER,
                    routeRef: routeName,
                    target: {
                        kind: 'container' as const,
                        name: webName,
                        port: this.webPort(),
                    },
                    tlsLane,
                    tlsMode,
                }
            })
        }

        withdrawRoute(
            _input: StatusDomainRouteWithdrawInput
        ): ReturnType<StatusDomainRoutePortShape['withdrawRoute']> {
            // The persisted binding is the route source's input: persisting the
            // withdrawn/refused binding removes the route on the next ingress poll.
            return Effect.succeed<StatusDomainRouteWithdrawResult>({ ok: true })
        }
    }
}

export { StatusDomainRoutePort }
