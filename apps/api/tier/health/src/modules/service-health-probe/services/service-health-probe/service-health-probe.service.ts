import {
    request as httpRequest,
    type ClientRequest,
    type IncomingMessage,
} from 'node:http'
import { request as httpsRequest, type RequestOptions } from 'node:https'
import { performance } from 'node:perf_hooks'

import { Context, Effect, Option } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    pinnedAddressLookup,
    resolveNotificationTarget,
    UnsafeNotificationTarget,
    type ResolvedTargetAddress,
    type TargetGuardOptions,
} from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import {
    SERVICE_HEALTH_MAX_RETRIES,
    SERVICE_HEALTH_RESOLVE_TIMEOUT_MS,
    type ServiceHealthProbeMethod,
} from '../../service-health.model'
import {
    isProbeableHost,
    isProbeablePath,
} from '../../status-check-targets/status-check-targets.model'

/**
 * The probe runner's one network boundary.
 *
 * ── WHY THE REQUEST IS INJECTED ─────────────────────────────────────────────
 * A spec hands the probe a function that answers without a socket, which exercises the
 * real verdict, retry and SSRF code. Production uses `nodeHttpRequest`; nothing in the
 * sweep or the scheduler is mocked to test the probe.
 *
 * ── WHY THE SSRF GUARD RUNS BEFORE EVERY ATTEMPT ────────────────────────────
 * The target is derived from operator data (`healthCheckHost`) or a published route, so
 * it is data, not a proof. `resolveNotificationTarget` refuses loopback, RFC1918,
 * link-local (cloud metadata), CGNAT and mesh addresses, and the accepted addresses are
 * pinned into the socket lookup so DNS cannot answer public for the check and private
 * for the connection. A refused target is an `unhealthy` verdict with no socket opened.
 *
 * ── WHAT IS NEVER STORED ────────────────────────────────────────────────────
 * The response body is read (at most 8 KiB) ONLY when `expectedText` is set, and only
 * to answer "does the substring occur". It is never logged, never returned and never
 * written to `health_checks`; messages are fixed categories. Redirects are not followed:
 * a 3xx is reported as its status, exactly as the declared probe would see it.
 */

export type ServiceHealthProbeResult = {
    readonly healthy: boolean
    readonly statusCode: number | null
    readonly latencyMs: number
    readonly message: string
}

/** What one request tells the probe. A transport failure is data, not a thrown defect. */
export type ServiceHealthProbeRawResponse = {
    readonly statusCode: number | null
    readonly latencyMs: number
    readonly body: string | null
    readonly error: string | null
}

export type ServiceHealthProbeRequestInput = {
    readonly url: URL
    readonly method: ServiceHealthProbeMethod
    readonly timeoutMs: number
    readonly expectedText: string | null
    /** The addresses the guard approved for this attempt; the socket must not re-resolve. */
    readonly addresses?: readonly ResolvedTargetAddress[]
}

export type ServiceHealthProbeRequest = (
    input: ServiceHealthProbeRequestInput
) => Promise<ServiceHealthProbeRawResponse>

export type ServiceHealthProbeInput = {
    readonly url: string
    readonly method: ServiceHealthProbeMethod
    readonly timeoutMs: number
    readonly expectedStatus: number | null
    readonly expectedText: string | null
}

export type ServiceHealthProbeShape = {
    readonly probe: (
        input: ServiceHealthProbeInput
    ) => Effect.Effect<ServiceHealthProbeResult>
}

/** The most body a text check may read; enough for a status payload, never a page. */
const MAX_BODY_BYTES = 8 * 1024

/**
 * Request options, including the pinned lookup.
 *
 * Pure so a spec can prove the connection never re-resolves: the returned `lookup` can
 * only answer the addresses the guard approved, even when the system resolver would now
 * answer a private one. TLS verification stays on (`rejectUnauthorized: true`).
 */
