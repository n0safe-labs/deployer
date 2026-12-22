import { describe, expect, it } from 'vitest'

import {
    buildOutboundWebhookHeaders,
    computeWebhookBackoffMs,
    decodeWebhookDeliveryCursor,
    encodeWebhookDeliveryCursor,
    eventMatchesFilters,
    eventTypeMatchesPattern,
    formatWebhookSignatureHeader,
    generateWebhookSigningSecret,
    generateWebhookToken,
    hashWebhookToken,
    isWebhookSecretFormat,
    isWebhookTokenFormat,
    normalizeEventFilters,
    normalizeInboundWebhookCreateInput,
    normalizeOutboundWebhookCreateInput,
    normalizeRotateSecretInput,
    parseWebhookDeliveryCursor,
    parseWebhookListLimit,
    parseWebhookSignatureHeader,
    publicWebhookPath,
    redactWebhookPayloadSnapshot,
    redactWebhookText,
    resolveRuntimeAppWebhookConfig,
    safeWebhookHeaders,
    sanitizeWebhookError,
    signWebhookPayload,
    validateWebhookUrl,
    verifyWebhookSignature,
} from './runtime-app.webhooks.rules'

const SECRET = 'whsec_abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO'
const NOW_SECONDS = 1_800_000_000

describe('runtime-app webhooks rules: tokens & secrets', () => {
    it('generates whsec_/whk_ formats with 32 random bytes base64url', () => {
        const secret = generateWebhookSigningSecret()
        const token = generateWebhookToken()
        expect(isWebhookSecretFormat(secret)).toBe(true)
        expect(isWebhookTokenFormat(token)).toBe(true)
        expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/)
        expect(token).toMatch(/^whk_[A-Za-z0-9_-]{43}$/)
        expect(generateWebhookToken()).not.toBe(token)
        expect(isWebhookTokenFormat('whk_short')).toBe(false)
        expect(isWebhookSecretFormat('secret')).toBe(false)
    })

    it('hashes tokens deterministically and builds the public path', () => {
        const token = generateWebhookToken()
        expect(hashWebhookToken(token)).toBe(hashWebhookToken(token))
        expect(hashWebhookToken(token)).toMatch(/^[0-9a-f]{64}$/)
        expect(publicWebhookPath(token)).toBe(`/app-webhooks/inbound/${token}`)
    })
})

describe('runtime-app webhooks rules: signatures', () => {
    it('signs and verifies timestamp.rawBody HMAC-SHA256', () => {
        const body = JSON.stringify({ event: 'app.job.started' })
        const header = signWebhookPayload(SECRET, NOW_SECONDS, body)
        expect(header).toMatch(/^t=1800000000,v1=[0-9a-f]{64}$/)
        expect(parseWebhookSignatureHeader(header)).toEqual({
            ok: true,
            timestampSeconds: NOW_SECONDS,
            signature: header.split('v1=')[1],
        })
        expect(
            verifyWebhookSignature({
                header,
                secret: SECRET,
                rawBody: body,
                nowSeconds: NOW_SECONDS + 10,
                toleranceSeconds: 300,
            })
        ).toEqual({ ok: true, timestampSeconds: NOW_SECONDS })
        // Buffer and string bodies produce the same signature.
        expect(
            verifyWebhookSignature({
                header,
                secret: SECRET,
                rawBody: Buffer.from(body, 'utf8'),
                now: new Date((NOW_SECONDS + 1) * 1000),
            })
        ).toEqual({ ok: true, timestampSeconds: NOW_SECONDS })
    })

    it('rejects missing, malformed, stale, future, mismatched signatures', () => {
        const body = '{"hello":"world"}'
        const header = formatWebhookSignatureHeader(
            NOW_SECONDS,
            signWebhookPayload(SECRET, NOW_SECONDS, body).split('v1=')[1]!
        )
        expect(
            verifyWebhookSignature({
                header: undefined,
                secret: SECRET,
                rawBody: body,
                nowSeconds: NOW_SECONDS,
            })
        ).toEqual({ ok: false, reason: 'missing_signature' })
        expect(
            verifyWebhookSignature({
                header: 't=abc,v1=zz',
                secret: SECRET,
                rawBody: body,
                nowSeconds: NOW_SECONDS,
            })
        ).toEqual({ ok: false, reason: 'malformed_signature' })
        expect(
            verifyWebhookSignature({
                header,
                secret: SECRET,
                rawBody: body,
                nowSeconds: NOW_SECONDS + 301,
                toleranceSeconds: 300,
            })
        ).toEqual({ ok: false, reason: 'signature_stale' })
        expect(
            verifyWebhookSignature({
                header,
                secret: SECRET,
                rawBody: body,
                nowSeconds: NOW_SECONDS - 301,
                toleranceSeconds: 300,
            })
        ).toEqual({ ok: false, reason: 'signature_future' })
        expect(
            verifyWebhookSignature({
                header,
                secret: SECRET,
                rawBody: `${body} `,
                nowSeconds: NOW_SECONDS,
            })
        ).toEqual({ ok: false, reason: 'signature_mismatch' })
        expect(
            verifyWebhookSignature({
                header,
                secret: 'whsec_other',
                rawBody: body,
                nowSeconds: NOW_SECONDS,
            })
        ).toEqual({ ok: false, reason: 'signature_mismatch' })
    })

    it('builds outbound signature headers with event metadata', () => {
        const body = Buffer.from('{"x":1}')
        const headers = buildOutboundWebhookHeaders({
            secret: SECRET,
            rawBody: body,
            timestampSeconds: NOW_SECONDS,
            eventId: 'evt_1',
            eventType: 'app.job.started',
            deliveryId: 'dlv_1',
        })
        expect(headers['x-deployer-event-id']).toBe('evt_1')
        expect(headers['x-deployer-event-type']).toBe('app.job.started')
        expect(headers['x-deployer-delivery-id']).toBe('dlv_1')
        expect(headers['x-deployer-signature']).toBe(
            signWebhookPayload(SECRET, NOW_SECONDS, body)
        )
        expect(headers['content-type']).toBe('application/json')
    })
})

