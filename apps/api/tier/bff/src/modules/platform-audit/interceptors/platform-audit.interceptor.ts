import { Logger } from '@nestjs/common'
import { Context, Effect } from 'effect'

import type { SessionResolverShape } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/global/global-database/global-database.service'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import {
    mapAuditRequest,
    normalizeAuditPath,
    type PlatformAuditRequestFacts,
} from '../platform-audit.mapper'
import {
    PlatformAuditRepository,
    type PlatformAuditRepositoryShape,
} from '../repositories/platform-audit.repository'
import {
    normalizeAuditCorrelationValue,
    normalizeAuditTraceparent,
} from '../services/platform-audit.correlation'
import { requestAuditMetadata } from '../services/platform-audit.metadata'

import type { PlatformAuditServiceShape } from '../services/platform-audit.service'
import type { DefaultInitialContext } from '@orpc/server'
import type { StandardHandlerInterceptor } from '@orpc/server/standard'

export type PlatformAuditInterceptorShape = {
    readonly intercept: StandardHandlerInterceptor<DefaultInitialContext>
}

/**
 * The central recorder: one audit row per mutating request the BFF serves.
 *
 * ── WHY AN oRPC INTERCEPTOR ─────────────────────────────────────────────────
 * It is the only seam that sees the routed procedure, its decoded HTTP status and the raw request
 * together. A Nest interceptor is banned by this repo's effect-orpc conventions, and a controller
 * wrapper would miss the procedure a future change adds. The BFF has ~300 procedures across 60
 * controllers; this runs for every one without a controller edit.
 *
 * ── WHY THE ACTOR IS RESOLVED AGAIN ─────────────────────────────────────────
 * The interceptor runs BEFORE the procedure's `requireAuth()` middleware (the handler's own
 * context is not visible outside it), so it resolves the SAME session through the SAME
 * `SessionResolver` the middleware uses. That is one extra lookup per mutation, and it is the
 * only way to get an actor without trusting a caller-supplied header.
 *
 * ── WHAT IT DOES NOT KNOW ───────────────────────────────────────────────────
 * A route whose subject is only in the request body (a variable key, the service a release
 * targets) is recorded by its controller instead; those paths are named in `isExplicitlyRecorded`
 * so the request is never written twice.
 */
export class PlatformAuditInterceptor extends Context.Service<
    PlatformAuditInterceptor,
    PlatformAuditInterceptorShape
>()('bff/PlatformAuditInterceptor') {
    static readonly live = class PlatformAuditInterceptorImpl implements PlatformAuditInterceptorShape {
        private readonly logger = new Logger('PlatformAudit')

        constructor(
            private readonly audit: PlatformAuditServiceShape,
            private readonly repository: PlatformAuditRepositoryShape,
            private readonly sessions: SessionResolverShape,
            private readonly database: { readonly db: GlobalDatabase }
        ) {}

        readonly intercept: StandardHandlerInterceptor<DefaultInitialContext> =
            async (options) => {
                const { request } = options
                const method = request.method.toUpperCase()
                const path = normalizeAuditPath(request.url)
                const params =
                    (
                        request as {
                            readonly params?: Readonly<
                                Record<
                                    string,
                                    string | readonly string[] | undefined
                                >
                            >
                        }
                    ).params ?? {}

                // Cheap pre-check: a read, a preview/probe or an explicitly recorded path does
                // not need the actor lookup, and must not pay for one.
                if (
                    mapAuditRequest({ method, path, params, status: 200 }) ===
                    null
                ) {
                    return options.next()
                }

                try {
                    const response = await options.next()
                    await this.record(request.headers, {
                        method,
                        path,
                        params,
                        result: response.body,
                        status: response.status,
                    })
                    return response
                } catch (error: unknown) {
                    await this.record(request.headers, {
                        method,
                        path,
                        params,
                        result: undefined,
                        status: statusOfError(error),
                    })
                    throw error
                }
            }

        private async record(
            headers: Readonly<
                Record<string, string | readonly string[] | undefined>
            >,
            facts: PlatformAuditRequestFacts
        ): Promise<void> {
            try {
                const draft = mapAuditRequest(facts)
                if (draft === null) return
                const actor = await this.actorFor(headers)
                const correlation = extractAuditCorrelationHeaders(headers)
                const organizationId = organizationIdOf(headers)
                await Effect.runPromise(
                    this.audit
                        .recordQuietly({
                            ...draft,
                            ...actor,
                            ...correlation,
                            organizationId,
                            // Setup runs before any account exists: the event is still a
                            // platform change, and naming it "Setup" is truer than "Anonymous".
                            ...(actor.actorUserId === null &&
                            draft.action.startsWith('setup.')
                                ? { actorLabel: 'Setup' }
                                : {}),
                            metadata: requestAuditMetadata(
                                facts.method,
                                facts.path,
                                facts.status
                            ),
                        })
                        .pipe(
                            Effect.provideService(
                                PlatformAuditRepository,
                                this.repository
                            ),
                            Effect.provideService(DatabasePort, this.database)
                        )
                )
            } catch (error: unknown) {
                // An audit failure must not turn a successful mutation into an error: the action
                // has already happened. The log line is the signal that the trail has a gap.
                this.logger.warn(
                    `could not record ${facts.method} ${facts.path}: ${
                        error instanceof Error ? error.message : String(error)
                    }`
                )
            }
        }

        private async actorFor(
            requestHeaders: Readonly<
                Record<string, string | readonly string[] | undefined>
            >
        ): Promise<{
            readonly actorUserId: string | null
            readonly actorLabel: string
            readonly ip: string | null
            readonly userAgent: string | null
        }> {
            const session = await Effect.runPromise(
                this.sessions
                    .resolve(headersOf(requestHeaders))
                    .pipe(Effect.catch(() => Effect.succeed(null)))
            ).catch(() => null)
            if (session !== null) {
                return {
                    actorUserId: session.user.id,
                    actorLabel:
                        session.user.name.trim() ||
                        session.user.email ||
                        session.user.id,
                    ip: session.session.ipAddress ?? null,
                    userAgent:
                        session.session.userAgent ??
                        headerOf(requestHeaders, 'user-agent'),
                }
            }
            return {
                actorUserId: null,
                actorLabel: 'Anonymous',
                ip: null,
                userAgent: headerOf(requestHeaders, 'user-agent'),
            }
        }
    }
}

