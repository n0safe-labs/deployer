import type { TargetGuardOptions } from '@deployer/shared/core/modules/notifications/ssrf/ssrf'

import { buildWebhookBody } from './webhooks.payload'
import { redactWebhookError } from './webhooks.redaction'
import {
    signWebhookPayload,
    webhookSigningSecrets,
    webhookTimestampSeconds,
} from './webhooks.signing'
import { resolveWebhookTarget } from './webhooks.target'
import { NodeWebhookTransport } from './webhooks.transport'

import type { ResolvedWebhookTarget } from './webhooks.target'
import type {
    WebhookTransport,
    WebhookTransportResult,
} from './webhooks.transport'
import type {
    WebhookDeliveryRecord,
    WebhookSenderResult,
    WebhookSubscription,
} from './webhooks.types'

const MAX_REDIRECTS = 2
const MAX_ERROR_CHARS = 300
const MAX_RESPONSE_CHARS = 2000

/** The fixed transport headers. A stored header can never override one. */
const FIXED_HEADERS = {
    'content-type': 'application/json',
    'user-agent': 'deployer-webhooks/1',
    accept: 'application/json',
} as const

const RESERVED = new Set([
    'content-type',
    'user-agent',
    'x-deployer-signature',
    'x-deployer-signature-previous',
    'x-deployer-timestamp',
    'x-deployer-event',
    'x-deployer-delivery',
    'x-deployer-attempt',
    'host',
    'connection',
    'content-length',
    'transfer-encoding',
    'upgrade',
    'keep-alive',
    'proxy-authenticate',
    'proxy-authorization',
    'te',
    'trailer',
])

export type WebhookSenderDeps = {
    /** Fake HTTP in tests; the real node:http transport in production. */
    readonly transport?: WebhookTransport
    /** Passed to the SSRF guard; tests supply a deterministic resolver. */
    readonly resolve?: TargetGuardOptions['resolve']
    readonly now?: () => number
}

/**
 * The transport adapter for ONE delivery attempt.
 *
 * It validates and resolves the target (pinning the addresses), signs the
 * exact body it sends, follows at most two same-origin redirects — re-running
 * the guard for each hop — and records a safe outcome. It never throws: every
 * failure is a value the dispatcher records.
 */
