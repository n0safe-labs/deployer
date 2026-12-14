import { request as httpsRequest } from 'node:https'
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
    isProbeableHost,
    isProbeablePath,
} from '../../status-check-targets.model'
import {
    STATUS_CHECK_PROBE_TIMEOUT_MS,
    STATUS_CHECK_RESOLVE_TIMEOUT_MS,
    probeOutcome,
} from '../../status-checks.model'

/**
 * The one network boundary of the checker.
 *
 * ── WHY THE REQUEST IS INJECTED ─────────────────────────────────────────────
 * A spec can hand the probe a function that answers without opening a socket, which
 * exercises the real classification and fallback code. The production path is the
 * default (`nodeHttpsRequest`); nothing in the service or scheduler is mocked to test it.
 *
 * ── WHY TLS VERIFICATION IS OFF BY DEFAULT ──────────────────────────────────
 * An EXPIRED certificate is exactly the state the page must report. Refusing the
 * handshake would turn "expired" into "down" and lose the certificate facts. The TLS
 * peer certificate is read from the same connection; the body is never consumed.
 * Operators who want strict handshakes can set STATUS_CHECK_PROBE_STRICT_TLS=true.
 */

export type StatusCheckProbeCertificate = {
    readonly issuer: string | null
    readonly notAfter: Date | null
}

export type StatusCheckProbeResult = {
    readonly outcome: 'up' | 'down'
    readonly latencyMs: number
    readonly statusCode: number | null
    readonly error: string | null
    readonly certificate: StatusCheckProbeCertificate
}

/** What one HTTP request tells the probe. Kept structural so a fake needs no TLS types. */
export type StatusCheckRawResponse = StatusCheckProbeResult

export type StatusCheckProbeRequestInput = {
    readonly url: URL
    readonly method: 'HEAD' | 'GET'
    readonly timeoutMs: number
    /**
     * The addresses the SSRF guard approved for this attempt.
     *
     * The request must connect to one of them via `probeRequestOptions`; it never
     * resolves the hostname itself. That is what closes the rebinding window between
     * the check and the socket.
     */
    readonly addresses?: readonly ResolvedTargetAddress[]
}

export type StatusCheckProbeRequest = (
    input: StatusCheckProbeRequestInput
) => Promise<StatusCheckRawResponse>

export type StatusCheckProbeShape = {
    readonly probe: (target: {
        readonly url: string
    }) => Effect.Effect<StatusCheckProbeResult>
}

const NO_CERTIFICATE: StatusCheckProbeCertificate = {
    issuer: null,
    notAfter: null,
}

const nameOf = (name: unknown): string | null => {
    if (name === null || typeof name !== 'object') return null
    const record = name as Record<string, unknown>
    const commonName = record.CN
    if (typeof commonName === 'string' && commonName.length > 0) {
        return commonName
    }
    const organisation = record.O
    return typeof organisation === 'string' && organisation.length > 0
        ? organisation
        : null
}

const dateOf = (value: unknown): Date | null => {
    if (typeof value !== 'string') return null
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date
}

type PeerCertificateLike = {
    readonly issuer?: unknown
    readonly subject?: unknown
    readonly valid_from?: unknown
    readonly valid_to?: unknown
}

function certificateOf(value: unknown): StatusCheckProbeCertificate {
    if (value === null || typeof value !== 'object') return NO_CERTIFICATE
    const certificate = value as PeerCertificateLike
    return {
        issuer: nameOf(certificate.issuer) ?? nameOf(certificate.subject),
        notAfter: dateOf(certificate.valid_to),
    }
}

/**
 * The request options, including the pinned lookup.
 *
 * Kept as a pure function so a spec can prove the connection never re-resolves: the
 * `lookup` it returns can only answer the addresses the guard approved, even when the
 * hostile resolver would now answer a private one. `servername` still carries the
 * published host so SNI and certificate verification use the name a visitor uses.
 */
