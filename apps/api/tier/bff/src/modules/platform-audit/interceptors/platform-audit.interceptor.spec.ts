import { describe, expect, it } from 'vitest'

import { extractAuditCorrelationHeaders } from './platform-audit.interceptor'

const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'

describe('platform audit request correlation extraction', () => {
    it('reads string and repeated headers, trimming values', () => {
        expect(
            extractAuditCorrelationHeaders({
                'x-request-id': ' req-1 ',
                'x-correlation-id': [' corr-1 ', 'corr-2'],
                traceparent: TRACEPARENT,
            })
        ).toEqual({
            correlationId: 'corr-1',
            requestId: 'req-1',
            traceparent: TRACEPARENT,
        })
    })

    it('falls back to x-request-id for correlationId and matches header case-insensitively', () => {
        expect(
            extractAuditCorrelationHeaders({
                'X-Request-Id': 'req-only',
                'X-Correlation-Id': '   ',
                Traceparent: 'bad-value',
            })
        ).toEqual({
            correlationId: 'req-only',
            requestId: 'req-only',
            traceparent: null,
        })
    })

    it('returns nulls when headers are absent or blank', () => {
        expect(extractAuditCorrelationHeaders({})).toEqual({
            correlationId: null,
            requestId: null,
            traceparent: null,
        })
        expect(
            extractAuditCorrelationHeaders({
                'x-correlation-id': [],
                'x-request-id': '',
                traceparent: '   ',
            })
        ).toEqual({
            correlationId: null,
            requestId: null,
            traceparent: null,
        })
    })

    it('caps long correlation identifiers and rejects malformed traceparents', () => {
        const long = 'c'.repeat(250)
        const extracted = extractAuditCorrelationHeaders({
            'x-correlation-id': long,
            traceparent: '00-ABCDEF-1234-01',
        })
        expect(extracted.correlationId).toHaveLength(200)
        expect(extracted.traceparent).toBeNull()
    })
})
