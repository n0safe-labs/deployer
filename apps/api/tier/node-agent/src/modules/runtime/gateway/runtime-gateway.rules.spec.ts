import { createHash } from 'node:crypto'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { RuntimeScope } from '@deployer/runtime-app-contracts'

import {
    createSilenceTimer,
    createSseEventFrame,
    hashGatewaySessionToken,
    isLoopbackHost,
    isWorkloadTokenFormat,
    mintGatewaySessionToken,
    parseBearerToken,
    resolveGatewayListenerSecurity,
    resolveRuntimeGatewayConfig,
    sanitizeProxyHeaders,
    shouldStream,
    trustedForwardedHeaders,
    validateExchangeRequest,
} from './runtime-gateway.rules'

const baseConfig = () => resolveRuntimeGatewayConfig({})

afterEach(() => {
    vi.useRealTimers()
})

describe('runtime gateway config', () => {
    it('defaults disabled, loopback 8443, TLS required and bounded TTL', () => {
        const config = baseConfig()
        expect(config).toMatchObject({
            enabled: false,
            listenHost: '127.0.0.1',
            listenPort: 8443,
            tlsCertFile: null,
            tlsKeyFile: null,
            allowInsecureLoopbackDev: false,
            audience: 'runtime-gateway',
            sessionTtlSeconds: 900,
            exchangeRateLimitPerMinute: 30,
            bodyLimitBytes: 16 * 1024 * 1024,
            requestTimeoutMs: 30_000,
            sseSilenceTimeoutMs: 45_000,
            trustProxyHeaders: false,
            unixSocketPath: '/run/deployer-runtime/runtime.sock',
        })
    })

    it('honours explicit flags only for true/1 and validates the port', () => {
        const enabled = resolveRuntimeGatewayConfig({
            RUNTIME_GATEWAY_ENABLED: '1',
            RUNTIME_GATEWAY_ALLOW_INSECURE_LOOPBACK_DEV: 'true',
            RUNTIME_GATEWAY_TRUST_PROXY_HEADERS: 'true',
            RUNTIME_GATEWAY_TLS_CERT_FILE: ' /tmp/cert.pem ',
            RUNTIME_GATEWAY_TLS_KEY_FILE: '/tmp/key.pem',
            RUNTIME_GATEWAY_LISTEN_HOST: '0.0.0.0',
            RUNTIME_GATEWAY_LISTEN_PORT: '9443',
            RUNTIME_GATEWAY_AUDIENCE: 'custom-audience',
            RUNTIME_GATEWAY_SESSION_TTL_SECONDS: '10',
            RUNTIME_GATEWAY_EXCHANGE_RATE_LIMIT_PER_MINUTE: '7',
            RUNTIME_GATEWAY_BODY_LIMIT_BYTES: '1024',
            RUNTIME_GATEWAY_REQUEST_TIMEOUT_MS: '5000',
            RUNTIME_GATEWAY_SSE_SILENCE_TIMEOUT_MS: '6000',
            NODE_AGENT_RUNTIME_SOCKET: '/tmp/runtime.sock',
        })
        expect(enabled).toMatchObject({
            enabled: true,
            allowInsecureLoopbackDev: true,
            trustProxyHeaders: true,
            tlsCertFile: '/tmp/cert.pem',
            tlsKeyFile: '/tmp/key.pem',
            listenHost: '0.0.0.0',
            listenPort: 9443,
            audience: 'custom-audience',
            sessionTtlSeconds: 60,
            exchangeRateLimitPerMinute: 7,
            bodyLimitBytes: 1024,
            requestTimeoutMs: 5000,
            sseSilenceTimeoutMs: 6000,
            unixSocketPath: '/tmp/runtime.sock',
        })
        expect(
            resolveRuntimeGatewayConfig({
                RUNTIME_GATEWAY_ENABLED: 'yes',
                RUNTIME_GATEWAY_TRUST_PROXY_HEADERS: 'TRUE',
                RUNTIME_GATEWAY_SESSION_TTL_SECONDS: '999999',
            })
        ).toMatchObject({
            enabled: false,
            trustProxyHeaders: false,
            sessionTtlSeconds: 3600,
        })
        expect(() =>
            resolveRuntimeGatewayConfig({
                RUNTIME_GATEWAY_LISTEN_PORT: '70000',
            })
        ).toThrow(/RUNTIME_GATEWAY_LISTEN_PORT/)
        expect(() =>
            resolveRuntimeGatewayConfig({ RUNTIME_GATEWAY_LISTEN_PORT: '0' })
        ).toThrow(/RUNTIME_GATEWAY_LISTEN_PORT/)
    })
})

