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