export function probeRequestOptions(input: StatusCheckProbeRequestInput) {
    return {
        method: input.method,
        // An expired or self-signed certificate is a fact to report, not a
        // reason to refuse the handshake; strict TLS is an explicit opt-in.
        rejectUnauthorized:
            process.env.STATUS_CHECK_PROBE_STRICT_TLS === 'true',
        servername: input.url.hostname,
        headers: {
            accept: '*/*',
            'user-agent': 'deployer-status-check/1',
        },
        ...(input.addresses === undefined
            ? {}
            : { lookup: pinnedAddressLookup(input.addresses) }),
    }
}

/**
 * The real request: one HTTPS call, the response headers and the peer certificate.
 *
 * Resolves on the response, not the body: a status page needs "did the edge answer",
 * latency and the certificate, never a page body. A network failure or timeout is a
 * `down` result with the transport's message, not a thrown error.
 */
export const nodeHttpsRequest: StatusCheckProbeRequest = (input) =>
    new Promise((resolve) => {
        const started = performance.now()
        let settled = false
        const finish = (result: Omit<StatusCheckRawResponse, 'outcome'>) => {
            if (settled) return
            settled = true
            resolve({
                ...result,
                outcome: probeOutcome(result.statusCode),
            })
        }

        let request: ReturnType<typeof httpsRequest>
        try {
            request = httpsRequest(
                input.url,
                probeRequestOptions(input),
                (response) => {
                    const socket = response.socket as unknown
                    const certificate =
                        socket !== null &&
                        typeof socket === 'object' &&
                        'getPeerCertificate' in socket &&
                        typeof (socket as { getPeerCertificate?: unknown })
                            .getPeerCertificate === 'function'
                            ? certificateOf(
                                  (
                                      socket as {
                                          getPeerCertificate: () => unknown
                                      }
                                  ).getPeerCertificate()
                              )
                            : NO_CERTIFICATE
                    finish({
                        latencyMs: Math.max(
                            0,
                            Math.round(performance.now() - started)
                        ),
                        statusCode: response.statusCode ?? null,
                        error:
                            response.statusCode === undefined
                                ? 'The response carried no status code'
                                : null,
                        certificate,
                    })
                    // The body is not read; release the socket.
                    response.resume()
                    response.destroy()
                }
            )
        } catch (error) {
            finish({
                latencyMs: Math.max(0, Math.round(performance.now() - started)),
                statusCode: null,
                error:
                    error instanceof Error
                        ? error.message
                        : 'The request could not be created',
                certificate: NO_CERTIFICATE,
            })
            return
        }

        request.setTimeout(input.timeoutMs, () => {
            request.destroy(
                new Error(`Timed out after ${String(input.timeoutMs)}ms`)
            )
        })
        request.on('error', (error) => {
            finish({
                latencyMs: Math.max(0, Math.round(performance.now() - started)),
                statusCode: null,
                error: error.message || 'The request failed',
                certificate: NO_CERTIFICATE,
            })
        })
        request.end()
    })

/**
 * The URL guard is the probe's last line of defence.
 *
 * Targets are produced by `resolveStatusCheckTargets`, never by a caller, but the check
 * runs again here so a malformed stored route or a future caller cannot turn this into
 * an arbitrary-address prober: HTTPS only, a public DNS name, no credentials, no port
 * other than the default, and a path with no traversal.
 */
export function probeUrlAllowed(url: URL): boolean {
    if (url.protocol !== 'https:') return false
    if (url.username !== '' || url.password !== '') return false
    if (url.port !== '' && url.port !== '443') return false
    if (url.search !== '' || url.hash !== '') return false
    if (!isProbeableHost(url.hostname)) return false
    return isProbeablePath(url.pathname === '/' ? null : url.pathname)
}

const NO_PUBLIC_TARGET: StatusCheckProbeResult = {
    outcome: 'down',
    latencyMs: 0,
    statusCode: null,
    error: 'The published target does not resolve to a public address',
    certificate: NO_CERTIFICATE,
}