describe('runtime-app webhooks rules: event filters', () => {
    it('validates patterns and matches wildcard namespaced event types', () => {
        expect(normalizeEventFilters(undefined)).toEqual({
            ok: true,
            eventFilters: ['*'],
        })
        expect(normalizeEventFilters(['*'])).toEqual({
            ok: true,
            eventFilters: ['*'],
        })
        expect(normalizeEventFilters(['app.*', 'app.job.*'])).toEqual({
            ok: true,
            eventFilters: ['app.*', 'app.job.*'],
        })
        expect(normalizeEventFilters([])).toEqual({
            ok: true,
            eventFilters: [],
        })
        expect(normalizeEventFilters(['App.*']).ok).toBe(false)
        expect(normalizeEventFilters(['app']).ok).toBe(false)
        expect(normalizeEventFilters(['app..start']).ok).toBe(false)
        expect(normalizeEventFilters(['app.**']).ok).toBe(false)
        expect(
            normalizeEventFilters(Array.from({ length: 51 }, () => '*')).ok
        ).toBe(false)

        expect(eventTypeMatchesPattern('app.job.started', '*')).toBe(true)
        expect(eventTypeMatchesPattern('app.job.started', 'app.*')).toBe(true)
        expect(eventTypeMatchesPattern('app.job.started', 'app.job.*')).toBe(
            true
        )
        expect(
            eventTypeMatchesPattern('app.job.started', 'app.job.started')
        ).toBe(true)
        expect(
            eventTypeMatchesPattern('app.job.started', 'app.*.started')
        ).toBe(true)
        expect(eventTypeMatchesPattern('app.job.started', 'other.*')).toBe(
            false
        )
        expect(eventTypeMatchesPattern('app', 'app.*')).toBe(false)
        expect(eventMatchesFilters('app.job.started', ['*'])).toBe(true)
        expect(
            eventMatchesFilters('app.job.started', ['app.job.*', 'app.*'])
        ).toBe(true)
        expect(eventMatchesFilters('app.job.started', [])).toBe(false)
        expect(eventMatchesFilters('app.job.started', ['app.child.*'])).toBe(
            false
        )
    })
})