export function probeRequestOptions(
    input: ServiceHealthProbeRequestInput
): RequestOptions {
    return {
        method: input.method,
        rejectUnauthorized: true,
        ...(input.url.protocol === 'https:'
            ? { servername: input.url.hostname }
            : {}),
        headers: {
            accept: '*/*',
            'user-agent': 'deployer-service-health/1',
        },
        ...(input.addresses === undefined
            ? {}
            : { lookup: pinnedAddressLookup(input.addresses) }),
    }
}

/**
 * The URL guard, repeated at the socket.
 *
 * Targets are produced by `ServiceHealthTargets`, never by a caller, but the check runs
 * again so a malformed stored route or a future caller cannot turn this into an
 * arbitrary-address prober: HTTP(S) only, a public DNS name, no credentials, no query,
 * no fragment and a path with no traversal.
 */
export function probeUrlAllowed(url: URL): boolean {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
    if (url.username !== '' || url.password !== '') return false
    if (url.search !== '' || url.hash !== '') return false
    if (!isProbeableHost(url.hostname)) return false
    return isProbeablePath(url.pathname === '' ? null : url.pathname)
}

/** Fixed transport categories: never the transport's message, which can carry a URL. */
function errorCategory(error: Error): string {
    const code = (error as NodeJS.ErrnoException).code
    switch (code) {
        case 'ETIMEDOUT':
        case 'ESOCKETTIMEDOUT':
            return 'timeout'
        case 'ECONNREFUSED':
            return 'connection refused'
        case 'ECONNRESET':
            return 'connection reset'
        case 'ENOTFOUND':
            return 'host not found'
        case 'EHOSTUNREACH':
        case 'ENETUNREACH':
            return 'host unreachable'
        case 'EPROTO':
        case 'ERR_TLS_CERT_ALTNAME_INVALID':
        case 'CERT_HAS_EXPIRED':
        case 'DEPTH_ZERO_SELF_SIGNED_CERT':
        case 'SELF_SIGNED_CERT_IN_CHAIN':
        case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
            return 'tls handshake failed'
        default:
            break
    }
    return /timed? ?out/i.test(error.message) ? 'timeout' : 'connection failed'
}

/**
 * The real request.
 *
 * Resolves at the headers unless a text check needs a bounded slice of the body. A
 * timeout, refusal or reset is a raw response with a safe category; this function never
 * rejects, so the retry loop does not need a second error channel.
 */
export const nodeHttpRequest: ServiceHealthProbeRequest = (input) =>
    new Promise((resolve) => {
        const started = performance.now()
        let settled = false
        let timer: ReturnType<typeof setTimeout> | null = null

        const elapsed = (): number =>
            Math.max(0, Math.round(performance.now() - started))

        const finish = (
            result: Omit<ServiceHealthProbeRawResponse, 'latencyMs'>
        ): void => {
            if (settled) return
            settled = true
            if (timer !== null) clearTimeout(timer)
            resolve({ ...result, latencyMs: elapsed() })
        }

        const onResponse = (response: IncomingMessage): void => {
            const statusCode = response.statusCode ?? null
            if (input.expectedText === null) {
                // No text check: release the socket at the headers, never read a page.
                response.resume()
                response.destroy()
                finish({
                    statusCode,
                    body: null,
                    error: statusCode === null ? 'no response status' : null,
                })
                return
            }

            let body = ''
            let bytes = 0
            response.setEncoding('utf8')
            response.on('data', (chunk: string) => {
                if (bytes >= MAX_BODY_BYTES) return
                const room = MAX_BODY_BYTES - bytes
                body += chunk.slice(0, room)
                bytes += Math.min(chunk.length, room)
                if (bytes >= MAX_BODY_BYTES) {
                    response.destroy()
                    finish({
                        statusCode,
                        body,
                        error:
                            statusCode === null ? 'no response status' : null,
                    })
                }
            })
            response.on('end', () => {
                finish({
                    statusCode,
                    body,
                    error: statusCode === null ? 'no response status' : null,
                })
            })
            response.on('error', (error: Error) => {
                finish({ statusCode, body, error: errorCategory(error) })
            })
        }

        let request: ClientRequest
        try {
            request =
                input.url.protocol === 'http:'
                    ? httpRequest(
                          input.url,
                          probeRequestOptions(input),
                          onResponse
                      )
                    : httpsRequest(
                          input.url,
                          probeRequestOptions(input),
                          onResponse
                      )
        } catch (error) {
            finish({
                statusCode: null,
                body: null,
                error:
                    error instanceof Error
                        ? errorCategory(error)
                        : 'connection failed',
            })
            return
        }

        timer = setTimeout(() => {
            finish({ statusCode: null, body: null, error: 'timeout' })
            request.destroy()
        }, input.timeoutMs)
        request.on('error', (error) => {
            finish({
                statusCode: null,
                body: null,
                error: errorCategory(error),
            })
        })
        request.end()
    })

