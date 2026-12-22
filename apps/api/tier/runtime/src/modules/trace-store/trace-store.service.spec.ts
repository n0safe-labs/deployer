import { Effect, Logger } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    signWorkloadAssertion,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { TraceStoreRepository } from './trace-store.ports'
import {
    MAX_OTLP_BODY_BYTES,
    MAX_TRACE_PRUNE_BATCH,
    type TraceIngestAuditInput,
    type TraceStoreRepositoryShape,
} from './trace-store.rules'
import { TraceStoreService } from './trace-store.service'

const SECRET = 'trace-test-platform-secret'
const NOW = new Date('2026-12-16T12:00:00.000Z')
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000)
const TRACE = 'a'.repeat(32)
const SPAN = 'b'.repeat(16)

const baseClaims: WorkloadAssertionInput = {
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
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
}

type FakeState = {
    audits: TraceIngestAuditInput[]
    inserted: unknown[]
    failInsert?: boolean
    failAudit?: boolean
    pruned: { cutoff: Date; limit: number }[]
}
function fakeRepository(state: FakeState): TraceStoreRepositoryShape {
    return {
        insertSpans: (spans) => {
            if (state.failInsert === true) {
                return Promise.reject(new Error('db down'))
            }
            state.inserted.push(...spans)
            return Promise.resolve(spans.length)
        },
        insertAudit: (audit) => {
            if (state.failAudit === true) {
                return Promise.reject(new Error('audit down'))
            }
            state.audits.push(audit)
            return Promise.resolve()
        },
        pruneOlderThan: (cutoff, limit) => {
            state.pruned.push({ cutoff, limit })
            return Promise.resolve({ spans: 3, audits: 2 })
        },
    }
}

function secretOf(secrets: readonly string[]) {
    return {
        get: () => Effect.succeed(secrets[0] ?? null),
        accepted: () => Effect.succeed(secrets),
    }
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseClaims, ...overrides },
        NOW_SECONDS
    )
}

