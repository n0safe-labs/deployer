import { Context, Effect, Result } from 'effect'
import { resolveTxt } from 'node:dns/promises'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { TraefikRepository } from '@deployer/shared/core/modules/traefik/repositories/traefik.repository'
import { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'

import { sanitizeDnsErrorReason } from './runtime-app.network.rules'
import {
    buildTraefikHostnameRouteRules,
    encodeTraefikHostnameRouteRef,
    parseTraefikHostnameRouteRef,
    traefikHostnameRouteMatches,
    RUNTIME_APP_TRAEFIK_HOSTNAME_PROVIDER,
} from './runtime-app.network.traefik'

export const HOSTNAME_ROUTE_REFUSAL_CODE = 'hostname_routing_unavailable'
export const HOSTNAME_ROUTE_DEPENDENCY = 'project-domain-manager'
export const HOSTNAME_ROUTE_MANUAL_PATH =
    'Project → Networking → Domains (add the domain and map the subdomain to the service) or fleet ingress controller'
export const HOSTNAME_DNS_TIMEOUT_MS_DEFAULT = 5_000

export class HostnameDnsLookupError extends Error {
    readonly reason: string

    constructor(reason: string, message = 'DNS TXT lookup failed') {
        super(message)
        this.name = 'HostnameDnsLookupError'
        this.reason = reason
    }
}

export type HostnameDnsResolverShape = {
    readonly resolveTxt: (
        recordName: string
    ) => Effect.Effect<readonly (readonly string[])[], HostnameDnsLookupError>
}

/**
 * Injectable DNS TXT resolver. Production uses `node:dns/promises`; tests
 * provide a deterministic fake without network access.
 */
export class HostnameDnsResolver extends Context.Service<
    HostnameDnsResolver,
    HostnameDnsResolverShape
>()('runtime/HostnameDnsResolver') {
    static readonly live = class HostnameDnsResolverImpl implements HostnameDnsResolverShape {
        private readonly lookup: (recordName: string) => Promise<string[][]>
        private readonly timeoutMs: number

        constructor(
            options: HostnameDnsResolverLiveOptions = {},
            env: Record<string, string | undefined> = process.env
        ) {
            this.lookup =
                options.resolveTxt ?? ((name: string) => resolveTxt(name))
            this.timeoutMs = options.timeoutMs ?? timeoutMsFromEnv(env)
        }

        resolveTxt(
            recordName: string
        ): Effect.Effect<
            readonly (readonly string[])[],
            HostnameDnsLookupError
        > {
            const lookup = this.lookup
            const timeoutMs = this.timeoutMs
            return Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    try {
                        const records = await withTimeout(
                            lookup(recordName),
                            timeoutMs
                        )
                        signal.throwIfAborted()
                        return records
                    } catch (error) {
                        if (error instanceof HostnameDnsLookupError) throw error
                        throw new HostnameDnsLookupError(
                            sanitizeDnsErrorReason(error)
                        )
                    }
                },
                catch: (error) =>
                    error instanceof HostnameDnsLookupError
                        ? error
                        : new HostnameDnsLookupError(
                              sanitizeDnsErrorReason(error)
                          ),
            })
        }
    }
}

export type HostnameDnsResolverLiveOptions = {
    readonly timeoutMs?: number
    readonly resolveTxt?: (recordName: string) => Promise<string[][]>
}

function timeoutMsFromEnv(env: Record<string, string | undefined>): number {
    const raw = env['RUNTIME_APP_HOSTNAME_DNS_TIMEOUT_MS']
    const parsed = raw === undefined ? Number.NaN : Number.parseInt(raw, 10)
    if (!Number.isFinite(parsed) || parsed < 1) {
        return HOSTNAME_DNS_TIMEOUT_MS_DEFAULT
    }
    return Math.min(parsed, 30_000)
}

async function withTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number
): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        return await Promise.race([
            promise,
            new Promise<never>((_resolve, reject) => {
                timer = setTimeout(() => {
                    reject(
                        new HostnameDnsLookupError(
                            'dns_lookup_timeout',
                            'DNS TXT lookup timed out'
                        )
                    )
                }, timeoutMs)
            }),
        ])
    } finally {
        if (timer !== undefined) clearTimeout(timer)
    }
}

export type HostnameRouteRefusal = {
    readonly code: string
    readonly dependency: string | null
    readonly manualPath: string | null
    readonly message: string
}

export type HostnameRouteApplyInput = {
    readonly claims: WorkloadAssertionClaims
    readonly recordId: string
    readonly host: string
    readonly pathPrefix: string
    readonly scheme: 'https' | 'http'
}

