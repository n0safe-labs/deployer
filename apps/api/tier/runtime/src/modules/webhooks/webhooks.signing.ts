import { createHmac, timingSafeEqual } from 'node:crypto'

/** The signature scheme version. A receiver switches on this prefix. */
export const WEBHOOK_SIGNATURE_PREFIX = 'v1='

/**
 * What the HMAC covers.
 *
 * `<timestamp>.<eventId>.<body>` binds the payload to BOTH the time it was
 * sent and the event it carries. A replay cannot keep the body and move the
 * timestamp, and two deliveries of the same body to two subscriptions have
 * different signatures because the subscription secret differs.
 */
export function webhookSignatureInput(input: {
    readonly timestamp: string
    readonly eventId: string
    readonly body: string
}): string {
    return `${input.timestamp}.${input.eventId}.${input.body}`
}

/** The value of `X-Deployer-Signature`. */
export function signWebhookPayload(input: {
    readonly secret: string
    readonly timestamp: string
    readonly eventId: string
    readonly body: string
}): string {
    return `${WEBHOOK_SIGNATURE_PREFIX}${createHmac('sha256', input.secret)
        .update(webhookSignatureInput(input))
        .digest('hex')}`
}

/** The receiver side, exported so a spec (and an operator) can verify without a copy. */
export function verifyWebhookSignature(input: {
    readonly secret: string
    readonly signature: string
    readonly timestamp: string
    readonly eventId: string
    readonly body: string
}): boolean {
    const expected = signWebhookPayload(input)
    const left = Buffer.from(input.signature)
    const right = Buffer.from(expected)
    return left.length === right.length && timingSafeEqual(left, right)
}

/** Unix seconds; the header a receiver checks for replay. */
export function webhookTimestampSeconds(now: number = Date.now()): string {
    return String(Math.floor(now / 1000))
}

/**
 * Which secrets sign a request at `nowMs`: the current one always, the previous
 * one only while its persisted grace expiry is still in the future.
 */
export function webhookSigningSecrets(
    subscription: {
        readonly secret: string
        readonly previousSecret: string | null
        readonly previousSecretExpiresAt: Date | null
    },
    nowMs: number
): { readonly current: string; readonly previous: string | null } {
    const active =
        subscription.previousSecret !== null &&
        subscription.previousSecretExpiresAt !== null &&
        subscription.previousSecretExpiresAt.getTime() > nowMs
    return {
        current: subscription.secret,
        previous: active ? subscription.previousSecret : null,
    }
}

/**
 * Receiver-side verification with rotation overlap: accept the current
 * signature, or the previous-secret signature only while the grace has not
 * expired at `nowMs`. Both headers are bound to the same timestamp/event/body.
 */
export function verifyWebhookRequestWithRotation(input: {
    readonly subscription: {
        readonly secret: string
        readonly previousSecret: string | null
        readonly previousSecretExpiresAt: Date | null
    }
    readonly signature: string
    readonly signaturePrevious: string | null
    readonly timestamp: string
    readonly eventId: string
    readonly body: string
    readonly nowMs: number
}): boolean {
    const secrets = webhookSigningSecrets(input.subscription, input.nowMs)
    if (
        verifyWebhookSignature({
            secret: secrets.current,
            signature: input.signature,
            timestamp: input.timestamp,
            eventId: input.eventId,
            body: input.body,
        })
    )
        return true
    if (secrets.previous === null || input.signaturePrevious === null)
        return false
    return verifyWebhookSignature({
        secret: secrets.previous,
        signature: input.signaturePrevious,
        timestamp: input.timestamp,
        eventId: input.eventId,
        body: input.body,
    })
}
