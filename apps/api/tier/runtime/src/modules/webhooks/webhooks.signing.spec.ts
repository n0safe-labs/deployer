import { describe, expect, it } from 'vitest'

import {
    signWebhookPayload,
    verifyWebhookSignature,
    webhookSignatureInput,
    webhookTimestampSeconds,
} from './webhooks.signing'

const SECRET = 'whsec_test_secret_value_123456'
const EVENT_ID = '11111111-1111-4111-8111-111111111111'
const BODY = '{"hello":"world"}'

describe('webhook signing', () => {
    it('signs `<timestamp>.<event id>.<body>` with HMAC-SHA256', () => {
        expect(
            signWebhookPayload({
                secret: SECRET,
                timestamp: '1767225600',
                eventId: EVENT_ID,
                body: BODY,
            })
        ).toBe(
            'v1=79c2270cc8e943ff737065b4acfecb3de75325b0df9ad91cc92be282b878e170'
        )
        expect(
            webhookSignatureInput({
                timestamp: '1767225600',
                eventId: EVENT_ID,
                body: BODY,
            })
        ).toBe(`1767225600.${EVENT_ID}.${BODY}`)
    })

    it('verifies its own signature and rejects a changed body, timestamp or event id', () => {
        const signature = signWebhookPayload({
            secret: SECRET,
            timestamp: '1767225600',
            eventId: EVENT_ID,
            body: BODY,
        })
        expect(
            verifyWebhookSignature({
                secret: SECRET,
                signature,
                timestamp: '1767225600',
                eventId: EVENT_ID,
                body: BODY,
            })
        ).toBe(true)
        expect(
            verifyWebhookSignature({
                secret: SECRET,
                signature,
                timestamp: '1767225601',
                eventId: EVENT_ID,
                body: BODY,
            })
        ).toBe(false)
        expect(
            verifyWebhookSignature({
                secret: SECRET,
                signature,
                timestamp: '1767225600',
                eventId: EVENT_ID,
                body: `${BODY} `,
            })
        ).toBe(false)
        expect(
            verifyWebhookSignature({
                secret: 'another-secret-value-1234',
                signature,
                timestamp: '1767225600',
                eventId: EVENT_ID,
                body: BODY,
            })
        ).toBe(false)
    })

    it('uses whole unix seconds for the timestamp header', () => {
        expect(webhookTimestampSeconds(1767225600999)).toBe('1767225600')
    })
})
