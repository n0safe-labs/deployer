import { describe, expect, it } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    MAX_OTLP_SPANS,
    otlpAnyValueText,
    otlpAttributesToRecord,
    otlpSpanKindOf,
    otlpSpanStatusOf,
    parseOtlpTracePayload,
    resolveTraceRetentionDays,
} from './trace-store.rules'

const CLAIMS: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_api',
    serviceId: 'svc_api',
    deploymentId: 'dep_api',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: 'org_1',
    environment: 'production',
    environmentId: '00000000-0000-4000-8000-000000000002',
    scopes: ['logs.write'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
    iat: 1,
    exp: 2,
}

function validPayload(overrides: Record<string, unknown> = {}) {
    return {
        resourceSpans: [
            {
                resource: {
                    attributes: [
                        {
                            key: 'service.name',
                            value: { stringValue: 'checkout-api' },
                        },
                        {
                            key: 'deployment.environment',
                            value: { stringValue: 'production' },
                        },
                        {
                            key: 'service.tags',
                            value: {
                                arrayValue: {
                                    values: [
                                        { stringValue: 'shop' },
                                        { intValue: '7' },
                                    ],
                                },
                            },
                        },
                        {
                            key: 'cloud',
                            value: {
                                kvlistValue: {
                                    values: [
                                        {
                                            key: 'region',
                                            value: { stringValue: 'eu' },
                                        },
                                    ],
                                },
                            },
                        },
                    ],
                },
                scopeSpans: [
                    {
                        scope: {
                            name: 'checkout.instrumentation',
                            version: '1.2.3',
                        },
                        spans: [
                            {
                                traceId: 'A'.repeat(32),
                                spanId: 'B'.repeat(16),
                                name: 'POST /checkout',
                                kind: 'SPAN_KIND_SERVER',
                                startTimeUnixNano: '1700000000000000000',
                                endTimeUnixNano: '1700000000002000000',
                                status: { code: 'STATUS_CODE_OK' },
                                attributes: [
                                    {
                                        key: 'http.method',
                                        value: { stringValue: 'POST' },
                                    },
                                    {
                                        key: 'http.status_code',
                                        value: { intValue: '200' },
                                    },
                                    {
                                        key: 'feature',
                                        value: { boolValue: true },
                                    },
                                    {
                                        key: 'ratio',
                                        value: { doubleValue: 1.5 },
                                    },
                                ],
                                events: [
                                    {
                                        name: 'cache.miss',
                                        attributes: [
                                            {
                                                key: 'key',
                                                value: { stringValue: 'cart' },
                                            },
                                        ],
                                    },
                                ],
                                links: [
                                    {
                                        traceId: 'C'.repeat(32),
                                        spanId: 'D'.repeat(16),
                                    },
                                ],
                                ...overrides,
                            },
                        ],
                    },
                ],
            },
        ],
    }
}

