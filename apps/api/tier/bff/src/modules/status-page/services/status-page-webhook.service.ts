import { createHmac } from 'node:crypto'

import { Effect } from 'effect'

import { assertSafeNotificationUrl } from '@deployer/shared/core/modules/notifications/ssrf'

import type {
    StatusPageWebhookDeliverer,
    StatusPageWebhookOutcome,
} from '../status-page.port'

/**
 * The guarded webhook client for status-page subscriptions.
 *
 * ── WHY THE GUARD RUNS BEFORE ANY SOCKET ─────────────────────────────────────
 * The URL is subscriber-chosen, so every delivery re-runs the shared
 * notification SSRF guard (`assertSafeNotificationUrl`): https only, no URL
 * credentials, no localhost/`.local` names, and every resolved address must be
 * public — private, loopback, link-local (169.254.169.254 metadata), CGNAT and
 * reserved literals are refused before `fetch` is ever called. The resolver is
 * injectable so a spec can answer with a private address without touching DNS.
 *
 * ── WHY REDIRECTS AND SIZE ARE REFUSALS, NOT FOLLOW-UPS ──────────────────────
 * `redirect: 'manual'` plus a 3xx refusal stops a public URL from bouncing the
 * delivery onto an internal one. The response body is read through a capped
 * reader: a subscriber endpoint that answers with more than the cap is a failed
 * delivery, not an unbounded download. The request carries a timeout signal and,
 * when a signing secret is configured, an HMAC over `<timestamp>.<body>`.
 */

export type StatusPageWebhookFetch = (
    url: string,
    init: {
        readonly method: string
        readonly headers: Readonly<Record<string, string>>
        readonly body: string
        readonly redirect: 'manual'
        readonly signal: AbortSignal
    }
) => Promise<{
    readonly status: number
    readonly body?: {
        readonly getReader: () => {
            readonly read: () => Promise<{
                readonly done: boolean
                readonly value?: Uint8Array
            }>
            readonly cancel: () => Promise<void>
        }
    } | null
    readonly text?: () => Promise<string>
}>

export type StatusPageWebhookResolver = (
    host: string
) => Promise<readonly { readonly address: string; readonly family: number }[]>

export type StatusPageWebhookClientOptions = {
    readonly fetchImpl?: StatusPageWebhookFetch
    readonly resolveImpl?: StatusPageWebhookResolver
    readonly timeoutMs?: number
    readonly maxResponseBytes?: number
}

const DEFAULT_TIMEOUT_MS = 5_000
const DEFAULT_MAX_RESPONSE_BYTES = 64 * 1024

const oneLine = (value: string): string =>
    value.replace(/\s+/g, ' ').trim().slice(0, 300)

class StatusPageWebhookServiceImpl implements StatusPageWebhookDeliverer {
    private readonly fetchImpl: StatusPageWebhookFetch
    private readonly resolveImpl: StatusPageWebhookResolver | undefined
    private readonly timeoutMs: number
    private readonly maxResponseBytes: number

    constructor(options: StatusPageWebhookClientOptions = {}) {
        this.fetchImpl =
            options.fetchImpl ??
            ((url, init) => fetch(url, init) as Promise<never>)
        this.resolveImpl = options.resolveImpl
        this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
        this.maxResponseBytes =
            options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES
    }

    deliver(
        input: Parameters<StatusPageWebhookDeliverer['deliver']>[0]
    ): ReturnType<StatusPageWebhookDeliverer['deliver']> {
        return Effect.promise(async (): Promise<StatusPageWebhookOutcome> => {
            const refused = (error: string): StatusPageWebhookOutcome => ({
                delivered: false,
                responseStatus: null,
                error: oneLine(error),
            })

            let url: URL
            try {
                url = await assertSafeNotificationUrl(input.url, {
                    ...(this.resolveImpl === undefined
                        ? {}
                        : { resolve: this.resolveImpl }),
                })
            } catch (error) {
                return refused(
                    error instanceof Error
                        ? error.message
                        : 'unsafe webhook URL'
                )
            }

            const timestamp = String(Math.floor(Date.now() / 1000))
            const headers: Record<string, string> = {
                'content-type': 'application/json',
                'x-status-page-timestamp': timestamp,
            }
            if (
                input.signingSecret !== undefined &&
                input.signingSecret !== ''
            ) {
                const signature = createHmac('sha256', input.signingSecret)
                    .update(`${timestamp}.${input.body}`, 'utf8')
                    .digest('hex')
                headers['x-status-page-signature'] = `sha256=${signature}`
            }

            let response: Awaited<ReturnType<StatusPageWebhookFetch>>
            try {
                response = await this.fetchImpl(url.toString(), {
                    method: 'POST',
                    headers,
                    body: input.body,
                    redirect: 'manual',
                    signal: AbortSignal.timeout(this.timeoutMs),
                })
            } catch (error) {
                return refused(
                    error instanceof Error
                        ? error.message
                        : 'webhook request failed'
                )
            }

            if (response.status >= 300 && response.status < 400) {
                return {
                    delivered: false,
                    responseStatus: response.status,
                    error: 'webhook answered with a redirect, which is refused',
                }
            }

            const overflow = await this.readCapped(response)
            if (overflow) {
                return {
                    delivered: false,
                    responseStatus: response.status,
                    error: `webhook response exceeded ${String(this.maxResponseBytes)} bytes`,
                }
            }

            return {
                delivered: response.status >= 200 && response.status < 300,
                responseStatus: response.status,
                error:
                    response.status >= 200 && response.status < 300
                        ? null
                        : `webhook answered HTTP ${String(response.status)}`,
            }
        })
    }

    /** True when the body is larger than the cap. Reads at most cap+1 bytes. */
    private async readCapped(
        response: Awaited<ReturnType<StatusPageWebhookFetch>>
    ): Promise<boolean> {
        if (response.body && typeof response.body.getReader === 'function') {
            const reader = response.body.getReader()
            let total = 0
            for (;;) {
                const chunk = await reader.read()
                if (chunk.done) return false
                total += chunk.value?.length ?? 0
                if (total > this.maxResponseBytes) {
                    await reader.cancel().catch(() => undefined)
                    return true
                }
            }
        }
        if (typeof response.text === 'function') {
            const text = await response.text()
            return Buffer.byteLength(text, 'utf8') > this.maxResponseBytes
        }
        return false
    }
}

/**
 * The implementation the module binds to `StatusPageWebhookPort` with
 * `useClass`. A spec instantiates `new StatusPageWebhookDelivery.live({
 * fetchImpl, resolveImpl })` with fakes — no DNS, no socket.
 */
export class StatusPageWebhookDelivery {
    static readonly live = StatusPageWebhookServiceImpl
}
