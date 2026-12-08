import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'

import { pinnedWebhookLookup } from './webhooks.target'

import type { ResolvedWebhookAddress } from './webhooks.types'

export type WebhookTransportInput = {
    readonly url: URL
    readonly body: string
    readonly headers: Readonly<Record<string, string>>
    /** The guard-approved addresses; the transport never resolves a name itself. */
    readonly addresses: readonly ResolvedWebhookAddress[]
    readonly timeoutMs: number
    /** The fiber's signal: cancelling it cancels the in-flight request. */
    readonly signal?: AbortSignal
}

export type WebhookTransportResult = {
    readonly statusCode: number
    readonly location: string | null
    readonly body: string
}

export type WebhookTransport = {
    readonly request: (
        input: WebhookTransportInput
    ) => Promise<WebhookTransportResult>
}

const MAX_RESPONSE_BYTES = 16_384

/**
 * The real HTTP boundary.
 *
 * `node:http`/`https` (not `fetch`) because the request takes a custom `lookup`:
 * that is where the validated addresses are pinned, closing the resolve-then-
 * connect DNS-rebinding window. Redirects are NOT followed here — the sender
 * decides, after re-running the guard on the target.
 */
export class NodeWebhookTransport {
    static readonly live = class NodeWebhookTransportImpl implements WebhookTransport {
        request(input: WebhookTransportInput): Promise<WebhookTransportResult> {
            return new Promise((resolve, reject) => {
                // The per-request timeout always applies; a caller signal (the
                // fiber's) can only shorten it, so the two are combined.
                const timeout = AbortSignal.timeout(input.timeoutMs)
                const signal =
                    input.signal === undefined
                        ? timeout
                        : AbortSignal.any([input.signal, timeout])
                const send =
                    input.url.protocol === 'https:' ? httpsRequest : httpRequest
                const request = send(
                    input.url,
                    {
                        method: 'POST',
                        headers: input.headers,
                        lookup: pinnedWebhookLookup(input.addresses),
                        signal,
                    },
                    (response) => {
                        const chunks: Buffer[] = []
                        let bytes = 0
                        let capped = false
                        response.on('data', (chunk: Buffer) => {
                            if (capped) return
                            const remaining = MAX_RESPONSE_BYTES - bytes
                            if (remaining <= 0) {
                                capped = true
                                return
                            }
                            const part =
                                chunk.byteLength <= remaining
                                    ? chunk
                                    : chunk.subarray(0, remaining)
                            chunks.push(part)
                            bytes += part.byteLength
                            if (bytes >= MAX_RESPONSE_BYTES) capped = true
                        })
                        response.on('end', () => {
                            const statusCode = response.statusCode ?? 0
                            const location = response.headers.location
                            resolve({
                                statusCode,
                                location:
                                    typeof location === 'string'
                                        ? location
                                        : null,
                                body: Buffer.concat(chunks).toString('utf8'),
                            })
                        })
                        response.on('error', reject)
                    }
                )
                request.on('error', reject)
                request.end(input.body)
            })
        }
    }
}
