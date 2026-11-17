import { isIP } from 'node:net'
import { connect } from 'node:tls'

import { Effect } from 'effect'

/**
 * What a TLS handshake told us. `absent` is not a defect: the host may have no
 * certificate, refuse the connection or not resolve — all of them are facts the
 * inventory reports as `missing` with the reason (NET-032).
 */
export type CertificateProbeResult =
    | {
          readonly status: 'present'
          readonly issuer: string | null
          readonly subject: string | null
          readonly notBefore: Date | null
          readonly notAfter: Date
      }
    | { readonly status: 'absent'; readonly reason: string }

/** The one collaborator the inventory needs; fakeable in specs, no HTTP client involved. */
export type CertificateProbeShape = {
    readonly probe: (host: string) => Effect.Effect<CertificateProbeResult>
}

const nameOf = (name: unknown): string | null => {
    if (name === null || typeof name !== 'object') return null
    const record = name as Record<string, unknown>
    const cn = record.CN
    if (typeof cn === 'string' && cn.length > 0) return cn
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

/**
 * Read the certificate the host presents on 443.
 *
 * `rejectUnauthorized: false` is deliberate: an EXPIRED certificate is exactly
 * the state the inventory must see, and refusing it would turn "expired" into
 * "missing". Nothing is sent and no response body is read.
 */
export function probeTlsCertificate(
    host: string,
    timeoutMs = 5_000
): Promise<CertificateProbeResult> {
    return new Promise((resolve) => {
        let settled = false
        const done = (result: CertificateProbeResult) => {
            if (settled) return
            settled = true
            socket.destroy()
            resolve(result)
        }

        const socket = connect({
            host,
            port: 443,
            // SNI is only valid for a name; an IP literal must not be sent one.
            ...(isIP(host) === 0 ? { servername: host } : {}),
            rejectUnauthorized: false,
        })

        socket.setTimeout(timeoutMs, () => {
            done({
                status: 'absent',
                reason: `Timed out after ${String(timeoutMs)}ms`,
            })
        })
        socket.on('error', (error) => {
            done({
                status: 'absent',
                reason: error.message || 'TLS handshake failed',
            })
        })
        socket.on('secureConnect', () => {
            const certificate = socket.getPeerCertificate()
            if (!certificate.valid_to) {
                done({
                    status: 'absent',
                    reason: 'The host presented no certificate',
                })
                return
            }
            const notAfter = dateOf(certificate.valid_to)
            if (notAfter === null) {
                done({
                    status: 'absent',
                    reason: 'The certificate has no readable expiry',
                })
                return
            }
            done({
                status: 'present',
                issuer: nameOf(certificate.issuer),
                subject: nameOf(certificate.subject),
                notBefore: dateOf(certificate.valid_from),
                notAfter,
            })
        })
    })
}

export const certificateProbe: CertificateProbeShape = {
    probe: (host) =>
        Effect.tryPromise({
            try: () => probeTlsCertificate(host),
            catch: () => undefined,
        }).pipe(
            Effect.catch(() =>
                Effect.succeed({
                    status: 'absent' as const,
                    reason: 'TLS probe failed',
                })
            )
        ),
}