describe('runtime-app webhooks rules: URL + SSRF validation', () => {
    const publicResolve = async () => {
        await Promise.resolve();
        return [{ address: '93.184.216.34', family: 4 }]
    }

    it('accepts public http(s) URLs without credentials', async () => {
        const https = await validateWebhookUrl(
            'https://hooks.example.com/app',
            { resolve: publicResolve }
        )
        expect(https).toMatchObject({
            ok: true,
            url: 'https://hooks.example.com/app',
        })
        const http = await validateWebhookUrl('http://hooks.example.com/app', {
            resolve: publicResolve,
        })
        expect(http.ok).toBe(true)
    })

    it('refuses credentials, bad scheme, long URLs and blocked/resolved-private targets', async () => {
        expect(
            await validateWebhookUrl('https://user:pass@example.com/hook', {
                resolve: publicResolve,
            })
        ).toMatchObject({ ok: false, reason: 'url_credentials' })
        expect(
            await validateWebhookUrl('ftp://example.com/hook', {
                resolve: publicResolve,
            })
        ).toMatchObject({ ok: false, reason: 'unsupported_scheme' })
        expect(
            await validateWebhookUrl(
                `https://example.com/${'a'.repeat(2048)}`,
                {
                    resolve: publicResolve,
                }
            )
        ).toMatchObject({ ok: false, reason: 'url_too_long' })
        expect(
            await validateWebhookUrl('http://localhost:8080/hook', {
                resolve: publicResolve,
            })
        ).toMatchObject({
            ok: false,
            reason: 'ssrf_blocked',
            dependency: 'ssrf-guard',
        })
        expect(
            await validateWebhookUrl('https://internal.example.com/hook', {
                resolve: async () => {
                    await Promise.resolve();
                    return [{ address: '10.0.0.5', family: 4 }]
                },
            })
        ).toMatchObject({
            ok: false,
            reason: 'ssrf_blocked',
            dependency: 'ssrf-guard',
        })
        expect(
            await validateWebhookUrl('https://metadata.example.com/hook', {
                resolve: async () => {
                    await Promise.resolve();
                    return [
                    { address: '169.254.169.254', family: 4 },
                ]
                },
            })
        ).toMatchObject({ ok: false, reason: 'ssrf_blocked' })
        expect(
            await validateWebhookUrl('https://v6.example.com/hook', {
                resolve: async () => {
                    await Promise.resolve();
                    return [{ address: '::1', family: 6 }]
                },
            })
        ).toMatchObject({ ok: false, reason: 'ssrf_blocked' })
        const failed = await validateWebhookUrl(
            'https://hooks.example.com/app',
            {
                resolve: async () => {
                    await Promise.resolve();
                    throw new Error('dns down')
                },
            }
        )
        expect(failed).toMatchObject({
            ok: false,
            reason: 'ssrf_blocked',
            dependency: 'ssrf-guard',
        })
    })
})

describe('runtime-app webhooks rules: redaction', () => {
    it('redacts secrets, url credentials and truncates errors', () => {
        const raw = `POST https://user:pass@example.com/hook?token=abc123 failed with whsec_${'x'.repeat(43)} ${'z'.repeat(700)}`
        const safe = sanitizeWebhookError(new Error(raw))
        expect(safe.length).toBeLessThanOrEqual(500)
        expect(safe).not.toContain('user:pass')
        expect(safe).not.toContain('token=abc123')
        expect(safe).not.toContain('whsec_')
        expect(safe).toContain('[REDACTED]')
        expect(redactWebhookText('Authorization: Bearer abc')).not.toContain(
            'abc'
        )
    })

    it('redacts payload snapshots and whitelists safe headers', () => {
        const snapshot = redactWebhookPayloadSnapshot({
            ok: 'visible',
            password: 'hunter2',
            token: 'whk_secret',
            nested: { secret: 's', message: 'hello' },
        })
        expect(snapshot).toEqual({
            ok: 'visible',
            nested: { message: 'hello' },
        })
        const headers = safeWebhookHeaders({
            'content-type': 'application/json',
            'x-deployer-signature': 't=1,v1=abc',
            authorization: 'Bearer secret',
            cookie: 'a=b',
            'x-deployer-event': 'app.job.started',
            'x-request-id': 'req_1',
        })
        expect(headers).toEqual({
            'content-type': 'application/json',
            'x-deployer-event': 'app.job.started',
            'x-request-id': 'req_1',
        })
    })
})

