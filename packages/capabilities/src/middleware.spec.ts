import { describe, expect, it } from 'vitest'

import { compileIngress } from './ingress'
import {
    MIDDLEWARE_KINDS,
    listMiddlewareKinds,
    mergeMiddlewareConfig,
    renderMiddleware,
    validateMiddleware,
} from './middleware'

describe('middleware kinds', () => {
    it('renders headers and refuses to set an edge-owned request header', () => {
        expect(
            renderMiddleware('headers', {
                customResponseHeaders: { 'X-Frame-Options': 'DENY' },
            })
        ).toEqual({
            headers: { customResponseHeaders: { 'X-Frame-Options': 'DENY' } },
        })

        expect(
            validateMiddleware('headers', {
                customRequestHeaders: { 'X-Forwarded-For': '1.2.3.4' },
            })
        ).toEqual([
            expect.objectContaining({
                path: 'customRequestHeaders.X-Forwarded-For',
            }),
        ])
    })

    it('requires a positive rate and renders burst and period', () => {
        expect(validateMiddleware('rateLimit', { average: 0 })).not.toEqual([])
        expect(
            renderMiddleware('rateLimit', {
                average: 20,
                burst: 40,
                period: '1s',
            })
        ).toEqual({ rateLimit: { average: 20, burst: 40, period: '1s' } })
    })

    it('refuses a retry with no attempts', () => {
        expect(validateMiddleware('retry', { attempts: 0 })).not.toEqual([])
    })

    it('requires at least one prefix to strip', () => {
        expect(validateMiddleware('stripPrefix', { prefixes: [] })).not.toEqual(
            []
        )
    })

    it('refuses a downgrade to http', () => {
        expect(
            validateMiddleware('redirectScheme', { scheme: 'http' })
        ).not.toEqual([])
    })

    it('validates CIDRs in an allow list', () => {
        expect(
            validateMiddleware('ipAllowList', { sourceRange: ['10.0.0.0/8'] })
        ).toEqual([])
        expect(
            validateMiddleware('ipAllowList', { sourceRange: ['not-an-ip'] })
        ).not.toEqual([])
    })

    it('requires user:hash for basic auth', () => {
        expect(
            validateMiddleware('basicAuth', { users: ['admin'] })
        ).not.toEqual([])
        expect(
            renderMiddleware('basicAuth', { users: ['admin:$2y$hash'] })
        ).toEqual({ basicAuth: { users: ['admin:$2y$hash'] } })
    })

    it('renders digest auth, CORS under headers, and gRPC-Web', () => {
        expect(
            renderMiddleware('digestAuth', { users: ['admin:$abc'] })
        ).toEqual({ digestAuth: { users: ['admin:$abc'] } })

        expect(
            renderMiddleware('cors', {
                allowedOrigins: ['https://app.example.dev'],
                allowCredentials: true,
            })
        ).toEqual({
            headers: {
                accessControlAllowOriginList: ['https://app.example.dev'],
                accessControlAllowCredentials: true,
            },
        })

        expect(renderMiddleware('grpcWeb', { allowOrigins: ['*'] })).toEqual({
            grpcWeb: { allowOrigins: ['*'] },
        })
    })

    it('refuses the wildcard origin with credentials', () => {
        expect(
            validateMiddleware('cors', {
                allowedOrigins: ['*'],
                allowCredentials: true,
            })
        ).toEqual([expect.objectContaining({ path: 'allowedOrigins' })])
    })

    it('routes by regex: redirect, path rewrite and prefix', () => {
        expect(
            renderMiddleware('redirectRegex', {
                regex: '^https?://www\\.example\\.dev/(.*)',
                replacement: 'https://example.dev/$1',
                permanent: true,
            })
        ).toEqual({
            redirectRegex: {
                regex: '^https?://www\\.example\\.dev/(.*)',
                replacement: 'https://example.dev/$1',
                permanent: true,
            },
        })
        expect(
            renderMiddleware('replacePathRegex', {
                regex: '^/old/(.*)',
                replacement: '/new/$1',
            })
        ).toEqual({
            replacePathRegex: { regex: '^/old/(.*)', replacement: '/new/$1' },
        })
        expect(renderMiddleware('addPrefix', { prefix: '/api' })).toEqual({
            addPrefix: { prefix: '/api' },
        })
    })

    it('refuses a regex that does not compile, an empty one, and an http replacement', () => {
        expect(
            validateMiddleware('redirectRegex', {
                regex: '^/(unclosed',
                replacement: 'https://example.dev/$1',
            })
        ).not.toEqual([])
        expect(
            validateMiddleware('replacePathRegex', {
                regex: '',
                replacement: '/new',
            })
        ).not.toEqual([])
        expect(
            validateMiddleware('redirectRegex', {
                regex: '^/old/(.*)',
                replacement: 'http://example.dev/$1',
            })
        ).toEqual([expect.objectContaining({ path: 'replacement' })])
    })

    it('refuses a prefix that would produce a double slash or escape the root', () => {
        for (const prefix of ['api', '/api/', '/a//b', '/../etc']) {
            expect(validateMiddleware('addPrefix', { prefix })).not.toEqual([])
        }
        expect(validateMiddleware('addPrefix', { prefix: '/' })).toEqual([])
    })

    it('bounds the buffering memory by the body limit and renders only set fields', () => {
        expect(
            renderMiddleware('buffering', {
                maxRequestBodyBytes: 10_000_000,
                memRequestBodyBytes: 1_000_000,
                retryExpression: 'NetworkError()',
            })
        ).toEqual({
            buffering: {
                maxRequestBodyBytes: 10_000_000,
                memRequestBodyBytes: 1_000_000,
                retryExpression: 'NetworkError()',
            },
        })
        expect(
            validateMiddleware('buffering', {
                maxRequestBodyBytes: 1_000,
                memRequestBodyBytes: 4_000,
            })
        ).toEqual([expect.objectContaining({ path: 'memRequestBodyBytes' })])
        // 0 means unlimited, so a memory cap beside it is never contradictory.
        expect(
            validateMiddleware('buffering', {
                maxRequestBodyBytes: 0,
                memRequestBodyBytes: 4_000,
            })
        ).toEqual([])
    })

    it('refuses an http or private forward-auth target and always trusts the header', () => {
        expect(
            validateMiddleware('forwardAuth', {
                address: 'http://auth.internal/verify',
                trustForwardHeader: true,
            })
        ).not.toEqual([])
        expect(
            validateMiddleware('forwardAuth', {
                address: 'https://127.0.0.1/verify',
                trustForwardHeader: true,
            })
        ).not.toEqual([])

        expect(
            renderMiddleware('forwardAuth', {
                address: 'https://auth.example.dev/verify',
                trustForwardHeader: true,
            })
        ).toEqual({
            forwardAuth: {
                address: 'https://auth.example.dev/verify',
                trustForwardHeader: true,
            },
        })
    })

    it('exposes a form schema for every kind, including the ones Affluences uses', () => {
        const kinds = listMiddlewareKinds()
        expect(kinds).toHaveLength(Object.keys(MIDDLEWARE_KINDS).length)
        for (const kind of kinds) {
            expect(kind.configSchema).toMatchObject({ type: 'object' })
        }
        expect(
            kinds.find((kind) => kind.id === 'redirectRegex')?.configSchema
        ).toMatchObject({
            type: 'object',
            properties: {
                regex: { type: 'string' },
                replacement: { type: 'string' },
            },
            required: expect.arrayContaining(['regex', 'replacement']),
        })
    })

    it('deep-merges a delta so overriding one header keeps the others', () => {
        expect(
            mergeMiddlewareConfig(
                {
                    customResponseHeaders: { a: '1', b: '2' },
                    customRequestHeaders: { x: '1' },
                },
                {
                    customResponseHeaders: { b: '3' },
                    customRequestHeaders: null,
                }
            )
        ).toEqual({ customResponseHeaders: { a: '1', b: '3' } })
        expect(
            mergeMiddlewareConfig({ prefixes: ['/a'] }, { prefixes: ['/b'] })
        ).toEqual({ prefixes: ['/b'] })
    })

    it('keeps undisclosed headers when a chain entry overrides one', () => {
        const compiled = compileIngress({
            lane: 'production',
            routes: [
                {
                    name: 'web',
                    serviceName: 'web',
                    port: 80,
                    hosts: ['example.dev'],
                    tls: 'edge',
                    chains: ['c1'],
                    enabled: true,
                },
            ],
            chains: [
                {
                    id: 'c1',
                    name: 'c1',
                    enabled: true,
                    entries: [
                        {
                            definitionId: 'd1',
                            position: 1,
                            overrides: {
                                customResponseHeaders: { 'X-B': '2' },
                            },
                            enabled: true,
                        },
                    ],
                },
            ],
            definitions: [
                {
                    id: 'd1',
                    name: 'headers',
                    kind: 'headers',
                    config: { customResponseHeaders: { 'X-A': '1' } },
                    enabled: true,
                },
            ],
        })

        expect(compiled.errors).toEqual([])
        expect(compiled.document.http.middlewares).toEqual({
            'headers-production': {
                headers: {
                    customResponseHeaders: { 'X-A': '1', 'X-B': '2' },
                },
            },
        })
    })
})
