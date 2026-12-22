import { describe, expect, it } from 'vitest'

import {
    extractInboundWebhookBearerToken,
    extractInboundWebhookEventType,
    generateInboundWebhookSecret,
    idempotencyKeyFromHeaders,
    inboundWebhookEventMatches,
    inboundWebhookResponseForEvent,
    isValidInboundWebhookTimestamp,
    normalizeInboundIdempotencyKey,
    normalizeInboundRunbookTriggerConfig,
    normalizeInboundWebhookEventTypes,
    normalizeInboundWebhookSecret,
    parseInboundWebhookJsonObject,
    redactInboundWebhookError,
    redactInboundWebhookPayload,
    signInboundWebhookBody,
    verifyInboundWebhookBearerToken,
    verifyInboundWebhookHmacRequest,
    verifyInboundWebhookSignature,
    verifyInboundWebhookWithRotation,
} from './inbound-webhooks.rules'

const NOW = Date.parse('2026-12-16T12:00:00.000Z')
const NOW_SECONDS = String(Math.floor(NOW / 1000))
const SECRET = 'current-secret-0123456789abcdef'
const BODY = '{"eventType":"deployment.failed","ok":true}'

describe('inbound webhook secrets and config validation', () => {
    it('generates 64-char hex secrets and bounds explicit secrets', () => {
        const generated = generateInboundWebhookSecret()
        expect(generated).toMatch(/^[0-9a-f]{64}$/)
        expect(normalizeInboundWebhookSecret(undefined)).toMatchObject({
            ok: true,
        })
        expect(normalizeInboundWebhookSecret('  ' + SECRET + '  ')).toEqual({
            ok: true,
            secret: SECRET,
        })
        expect(normalizeInboundWebhookSecret('short').ok).toBe(false)
        expect(normalizeInboundWebhookSecret('x'.repeat(257)).ok).toBe(false)
        expect(
            normalizeInboundWebhookSecret('x'.repeat(8) + '\n' + 'x'.repeat(8))
                .ok
        ).toBe(false)
    })

    it('accepts exact names and bounded prefix wildcards only', () => {
        expect(
            normalizeInboundWebhookEventTypes([
                'deployment.failed',
                'deployment.*',
                '*',
                'deployment.*',
            ])
        ).toEqual({
            ok: true,
            eventTypes: ['deployment.failed', 'deployment.*', '*'],
        })
        for (const bad of [
            [],
            ['*bad'],
            ['a*b'],
            ['bad event'],
            ['x'.repeat(201)],
        ]) {
            expect(normalizeInboundWebhookEventTypes(bad).ok).toBe(false)
        }
        expect(
            normalizeInboundWebhookEventTypes(
                Array.from({ length: 51 }, (_, i) => `event.${String(i)}`)
            ).ok
        ).toBe(false)
    })

    it('matches exact, prefix wildcard and bare star patterns', () => {
        expect(
            inboundWebhookEventMatches('deployment.failed', 'deployment.failed')
        ).toBe(true)
        expect(
            inboundWebhookEventMatches('deployment.*', 'deployment.failed')
        ).toBe(true)
        expect(
            inboundWebhookEventMatches('deployment.*', 'service.created')
        ).toBe(false)
        expect(inboundWebhookEventMatches('*', 'anything')).toBe(true)
    })

    it('normalizes bounded runbook trigger config strictly', () => {
        expect(
            normalizeInboundRunbookTriggerConfig({
                dedupeKey: ' deploy:prod ',
                reason: ' deploy failed ',
            })
        ).toEqual({
            ok: true,
            config: { dedupeKey: 'deploy:prod', reason: 'deploy failed' },
        })
        expect(normalizeInboundRunbookTriggerConfig({ dedupeKey: '' }).ok).toBe(
            false
        )
        expect(normalizeInboundRunbookTriggerConfig({ unknown: true }).ok).toBe(
            false
        )
    })
})