export type HostnameRouteRemoveInput = {
    readonly claims: WorkloadAssertionClaims
    readonly recordId: string
    readonly host: string
    readonly pathPrefix: string
    readonly scheme: 'https' | 'http'
    readonly provider: string | null
    readonly ref: string | null
}

export type HostnameRouteApplyResult =
    | {
          readonly ok: true
          readonly provider: string
          readonly ref: string
      }
    | {
          readonly ok: false
          readonly refusal: HostnameRouteRefusal
      }

export type HostnameRouteRemoveResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly refusal: HostnameRouteRefusal }

export type RuntimeAppHostnameRouteRequirements =
    TraefikRepository | TraefikConfigRefresher | DatabasePort

export type RuntimeAppHostnameRoutePortShape = {
    readonly applyHostnameRoute: (
        input: HostnameRouteApplyInput
    ) => Effect.Effect<
        HostnameRouteApplyResult,
        never,
        RuntimeAppHostnameRouteRequirements
    >
    readonly removeHostnameRoute: (
        input: HostnameRouteRemoveInput
    ) => Effect.Effect<
        HostnameRouteRemoveResult,
        never,
        RuntimeAppHostnameRouteRequirements
    >
}

/**
 * Injectable route provider port for verified workload hostnames. The live
 * implementation writes Traefik domain-route rows for an existing service
 * config/target through the shared Traefik repository and deactivates them on
 * removal; missing config/targets or store failures return typed refusals and
 * never claim a route was applied.
 */
export class RuntimeAppHostnameRoutePort extends Context.Service<
    RuntimeAppHostnameRoutePort,
    RuntimeAppHostnameRoutePortShape