export class WebhookSender {
    static readonly live = class WebhookSenderImpl {
        private readonly transport: WebhookTransport
        private readonly resolve: TargetGuardOptions['resolve'] | undefined
        private readonly now: () => number

        constructor(deps: WebhookSenderDeps = {}) {
            this.transport = deps.transport ?? new NodeWebhookTransport.live()
            this.resolve = deps.resolve
            this.now = deps.now ?? Date.now
        }

        async send(
            subscription: WebhookSubscription,
            delivery: WebhookDeliveryRecord,
            attempt: number,
            signal?: AbortSignal
        ): Promise<WebhookSenderResult> {
            signal?.throwIfAborted()
            const body = buildWebhookBody({
                eventId: delivery.eventId,
                // A manual test's synthetic type is not in the vocabulary, but the
                // body still names exactly what was sent.
                eventType: delivery.eventType,
                occurredAt: delivery.occurredAt,
                payload: delivery.payload,
            })
            const nowMs = this.now()
            const timestamp = webhookTimestampSeconds(nowMs)
            const signingSecrets = webhookSigningSecrets(subscription, nowMs)
            const signature = signWebhookPayload({
                secret: signingSecrets.current,
                timestamp,
                eventId: delivery.eventId,
                body,
            })
            const previousSignature =
                signingSecrets.previous === null
                    ? null
                    : signWebhookPayload({
                          secret: signingSecrets.previous,
                          timestamp,
                          eventId: delivery.eventId,
                          body,
                      })

            const headers: Record<string, string> = { ...FIXED_HEADERS }
            for (const [name, value] of Object.entries(
                subscription.headers ?? {}
            )) {
                if (RESERVED.has(name.toLowerCase())) continue
                if (/[\r\n]/.test(name) || /[\r\n]/.test(value)) continue
                headers[name] = value
            }
            headers['content-type'] = FIXED_HEADERS['content-type']
            headers['x-deployer-signature'] = signature
            if (previousSignature !== null) {
                headers['x-deployer-signature-previous'] = previousSignature
            }
            headers['x-deployer-timestamp'] = timestamp
            headers['x-deployer-event'] = delivery.eventType
            headers['x-deployer-delivery'] = delivery.eventId
            headers['x-deployer-attempt'] = String(attempt)

            let current: URL
            try {
                current = new URL(subscription.url)
            } catch {
                return failure(body, 'Target refused')
            }

            let redirects = 0
            for (;;) {
                // A redirect hop must not start once the fiber was interrupted.
                signal?.throwIfAborted()
                let target: ResolvedWebhookTarget
                try {
                    target = await resolveWebhookTarget(current.toString(), {
                        ...(this.resolve === undefined
                            ? {}
                            : { resolve: this.resolve }),
                    })
                } catch (error) {
                    return failure(
                        body,
                        error instanceof Error
                            ? redactWebhookError(error.message, MAX_ERROR_CHARS)
                            : 'Target refused'
                    )
                }

                let response: WebhookTransportResult
                try {
                    response = await this.transport.request({
                        url: target.url,
                        body,
                        headers,
                        addresses: target.addresses,
                        timeoutMs: subscription.timeoutMs,
                        signal,
                    })
                } catch (error) {
                    return failure(
                        body,
                        safeNetworkError(error),
                        null,
                        redirects
                    )
                }

                if (response.statusCode >= 300 && response.statusCode < 400) {
                    // 301/302/303 change the method semantics (a 303 implies GET),
                    // so resending the signed POST would be a different request.
                    // Only 307/308 preserve method and body, and only a same-origin
                    // hop is followed.
                    if (
                        response.statusCode !== 307 &&
                        response.statusCode !== 308
                    )
                        return failure(
                            body,
                            'Redirect refused',
                            response.statusCode,
                            redirects
                        )
                    if (response.location === null)
                        return failure(
                            body,
                            'Redirect refused',
                            response.statusCode,
                            redirects
                        )
                    if (redirects >= MAX_REDIRECTS)
                        return failure(
                            body,
                            'Too many redirects',
                            response.statusCode,
                            redirects
                        )
                    let next: URL
                    try {
                        next = new URL(response.location, target.url)
                    } catch {
                        return failure(
                            body,
                            'Redirect refused',
                            response.statusCode,
                            redirects
                        )
                    }
                    // The signature and custom headers belong to THIS target. A
                    // redirect to another origin would hand the secret to it, so
                    // only a same-origin hop is followed (and it is re-validated
                    // on the next loop iteration).
                    if (
                        next.protocol !== target.url.protocol ||
                        next.host !== target.url.host
                    )
                        return failure(
                            body,
                            'Cross-origin redirect refused',
                            response.statusCode,
                            redirects
                        )
                    redirects += 1
                    current = next
                    continue
                }

                const responseBody =
                    response.body === ''
                        ? null
                        : redactWebhookError(response.body, MAX_RESPONSE_CHARS)
                if (response.statusCode >= 200 && response.statusCode < 300) {
                    return {
                        delivered: true,
                        statusCode: response.statusCode,
                        error: null,
                        requestBody: body,
                        responseBody,
                        redirects,
                    }
                }
                const detail =
                    responseBody === null
                        ? ''
                        : `: ${redactWebhookError(responseBody, 200)}`
                return {
                    delivered: false,
                    statusCode: response.statusCode,
                    error: redactWebhookError(
                        `HTTP ${String(response.statusCode)}${detail}`,
                        MAX_ERROR_CHARS
                    ),
                    requestBody: body,
                    responseBody,
                    redirects,
                }
            }
        }
    }
}

const failure = (
    body: string,
    error: string,
    statusCode: number | null = null,
    redirects = 0
): WebhookSenderResult => ({
    delivered: false,
    statusCode,
    error: redactWebhookError(error, MAX_ERROR_CHARS),
    requestBody: body,
    responseBody: null,
    redirects,
})

/** A network error message can contain the target URL; keep only a category. */
const safeNetworkError = (error: unknown): string => {
    if (error instanceof Error) {
        if (error.name === 'TimeoutError' || error.name === 'AbortError')
            return 'Timed out'
        if (/certificate|tls|ssl/i.test(error.message))
            return 'TLS verification failed'
    }
    return 'Connection failed'
}
