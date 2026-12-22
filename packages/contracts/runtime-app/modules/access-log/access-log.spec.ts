import { describe, expect, it } from 'vitest'

import {
    ACCESS_LOG_FEATURE_SCOPES,
    ACCESS_LOG_MAX_PAGE_SIZE,
    ACCESS_LOG_MAX_WINDOW_MS,
    ACCESS_LOG_PROCEDURE_REGISTRY_ADDITIONS,
    ACCESS_LOG_SOURCES,
    ACCESS_LOG_WINDOW_MS,
    accessLogQuerySchema,
    accessLogResponseSchema,
    accessLogSourceInfoSchema,
    accessLogSourcesResponseSchema,
    runtimeAccessLogContract,
    runtimeAccessLogSourcesContract,
    runtimeDomainAppAccessLogContract,
} from './index'
import { runtimeDomainAppAccessLogSourcesContract } from './domain'

describe('access-log contract', () => {
    it('bounds query windows, page size and defaults', () => {
        expect(accessLogQuerySchema.parse({})).toEqual({
            window: '1h',
            limit: 100,
            source: 'all',
        })
        expect(accessLogQuerySchema.parse({ source: 'docker' }).source).toBe(
            'docker'
        )
        expect(
            accessLogQuerySchema.safeParse({ source: 'haproxy' }).success
        ).toBe(false)
        expect(accessLogQuerySchema.parse({ window: '7d' }).window).toBe('7d')
        expect(accessLogQuerySchema.safeParse({ window: '30d' }).success).toBe(
            false
        )
        expect(
            accessLogQuerySchema.safeParse({
                limit: ACCESS_LOG_MAX_PAGE_SIZE + 1,
            }).success
        ).toBe(false)
        expect(ACCESS_LOG_MAX_WINDOW_MS).toBe(ACCESS_LOG_WINDOW_MS['7d'])
    })

    it('accepts a hostname string for service-side 403 validation', () => {
        expect(
            accessLogQuerySchema.parse({ hostname: '*.example.com' }).hostname
        ).toBe('*.example.com')
        expect(
            accessLogQuerySchema.safeParse({ hostname: 'a'.repeat(254) })
                .success
        ).toBe(false)
    })

    it('never describes client address or user agent fields', () => {
        const shape = accessLogResponseSchema.shape
        expect('clientAddress' in shape).toBe(false)
        expect('userAgent' in shape).toBe(false)
        expect('events' in shape).toBe(true)
    })

    it('declares route paths, metadata and registry additions', () => {
        const routeOf = (contract: {
            readonly '~orpc': {
                readonly meta: {
                    readonly '~openapi'?: {
                        readonly path?: string
                        readonly method?: string
                    }
                }
            }
        }) => contract['~orpc'].meta['~openapi']
        expect(routeOf(runtimeAccessLogContract)).toMatchObject({
            method: 'GET',
            path: '/v1/access-log',
        })
        expect(routeOf(runtimeDomainAppAccessLogContract)).toMatchObject({
            method: 'GET',
            path: '/app/v1/runtime/access-log',
        })
        expect(routeOf(runtimeAccessLogSourcesContract)).toMatchObject({
            method: 'GET',
            path: '/v1/access-log/sources',
        })
        expect(routeOf(runtimeDomainAppAccessLogSourcesContract)).toMatchObject(
            {
                method: 'GET',
                path: '/app/v1/runtime/access-log/sources',
            }
        )
        expect(ACCESS_LOG_FEATURE_SCOPES.access_log).toEqual([
            'access_log.read',
        ])
        expect(ACCESS_LOG_PROCEDURE_REGISTRY_ADDITIONS[0]).toMatchObject({
            id: 'accessLog.query',
            method: 'GET',
            path: '/v1/access-log',
            feature: 'access_log',
            scope: 'access_log.read',
            servedBy: 'agent',
        })
        expect(ACCESS_LOG_PROCEDURE_REGISTRY_ADDITIONS[1]).toMatchObject({
            id: 'accessLog.sources',
            method: 'GET',
            path: '/v1/access-log/sources',
            feature: 'access_log',
            scope: 'access_log.read',
            servedBy: 'runtime',
        })
        expect(ACCESS_LOG_SOURCES).toEqual([
            'traefik',
            'docker',
            'kubernetes',
            'nomad',
        ])
    })

    it('declares honest source availability info on query and sources responses', () => {
        expect(
            accessLogSourceInfoSchema.parse({
                source: 'kubernetes',
                available: false,
                status: 'refused',
                dependency: 'kubernetes-namespace',
                manualPath: 'Set RUNTIME_ACCESS_LOG_KUBERNETES_NAMESPACE',
                reason: 'kubernetes_namespace_unconfigured',
            })
        ).toMatchObject({
            source: 'kubernetes',
            available: false,
            status: 'refused',
        })
        expect(
            accessLogSourcesResponseSchema.safeParse({
                sources: [],
                generatedAt: '2026-12-16T00:00:00.000Z',
            }).success
        ).toBe(true)
        expect(
            accessLogResponseSchema.safeParse({
                serviceId: 'svc',
                window: '1h',
                from: '2026-12-15T23:00:00.000Z',
                to: '2026-12-16T00:00:00.000Z',
                generatedAt: '2026-12-16T00:00:00.000Z',
                totalRequests: 0,
                sampleCount: 0,
                truncated: false,
                nextCursor: null,
                statusClasses: {
                    '1xx': 0,
                    '2xx': 0,
                    '3xx': 0,
                    '4xx': 0,
                    '5xx': 0,
                },
                hostnames: [],
                paths: [],
                latency: {
                    count: 0,
                    avgMs: null,
                    p50Ms: null,
                    p95Ms: null,
                    maxMs: null,
                    buckets: [],
                },
                events: [],
                sources: [],
            }).success
        ).toBe(true)
    })
})