describe('inbound webhook HMAC and timestamp verification', () => {
    it('signs and verifies the exact bytes with sha256=<hex>', () => {
        const signature = signInboundWebhookBody({
            secret: SECRET,
            timestamp: NOW_SECONDS,
            rawBody: BODY,
        })
        expect(signature).toMatch(/^sha256=[0-9a-f]{64}$/)
        expect(
            verifyInboundWebhookSignature({
                secret: SECRET,
                signature,
                timestamp: NOW_SECONDS,
                rawBody: BODY,
            })
        ).toBe(true)
        expect(
            verifyInboundWebhookSignature({
                secret: SECRET,
                signature,
                timestamp: NOW_SECONDS,
                rawBody: `${BODY} `,
            })
        ).toBe(false)
        expect(
            verifyInboundWebhookSignature({
                secret: SECRET,
                signature,
                timestamp: `${NOW_SECONDS}0`,
                rawBody: BODY,
            })
        ).toBe(false)
    })

    it('accepts timestamps inside 300s and rejects stale/future timestamps', () => {
        expect(isValidInboundWebhookTimestamp(NOW_SECONDS, NOW)).toBe(true)
        expect(
            isValidInboundWebhookTimestamp(
                String(Math.floor(NOW / 1000) - 300),
                NOW
            )
        ).toBe(true)
        expect(
            isValidInboundWebhookTimestamp(
                String(Math.floor(NOW / 1000) - 301),
                NOW
            )
        ).toBe(false)
        expect(
            isValidInboundWebhookTimestamp(
                String(Math.floor(NOW / 1000) + 301),
                NOW
            )
        ).toBe(false)
        expect(isValidInboundWebhookTimestamp('not-a-timestamp', NOW)).toBe(
            false
        )
    })

    it('accepts the previous secret only while rotation grace is active', () => {
        const oldSecret = 'old-secret-0123456789abcdef'
        const signature = signInboundWebhookBody({
            secret: oldSecret,
            timestamp: NOW_SECONDS,
            rawBody: BODY,
        })
        const expiresAt = new Date(NOW + 60_000)
        const base = {
            secret: SECRET,
            previousSecret: oldSecret,
            previousSecretExpiresAt: expiresAt,
            signature,
            timestamp: NOW_SECONDS,
            rawBody: BODY,
        }
        expect(
            verifyInboundWebhookWithRotation({ ...base, nowMs: NOW + 30_000 })
        ).toBe(true)
        expect(
            verifyInboundWebhookWithRotation({ ...base, nowMs: NOW + 60_000 })
        ).toBe(false)
        expect(
            verifyInboundWebhookWithRotation({
                ...base,
                previousSecret: null,
                nowMs: NOW + 30_000,
            })
        ).toBe(false)
    })

    it('combines timestamp and signature verification for the request headers', () => {
        const signature = signInboundWebhookBody({
            secret: SECRET,
            timestamp: NOW_SECONDS,
            rawBody: BODY,
        })
        const request = {
            secret: SECRET,
            previousSecret: null,
            previousSecretExpiresAt: null,
            signature,
            timestamp: NOW_SECONDS,
            rawBody: BODY,
            nowMs: NOW,
        }
        expect(verifyInboundWebhookHmacRequest(request)).toBe(true)
        expect(
            verifyInboundWebhookHmacRequest({
                ...request,
                timestamp: String(Math.floor(NOW / 1000) - 301),
            })
        ).toBe(false)
        expect(
            verifyInboundWebhookHmacRequest({
                ...request,
                signature: undefined,
            })
        ).toBe(false)
    })
})

describe('inbound webhook bearer verification', () => {
    it('accepts Authorization Bearer or x-webhook-secret and rotation grace', () => {
        expect(
            extractInboundWebhookBearerToken({
                authorization: `Bearer ${SECRET}`,
            })
        ).toBe(SECRET)
        expect(
            extractInboundWebhookBearerToken({ xWebhookSecret: ` ${SECRET} ` })
        ).toBe(SECRET)
        expect(
            extractInboundWebhookBearerToken({ authorization: 'Basic abc' })
        ).toBeNull()
        expect(extractInboundWebhookBearerToken({})).toBeNull()

        const oldSecret = 'old-secret-0123456789abcdef'
        const base = {
            secret: SECRET,
            previousSecret: oldSecret,
            previousSecretExpiresAt: new Date(NOW + 10_000),
            nowMs: NOW,
        }
        expect(
            verifyInboundWebhookBearerToken({ ...base, token: SECRET })
        ).toBe(true)
        expect(
            verifyInboundWebhookBearerToken({ ...base, token: oldSecret })
        ).toBe(true)
        expect(
            verifyInboundWebhookBearerToken({ ...base, token: 'wrong' })
        ).toBe(false)
        expect(
            verifyInboundWebhookBearerToken({
                ...base,
                token: oldSecret,
                nowMs: NOW + 10_000,
            })
        ).toBe(false)
    })
})