describe('gateway listener security', () => {
    it('uses TLS when cert and key are configured', () => {
        const decision = resolveGatewayListenerSecurity({
            ...baseConfig(),
            tlsCertFile: '/etc/cert.pem',
            tlsKeyFile: '/etc/key.pem',
        })
        expect(decision).toMatchObject({
            ok: true,
            mode: 'tls',
            certFile: '/etc/cert.pem',
            keyFile: '/etc/key.pem',
        })
    })

    it('refuses plaintext without the explicit dev flag or off loopback', () => {
        const missing = resolveGatewayListenerSecurity(baseConfig())
        expect(missing).toMatchObject({
            ok: false,
            code: 'gateway_tls_unavailable',
            dependency: 'gateway-tls',
        })
        if (missing.ok) throw new Error('expected refusal')
        expect(missing.missing).toEqual([
            'RUNTIME_GATEWAY_TLS_CERT_FILE',
            'RUNTIME_GATEWAY_TLS_KEY_FILE',
        ])
        expect(missing.manualPath).toContain('RUNTIME_GATEWAY_TLS_CERT_FILE')
        expect(missing.manualPath).toContain('RUNTIME_GATEWAY_TLS_KEY_FILE')
        expect(missing.manualPath).toContain('reverse proxy')

        const nonLoopback = resolveGatewayListenerSecurity({
            ...baseConfig(),
            listenHost: '0.0.0.0',
            allowInsecureLoopbackDev: true,
        })
        expect(nonLoopback).toMatchObject({
            ok: false,
            code: 'gateway_tls_unavailable',
        })
        if (nonLoopback.ok) throw new Error('expected refusal')
        expect(nonLoopback.message).toContain('loopback')
    })

    it('allows explicit loopback insecure dev only on loopback hosts', () => {
        for (const host of ['127.0.0.1', '::1', 'localhost']) {
            expect(isLoopbackHost(host)).toBe(true)
            const decision = resolveGatewayListenerSecurity({
                ...baseConfig(),
                listenHost: host,
                allowInsecureLoopbackDev: true,
            })
            expect(decision).toMatchObject({
                ok: true,
                mode: 'insecure_loopback_dev',
            })
        }
        expect(isLoopbackHost('0.0.0.0')).toBe(false)
    })
})

describe('gateway token helpers', () => {
    it('detects workload tokens and mints hashed opaque session tokens', () => {
        expect(isWorkloadTokenFormat('a.b.c')).toBe(true)
        expect(isWorkloadTokenFormat('a.b')).toBe(false)
        expect(isWorkloadTokenFormat('a..c')).toBe(false)
        expect(isWorkloadTokenFormat('opaque-app-token')).toBe(false)

        const token = mintGatewaySessionToken()
        expect(token).toMatch(/^dgs_[A-Za-z0-9_-]{43}$/)
        expect(hashGatewaySessionToken(token)).toBe(
            createHash('sha256').update(token, 'utf8').digest('hex')
        )
        expect(mintGatewaySessionToken()).not.toBe(token)
    })

    it('parses bearer headers strictly', () => {
        expect(parseBearerToken('Bearer abc.def.ghi')).toBe('abc.def.ghi')
        expect(parseBearerToken('bearer   token')).toBe('token')
        expect(parseBearerToken('Bearer token extra')).toBeUndefined()
        expect(parseBearerToken(['Bearer one', 'Bearer two'])).toBe('one')
        expect(parseBearerToken(undefined)).toBeUndefined()
        expect(parseBearerToken('Basic abc')).toBeUndefined()
    })
})