describe('runtime-app webhooks rules: cursors/limits/input', () => {
    it('round-trips delivery cursors and rejects invalid ones', () => {
        const raw = encodeWebhookDeliveryCursor({
            createdAt: '2026-01-01T00:00:00.000Z',
            id: 'dlv_1',
        })
        expect(raw.startsWith('whc_')).toBe(true)
        expect(decodeWebhookDeliveryCursor(raw)).toEqual({
            at: '2026-01-01T00:00:00.000Z',
            atMs: Date.parse('2026-01-01T00:00:00.000Z'),
            id: 'dlv_1',
        })
        expect(decodeWebhookDeliveryCursor('bogus')).toBeNull()
        expect(parseWebhookDeliveryCursor(undefined)).toEqual({
            ok: true,
            cursor: null,
        })
        expect(parseWebhookDeliveryCursor('whc_bad')).toMatchObject({
            ok: false,
            reason: 'invalid_cursor',
        })
        expect(parseWebhookListLimit('25')).toEqual({ ok: true, limit: 25 })
        expect(parseWebhookListLimit(undefined)).toEqual({
            ok: true,
            limit: 50,
        })
        expect(parseWebhookListLimit(101)).toMatchObject({
            ok: false,
            reason: 'invalid_limit',
        })
    })

    it('normalizes create inputs with defaults and bounded fields', () => {
        const inbound = normalizeInboundWebhookCreateInput({
            name: ' CI hooks ',
        })
        expect(inbound).toEqual({
            ok: true,
            value: {
                name: 'CI hooks',
                enabled: true,
                eventFilters: ['*'],
                maxBodyBytes: 65536,
                rateLimitPerMinute: 60,
                forwardTimeoutMs: 10000,
            },
        })
        expect(
            normalizeInboundWebhookCreateInput({
                name: 'x',
                maxBodyBytes: 100,
            }).ok
        ).toBe(false)
        expect(
            normalizeInboundWebhookCreateInput({
                name: 'x',
                forwardTimeoutMs: 70000,
            }).ok
        ).toBe(false)
        expect(
            normalizeInboundWebhookCreateInput({ name: 'x'.repeat(101) }).ok
        ).toBe(false)

        const outbound = normalizeOutboundWebhookCreateInput({
            name: 'sink',
            url: 'https://hooks.example.com/x',
        })
        expect(outbound).toEqual({
            ok: true,
            value: {
                name: 'sink',
                url: 'https://hooks.example.com/x',
                eventFilters: ['*'],
                enabled: true,
                timeoutMs: 10000,
                maxAttempts: 5,
                backoffBaseMs: 1000,
                backoffMaxMs: 60000,
                secret: null,
            },
        })
        expect(
            normalizeOutboundWebhookCreateInput({
                name: 'sink',
                url: 'https://hooks.example.com/x',
                backoffBaseMs: 5000,
                backoffMaxMs: 1000,
            }).ok
        ).toBe(false)
        expect(
            normalizeOutboundWebhookCreateInput({
                name: 'sink',
                url: 'https://hooks.example.com/x',
                secret: 's'.repeat(40),
            })
        ).toMatchObject({ ok: true, value: { secret: 's'.repeat(40) } })
        expect(normalizeRotateSecretInput(undefined)).toEqual({
            ok: true,
            rotateToken: false,
        })
        expect(normalizeRotateSecretInput({ rotateToken: true })).toEqual({
            ok: true,
            rotateToken: true,
        })
    })

    it('resolves env config defaults, public base URL and backoff', () => {
        expect(resolveRuntimeAppWebhookConfig({})).toMatchObject({
            maxEndpoints: 10,
            maxSubscriptions: 10,
            createRateLimitPerMinute: 10,
            publicBaseUrl: null,
            signatureToleranceSeconds: 300,
        })
        expect(
            resolveRuntimeAppWebhookConfig({
                RUNTIME_APP_WEBHOOK_MAX_ENDPOINTS: '3',
                RUNTIME_APP_WEBHOOK_PUBLIC_BASE_URL:
                    'https://hooks.example.com/',
            })
        ).toMatchObject({
            maxEndpoints: 3,
            publicBaseUrl: 'https://hooks.example.com',
        })
        expect(
            computeWebhookBackoffMs({
                attempts: 1,
                backoffBaseMs: 1000,
                backoffMaxMs: 60000,
            })
        ).toBe(1000)
        expect(
            computeWebhookBackoffMs({
                attempts: 3,
                backoffBaseMs: 1000,
                backoffMaxMs: 60000,
            })
        ).toBe(4000)
        expect(
            computeWebhookBackoffMs({
                attempts: 20,
                backoffBaseMs: 1000,
                backoffMaxMs: 60000,
            })
        ).toBe(60000)
    })
})