describe('OTLP/HTTP JSON parsing rules', () => {
    it('parses a standard resourceSpans fixture with nested attributes', () => {
        const parsed = parseOtlpTracePayload(validPayload(), CLAIMS)
        expect(parsed.ok).toBe(true)
        if (!parsed.ok) return
        expect(parsed.rejectedSpans).toBe(0)
        expect(parsed.errorMessage).toBeNull()
        expect(parsed.spans).toHaveLength(1)
        const span = parsed.spans[0]
        expect(span).toMatchObject({
            organizationId: 'org_1',
            projectId: 'prj_1',
            serviceId: 'svc_api',
            deploymentId: 'dep_api',
            environment: 'production',
            serviceName: 'checkout-api',
            scopeName: 'checkout.instrumentation',
            scopeVersion: '1.2.3',
            traceId: 'a'.repeat(32),
            spanId: 'b'.repeat(16),
            parentSpanId: null,
            name: 'POST /checkout',
            kind: 'server',
            status: 'ok',
        })
        expect(span?.resourceAttributes).toEqual({
            'service.name': 'checkout-api',
            'deployment.environment': 'production',
            'service.tags': 'shop,7',
            cloud: 'region=eu',
        })
        expect(span?.attributes).toEqual({
            'http.method': 'POST',
            'http.status_code': '200',
            feature: 'true',
            ratio: '1.5',
        })
        expect(span?.events).toHaveLength(1)
        expect(span?.links).toHaveLength(1)
        expect(span?.startedAt.toISOString()).toBe('2023-11-14T22:13:20.000Z')
        expect(
            (span?.endedAt.getTime() ?? 0) - (span?.startedAt.getTime() ?? 0)
        ).toBe(2)
        expect(span?.parentSpanId).toBeNull()
    })

    it('accepts numeric nanosecond timestamps, parent ids, zero parent and lowercase/uppercase ids', () => {
        const parsed = parseOtlpTracePayload(
            validPayload({
                traceId: 'f'.repeat(32),
                spanId: '1'.repeat(16),
                parentSpanId: '0'.repeat(16),
                startTimeUnixNano: 1_700_000_000_000_000_000,
                endTimeUnixNano: 1_700_000_000_001_000_000,
                kind: 3,
                status: { code: 2 },
            }),
            CLAIMS
        )
        expect(parsed.ok).toBe(true)
        if (!parsed.ok) return
        expect(parsed.spans[0]).toMatchObject({
            traceId: 'f'.repeat(32),
            spanId: '1'.repeat(16),
            parentSpanId: null,
            kind: 'client',
            status: 'error',
        })
    })

    it('rejects malformed individual spans while accepting the valid remainder', () => {
        const payload = validPayload()
        const spans = (
            payload.resourceSpans[0]?.scopeSpans[0] as {
                spans: Record<string, unknown>[]
            }
        ).spans
        spans.push(
            { ...spans[0], traceId: 'not-hex', spanId: '2'.repeat(16) },
            { ...spans[0], spanId: 'not-hex' },
            {
                ...spans[0],
                spanId: '3'.repeat(16),
                parentSpanId: 'bad-parent',
            },
            {
                ...spans[0],
                spanId: '4'.repeat(16),
                startTimeUnixNano: '2000000',
                endTimeUnixNano: '1000000',
            },
            { ...spans[0], spanId: '5'.repeat(16), startTimeUnixNano: 'nope' },
            { ...spans[0], spanId: '6'.repeat(16), name: '' },
            { ...spans[0], spanId: '7'.repeat(16), attributes: 'nope' }
        )
        const parsed = parseOtlpTracePayload(payload, CLAIMS)
        expect(parsed.ok).toBe(true)
        if (!parsed.ok) return
        expect(parsed.spans).toHaveLength(1)
        expect(parsed.rejectedSpans).toBe(7)
        expect(parsed.errorMessage).toContain('7 of 8 spans rejected')
        expect(parsed.errorMessage).toContain('invalid_trace_id')
    })

    it('refuses malformed top-level payloads typed', () => {
        expect(parseOtlpTracePayload(null, CLAIMS)).toMatchObject({
            ok: false,
            code: 'otlp_payload_invalid',
            detail: 'payload_not_object',
        })
        expect(parseOtlpTracePayload({}, CLAIMS)).toMatchObject({
            ok: false,
            code: 'otlp_payload_invalid',
            detail: 'resource_spans_missing',
        })
        expect(
            parseOtlpTracePayload({ resourceSpans: [{}] }, CLAIMS)
        ).toMatchObject({ ok: false, code: 'otlp_payload_invalid' })
        expect(
            parseOtlpTracePayload(
                {
                    resourceSpans: [
                        { resource: {}, scopeSpans: [{ spans: {} }] },
                    ],
                },
                CLAIMS
            )
        ).toMatchObject({
            ok: false,
            code: 'otlp_payload_invalid',
            detail: 'spans_invalid',
        })
    })

    it('refuses a batch over the span bound with typed payload_too_large', () => {
        const spans = Array.from(
            { length: MAX_OTLP_SPANS + 1 },
            (_, index) => ({
                traceId: 'a'.repeat(32),
                spanId: index.toString(16).padStart(16, '0').slice(-16),
                name: `span ${String(index)}`,
                startTimeUnixNano: '1000000',
                endTimeUnixNano: '2000000',
            })
        )
        const parsed = parseOtlpTracePayload(
            {
                resourceSpans: [
                    { resource: {}, scopeSpans: [{ scope: {}, spans }] },
                ],
            },
            CLAIMS
        )
        expect(parsed).toMatchObject({
            ok: false,
            code: 'otlp_payload_too_large',
            detail: 'span_batch_limit_exceeded',
        })
    })

    it('renders OTLP AnyValue variants and maps kind/status vocabulary', () => {
        expect(
            otlpAnyValueText({
                kvlistValue: {
                    values: [{ key: 'a', value: { boolValue: false } }],
                },
            })
        ).toBe('a=false')
        expect(
            otlpAttributesToRecord([{ key: 'x', value: { stringValue: 'y' } }])
        ).toEqual({
            x: 'y',
        })
        expect(otlpAttributesToRecord('bad')).toBeNull()
        expect(otlpSpanKindOf('SPAN_KIND_CONSUMER')).toBe('consumer')
        expect(otlpSpanKindOf(5)).toBe('consumer')
        expect(otlpSpanKindOf('weird')).toBe('unknown')
        expect(otlpSpanStatusOf('STATUS_CODE_ERROR')).toBe('error')
        expect(otlpSpanStatusOf({ code: 1 })).toBe('ok')
        expect(otlpSpanStatusOf(undefined)).toBe('unset')
    })

    it('resolves retention days from env with defaults', () => {
        expect(resolveTraceRetentionDays({})).toBe(30)
        expect(
            resolveTraceRetentionDays({ OTLP_TRACE_RETENTION_DAYS: '14' })
        ).toBe(14)
        expect(
            resolveTraceRetentionDays({ OTLP_TRACE_RETENTION_DAYS: '0' })
        ).toBe(30)
        expect(
            resolveTraceRetentionDays({ OTLP_TRACE_RETENTION_DAYS: 'soon' })
        ).toBe(30)
    })
})
