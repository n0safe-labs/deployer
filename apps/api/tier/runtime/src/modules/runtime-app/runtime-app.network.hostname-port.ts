import { Context, Effect } from 'effect'
import { resolveTxt } from 'node:dns/promises'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import { sanitizeDnsErrorReason } from './runtime-app.network.rules'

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
>()('runtime/HostnameDnsResolver') {}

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

export function liveHostnameDnsResolver(
    options: HostnameDnsResolverLiveOptions = {},
    env: Record<string, string | undefined> = process.env
): HostnameDnsResolverShape {
    const lookup = options.resolveTxt ?? ((name: string) => resolveTxt(name))
    const timeoutMs = options.timeoutMs ?? timeoutMsFromEnv(env)
    return {
        resolveTxt: (recordName) =>
            Effect.tryPromise({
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
            }),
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

export type RuntimeAppHostnameRoutePortShape = {
    readonly applyHostnameRoute: (
        input: HostnameRouteApplyInput
    ) => Effect.Effect<HostnameRouteApplyResult, never>
    readonly removeHostnameRoute: (
        input: HostnameRouteRemoveInput
    ) => Effect.Effect<HostnameRouteRemoveResult, never>
}

/**
 * Injectable route provider port for verified workload hostnames.
 *
 * The live implementation refuses honestly: no platform ingress provider
 * integration is wired here, so it never claims a route was applied.
 */
export class RuntimeAppHostnameRoutePort extends Context.Service<
    RuntimeAppHostnameRoutePort,
    RuntimeAppHostnameRoutePortShape
>()('runtime/RuntimeAppHostnameRoutePort') {}

function unavailableRefusal(
    action: 'apply' | 'remove',
    env: Record<string, string | undefined>
): HostnameRouteRefusal {
    const provider = env['RUNTIME_APP_HOSTNAME_ROUTE_PROVIDER']?.trim()
    const dependency =
        provider === 'fleet-ingress'
            ? 'fleet-ingress'
            : HOSTNAME_ROUTE_DEPENDENCY
    return {
        code: HOSTNAME_ROUTE_REFUSAL_CODE,
        dependency,
        manualPath: HOSTNAME_ROUTE_MANUAL_PATH,
        message:
            action === 'apply'
                ? 'No hostname route provider is configured; the hostname is verified but not routed'
                : 'No hostname route provider is configured; remove the manual ingress route before retrying',
    }
}

export function liveRuntimeAppHostnameRoutePort(
    env: Record<string, string | undefined> = process.env
): RuntimeAppHostnameRoutePortShape {
    return {
        applyHostnameRoute: () =>
            Effect.succeed({
                ok: false as const,
                refusal: unavailableRefusal('apply', env),
            }),
        removeHostnameRoute: () =>
            Effect.succeed({
                ok: false as const,
                refusal: unavailableRefusal('remove', env),
            }),
    }
}