>()('runtime/RuntimeAppHostnameRoutePort') {
    static readonly live = class RuntimeAppHostnameRoutePortImpl implements RuntimeAppHostnameRoutePortShape {
        constructor(
            private readonly env: Record<
                string,
                string | undefined
            > = process.env
        ) {}

        private dependency(): string {
            return this.env['RUNTIME_APP_HOSTNAME_ROUTE_PROVIDER']?.trim() ===
                'fleet-ingress'
                ? 'fleet-ingress'
                : HOSTNAME_ROUTE_DEPENDENCY
        }

        private refusal(message: string): HostnameRouteRefusal {
            return {
                code: HOSTNAME_ROUTE_REFUSAL_CODE,
                dependency: this.dependency(),
                manualPath: HOSTNAME_ROUTE_MANUAL_PATH,
                message,
            }
        }

        applyHostnameRoute(
            input: HostnameRouteApplyInput
        ): Effect.Effect<
            HostnameRouteApplyResult,
            never,
            RuntimeAppHostnameRouteRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const traefik = yield* TraefikRepository
                const refresher = yield* TraefikConfigRefresher
                const refuse = (message: string): HostnameRouteApplyResult => ({
                    ok: false,
                    refusal: this.refusal(message),
                })
                const rules = buildTraefikHostnameRouteRules({
                    host: input.host,
                    pathPrefix: input.pathPrefix,
                    scheme: input.scheme,
                })
                if (!rules.ok) return refuse(rules.message)
                const serviceId =
                    typeof input.claims?.serviceId === 'string'
                        ? input.claims.serviceId.trim()
                        : ''
                if (serviceId === '') {
                    return refuse(
                        'Workload claims are missing the service scope needed to resolve a route'
                    )
                }
                const configResult = yield* Effect.result(
                    traefik.getServiceConfigByServiceId(serviceId)
                )
                if (Result.isFailure(configResult)) {
                    return refuse(
                        'Traefik ingress store failed while resolving the service route'
                    )
                }
                const config = configResult.success
                if (!config || config.isActive === false) {
                    return refuse(
                        'No active Traefik service config exists for this workload; map a domain to the service or add the route manually'
                    )
                }
                const targetsResult = yield* Effect.result(
                    traefik.getServiceTargetsByConfigId(config.id, true)
                )
                if (Result.isFailure(targetsResult)) {
                    return refuse(
                        'Traefik ingress store failed while reading the service targets'
                    )
                }
                const hasActiveTarget = targetsResult.success.some(
                    (target) =>
                        target.isActive !== false &&
                        typeof target.url === 'string' &&
                        target.url.trim() !== ''
                )
                if (!hasActiveTarget) {
                    return refuse(
                        'Traefik service config has no active target for this workload; add the target or route manually'
                    )
                }
                const routesResult = yield* Effect.result(
                    traefik.getDomainRoutesByConfigId(config.id, undefined)
                )
                if (Result.isFailure(routesResult)) {
                    return refuse(
                        'Traefik ingress store failed while reading the service routes'
                    )
                }
                const existing = routesResult.success.find((route) =>
                    traefikHostnameRouteMatches(route, rules)
                )
                if (existing) {
                    const updated = yield* Effect.result(
                        traefik.updateDomainRoute(existing.id, {
                            hostRule: rules.hostRule,
                            entryPoint: rules.entryPoint,
                            priority: rules.priority,
                            isActive: true,
                        })
                    )
                    if (Result.isFailure(updated) || !updated.success) {
                        return refuse(
                            'Traefik ingress store failed while updating the hostname route'
                        )
                    }
                    refresher.refresh()
                    return {
                        ok: true,
                        provider: RUNTIME_APP_TRAEFIK_HOSTNAME_PROVIDER,
                        ref: encodeTraefikHostnameRouteRef(
                            config.id,
                            updated.success.id
                        ),
                    }
                }
                const created = yield* Effect.result(
                    traefik.createDomainRoute({
                        configId: config.id,
                        hostRule: rules.hostRule,
                        pathRule: rules.pathRule ?? undefined,
                        entryPoint: rules.entryPoint,
                        priority: rules.priority,
                        isActive: true,
                    })
                )
                if (Result.isFailure(created) || !created.success) {
                    return refuse(
                        'Traefik ingress store failed while creating the hostname route'
                    )
                }
                refresher.refresh()
                return {
                    ok: true,
                    provider: RUNTIME_APP_TRAEFIK_HOSTNAME_PROVIDER,
                    ref: encodeTraefikHostnameRouteRef(
                        config.id,
                        created.success.id
                    ),
                }
            })
        }

        removeHostnameRoute(
            input: HostnameRouteRemoveInput
        ): Effect.Effect<
            HostnameRouteRemoveResult,
            never,
            RuntimeAppHostnameRouteRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const traefik = yield* TraefikRepository
                const refresher = yield* TraefikConfigRefresher
                const refuse = (
                    message: string
                ): HostnameRouteRemoveResult => ({
                    ok: false,
                    refusal: this.refusal(message),
                })
                if (input.provider !== RUNTIME_APP_TRAEFIK_HOSTNAME_PROVIDER) {
                    return refuse(
                        `Traefik ingress adapter cannot remove routes owned by provider '${input.provider ?? 'unknown'}'; remove the route through that provider or manually`
                    )
                }
                const parsedRef = parseTraefikHostnameRouteRef(input.ref)
                if (parsedRef === null) {
                    return refuse(
                        'Recorded hostname route reference is missing or invalid; remove the route manually'
                    )
                }
                const rules = buildTraefikHostnameRouteRules({
                    host: input.host,
                    pathPrefix: input.pathPrefix,
                    scheme: input.scheme,
                })
                if (!rules.ok) return refuse(rules.message)
                const serviceId =
                    typeof input.claims?.serviceId === 'string'
                        ? input.claims.serviceId.trim()
                        : ''
                if (serviceId === '') {
                    return refuse(
                        'Workload claims are missing the service scope needed to remove a route'
                    )
                }
                const configResult = yield* Effect.result(
                    traefik.getServiceConfigByServiceId(serviceId)
                )
                if (Result.isFailure(configResult)) {
                    return refuse(
                        'Traefik ingress store failed while resolving the service route'
                    )
                }
                const config = configResult.success
                if (!config) {
                    return { ok: true }
                }
                if (config.id !== parsedRef.configId) {
                    return refuse(
                        'Recorded hostname route reference does not belong to this workload service'
                    )
                }
                const routesResult = yield* Effect.result(
                    traefik.getDomainRoutesByConfigId(config.id, undefined)
                )
                if (Result.isFailure(routesResult)) {
                    return refuse(
                        'Traefik ingress store failed while reading the service routes'
                    )
                }
                const existing = routesResult.success.find(
                    (route) => route.id === parsedRef.routeId
                )
                if (!existing) {
                    return { ok: true }
                }
                if (!traefikHostnameRouteMatches(existing, rules)) {
                    return refuse(
                        'Recorded hostname route reference does not match this hostname and path'
                    )
                }
                if (existing.isActive === false) {
                    return { ok: true }
                }
                const updated = yield* Effect.result(
                    traefik.updateDomainRoute(existing.id, {
                        isActive: false,
                    })
                )
                if (Result.isFailure(updated)) {
                    return refuse(
                        'Traefik ingress store failed while deactivating the hostname route'
                    )
                }
                if (!updated.success) {
                    return { ok: true }
                }
                refresher.refresh()
                return { ok: true }
            })
        }
    }
}
