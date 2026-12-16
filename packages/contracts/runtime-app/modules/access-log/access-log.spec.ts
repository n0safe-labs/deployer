import { describe, expect, it } from 'vitest'

import {
    ACCESS_LOG_FEATURE_SCOPES,
    ACCESS_LOG_MAX_PAGE_SIZE,
    ACCESS_LOG_MAX_WINDOW_MS,
    ACCESS_LOG_PROCEDURE_REGISTRY_ADDITIONS,
    ACCESS_LOG_WINDOW_MS,
    accessLogQuerySchema,
    accessLogResponseSchema,
    runtimeAccessLogContract,
    runtimeDomainAppAccessLogContract,
} from './index'

describe('access-log contract', () => {
    it('bounds query windows, page size and defaults', () => {
        expect(accessLogQuerySchema.parse({})).toEqual({
            window: '1h',
            limit: 100,
        })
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
    })
})
