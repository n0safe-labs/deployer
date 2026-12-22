import { describe, expect, it } from 'vitest'

import {
    tracesContract,
    tracesDetailSchema,
    tracesGetContract,
    tracesSearchContract,
    tracesSearchQuerySchema,
    tracesStatusContract,
} from './traces'

const TRACE_ID = 'a'.repeat(32)
const SPAN_ID = 'b'.repeat(16)

describe('BFF traces contract', () => {
    it('mounts search, status and get under /traces with stable paths', () => {
        expect(Object.keys(tracesContract)).toEqual(
            expect.arrayContaining(['search', 'status', 'get'])
        )
        const openapi = (contract: unknown) =>
            (
                contract as {
                    '~orpc': {
                        meta: { '~openapi': { method: string; path: string } }
                    }
                }
            )['~orpc'].meta['~openapi']
        expect(openapi(tracesSearchContract)).toMatchObject({
            method: 'GET',
            path: '/traces/search',
        })
        expect(openapi(tracesStatusContract)).toMatchObject({
            method: 'GET',
            path: '/traces/status',
        })
        expect(openapi(tracesGetContract)).toMatchObject({
            method: 'GET',
            path: '/traces/{traceId}',
        })
    })

    it('defaults search filters and validates attribute/time constraints', () => {
        const parsed = tracesSearchQuerySchema.parse({})
        expect(parsed).toEqual({
            service: null,
            serviceId: null,
            projectId: null,
            status: null,
            attributeKey: null,
            attributeValue: null,
            traceId: null,
            from: null,
            to: null,
            window: null,
            limit: 50,
        })
        expect(
            tracesSearchQuerySchema.safeParse({
                attributeValue: 'x',
            }).success
        ).toBe(false)
        expect(
            tracesSearchQuerySchema.safeParse({
                from: '2026-12-16T12:00:00.000Z',
                to: '2026-12-16T11:00:00.000Z',
            }).success
        ).toBe(false)
        expect(
            tracesSearchQuerySchema.safeParse({
                traceId: 'not-hex',
            }).success
        ).toBe(false)
    })

    it('accepts trace explorer-compatible detail spans', () => {
        const detail = tracesDetailSchema.parse({
            status: {
                store: 'persisted_otlp',
                available: true,
                error: null,
                checkedAt: '2026-12-16T12:00:00.000Z',
            },
            traceId: TRACE_ID,
            found: true,
            startedAt: '2026-12-16T11:59:59.000Z',
            durationMs: 12,
            services: ['api'],
            spans: [
                {
                    traceId: TRACE_ID,
                    spanId: SPAN_ID,
                    parentSpanId: null,
                    name: 'GET /',
                    serviceName: 'api',
                    kind: 'server',
                    startedAt: '2026-12-16T11:59:59.000Z',
                    durationMs: 12,
                    status: 'ok',
                    attributes: { 'http.method': 'GET' },
                },
            ],
        })
        expect(detail.spans[0]).toMatchObject({
            spanId: SPAN_ID,
            status: 'ok',
            kind: 'server',
        })
    })
})
