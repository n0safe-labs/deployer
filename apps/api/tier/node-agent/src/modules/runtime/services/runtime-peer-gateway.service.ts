import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type { WorkloadPrincipal } from '@deployer/effect-unix'
import { apiServiceUrl } from '@deployer/env'
import {
    WORKLOAD_ASSERTION_HEADER,
    accessLogResponseSchema,
    accessLogSourcesResponseSchema,
    peerAssertionMintOutputSchema,
    peerAssertionVerifyOutputSchema,
    signWorkloadAssertion,
    type AccessLogQuery,
    type AccessLogResponse,
    type AccessLogSourcesResponse,
    type PeerAssertionMintInput,
    type PeerAssertionMintOutput,
    type PeerAssertionVerifyInput,
    type PeerAssertionVerifyOutput,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

type NodeStateLike = {
    readonly state: () => Effect.Effect<
        {
            readonly config: {
                readonly platformSecret: string | null
            } | null
        },
        unknown
    >
}

export type RuntimePeerCall = {
    readonly workload: WorkloadPrincipal
    readonly requestId: string
    readonly traceparent: string | null
}

export type RuntimePeerGatewayErrorCode =
    | 'INVALID_ARGUMENT'
    | 'UNAUTHENTICATED'
    | 'PERMISSION_DENIED'
    | 'NOT_FOUND'
    | 'CONFLICT'
    | 'FAILED_PRECONDITION'
    | 'UNAVAILABLE'

export class RuntimePeerGatewayError extends Error {
    constructor(
        readonly code: RuntimePeerGatewayErrorCode,
        readonly statusCode: number,
        readonly reason: string,
        message: string,
        readonly details: Record<string, unknown> = {}
    ) {
        super(message)
        this.name = 'RuntimePeerGatewayError'
    }
}

export type RuntimePeerGatewayOptions = {
    readonly origin?: string
    readonly fetchImpl?: FetchLike
    readonly timeoutMs?: number
    readonly now?: () => number
}

export type RuntimePeerGatewayShape = {
    readonly mintAssertion: (
        call: RuntimePeerCall,
        input: PeerAssertionMintInput
    ) => Effect.Effect<
        PeerAssertionMintOutput,
        RuntimePeerGatewayError,
        NodeState
    >
    readonly verifyAssertion: (
        call: RuntimePeerCall,
        input: PeerAssertionVerifyInput
    ) => Effect.Effect<
        PeerAssertionVerifyOutput,
        RuntimePeerGatewayError,
        NodeState
    >
    readonly queryAccessLog: (
        call: RuntimePeerCall,
        query: AccessLogQuery
    ) => Effect.Effect<AccessLogResponse, RuntimePeerGatewayError, NodeState>
    readonly queryAccessLogSources?: (
        call: RuntimePeerCall
    ) => Effect.Effect<
        AccessLogSourcesResponse,
        RuntimePeerGatewayError,
        NodeState
    >
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function firstString(...values: readonly unknown[]): string | undefined {
    for (const value of values) {
        if (typeof value === 'string' && value !== '') return value
    }
    return undefined
}

function errorFromHttp(
    status: number,
    parsed: unknown
): RuntimePeerGatewayError {
    const root = isRecord(parsed) ? parsed : undefined
    const data = isRecord(root?.data) ? root.data : undefined
    const details = isRecord(data?.details)
        ? data.details
        : isRecord(root?.details)
          ? root.details
          : undefined
    const reason =
        firstString(
            data?.reason,
            details?.reason,
            root?.reason,
            isRecord(root?.error) && isRecord(root.error.data)
                ? root.error.data.reason
                : undefined
        ) ?? 'domain_error'
    const message =
        firstString(data?.message, root?.message, root?.error) ??
        'Runtime peer domain request failed'
    const code: RuntimePeerGatewayErrorCode =
        status === 400
            ? 'INVALID_ARGUMENT'
            : status === 401
              ? 'UNAUTHENTICATED'
              : status === 403
                ? 'PERMISSION_DENIED'
                : status === 404
                  ? 'NOT_FOUND'
                  : status === 409
                    ? 'CONFLICT'
                    : status === 412
                      ? 'FAILED_PRECONDITION'
                      : 'UNAVAILABLE'
    const safeDetails: Record<string, unknown> = {
        ...(details ?? {}),
        reason,
    }
    if (
        typeof details?.dependency === 'string' &&
        typeof details.manualPath === 'string'
    ) {
        safeDetails.dependency = details.dependency
        safeDetails.manualPath = details.manualPath
    }
    if (typeof details?.retryable === 'boolean') {
        safeDetails.retryable = details.retryable
    }
    return new RuntimePeerGatewayError(
        code,
        status,
        reason,
        message,
        safeDetails
    )
}

export class RuntimePeerGatewayImpl implements RuntimePeerGatewayShape {
    private readonly origin: string
    private readonly fetchImpl: FetchLike
    private readonly timeoutMs: number
    private readonly now: () => number

    constructor(options: RuntimePeerGatewayOptions = {}) {
        const configured = options.origin?.trim()
        // eslint-disable-next-line turbo/no-undeclared-env-vars -- domain origin input
        const fromEnv = process.env.DEPLOYER_APP_ORIGIN_RUNTIME?.trim()
        const raw =
            configured !== undefined && configured !== ''
                ? configured
                : fromEnv !== undefined && fromEnv !== ''
                  ? fromEnv
                  : apiServiceUrl('runtime')
        this.origin = raw.replace(/\/+$/u, '')
        this.fetchImpl =
            options.fetchImpl ??
            ((input, init) => globalThis.fetch(input, init))
        this.timeoutMs = options.timeoutMs ?? 5_000
        this.now = options.now ?? (() => Date.now())
    }

    private mintDomainAssertion(
        call: RuntimePeerCall
    ): Effect.Effect<string, RuntimePeerGatewayError, NodeState> {
        return Effect.gen({ self: this }, function* () {
            const nodeState = yield* NodeState
            const state = yield* (nodeState as unknown as NodeStateLike)
                .state()
                .pipe(
                    Effect.mapError(
                        () =>
                            new RuntimePeerGatewayError(
                                'UNAVAILABLE',
                                503,
                                'node_state_unavailable',
                                'Node state is unavailable'
                            )
                    )
                )
            const secret = state.config?.platformSecret
            if (typeof secret !== 'string' || secret.trim() === '') {
                return yield* Effect.fail(
                    new RuntimePeerGatewayError(
                        'UNAVAILABLE',
                        503,
                        'missing_platform_secret',
                        'Platform secret is unavailable'
                    )
                )
            }
            const workload = call.workload
            const organizationId = workload.organizationId
            const environmentId = workload.environmentId
            if (
                typeof organizationId !== 'string' ||
                organizationId.trim() === '' ||
                typeof environmentId !== 'string' ||
                environmentId.trim() === ''
            ) {
                return yield* Effect.fail(
                    new RuntimePeerGatewayError(
                        'UNAVAILABLE',
                        503,
                        'missing_workload_identity',
                        'Workload identity is incomplete'
                    )
                )
            }
            try {
                return signWorkloadAssertion(
                    secret,
                    {
                        aud: 'runtime',
                        sub: workload.workloadId,
                        serviceId: workload.serviceId,
                        deploymentId: workload.deploymentId,
                        node: workload.node,
                        projectId: workload.projectId,
                        organizationId,
                        environment: workload.environment,
                        environmentId,
                        scopes: ['identity'],
                        jti: randomUUID(),
                        requestId: call.requestId,
                        traceparent: call.traceparent,
                    },
                    Math.floor(this.now() / 1000)
                )
            } catch {
                return yield* Effect.fail(
                    new RuntimePeerGatewayError(
                        'UNAVAILABLE',
                        503,
                        'assertion_signing_failed',
                        'Workload delegation assertion could not be signed'
                    )
                )
            }
        })
    }

    private requestJson<T>(
        call: RuntimePeerCall,
        options: {
            readonly path: string
            readonly method?: 'GET' | 'POST'
            readonly body?: unknown
            readonly query?: Readonly<
                Record<string, string | number | undefined>
            >
            readonly parse: (
                value: unknown
            ) =>
                | { readonly success: true; readonly data: T }
                | { readonly success: false }
        }
    ): Effect.Effect<T, RuntimePeerGatewayError, NodeState> {
        return Effect.gen({ self: this }, function* () {
            const assertion = yield* this.mintDomainAssertion(call)
            const headers: Record<string, string> = {
                accept: 'application/json',
                [WORKLOAD_ASSERTION_HEADER]: assertion,
                'x-request-id': call.requestId,
            }
            if (
                typeof call.traceparent === 'string' &&
                call.traceparent.trim() !== ''
            ) {
                headers.traceparent = call.traceparent
            }
            const method = options.method ?? 'GET'
            let body: string | undefined
            if (method === 'POST') {
                headers['content-type'] = 'application/json'
                const serialized: unknown = JSON.stringify(options.body)
                body = typeof serialized === 'string' ? serialized : undefined
                if (body === undefined) {
                    return yield* Effect.fail(
                        new RuntimePeerGatewayError(
                            'UNAVAILABLE',
                            503,
                            'invalid_request',
                            'Request could not be encoded'
                        )
                    )
                }
            }
            const search = new URLSearchParams()
            for (const [key, value] of Object.entries(options.query ?? {})) {
                if (value === undefined) continue
                search.set(key, String(value))
            }
            const encoded = search.toString()
            const url = `${this.origin}${options.path}${encoded === '' ? '' : `?${encoded}`}`
            const response = yield* Effect.tryPromise({
                try: async () =>
                    this.fetchImpl(url, {
                        method,
                        headers,
                        ...(body === undefined ? {} : { body }),
                        signal: AbortSignal.timeout(this.timeoutMs),
                        redirect: 'error',
                    }),
                catch: () =>
                    new RuntimePeerGatewayError(
                        'UNAVAILABLE',
                        503,
                        'runtime_domain_unavailable',
                        'Runtime domain is unreachable'
                    ),
            })
            const text = yield* Effect.tryPromise({
                try: async (signal) => {
                    signal.throwIfAborted()
                    const result = await response.text()
                    signal.throwIfAborted()
                    return result
                },
                catch: () =>
                    new RuntimePeerGatewayError(
                        'UNAVAILABLE',
                        503,
                        'runtime_domain_unavailable',
                        'Runtime domain response could not be read'
                    ),
            })
            let parsed: unknown = null
            if (text.trim() !== '') {
                try {
                    parsed = JSON.parse(text)
                } catch {
                    parsed = null
                }
            }
            if (!response.ok) {
                return yield* Effect.fail(
                    errorFromHttp(response.status, parsed)
                )
            }
            const validated = options.parse(parsed)
            if (!validated.success) {
                return yield* Effect.fail(
                    new RuntimePeerGatewayError(
                        'UNAVAILABLE',
                        503,
                        'invalid_domain_response',
                        'Runtime domain returned an unexpected response'
                    )
                )
            }
            return validated.data
        })
    }

    mintAssertion(
        call: RuntimePeerCall,
        input: PeerAssertionMintInput
    ): ReturnType<RuntimePeerGatewayShape['mintAssertion']> {
        return this.requestJson(call, {
            path: '/app/v1/runtime/peer/assertion',
            method: 'POST',
            body: input,
            parse: (value) => peerAssertionMintOutputSchema.safeParse(value),
        })
    }

    verifyAssertion(
        call: RuntimePeerCall,
        input: PeerAssertionVerifyInput
    ): ReturnType<RuntimePeerGatewayShape['verifyAssertion']> {
        return this.requestJson(call, {
            path: '/app/v1/runtime/peer/verify',
            method: 'POST',
            body: input,
            parse: (value) => peerAssertionVerifyOutputSchema.safeParse(value),
        })
    }

    queryAccessLog(
        call: RuntimePeerCall,
        query: AccessLogQuery
    ): ReturnType<RuntimePeerGatewayShape['queryAccessLog']> {
        return this.requestJson(call, {
            path: '/app/v1/runtime/access-log',
            query: {
                source: query.source,
                window: query.window,
                limit: query.limit,
                ...(query.hostname === undefined
                    ? {}
                    : { hostname: query.hostname }),
                ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
            },
            parse: (value) => accessLogResponseSchema.safeParse(value),
        })
    }

    queryAccessLogSources(
        call: RuntimePeerCall
    ): ReturnType<
        NonNullable<RuntimePeerGatewayShape['queryAccessLogSources']>
    > {
        return this.requestJson(call, {
            path: '/app/v1/runtime/access-log/sources',
            method: 'GET',
            parse: (value) => accessLogSourcesResponseSchema.safeParse(value),
        })
    }
}

export class RuntimePeerGateway extends Context.Service<
    RuntimePeerGateway,
    RuntimePeerGatewayShape
>()('node-agent/RuntimePeerGateway') {
    static readonly live = RuntimePeerGatewayImpl
}
