import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { connect as netConnect, isIP } from 'node:net'
import { connect as tlsConnect } from 'node:tls'

import { Effect } from 'effect'

import {
    UnsafeNotificationTarget,
    pinnedAddressLookup,
    resolveNotificationTarget,
    type ResolvedNotificationTarget,
} from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import { sanitizeAuditSiemError } from './audit-stream.rules'

import type {
    AuditSiemOutboundRequest,
    AuditSiemTransportResult,
    AuditSiemTransportShape,
} from './audit-stream.port'

const MAX_RESPONSE_BYTES = 16_384

function hostUrl(host: string): string {
    return host.includes(':') && !host.startsWith('[')
        ? `https://[${host}]`
        : `https://${host}`
}

/**
 * Live network transport for SIEM sinks.
 *
 * HTTP uses node:http/https (not fetch) so the SSRF guard's approved addresses
 * can be pinned through `lookup`, closing DNS rebinding; redirects are never
 * followed (a 3xx is returned as a plain status and the service refuses it).
 * Syslog uses node:net/node:tls and the same guard, connecting to a pinned
 * approved address. Errors are sanitized and never carry headers, credentials
 * or URL query strings.
 */
class NodeAuditSiemTransportImpl implements AuditSiemTransportShape {
    send(
        request: AuditSiemOutboundRequest
    ): ReturnType<AuditSiemTransportShape['send']> {
        return Effect.promise(() =>
            request.kind === 'http'
                ? this.sendHttp(request)
                : this.sendSyslog(request)
        ).pipe(
            Effect.catchCause((cause) =>
                Effect.succeed({
                    ok: false,
                    kind: 'unreachable',
                    reason: sanitizeAuditSiemError(cause),
                } satisfies AuditSiemTransportResult)
            )
        )
    }

    private async sendHttp(
        input: Extract<AuditSiemOutboundRequest, { readonly kind: 'http' }>
    ): Promise<AuditSiemTransportResult> {
        let target: ResolvedNotificationTarget
        try {
            target = await resolveNotificationTarget(input.url, {
                allowInsecure: true,
            })
        } catch (error) {
            return {
                ok: false,
                kind: 'unreachable',
                reason: sanitizeAuditSiemError(
                    error instanceof UnsafeNotificationTarget
                        ? error.message.replace(
                              /^Notification target/,
                              'Sink endpoint'
                          )
                        : error
                ),
            }
        }
        return new Promise<AuditSiemTransportResult>((resolve) => {
            const timeout = AbortSignal.timeout(input.timeoutMs)
            const sender =
                target.url.protocol === 'https:' ? httpsRequest : httpRequest
            let settled = false
            const finish = (result: AuditSiemTransportResult): void => {
                if (settled) return
                settled = true
                resolve(result)
            }
            const request = sender(
                target.url,
                {
                    method: 'POST',
                    headers: input.headers,
                    lookup: pinnedAddressLookup(target.addresses),
                    signal: timeout,
                },
                (response) => {
                    const chunks: Buffer[] = []
                    let bytes = 0
                    response.on('data', (chunk: Buffer) => {
                        const remaining = MAX_RESPONSE_BYTES - bytes
                        if (remaining <= 0) return
                        const part =
                            chunk.byteLength <= remaining
                                ? chunk
                                : chunk.subarray(0, remaining)
                        chunks.push(part)
                        bytes += part.byteLength
                    })
                    response.on('end', () => {
                        finish({
                            ok: true,
                            statusCode: response.statusCode ?? 0,
                            body: Buffer.concat(chunks).toString('utf8'),
                        })
                    })
                    response.on('error', (error) => {
                        finish({
                            ok: false,
                            kind: 'unreachable',
                            reason: sanitizeAuditSiemError(error),
                        })
                    })
                }
            )
            request.on('error', (error) => {
                finish({
                    ok: false,
                    kind: 'unreachable',
                    reason: sanitizeAuditSiemError(error),
                })
            })
            request.end(input.body)
        })
    }

    private async sendSyslog(
        input: Extract<AuditSiemOutboundRequest, { readonly kind: 'syslog' }>
    ): Promise<AuditSiemTransportResult> {
        let target: ResolvedNotificationTarget
        try {
            target = await resolveNotificationTarget(hostUrl(input.host), {
                allowInsecure: true,
            })
        } catch (error) {
            return {
                ok: false,
                kind: 'unreachable',
                reason: sanitizeAuditSiemError(
                    error instanceof UnsafeNotificationTarget
                        ? error.message.replace(
                              /^Notification target/,
                              'Sink endpoint'
                          )
                        : error
                ),
            }
        }
        const address = target.addresses[0]
        if (address === undefined) {
            return {
                ok: false,
                kind: 'unreachable',
                reason: 'sink endpoint host did not resolve to an address',
            }
        }
        return new Promise<AuditSiemTransportResult>((resolve) => {
            let settled = false
            const finish = (result: AuditSiemTransportResult): void => {
                if (settled) return
                settled = true
                resolve(result)
            }
            const servername = isIP(input.host) === 0 ? input.host : undefined
            const socket = input.tls
                ? tlsConnect({
                      host: address.address,
                      port: input.port,
                      ...(servername === undefined ? {} : { servername }),
                      rejectUnauthorized: true,
                  })
                : netConnect({
                      host: address.address,
                      port: input.port,
                  })
            socket.setTimeout(input.timeoutMs, () => {
                socket.destroy()
                finish({
                    ok: false,
                    kind: 'unreachable',
                    reason: `timed out after ${String(input.timeoutMs)} ms`,
                })
            })
            socket.once('error', (error) => {
                finish({
                    ok: false,
                    kind: 'unreachable',
                    reason: sanitizeAuditSiemError(error),
                })
            })
            socket.once(input.tls ? 'secureConnect' : 'connect', () => {
                const payload = input.lines.join('')
                socket.write(payload, 'utf8', (error) => {
                    if (error !== null && error !== undefined) {
                        socket.destroy()
                        finish({
                            ok: false,
                            kind: 'unreachable',
                            reason: sanitizeAuditSiemError(error),
                        })
                        return
                    }
                    socket.end()
                    finish({ ok: true, statusCode: null, body: null })
                })
            })
        })
    }
}

export { NodeAuditSiemTransportImpl }
export const liveAuditSiemTransport = NodeAuditSiemTransportImpl