function payload(overrides: Record<string, unknown> = {}) {
    return {
        resourceSpans: [
            {
                resource: {
                    attributes: [
                        {
                            key: 'service.name',
                            value: { stringValue: 'checkout-api' },
                        },
                    ],
                },
                scopeSpans: [
                    {
                        scope: { name: 'checkout', version: '1.0.0' },
                        spans: [
                            {
                                traceId: TRACE,
                                spanId: SPAN,
                                name: 'GET /checkout',
                                kind: 'SPAN_KIND_SERVER',
                                startTimeUnixNano: '1700000000000000000',
                                endTimeUnixNano: '1700000000002000000',
                                status: { code: 'STATUS_CODE_OK' },
                                attributes: [
                                    {
                                        key: 'http.method',
                                        value: { stringValue: 'GET' },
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

function warningLogger(warnings: string[]) {
    return Logger.make<unknown, undefined>(({ logLevel, message }) => {
        if (logLevel !== 'Warn') return
        const parts = Array.isArray(message) ? message : [message]
        warnings.push(parts.map(String).join(' '))
    })
}

function runIngest(options: {
    readonly body?: unknown
    readonly headers?: Record<string, string | undefined>
    readonly state?: FakeState
    readonly secrets?: readonly string[]
    readonly contentLength?: string
    readonly env?: Readonly<Record<string, string | undefined>>
    readonly warnings?: string[]
}) {
    const state = options.state ?? {
        audits: [],
        inserted: [],
        pruned: [],
    }
    const warnings = options.warnings ?? []
    const service = new TraceStoreService.live({
        now: () => NOW,
        ...(options.env === undefined ? {} : { env: options.env }),
    })
    return Effect.runPromise(
        service
            .ingestHttp({
                headers: {
                    'content-type': 'application/json',
                    'x-deployer-workload-assertion': token(),
                    ...options.headers,
                },
                body: options.body ?? payload(),
                ...(options.contentLength === undefined
                    ? {}
                    : { contentLength: options.contentLength }),
            })
            .pipe(
                Effect.provideService(
                    TraceStoreRepository,
                    fakeRepository(state)
                ),
                Effect.provideService(
                    PlatformSecret,
                    secretOf(options.secrets ?? [SECRET])
                ),
                Effect.provide(Logger.layer([warningLogger(warnings)]))
            )
    ).then((result) => ({ result, state, warnings }))
}

describe('TraceStoreService OTLP HTTP ingestion', () => {
    it('persists a valid OTLP JSON batch using claims tenant context and audits accepted', async () => {
        const { result, state } = await runIngest({})
        expect(result).toEqual({ statusCode: 200, body: {} })
        expect(state.inserted).toHaveLength(1)
        expect(state.inserted[0]).toMatchObject({
            organizationId: 'org_1',
            projectId: 'prj_1',
            serviceId: 'svc_api',
            deploymentId: 'dep_api',
            environment: 'production',
            serviceName: 'checkout-api',
            traceId: TRACE,
            spanId: SPAN,
            name: 'GET /checkout',
            kind: 'server',
            status: 'ok',
        })
        expect(state.audits).toEqual([
            expect.objectContaining({
                organizationId: 'org_1',
                serviceId: 'svc_api',
                outcome: 'accepted',
                reason: null,
                spanCount: 1,
                rejectedSpanCount: 0,
                receivedAt: NOW,
            }),
        ])
    })

    it('reports malformed individual spans via OTLP partial success and persists accepted spans', async () => {
        const body = payload()
        const spans = (
            body.resourceSpans[0]?.scopeSpans[0] as {
                spans: Record<string, unknown>[]
            }
        ).spans
        spans.push({
            ...spans[0],
            traceId: 'bad-trace',
            spanId: 'c'.repeat(16),
        })
        const { result, state } = await runIngest({ body })
        expect(result.statusCode).toBe(200)
        expect(result.body).toMatchObject({
            partialSuccess: {
                rejectedSpans: 1,
                errorMessage: expect.stringContaining('invalid_trace_id'),
            },
        })
        expect(state.inserted).toHaveLength(1)
        expect(state.audits[0]).toMatchObject({
            outcome: 'partial',
            reason: 'otlp_partial_spans_rejected',
            spanCount: 1,
            rejectedSpanCount: 1,
        })
    })

    it('reports all-malformed spans via partialSuccess without persisting anything', async () => {
        const body = payload({ traceId: 'nope', spanId: 'also-nope' })
        const { result, state } = await runIngest({ body })
        expect(result.statusCode).toBe(200)
        expect(result.body).toEqual({
            partialSuccess: {
                rejectedSpans: 1,
                errorMessage: expect.stringContaining('invalid_trace_id'),
            },
        })
        expect(state.inserted).toHaveLength(0)
        expect(state.audits[0]).toMatchObject({
            outcome: 'partial',
            spanCount: 0,
            rejectedSpanCount: 1,
        })
    })

    it('refuses malformed top-level payload with typed 400 and audits rejection', async () => {
        const { result, state } = await runIngest({ body: { nope: true } })
        expect(result.statusCode).toBe(400)
        expect(result.body).toMatchObject({
            statusCode: 400,
            code: 'otlp_payload_invalid',
            reason: 'otlp_payload_invalid',
            detail: 'resource_spans_missing',
        })
        expect(state.inserted).toHaveLength(0)
        expect(state.audits[0]).toMatchObject({
            organizationId: 'org_1',
            serviceId: 'svc_api',
            outcome: 'rejected',
            reason: 'otlp_payload_invalid',
            spanCount: 0,
        })
    })

    it('refuses non-JSON content types with typed 415 naming JSON-only support', async () => {
        const { result, state } = await runIngest({
            headers: { 'content-type': 'application/x-protobuf' },
            body: {},
        })
        expect(result.statusCode).toBe(415)
        expect(result.body).toMatchObject({
            statusCode: 415,
            code: 'otlp_encoding_unsupported',
            reason: 'otlp_encoding_unsupported',
        })
        expect(String(result.body.message)).toContain('JSON')
        expect(String(result.body.message)).toContain('manual')
        expect(state.audits[0]).toMatchObject({
            outcome: 'rejected',
            reason: 'otlp_encoding_unsupported',
        })
    })

    it('accepts JSON content type parameters and rejects missing content type', async () => {
        const accepted = await runIngest({
            headers: { 'content-type': 'application/json; charset=utf-8' },
        })
        expect(accepted.result.statusCode).toBe(200)
        const missing = await runIngest({
            headers: { 'content-type': undefined },
        })
        expect(missing.result.statusCode).toBe(415)
    })

    it('bounds batch size and body size with typed 413', async () => {
        const spans = Array.from({ length: 513 }, (_, i) => ({
            traceId: TRACE,
            spanId: i.toString(16).padStart(16, '0'),
            name: `s${String(i)}`,
            startTimeUnixNano: '1000000',
            endTimeUnixNano: '2000000',
        }))
        const tooMany = await runIngest({
            body: {
                resourceSpans: [{ resource: {}, scopeSpans: [{ spans }] }],
            },
        })
        expect(tooMany.result.statusCode).toBe(413)
        expect(tooMany.result.body).toMatchObject({
            code: 'otlp_payload_too_large',
            reason: 'otlp_payload_too_large',
            detail: 'span_batch_limit_exceeded',
        })
        expect(tooMany.state.inserted).toHaveLength(0)

        const tooBigHeader = await runIngest({
            contentLength: String(MAX_OTLP_BODY_BYTES + 1),
        })
        expect(tooBigHeader.result.statusCode).toBe(413)
        expect(tooBigHeader.result.body).toMatchObject({
            code: 'otlp_payload_too_large',
            detail: 'content_length_exceeded',
        })

        const tooBigBody = await runIngest({
            body: {
                resourceSpans: [],
                padding: 'x'.repeat(MAX_OTLP_BODY_BYTES),
            },
        })
        expect(tooBigBody.result.statusCode).toBe(413)
        expect(tooBigBody.result.body).toMatchObject({
            detail: 'body_size_exceeded',
        })
    })

    it('measures body size in UTF-8 bytes and rejects multibyte overflow', async () => {
        const nearChars = Math.floor((MAX_OTLP_BODY_BYTES - 64) / 2)
        const nearBody = {
            resourceSpans: [],
            padding: 'é'.repeat(nearChars),
        }
        const nearJson = JSON.stringify(nearBody)
        expect(nearJson.length).toBeLessThan(MAX_OTLP_BODY_BYTES)
        expect(Buffer.byteLength(nearJson, 'utf8')).toBeLessThanOrEqual(
            MAX_OTLP_BODY_BYTES
        )
        const near = await runIngest({ body: nearBody })
        expect(near.result).toEqual({ statusCode: 200, body: {} })
        expect(near.state.audits[0]).toMatchObject({
            outcome: 'accepted',
            spanCount: 0,
        })

        const overChars = Math.floor(MAX_OTLP_BODY_BYTES / 2) + 10
        const overBody = {
            resourceSpans: [],
            padding: 'é'.repeat(overChars),
        }
        const overJson = JSON.stringify(overBody)
        expect(overJson.length).toBeLessThan(MAX_OTLP_BODY_BYTES)
        expect(Buffer.byteLength(overJson, 'utf8')).toBeGreaterThan(
            MAX_OTLP_BODY_BYTES
        )
        const over = await runIngest({ body: overBody })
        expect(over.result.statusCode).toBe(413)
        expect(over.result.body).toMatchObject({
            statusCode: 413,
            code: 'otlp_payload_too_large',
            reason: 'otlp_payload_too_large',
            detail: 'body_size_exceeded',
        })
        expect(over.state.inserted).toHaveLength(0)
        expect(over.state.audits[0]).toMatchObject({
            outcome: 'rejected',
            reason: 'otlp_payload_too_large',
        })
    })

    it('returns typed 503 when audit persistence fails for accepted/partial/rejected ingest', async () => {
        const acceptedState: FakeState = {
            audits: [],
            inserted: [],
            pruned: [],
            failAudit: true,
        }
        const accepted = await runIngest({ state: acceptedState })
        expect(accepted.result.statusCode).toBe(503)
        expect(accepted.result.body).toMatchObject({
            statusCode: 503,
            code: 'trace_store_unavailable',
            reason: 'trace_store_unavailable',
            detail: 'audit_persistence_failed',
        })
        expect(acceptedState.inserted).toHaveLength(1)
        expect(
            accepted.warnings.some((warning) =>
                warning.includes('audit could not be persisted')
            )
        ).toBe(true)

        const partialBody = payload()
        const spans = (
            partialBody.resourceSpans[0]?.scopeSpans[0] as {
                spans: Record<string, unknown>[]
            }
        ).spans
        spans.push({
            ...spans[0],
            traceId: 'bad-trace',
            spanId: 'c'.repeat(16),
        })
        const partial = await runIngest({
            body: partialBody,
            state: { audits: [], inserted: [], pruned: [], failAudit: true },
        })
        expect(partial.result.statusCode).toBe(503)
        expect(partial.result.body).toMatchObject({
            code: 'trace_store_unavailable',
            detail: 'audit_persistence_failed',
        })

        const rejected = await runIngest({
            body: { nope: true },
            state: { audits: [], inserted: [], pruned: [], failAudit: true },
        })
        expect(rejected.result.statusCode).toBe(503)
        expect(rejected.result.body).toMatchObject({
            code: 'trace_store_unavailable',
            detail: 'audit_persistence_failed',
        })
    })

    it('derives tenant context only from verified claims and isolates cross-tenant ingests', async () => {
        const state: FakeState = { audits: [], inserted: [], pruned: [] }
        await runIngest({
            state,
            headers: { 'x-deployer-workload-assertion': token() },
            body: {
                resourceSpans: [
                    {
                        resource: {
                            attributes: [
                                {
                                    key: 'service.name',
                                    value: { stringValue: 'api-a' },
                                },
                                {
                                    key: 'deployer.organization_id',
                                    value: { stringValue: 'spoofed-org' },
                                },
                            ],
                        },
                        scopeSpans: [
                            {
                                spans: [
                                    {
                                        traceId: TRACE,
                                        spanId: SPAN,
                                        name: 'a',
                                        startTimeUnixNano: '1000000',
                                        endTimeUnixNano: '2000000',
                                        serviceId: 'spoofed-service',
                                    },
                                ],
                            },
                        ],
                    },
                ],
            },
        })
        await runIngest({
            state,
            headers: {
                'x-deployer-workload-assertion': token({
                    organizationId: 'org_2',
                    projectId: 'prj_2',
                    serviceId: 'svc_other',
                    deploymentId: 'dep_other',
                    environment: 'staging',
                }),
            },
        })
        expect(state.inserted).toHaveLength(2)
        expect(state.inserted[0]).toMatchObject({
            organizationId: 'org_1',
            projectId: 'prj_1',
            serviceId: 'svc_api',
            deploymentId: 'dep_api',
            environment: 'production',
        })
        expect(state.inserted[1]).toMatchObject({
            organizationId: 'org_2',
            projectId: 'prj_2',
            serviceId: 'svc_other',
            deploymentId: 'dep_other',
            environment: 'staging',
        })
    })

    it('maps auth failures to typed 401/403/424 bodies and audits refusals without masking', async () => {
        const state: FakeState = {
            audits: [],
            inserted: [],
            pruned: [],
            failAudit: true,
        }
        const warnings: string[] = []
        const missing = await runIngest({
            state,
            warnings,
            headers: { 'x-deployer-workload-assertion': undefined },
        })
        expect(missing.result.statusCode).toBe(401)
        expect(missing.result.body).toMatchObject({
            statusCode: 401,
            code: 'UNAUTHENTICATED',
            reason: 'WORKLOAD_ASSERTION_MISSING',
        })
        expect(
            warnings.some(
                (warning) =>
                    warning.includes('audit could not be persisted') &&
                    warning.includes('auth refusal')
            )
        ).toBe(true)

        const wrongScope = await runIngest({
            state,
            headers: {
                'x-deployer-workload-assertion': token({
                    scopes: ['logs.read'],
                }),
            },
        })
        expect(wrongScope.result.statusCode).toBe(403)
        expect(wrongScope.result.body).toMatchObject({
            statusCode: 403,
            code: 'PERMISSION_DENIED',
            reason: 'scope_missing',
        })

        const noSecret = await runIngest({
            state,
            secrets: [],
        })
        expect(noSecret.result.statusCode).toBe(424)
        expect(noSecret.result.body).toMatchObject({
            statusCode: 424,
            code: 'UNAVAILABLE',
            reason: 'platform_secret_unavailable',
        })

        const audited = await runIngest({
            state: { audits: [], inserted: [], pruned: [] },
            headers: { 'x-deployer-workload-assertion': undefined },
        })
        expect(audited.state.audits[0]).toMatchObject({
            outcome: 'auth_refused',
            reason: 'WORKLOAD_ASSERTION_MISSING',
            organizationId: null,
            serviceId: null,
            spanCount: 0,
        })
    })

    it('returns typed 503 and audits unavailable when persistence fails', async () => {
        const state: FakeState = {
            audits: [],
            inserted: [],
            pruned: [],
            failInsert: true,
        }
        const { result } = await runIngest({ state })
        expect(result.statusCode).toBe(503)
        expect(result.body).toMatchObject({
            statusCode: 503,
            code: 'trace_store_unavailable',
            reason: 'trace_store_unavailable',
        })
        expect(state.audits[0]).toMatchObject({
            organizationId: 'org_1',
            outcome: 'unavailable',
            reason: 'trace_store_unavailable',
            spanCount: 0,
        })
    })

    it('prunes with a bounded cutoff and persists deletion counts', async () => {
        const state: FakeState = { audits: [], inserted: [], pruned: [] }
        const service = new TraceStoreService.live({
            now: () => NOW,
            env: {},
        })
        const result = await Effect.runPromise(
            service
                .pruneExpired(NOW, 7)
                .pipe(
                    Effect.provideService(
                        TraceStoreRepository,
                        fakeRepository(state)
                    )
                )
        )
        expect(state.pruned).toEqual([
            {
                cutoff: new Date(NOW.getTime() - 7 * 86_400_000),
                limit: MAX_TRACE_PRUNE_BATCH,
            },
        ])
        expect(result).toEqual({
            cutoff: new Date(NOW.getTime() - 7 * 86_400_000),
            retentionDays: 7,
            spansDeleted: 3,
            auditsDeleted: 2,
        })

        const fromEnv = await Effect.runPromise(
            new TraceStoreService.live({
                now: () => NOW,
                env: { OTLP_TRACE_RETENTION_DAYS: '14' },
            })
                .pruneExpired(NOW)
                .pipe(
                    Effect.provideService(
                        TraceStoreRepository,
                        fakeRepository(state)
                    )
                )
        )
        expect(fromEnv.retentionDays).toBe(14)
        expect(state.pruned[1]?.cutoff).toEqual(
            new Date(NOW.getTime() - 14 * 86_400_000)
        )
    })
})