/** Node/standard request headers → web Headers, without importing Better Auth just for its helper. */
function headersOf(
    requestHeaders: Readonly<
        Record<string, string | readonly string[] | undefined>
    >
): Headers {
    const headers = new Headers()
    for (const [key, value] of Object.entries(requestHeaders)) {
        if (value === undefined) continue
        if (typeof value === 'string') {
            headers.set(key, value)
        } else {
            for (const item of value) headers.append(key, item)
        }
    }
    return headers
}

function headerOf(
    requestHeaders: Readonly<
        Record<string, string | readonly string[] | undefined>
    >,
    name: string
): string | null {
    const value = requestHeaders[name]
    if (value === undefined) return null
    if (typeof value === 'string') return value.slice(0, 1000)
    const first = value[0]
    return typeof first === 'string' ? first.slice(0, 1000) : null
}

export type AuditCorrelationHeaders = {
    readonly correlationId: string | null
    readonly requestId: string | null
    readonly traceparent: string | null
}

function correlationHeader(
    requestHeaders: Readonly<
        Record<string, string | readonly string[] | undefined>
    >,
    name: string
): string | null {
    const lower = name.toLowerCase()
    const entry =
        Object.entries(requestHeaders).find(
            ([key]) => key.toLowerCase() === lower
        )?.[1] ?? requestHeaders[name]
    if (entry === undefined) return null
    const first = typeof entry === 'string' ? entry : entry[0]
    if (typeof first !== 'string') return null
    const trimmed = first.trim()
    return trimmed === '' ? null : trimmed
}

/**
 * Pull safe correlation facts from request headers. The first value wins when
 * a header was repeated; an invalid traceparent is dropped rather than stored.
 */
export function extractAuditCorrelationHeaders(
    requestHeaders: Readonly<
        Record<string, string | readonly string[] | undefined>
    >
): AuditCorrelationHeaders {
    const requestId = normalizeAuditCorrelationValue(
        correlationHeader(requestHeaders, 'x-request-id')
    )
    const correlationId = normalizeAuditCorrelationValue(
        correlationHeader(requestHeaders, 'x-correlation-id') ??
            correlationHeader(requestHeaders, 'x-request-id')
    )
    const traceparent = normalizeAuditTraceparent(
        correlationHeader(requestHeaders, 'traceparent')
    )
    return { correlationId, requestId, traceparent }
}

const ORGANIZATION_HEADER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/** Trusted active organization header, validated; never defaulted to a tenant. */
function organizationIdOf(
    requestHeaders: Readonly<
        Record<string, string | readonly string[] | undefined>
    >
): string | null {
    const raw = correlationHeader(requestHeaders, 'x-organization-id')
    if (raw === null) return null
    const trimmed = raw.trim()
    return ORGANIZATION_HEADER_PATTERN.test(trimmed) ? trimmed : null
}

/** The status the caller actually saw, for a request that failed before a response was encoded. */
function statusOfError(error: unknown): number {
    if (error !== null && typeof error === 'object') {
        const candidate = error as {
            readonly status?: unknown
            readonly httpStatus?: unknown
            readonly code?: unknown
            readonly data?: {
                readonly status?: unknown
                readonly code?: unknown
            }
        }
        if (typeof candidate.status === 'number') return candidate.status
        if (typeof candidate.httpStatus === 'number')
            return candidate.httpStatus
        if (typeof candidate.data?.status === 'number') {
            return candidate.data.status
        }
        const code = candidate.code ?? candidate.data?.code
        switch (code) {
            case 'UNAUTHORIZED':
                return 401
            case 'FORBIDDEN':
                return 403
            case 'NOT_FOUND':
                return 404
            case 'BAD_REQUEST':
            case 'VALIDATION_ERROR':
                return 400
            case 'CONFLICT':
                return 409
            default:
                return 500
        }
    }
    return 500
}