describe('inbound webhook parsing, redaction and responses', () => {
    it('parses only JSON objects and extracts event types/idempotency keys', () => {
        expect(parseInboundWebhookJsonObject(BODY)).toMatchObject({ ok: true })
        expect(parseInboundWebhookJsonObject('[1]').ok).toBe(false)
        expect(parseInboundWebhookJsonObject('not json').ok).toBe(false)
        expect(parseInboundWebhookJsonObject('null').ok).toBe(false)
        expect(
            extractInboundWebhookEventType(
                { eventType: 'deployment.failed' },
                undefined
            )
        ).toBe('deployment.failed')
        expect(
            extractInboundWebhookEventType({ type: 'service.down' }, undefined)
        ).toBe('service.down')
        expect(
            extractInboundWebhookEventType(
                { eventType: 'ignored' },
                'header.event'
            )
        ).toBe('header.event')
        expect(extractInboundWebhookEventType({}, undefined)).toBeNull()
        expect(
            extractInboundWebhookEventType(
                { eventType: 'bad event' },
                undefined
            )
        ).toBeNull()

        expect(normalizeInboundIdempotencyKey(' evt-1 ')).toEqual({
            ok: true,
            key: 'evt-1',
        })
        expect(normalizeInboundIdempotencyKey('')).toEqual({
            ok: true,
            key: null,
        })
        expect(normalizeInboundIdempotencyKey(42)).toEqual({ ok: false })
        expect(normalizeInboundIdempotencyKey('x'.repeat(201))).toEqual({
            ok: false,
        })
        expect(
            idempotencyKeyFromHeaders({ 'Idempotency-Key': 'evt-1' })
        ).toEqual({ ok: true, key: 'evt-1' })
    })

    it('redacts secret-bearing keys, bounds values and masks error text', () => {
        const redacted = redactInboundWebhookPayload(
            {
                eventType: 'deployment.failed',
                token: 'tok-secret',
                authorization: 'Bearer abc',
                cookie: 'sid=1',
                password: 'pw',
                secret: 's',
                nested: { apiKey: 'k', ok: 'visible' },
                list: Array.from({ length: 105 }, (_, i) => i),
                long: 'x'.repeat(30),
            },
            { maxString: 10 }
        ) as Record<string, unknown>
        expect(redacted.token).toBe('[redacted]')
        expect(redacted.authorization).toBe('[redacted]')
        expect(redacted.cookie).toBe('[redacted]')
        expect(redacted.password).toBe('[redacted]')
        expect(redacted.secret).toBe('[redacted]')
        expect((redacted.nested as Record<string, unknown>).apiKey).toBe(
            '[redacted]'
        )
        expect((redacted.nested as Record<string, unknown>).ok).toBe('visible')
        expect(redacted.list).toHaveLength(101)
        expect(redacted.long).toBe('xxxxxxxxxx…')
        expect(
            redactInboundWebhookError(
                'authorization: Bearer abc\nsecret=topsecret ' + 'x'.repeat(400)
            )
        ).not.toContain('topsecret')
        expect(
            redactInboundWebhookError('secret=topsecret').length
        ).toBeLessThan(300)
    })

    it('never includes secrets or payload in the public response shape', () => {
        const response = inboundWebhookResponseForEvent(
            {
                id: 'event-1',
                endpointId: 'endpoint-1',
                eventType: 'deployment.failed',
                status: 'triggered',
                matchedRunbookId: 'runbook-1',
                runbookRunId: 'run-1',
                error: null,
            },
            true
        )
        expect(response.httpStatus).toBe(200)
        expect(response.body).toMatchObject({
            accepted: true,
            matched: true,
            status: 'triggered',
            duplicate: true,
            runbookRunId: 'run-1',
        })
        expect(response.body).not.toHaveProperty('payload')
        expect(response.body).not.toHaveProperty('secret')
        expect(response.body).not.toHaveProperty('organizationId')
        expect(
            inboundWebhookResponseForEvent(
                {
                    id: 'event-2',
                    endpointId: 'endpoint-1',
                    eventType: 'deployment.failed',
                    status: 'trigger_failed',
                    matchedRunbookId: 'runbook-1',
                    runbookRunId: null,
                    error: 'runbook_missing: nope',
                },
                false
            )
        ).toMatchObject({
            httpStatus: 502,
            body: { accepted: false, code: 'inbound_webhook_trigger_failed' },
        })
    })
})