/**
 * The verdict, from the raw response and the declared expectations.
 *
 * The message is a category (`expected 200, got 503`, `timeout`, `expected text not
 * found`), never a URL, a header or a body.
 */
function verdictOf(input: {
    readonly raw: ServiceHealthProbeRawResponse
    readonly expectedStatus: number | null
    readonly expectedText: string | null
    readonly latencyMs: number
}): ServiceHealthProbeResult {
    const statusCode = input.raw.statusCode
    if (input.raw.error !== null) {
        return {
            healthy: false,
            statusCode,
            latencyMs: input.latencyMs,
            message: input.raw.error,
        }
    }
    if (statusCode === null) {
        return {
            healthy: false,
            statusCode: null,
            latencyMs: input.latencyMs,
            message: 'no response status',
        }
    }

    const statusOk =
        input.expectedStatus === null
            ? statusCode >= 200 && statusCode < 300
            : statusCode === input.expectedStatus
    if (!statusOk) {
        const expected =
            input.expectedStatus === null ? '2xx' : String(input.expectedStatus)
        return {
            healthy: false,
            statusCode,
            latencyMs: input.latencyMs,
            message: `expected ${expected}, got ${String(statusCode)}`,
        }
    }

    if (
        input.expectedText !== null &&
        !(input.raw.body ?? '').includes(input.expectedText)
    ) {
        return {
            healthy: false,
            statusCode,
            latencyMs: input.latencyMs,
            message: 'expected text not found',
        }
    }

    return {
        healthy: true,
        statusCode,
        latencyMs: input.latencyMs,
        message:
            input.expectedStatus !== null
                ? `expected ${String(input.expectedStatus)}, got ${String(statusCode)}`
                : input.expectedText === null
                  ? `status ${String(statusCode)}`
                  : 'expected text found',
    }
}

/** The reason part of the guard's refusal, without the generic `Notification target` prefix. */
function refusalReason(cause: unknown): string {
    if (!(cause instanceof UnsafeNotificationTarget)) {
        return 'the target could not be resolved'
    }
    const marker = 'is refused: '
    const index = cause.message.indexOf(marker)
    return index >= 0
        ? cause.message.slice(index + marker.length)
        : cause.message
}

export class ServiceHealthProbe extends Context.Service<
    ServiceHealthProbe,
    ServiceHealthProbeShape