describe('validateExchangeRequest', () => {
    const config = {
        audience: 'runtime-gateway',
        sessionTtlSeconds: 900,
    }
    const now = 1_000_000

    it('defaults workload scopes to all principal scopes and validates subsets', () => {
        const principal = {
            kind: 'workload' as const,
            scopes: ['identity', 'logs.read', 'config.read'],
        }
        const all = validateExchangeRequest({}, principal, config, now)
        expect(all).toEqual({
            ok: true,
            audience: 'runtime-gateway',
            scopes: ['identity', 'logs.read', 'config.read'],
            ttlSeconds: 900,
            expiresAt: now + 900_000,
            nonce: null,
        })
        const subset = validateExchangeRequest(
            {
                audience: 'runtime-gateway',
                scopes: ['logs.read', 'identity', 'logs.read'],
                ttlSeconds: 120,
                nonce: 'n-1',
            },
            principal,
            config,
            now
        )
        expect(subset).toEqual({
            ok: true,
            audience: 'runtime-gateway',
            scopes: ['logs.read', 'identity'],
            ttlSeconds: 120,
            expiresAt: now + 120_000,
            nonce: 'n-1',
        })
        const denied = validateExchangeRequest(
            { scopes: ['secrets.read'] },
            principal,
            config,
            now
        )
        expect(denied).toMatchObject({
            ok: false,
            status: 403,
            code: 'PERMISSION_DENIED',
            reason: 'gateway_scope_denied',
        })
    })

    it('validates audience, ttl bounds and nonce shape', () => {
        const principal = { kind: 'workload' as const, scopes: ['identity'] }
        expect(
            validateExchangeRequest(
                { audience: 'other' },
                principal,
                config,
                now
            )
        ).toMatchObject({
            ok: false,
            status: 412,
            code: 'FAILED_PRECONDITION',
            reason: 'gateway_audience_mismatch',
        })
        for (const ttlSeconds of [59, 3601, 1.5]) {
            expect(
                validateExchangeRequest({ ttlSeconds }, principal, config, now)
            ).toMatchObject({
                ok: false,
                status: 400,
                code: 'INVALID_ARGUMENT',
                reason: 'invalid_argument',
            })
        }
        expect(
            validateExchangeRequest({ nonce: ' bad ' }, principal, config, now)
        ).toMatchObject({
            ok: false,
            status: 400,
            reason: 'invalid_argument',
        })
    })

    it('app-instance default is catalogue intersection and may be empty', () => {
        const app = {
            kind: 'app_instance' as const,
            scopes: ['app-instance:heartbeat', 'logs.read', 'identity'],
        }
        expect(validateExchangeRequest({}, app, config, now)).toMatchObject({
            ok: true,
            scopes: ['logs.read', 'identity'],
        })
        expect(
            validateExchangeRequest(
                {},
                {
                    kind: 'app_instance',
                    scopes: ['app-instance:heartbeat'],
                },
                config,
                now
            )
        ).toMatchObject({
            ok: true,
            scopes: [],
        })
        expect(
            validateExchangeRequest(
                { scopes: ['logs.read'] },
                { kind: 'app_instance', scopes: ['app-instance:heartbeat'] },
                config,
                now
            )
        ).toMatchObject({
            ok: false,
            status: 403,
            reason: 'gateway_scope_denied',
        })
        expect(
            validateExchangeRequest(
                {
                    scopes: [
                        'app-instance:heartbeat',
                    ] as unknown as RuntimeScope[],
                },
                app,
                config,
                now
            )
        ).toMatchObject({
            ok: false,
            status: 403,
            reason: 'gateway_scope_denied',
        })
        expect(
            validateExchangeRequest({ scopes: [] }, app, config, now)
        ).toMatchObject({ ok: true, scopes: [] })
    })
})

