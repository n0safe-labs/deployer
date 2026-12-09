import { request as httpsRequest } from 'node:https'

import { Effect } from 'effect'
// `web-push` 4 ships ESM with named exports only; there is no default export.
import * as webpush from 'web-push'

import { fromAbortable } from '@n0safe-labs/effect-core'

import {
    UnsafeNotificationTarget,
    assertSafeNotificationUrl,
    pinnedAddressLookup,
    resolveNotificationTarget,
    type ResolvedTargetAddress,
    type TargetGuardOptions,
} from '@deployer/shared/core/modules/notifications/index'

import { PushInvalid } from '../domain/push.errors'

import type { IncomingMessage } from 'node:http'

/** A push service gets at most this long, from socket connect to the last byte we read. */
export const PUSH_TIMEOUT_MS = 10_000
/** A push answer is a status and a short reason; anything bigger is discarded. */
export const MAX_PUSH_RESPONSE_BYTES = 4_096

/** One device's payload and the VAPID keypair it is signed with. */
export type WebPushDelivery = {
    readonly endpoint: string
    readonly keys: {
        readonly p256dh: string
        readonly auth: string
    }
    readonly payload: string
    readonly vapid: {
        readonly subject: string
        readonly publicKey: string
        readonly privateKey: string
    }
}

/** What the push service answered, after the body has been capped and discarded. */
export type PushHttpResponse = {
    readonly statusCode: number
}

/** The request boundary: injected in specs, `requestPush` in production. */
export type PushHttpRequestInput = {
    readonly url: URL
    /** The exact addresses the guard approved; the socket must not resolve again. */
    readonly addresses: readonly ResolvedTargetAddress[]
    readonly headers: Readonly<Record<string, string>>
    readonly body: Buffer | null
    readonly signal: AbortSignal
    readonly timeoutMs: number
}

export type PushHttpRequest = (
    input: PushHttpRequestInput
) => Promise<PushHttpResponse>

/** A transport failure safe to put in a delivery report: never the provider's body. */
export class PushTransportError extends Error {
    readonly statusCode: number | undefined

    constructor(message: string, statusCode?: number) {
        super(message)
        this.name = 'PushTransportError'
        this.statusCode = statusCode
    }
}

/**
 * Read only the status, stopping at `maxBytes`.
 *
 * `web-push`'s own `sendNotification` accumulates the whole response body before
 * resolving. A hostile push endpoint could stream gigabytes into the identity
 * process, so this reader counts bytes, destroys the response at the cap, and
 * never keeps a body at all.
 */
export function readCappedPushResponse(
    response: IncomingMessage,
    maxBytes: number = MAX_PUSH_RESPONSE_BYTES
): Promise<number> {
    return new Promise((resolve, reject) => {
        let bytes = 0
        let settled = false
        const settle = (complete: () => void) => {
            if (settled) return
            settled = true
            complete()
        }
        const done = () => {
            settle(() => {
                resolve(response.statusCode ?? 0)
            })
        }

        response.on('data', (chunk: Buffer | string) => {
            if (settled) return
            bytes +=
                typeof chunk === 'string'
                    ? Buffer.byteLength(chunk)
                    : chunk.byteLength
            if (bytes > maxBytes) {
                response.destroy()
                done()
            }
        })
        response.on('end', done)
        response.on('error', (error: Error) => {
            settle(() => {
                reject(error)
            })
        })
    })
}

/**
 * The real HTTP boundary.
 *
 * `https.request` (not `web-push`'s helper) because it accepts a custom `lookup`,
 * an `AbortSignal` and a socket timeout. The lookup is the guard-approved set, so
 * the TLS connection cannot be re-pointed by a second DNS answer; the response is
 * capped and the body discarded.
 */
export function requestPush(
    input: PushHttpRequestInput
): Promise<PushHttpResponse> {
    return new Promise((resolve, reject) => {
        let settled = false
        const fail = (error: Error) => {
            if (settled) return
            settled = true
            reject(error)
        }
        const succeed = (response: PushHttpResponse) => {
            if (settled) return
            settled = true
            resolve(response)
        }

        const request = httpsRequest(
            input.url,
            {
                method: 'POST',
                headers: input.headers,
                // Pinning: the socket may only connect to addresses the guard checked.
                lookup: pinnedAddressLookup(input.addresses),
                signal: input.signal,
                timeout: input.timeoutMs,
            },
            (response) => {
                readCappedPushResponse(response).then(
                    (statusCode) => {
                        succeed({ statusCode })
                    },
                    (error: unknown) => {
                        fail(
                            error instanceof Error
                                ? error
                                : new Error('push response failed')
                        )
                    }
                )
            }
        )
        request.on('timeout', () => {
            // `timeout` only fires on socket inactivity; Effect's timeout bounds the
            // whole send, and aborting the request also aborts this one.
            request.destroy(new PushTransportError('push service timed out'))
        })
        request.on('error', (error: Error) => {
            fail(error)
        })
        request.end(input.body ?? undefined)
    })
}