>()('health/ServiceHealthProbe') {
    static readonly live = class ServiceHealthProbeImpl implements ServiceHealthProbeShape {
        constructor(
            private readonly request: ServiceHealthProbeRequest = nodeHttpRequest,
            private readonly resolve?: TargetGuardOptions['resolve']
        ) {}

        /**
         * Resolve and validate immediately before an attempt.
         *
         * The guard's own `resolve` callback lets us keep every approved address; a
         * refusal or an unresolvable name is a terminal `unhealthy` verdict, never a
         * thrown defect. The call is bounded so DNS cannot consume the probe budget.
         */
        private resolveTarget(
            url: URL,
            timeoutMs: number
        ): Effect.Effect<
            | {
                  readonly ok: true
                  readonly addresses: readonly ResolvedTargetAddress[]
              }
            | { readonly ok: false; readonly reason: string }
        > {
            const resolve = this.resolve
            return fromAbortable(
                () =>
                    resolveNotificationTarget(url.toString(), {
                        ...(resolve === undefined ? {} : { resolve }),
                        // A declared public host may deliberately be plain HTTP; the
                        // address guard still refuses private space. The published
                        // route is always HTTPS.
                        allowInsecure: url.protocol === 'http:',
                    }),
                (cause) => cause
            ).pipe(
                Effect.timeoutOption(timeoutMs),
                Effect.match({
                    onFailure: (cause) => ({
                        ok: false as const,
                        reason: refusalReason(cause),
                    }),
                    onSuccess: (resolved) =>
                        Option.isNone(resolved)
                            ? {
                                  ok: false as const,
                                  reason: 'the target did not resolve in time',
                              }
                            : {
                                  ok: true as const,
                                  addresses: resolved.value.addresses,
                              },
                })
            )
        }

        probe(
            input: ServiceHealthProbeInput
        ): ReturnType<ServiceHealthProbeShape['probe']> {
            const { request } = this
            return Effect.gen({ self: this }, function* () {
                const url = yield* Effect.try({
                    try: () => new URL(input.url),
                    catch: () => new Error('not a URL'),
                }).pipe(Effect.catch(() => Effect.succeed<URL | null>(null)))
                if (url === null || !probeUrlAllowed(url)) {
                    return {
                        healthy: false,
                        statusCode: null,
                        latencyMs: 0,
                        message: 'target refused: not a probeable public host',
                    }
                }

                const startedAt = performance.now()
                const deadline = startedAt + input.timeoutMs
                const elapsed = (): number =>
                    Math.max(0, Math.round(performance.now() - startedAt))
                let last: ServiceHealthProbeRawResponse | null = null
                let latencyMs = 0

                for (
                    let attempt = 0;
                    attempt <= SERVICE_HEALTH_MAX_RETRIES;
                    attempt += 1
                ) {
                    const remaining = Math.floor(deadline - performance.now())
                    if (remaining <= 0) break

                    const pinned = yield* this.resolveTarget(
                        url,
                        Math.min(SERVICE_HEALTH_RESOLVE_TIMEOUT_MS, remaining)
                    )
                    if (!pinned.ok) {
                        return {
                            healthy: false,
                            statusCode: null,
                            latencyMs: Math.max(latencyMs, elapsed()),
                            message: `target refused: ${pinned.reason}`,
                        }
                    }

                    const budget = Math.floor(deadline - performance.now())
                    if (budget <= 0) break
                    const attemptTimeout = Math.max(1, budget)
                    const raw = yield* Effect.promise(() =>
                        request({
                            url,
                            method: input.method,
                            timeoutMs: attemptTimeout,
                            expectedText: input.expectedText,
                            addresses: pinned.addresses,
                        })
                    ).pipe(
                        Effect.timeoutOption(attemptTimeout),
                        Effect.match({
                            onFailure: () => null,
                            onSuccess: (value) =>
                                Option.isNone(value) ? null : value.value,
                        })
                    )
                    if (raw === null) {
                        last = {
                            statusCode: null,
                            latencyMs: attemptTimeout,
                            body: null,
                            error: 'timeout',
                        }
                        latencyMs += attemptTimeout
                        break
                    }
                    last = raw
                    latencyMs += raw.latencyMs
                    // Only a transport failure is retried; a wrong status is the
                    // route's real answer and asking again would not change it.
                    if (raw.error === null) break
                }

                if (last === null) {
                    return {
                        healthy: false,
                        statusCode: null,
                        latencyMs: Math.max(latencyMs, elapsed()),
                        message: 'timeout',
                    }
                }

                return verdictOf({
                    raw: last,
                    expectedStatus: input.expectedStatus,
                    expectedText: input.expectedText,
                    latencyMs,
                })
            })
        }
    }
}
