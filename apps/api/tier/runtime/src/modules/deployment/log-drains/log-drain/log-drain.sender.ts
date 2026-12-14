import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'
import { assertSafeNotificationUrl } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import { buildLogDrainPayload } from './log-drain.payloads'
import {
    LOG_DRAIN_RESERVED_HEADERS,
    knownSecretsOf,
    redactLogLine,
} from './log-drain.rules'

import type {
    LogDrainDestination,
    LogDrainRecord,
    LogDrainSenderResult,
} from './log-drain.types'

const TIMEOUT_MS = 10_000
const MAX_RESPONSE_BYTES = 16_384
const MAX_ERROR_CHARS = 300

export type LogDrainFetch = (
    input: string,
    init: RequestInit
) => Promise<Response>

export type LogDrainSenderDeps = {
    /** Fake HTTP in tests; the real `fetch` in production. */
    readonly fetch?: LogDrainFetch
    /** Passed to the SSRF guard; tests supply a deterministic resolver. */
    readonly resolve?: TargetGuardOptions['resolve']
    readonly timeoutMs?: number
}

/**
 * The destination adapter: validate the target, build the destination's payload and
 * send ONE batch. It never throws: every outcome is a value the dispatcher records.
 *
 * Only the configured Authorization token, the configured non-framing headers and the
 * three fixed transport headers leave this process. No platform service token, mesh
 * identity header or inbound request header is ever copied here.
 */
export class LogDrainSender {
    static readonly live = class LogDrainSenderImpl {
        private readonly http: LogDrainFetch
        private readonly resolve: TargetGuardOptions['resolve']
        private readonly timeoutMs: number

        constructor(deps: LogDrainSenderDeps = {}) {
            this.http = deps.fetch ?? ((input, init) => fetch(input, init))
            this.resolve = deps.resolve
            this.timeoutMs = deps.timeoutMs ?? TIMEOUT_MS
        }

        async send(
            drain: LogDrainDestination,
            records: readonly LogDrainRecord[]
        ): Promise<LogDrainSenderResult> {
            // Everything this drain knows must never come back in a delivery
            // error: the ledger is rendered on the settings screen, and the
            // contract promises no header, token or target.
            const secrets = knownSecretsOf(drain)
            try {
                await assertSafeNotificationUrl(drain.url, {
                    allowInsecure: true,
                    ...(this.resolve === undefined
                        ? {}
                        : { resolve: this.resolve }),
                })
            } catch (error) {
                return {
                    delivered: false,
                    statusCode: null,
                    error: targetRefusal(error, secrets),
                }
            }

            const payload = buildLogDrainPayload(drain.kind, drain, records)
            const headers: Record<string, string> = {
                'content-type': payload.contentType,
                'user-agent': 'deployer-log-drain/1',
                accept: 'application/json',
            }
            for (const [name, value] of Object.entries(drain.headers ?? {})) {
                if (
                    LOG_DRAIN_RESERVED_HEADERS.has(name.toLowerCase()) ||
                    /[\r\n]/.test(name) ||
                    /[\r\n]/.test(value)
                )
                    continue
                headers[name] = value
            }
            // The fixed content type wins: the payload builder owns the body format, and a
            // stored `Content-Type` must not mislabel a Loki or OTLP request.
            headers['content-type'] = payload.contentType
            if (drain.token !== null && drain.token !== '') {
                const hasAuthorization = Object.keys(headers).some(
                    (name) => name.toLowerCase() === 'authorization'
                )
                if (!hasAuthorization)
                    headers.authorization = `Bearer ${drain.token}`
            }

            try {
                const response = await this.http(drain.url, {
                    method: 'POST',
                    headers,
                    body: payload.body,
                    // A redirect is a second, unvalidated destination. Refuse it.
                    redirect: 'manual',
                    signal: AbortSignal.timeout(this.timeoutMs),
                })
                if (response.status >= 300 && response.status < 400) {
                    await discard(response)
                    return {
                        delivered: false,
                        statusCode: response.status,
                        error: 'redirect refused',
                    }
                }
                if (response.status >= 200 && response.status < 300) {
                    await discard(response)
                    return {
                        delivered: true,
                        statusCode: response.status,
                        error: null,
                    }
                }
                const body = await readCapped(response)
                const detail =
                    body.length === 0
                        ? ''
                        : `: ${redactLogLine(body, secrets).slice(0, 200)}`
                return {
                    delivered: false,
                    statusCode: response.status,
                    error: bounded(
                        `HTTP ${String(response.status)}${detail}`,
                        secrets
                    ),
                }
            } catch (error) {
                return {
                    delivered: false,
                    statusCode: null,
                    error: safeNetworkError(error),
                }
            }
        }
    }
}

/** A network error message can contain the target URL (and its query); keep only a category. */
const safeNetworkError = (error: unknown): string => {
    if (error instanceof Error) {
        if (error.name === 'TimeoutError' || error.name === 'AbortError')
            return 'Timed out'
        if (/certificate|tls|ssl/i.test(error.message))
            return 'TLS verification failed'
    }
    return 'Connection failed'
}

/**
 * The guard's message names the target host ("Notification target 'x' is
 * refused: …"). Keep the reason, drop the host, and redact the drain's own
 * secrets again in case the URL embedded one.
 */
const targetRefusal = (error: unknown, secrets: readonly string[]): string => {
    if (!(error instanceof Error)) return 'Target refused'
    const withoutHost = error.message.replace(
        /Notification target '[^']*'/i,
        'The target'
    )
    return bounded(withoutHost, secrets)
}

const bounded = (value: string, secrets: readonly string[] = []): string =>
    value.length <= MAX_ERROR_CHARS
        ? redactLogLine(value, secrets)
        : `${redactLogLine(value.slice(0, MAX_ERROR_CHARS), secrets)}…`

async function discard(response: Response): Promise<void> {
    try {
        await response.body?.cancel()
    } catch {
        // The outcome is already known; a body that cannot be cancelled is harmless.
    }
}

async function readCapped(response: Response): Promise<string> {
    const stream = response.body
    if (stream === null) return ''
    const reader = (stream as ReadableStream<Uint8Array>).getReader()
    const chunks: Uint8Array[] = []
    let bytes = 0
    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            const chunk: Uint8Array = value
            const remaining = MAX_RESPONSE_BYTES - bytes
            if (remaining <= 0) break
            chunks.push(chunk.subarray(0, remaining))
            bytes += Math.min(chunk.byteLength, remaining)
        }
    } finally {
        await reader.cancel().catch(() => undefined)
    }
    return new TextDecoder().decode(
        chunks.reduce((all, chunk) => {
            const merged = new Uint8Array(all.length + chunk.length)
            merged.set(all)
            merged.set(chunk, all.length)
            return merged
        }, new Uint8Array())
    )
}