export type WebPushTransportOptions = {
    /** Injectable for tests and split-horizon setups. */
    readonly resolve?: TargetGuardOptions['resolve']
    /** Injectable for tests; defaults to `requestPush`. */
    readonly request?: PushHttpRequest
    readonly timeoutMs?: number
}

export type WebPushTransportShape = {
    /** Validate a subscription endpoint before it is stored. */
    readonly validate: (endpoint: string) => Effect.Effect<void, PushInvalid>
    /** Validate again, resolve+pinned, then deliver. */
    readonly send: (
        delivery: WebPushDelivery
    ) => Effect.Effect<PushHttpResponse, PushTransportError>
}

const invalid = (cause: unknown): PushInvalid =>
    new PushInvalid({
        reason:
            cause instanceof UnsafeNotificationTarget
                ? cause.message
                : 'push endpoint is not usable',
    })

/**
 * The web-push transport.
 *
 * Validation runs at SUBSCRIBE time and again before EVERY send: a stored endpoint
 * is data, and data can become unsafe later (a hostname re-pointed at an internal
 * address). The send resolves the name once, keeps the checked addresses, and hands
 * them to the socket through `pinnedAddressLookup`.
 */
export class WebPushTransport {
    static readonly live = class WebPushTransportImpl implements WebPushTransportShape {
        constructor(private readonly options: WebPushTransportOptions = {}) {}

        validate(endpoint: string): Effect.Effect<void, PushInvalid> {
            const resolve = this.options.resolve
            return fromAbortable(async (signal) => {
                // DNS has no AbortSignal; stop at the call's boundaries.
                signal.throwIfAborted()
                const url = await assertSafeNotificationUrl(endpoint, {
                    ...(resolve === undefined ? {} : { resolve }),
                })
                signal.throwIfAborted()
                return url
            }, invalid).pipe(Effect.asVoid)
        }

        send(
            delivery: WebPushDelivery
        ): Effect.Effect<PushHttpResponse, PushTransportError> {
            const options = this.options
            const timeoutMs = options.timeoutMs ?? PUSH_TIMEOUT_MS
            return Effect.gen(function* () {
                const resolve = options.resolve
                const target = yield* fromAbortable(
                    async (signal) => {
                        // DNS has no AbortSignal; stop at the call's boundaries.
                        signal.throwIfAborted()
                        const resolved = await resolveNotificationTarget(
                            delivery.endpoint,
                            {
                                ...(resolve === undefined ? {} : { resolve }),
                            }
                        )
                        signal.throwIfAborted()
                        return resolved
                    },
                    (cause) =>
                        new PushTransportError(
                            cause instanceof UnsafeNotificationTarget
                                ? cause.message
                                : 'push endpoint is not usable'
                        )
                )

                const details = yield* Effect.try({
                    try: () =>
                        webpush.generateRequestDetails(
                            {
                                endpoint: delivery.endpoint,
                                keys: delivery.keys,
                            },
                            delivery.payload,
                            {
                                TTL: 3_600,
                                timeout: timeoutMs,
                                vapidDetails: delivery.vapid,
                            }
                        ),
                    catch: () =>
                        new PushTransportError(
                            'push notification could not be prepared'
                        ),
                })
                const request = options.request ?? requestPush

                const response = yield* Effect.tryPromise({
                    try: (signal) =>
                        request({
                            url: target.url,
                            addresses: target.addresses,
                            headers: details.headers,
                            body: details.body,
                            signal,
                            timeoutMs,
                        }),
                    catch: (cause) =>
                        cause instanceof PushTransportError
                            ? cause
                            : new PushTransportError('push delivery failed'),
                }).pipe(
                    Effect.timeoutOrElse({
                        duration: timeoutMs,
                        orElse: () =>
                            Effect.fail(
                                new PushTransportError('push service timed out')
                            ),
                    })
                )

                if (response.statusCode < 200 || response.statusCode > 299) {
                    return yield* Effect.fail(
                        new PushTransportError(
                            `push service answered ${String(response.statusCode)}`,
                            response.statusCode
                        )
                    )
                }
                return response
            })
        }
    }
}