describe('proxy and SSE helpers', () => {
    it('detects event-stream content types from strings or headers', () => {
        expect(shouldStream('text/event-stream')).toBe(true)
        expect(shouldStream('text/event-stream; charset=utf-8')).toBe(true)
        expect(shouldStream({ 'content-type': 'text/event-stream' })).toBe(true)
        expect(shouldStream('application/json')).toBe(false)
        expect(shouldStream(undefined)).toBe(false)
    })

    it('sanitizes hop-by-hop headers and only trusts forwarded headers when enabled', () => {
        const headers = {
            authorization: 'Bearer original',
            connection: 'keep-alive, x-remove-me',
            'x-remove-me': 'secret',
            'transfer-encoding': 'chunked',
            'x-forwarded-for': '203.0.113.9',
            'x-forwarded-proto': 'https',
            'x-forwarded-host': 'gateway.example.com',
            'x-custom': 'kept',
        }
        const untrusted = sanitizeProxyHeaders(headers, {
            trustProxyHeaders: false,
            peerAddress: '127.0.0.1',
            sessionToken: 'dgs_session',
        })
        expect(untrusted).toEqual({
            'x-custom': 'kept',
            authorization: 'Bearer dgs_session',
        })
        expect(trustedForwardedHeaders(headers, '127.0.0.1', false)).toEqual({})
        expect(trustedForwardedHeaders(headers, '127.0.0.1', true)).toEqual({
            'x-forwarded-for': '203.0.113.9',
            'x-forwarded-proto': 'https',
            'x-forwarded-host': 'gateway.example.com',
        })
        expect(trustedForwardedHeaders({}, '127.0.0.1', true)).toEqual({
            'x-forwarded-for': '127.0.0.1',
        })
        expect(
            trustedForwardedHeaders(
                {
                    'x-forwarded-proto': 'ftp',
                    'x-forwarded-host': 'bad\r\nhost',
                },
                undefined,
                true
            )
        ).toEqual({})
        const trusted = sanitizeProxyHeaders(headers, {
            trustProxyHeaders: true,
            peerAddress: '127.0.0.1',
            sessionToken: 'dgs_session',
        })
        expect(trusted).toMatchObject({
            authorization: 'Bearer dgs_session',
            'x-forwarded-for': '203.0.113.9',
            'x-forwarded-proto': 'https',
            'x-forwarded-host': 'gateway.example.com',
            'x-custom': 'kept',
        })
        expect(trusted).not.toHaveProperty('connection')
        expect(trusted).not.toHaveProperty('x-remove-me')
        expect(trusted).not.toHaveProperty('transfer-encoding')
    })

    it('formats SSE frames and fires the silence timer once until reset', () => {
        vi.useFakeTimers()
        expect(createSseEventFrame('log', 'line1\nline2')).toBe(
            'event: log\ndata: line1\ndata: line2\n\n'
        )
        let fired = 0
        const timer = createSilenceTimer({
            timeoutMs: 1_000,
            onTimeout: () => {
                fired += 1
            },
        })
        vi.advanceTimersByTime(900)
        timer.reset()
        vi.advanceTimersByTime(900)
        expect(fired).toBe(0)
        vi.advanceTimersByTime(200)
        expect(fired).toBe(1)
        expect(timer.triggered()).toBe(true)
        vi.advanceTimersByTime(5_000)
        expect(fired).toBe(1)
        timer.clear()

        const cleared = createSilenceTimer({
            timeoutMs: 100,
            onTimeout: () => {
                fired += 1
            },
        })
        cleared.clear()
        vi.advanceTimersByTime(1_000)
        expect(fired).toBe(1)
    })
})