export class StatusCheckProbe extends Context.Service<
    StatusCheckProbe,
    StatusCheckProbeShape
>()('fleet/StatusCheckProbe') {
    static readonly live = class StatusCheckProbeImpl implements StatusCheckProbeShape {
        constructor(
            private readonly request: StatusCheckProbeRequest = nodeHttpsRequest,
            private readonly timeoutMs: number = STATUS_CHECK_PROBE_TIMEOUT_MS,
            private readonly resolve?: TargetGuardOptions['resolve']
        ) {}

        /**
         * Resolve and validate the target immediately before dialling.
         *
         * The target was already accepted by `buildProbeTarget`, but a stored host is data,
         * not a proof: the same name can have been pointed at private space since then.
         * Resolving here and pinning the answers into the request closes both the
         * misconfiguration and the rebinding window. A refused or unresolvable target is a
         * `down` verdict, never a thrown defect.
         */
        private resolveTarget(url: URL): Effect.Effect<
            | {
                  readonly ok: true
                  readonly addresses: readonly ResolvedTargetAddress[]
              }
            | { readonly ok: false; readonly reason: string }
        > {
            const resolve = this.resolve
            return fromAbortable(
                async (signal) => {
                    // DNS has no AbortSignal; stop at the call's boundaries.
                    signal.throwIfAborted()
                    const target = await resolveNotificationTarget(
                        url.toString(),
                        resolve === undefined ? {} : { resolve }
                    )
                    signal.throwIfAborted()
                    return target
                },
                (cause) => cause
            ).pipe(
                Effect.match({
                    onFailure: (cause) => ({
                        ok: false as const,
                        reason:
                            cause instanceof UnsafeNotificationTarget
                                ? 'The published target resolves to a non-public address'
                                : 'The published target could not be resolved',
                    }),
                    onSuccess: (target) => ({
                        ok: true as const,
                        addresses: target.addresses,
                    }),
                })
            )
        }

        probe(target: {
            readonly url: string
        }): ReturnType<StatusCheckProbeShape['probe']> {
            const { request, timeoutMs } = this
            return Effect.gen({ self: this }, function* () {
                const url = yield* Effect.try({
                    try: () => new URL(target.url),
                    catch: () => new Error('The target is not a valid URL'),
                }).pipe(Effect.catch(() => Effect.succeed<URL | null>(null)))
                if (url === null || !probeUrlAllowed(url)) {
                    return {
                        outcome: 'down' as const,
                        latencyMs: 0,
                        statusCode: null,
                        error: 'The published target is not a probeable HTTPS host',
                        certificate: NO_CERTIFICATE,
                    }
                }

                const resolved = yield* this.resolveTarget(url).pipe(
                    Effect.timeoutOption(STATUS_CHECK_RESOLVE_TIMEOUT_MS)
                )
                if (Option.isNone(resolved)) {
                    return {
                        ...NO_PUBLIC_TARGET,
                        error: 'The published target did not resolve in time',
                    }
                }
                const pinned = resolved.value
                if (!pinned.ok) {
                    return { ...NO_PUBLIC_TARGET, error: pinned.reason }
                }

                const head = yield* Effect.promise(() =>
                    request({
                        url,
                        method: 'HEAD',
                        timeoutMs,
                        addresses: pinned.addresses,
                    })
                )
                // A server that does not implement HEAD is not down; ask the same URL with
                // GET before recording a failure. Only those two statuses trigger the retry:
                // a 404 or 500 is the route's real answer.
                if (head.statusCode !== 405 && head.statusCode !== 501) {
                    return head
                }
                return yield* Effect.promise(() =>
                    request({
                        url,
                        method: 'GET',
                        timeoutMs,
                        addresses: pinned.addresses,
                    })
                )
            })
        }
    }
}
