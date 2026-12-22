import { Context, Effect } from 'effect'

import {
    RUNTIME_REQUEST_ID_HEADER,
    RUNTIME_TRACEPARENT_HEADER,
    WORKLOAD_ASSERTION_HEADER,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { authenticateRuntimeAppRequest } from '../runtime-app/runtime-app.auth'

import { TraceStoreRepository } from './trace-store.ports'
import {
    MAX_OTLP_BODY_BYTES,
    MAX_TRACE_PRUNE_BATCH,
    OTLP_JSON_ONLY_MESSAGE,
    OTLP_REQUIRED_SCOPE,
    isOtlpJsonContentType,
    normalizeHeader,
    parseOtlpTracePayload,
    resolveTraceRetentionDays,
    traceRetentionCutoff,
    type TraceHttpRequest,
    type TraceStoreRepositoryShape,
} from './trace-store.rules'

export type TraceHttpResult = {
    readonly statusCode: number
    readonly body: Record<string, unknown>
}

export type TracePruneResult = {
    readonly cutoff: Date
    readonly retentionDays: number
    readonly spansDeleted: number
    readonly auditsDeleted: number
}

export type TraceStoreServiceShape = {
    readonly ingestHttp: (
        request: TraceHttpRequest
    ) => Effect.Effect<
        TraceHttpResult,
        never,
        TraceStoreRepository | PlatformSecret
    >
    readonly pruneExpired: (
        now?: Date,
        days?: number
    ) => Effect.Effect<TracePruneResult, TraceStoreError, TraceStoreRepository>
}

export class TraceStoreError extends Error {
    readonly code = 'trace_store_unavailable'
    readonly reason = 'trace_store_unavailable'
    readonly statusCode = 503

    constructor(message = 'The persisted trace store is unavailable') {
        super(message)
        this.name = 'TraceStoreError'
    }
}

export type TraceStoreServiceOptions = {
    readonly now?: () => Date
    readonly env?: Readonly<Record<string, string | undefined>>
}

function refusalBody(
    statusCode: number,
    code: string,
    reason: string,
    message: string,
    detail?: string
): Record<string, unknown> {
    return {
        statusCode,
        code,
        reason,
        message,
        ...(detail === undefined ? {} : { detail }),
    }
}

function safeJsonLength(value: unknown): number {
    try {
        const encoded = JSON.stringify(value)
        return typeof encoded === 'string'
            ? Buffer.byteLength(encoded, 'utf8')
            : 0
    } catch {
        return Number.POSITIVE_INFINITY
    }
}

function boundedErrorText(error: unknown): string {
    const text = error instanceof Error ? error.message : String(error)
    return text.length > 200 ? `${text.slice(0, 199)}…` : text
}

const AUDIT_FAILURE_MESSAGE =
    'The persisted trace store audit could not be persisted; the request was not accepted'

export class TraceStoreServiceImpl implements TraceStoreServiceShape {
    private readonly now: () => Date
    private readonly env: Readonly<Record<string, string | undefined>>

    constructor(options: TraceStoreServiceOptions = {}) {
        this.now = options.now ?? (() => new Date())
        this.env = options.env ?? process.env
    }

    private persistAudit(
        repository: TraceStoreRepositoryShape,
        input: Omit<
            Parameters<TraceStoreRepositoryShape['insertAudit']>[0],
            'receivedAt'
        >,
        now: Date
    ): Effect.Effect<void, unknown> {
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                const result = await repository.insertAudit({
                    ...input,
                    receivedAt: now,
                })
                signal.throwIfAborted()
                return result
            },
            catch: (error) => error,
        })
    }

    private auditWarning(
        label: string,
        reason: string,
        error: unknown
    ): Effect.Effect<void> {
        return Effect.logWarning(
            `OTLP trace audit could not be persisted (${label}, reason=${reason}): ${boundedErrorText(error)}`
        )
    }

    private auditUnavailableResult(): TraceHttpResult {
        return {
            statusCode: 503,
            body: refusalBody(
                503,
                'trace_store_unavailable',
                'trace_store_unavailable',
                AUDIT_FAILURE_MESSAGE,
                'audit_persistence_failed'
            ),
        }
    }

    private refused(
        repository: TraceStoreRepositoryShape,
        now: Date,
        input: {
            readonly claims: WorkloadAssertionClaims | null
            readonly statusCode: number
            readonly code: string
            readonly reason: string
            readonly message: string
            readonly detail?: string
            readonly outcome: 'auth_refused' | 'rejected' | 'unavailable'
        }
    ): Effect.Effect<TraceHttpResult> {
        const self = this
        return Effect.gen({ self }, function* () {
            const body = refusalBody(
                input.statusCode,
                input.code,
                input.reason,
                input.message,
                input.detail
            )
            const audited = yield* self
                .persistAudit(
                    repository,
                    {
                        organizationId: input.claims?.organizationId ?? null,
                        projectId: input.claims?.projectId ?? null,
                        serviceId: input.claims?.serviceId ?? null,
                        deploymentId: input.claims?.deploymentId ?? null,
                        outcome: input.outcome,
                        reason: input.reason,
                        spanCount: 0,
                        rejectedSpanCount: 0,
                    },
                    now
                )
                .pipe(Effect.result)
            if (audited._tag === 'Failure') {
                if (
                    input.outcome === 'auth_refused' ||
                    input.outcome === 'unavailable'
                ) {
                    const label =
                        input.outcome === 'auth_refused'
                            ? 'auth refusal'
                            : 'unavailable outcome'
                    yield* self.auditWarning(
                        label,
                        input.reason,
                        audited.failure
                    )
                    return { statusCode: input.statusCode, body }
                }
                return self.auditUnavailableResult()
            }
            return { statusCode: input.statusCode, body }
        })
    }

    ingestHttp(
        request: TraceHttpRequest
    ): ReturnType<TraceStoreServiceShape['ingestHttp']> {
        const self = this
        return Effect.gen({ self }, function* () {
            const repository = yield* TraceStoreRepository
            const now = self.now()
            const headers = request.headers
            const platformSecret = yield* PlatformSecret
            const secrets = yield* platformSecret.accepted()
            const auth = authenticateRuntimeAppRequest({
                header: normalizeHeader(headers, WORKLOAD_ASSERTION_HEADER),
                secrets,
                audience: 'runtime',
                requiredScopes: [OTLP_REQUIRED_SCOPE],
                headerRequestId: normalizeHeader(
                    headers,
                    RUNTIME_REQUEST_ID_HEADER
                ),
                headerTraceparent: normalizeHeader(
                    headers,
                    RUNTIME_TRACEPARENT_HEADER
                ),
                nowSeconds: Math.floor(now.getTime() / 1000),
            })

            if (!auth.ok) {
                const statusCode =
                    auth.code === 'UNAUTHENTICATED'
                        ? 401
                        : auth.code === 'PERMISSION_DENIED'
                          ? 403
                          : 424
                return yield* self.refused(repository, now, {
                    claims: null,
                    statusCode,
                    code: auth.code,
                    reason: auth.reason,
                    message: auth.message,
                    outcome: 'auth_refused',
                })
            }
            const claims = auth.claims

            const contentType = normalizeHeader(headers, 'content-type')
            if (!isOtlpJsonContentType(contentType)) {
                return yield* self.refused(repository, now, {
                    claims,
                    statusCode: 415,
                    code: 'otlp_encoding_unsupported',
                    reason: 'otlp_encoding_unsupported',
                    message: OTLP_JSON_ONLY_MESSAGE,
                    detail:
                        contentType === undefined
                            ? 'missing_content_type'
                            : 'content_type_not_json',
                    outcome: 'rejected',
                })
            }

            const contentLengthHeader =
                request.contentLength ??
                normalizeHeader(headers, 'content-length')
            const declaredLength =
                typeof contentLengthHeader === 'string'
                    ? Number(contentLengthHeader)
                    : Number.NaN
            if (
                Number.isFinite(declaredLength) &&
                declaredLength > MAX_OTLP_BODY_BYTES
            ) {
                return yield* self.refused(repository, now, {
                    claims,
                    statusCode: 413,
                    code: 'otlp_payload_too_large',
                    reason: 'otlp_payload_too_large',
                    message: `OTLP trace body exceeds ${String(MAX_OTLP_BODY_BYTES)} bytes`,
                    detail: 'content_length_exceeded',
                    outcome: 'rejected',
                })
            }
            if (safeJsonLength(request.body) > MAX_OTLP_BODY_BYTES) {
                return yield* self.refused(repository, now, {
                    claims,
                    statusCode: 413,
                    code: 'otlp_payload_too_large',
                    reason: 'otlp_payload_too_large',
                    message: `OTLP trace body exceeds ${String(MAX_OTLP_BODY_BYTES)} bytes`,
                    detail: 'body_size_exceeded',
                    outcome: 'rejected',
                })
            }

            const parsed = parseOtlpTracePayload(request.body, claims)
            if (!parsed.ok) {
                const statusCode =
                    parsed.code === 'otlp_payload_too_large' ? 413 : 400
                return yield* self.refused(repository, now, {
                    claims,
                    statusCode,
                    code: parsed.code,
                    reason: parsed.code,
                    message: parsed.message,
                    detail: parsed.detail,
                    outcome: 'rejected',
                })
            }

            if (parsed.spans.length > 0) {
                const persisted = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const result = await repository.insertSpans(
                            parsed.spans
                        )
                        signal.throwIfAborted()
                        return result
                    },
                    catch: (error) =>
                        error instanceof Error ? error.message : String(error),
                }).pipe(Effect.result)
                if (persisted._tag === 'Failure') {
                    return yield* self.refused(repository, now, {
                        claims,
                        statusCode: 503,
                        code: 'trace_store_unavailable',
                        reason: 'trace_store_unavailable',
                        message:
                            'The persisted trace store is unavailable; no spans were stored',
                        outcome: 'unavailable',
                    })
                }
            }

            const partial = parsed.rejectedSpans > 0
            const outcome = partial ? 'partial' : 'accepted'
            const audited = yield* self
                .persistAudit(
                    repository,
                    {
                        organizationId: claims.organizationId,
                        projectId: claims.projectId,
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        outcome,
                        reason: partial ? 'otlp_partial_spans_rejected' : null,
                        spanCount: parsed.spans.length,
                        rejectedSpanCount: parsed.rejectedSpans,
                    },
                    now
                )
                .pipe(Effect.result)
            if (audited._tag === 'Failure') {
                yield* self.auditWarning(
                    outcome,
                    outcome === 'partial'
                        ? 'otlp_partial_spans_rejected'
                        : 'accepted',
                    audited.failure
                )
                return self.auditUnavailableResult()
            }

            if (partial) {
                return {
                    statusCode: 200,
                    body: {
                        partialSuccess: {
                            rejectedSpans: parsed.rejectedSpans,
                            errorMessage:
                                parsed.errorMessage ??
                                `${String(parsed.rejectedSpans)} spans rejected`,
                        },
                    },
                }
            }
            return { statusCode: 200, body: {} }
        })
    }

    pruneExpired(
        now: Date = this.now(),
        days?: number
    ): ReturnType<TraceStoreServiceShape['pruneExpired']> {
        const retentionDays =
            days === undefined
                ? resolveTraceRetentionDays(this.env)
                : Number.isFinite(days) && days > 0
                  ? Math.min(3650, Math.trunc(days))
                  : resolveTraceRetentionDays(this.env)
        const cutoff = traceRetentionCutoff(now, retentionDays)
        return Effect.gen(function* () {
            const repository = yield* TraceStoreRepository
            const result = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await repository.pruneOlderThan(
                        cutoff,
                        MAX_TRACE_PRUNE_BATCH
                    )
                    signal.throwIfAborted()
                    return result
                },
                catch: () => new TraceStoreError(),
            })
            return {
                cutoff,
                retentionDays,
                spansDeleted: result.spans,
                auditsDeleted: result.audits,
            }
        })
    }
}

export class TraceStoreService extends Context.Service<
    TraceStoreService,
    TraceStoreServiceShape
>()('runtime/TraceStoreService') {
    static readonly live = TraceStoreServiceImpl
}
