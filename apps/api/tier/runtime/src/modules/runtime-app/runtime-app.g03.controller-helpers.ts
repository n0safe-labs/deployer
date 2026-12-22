import { Effect } from 'effect'

import {
    RUNTIME_REQUEST_ID_HEADER,
    RUNTIME_TRACEPARENT_HEADER,
    WORKLOAD_ASSERTION_HEADER,
    type RuntimeScope,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    authenticateRuntimeAppRequest,
    failRuntimeAppAuth,
    type RuntimeAppAuthErrorBuilders,
} from './runtime-app.auth'

export const G03_DELEGATED_REASON =
    'the node agent signs the short-lived workload delegation assertion; this domain verifies its signature, audience, expiry, request/trace binding and required workload scope, then serves only the workload\u2019s own tenant data'

function headerOf(context: unknown, name: string): string | null {
    if (context === null || typeof context !== 'object') return null
    const request: unknown = Reflect.get(context, 'request')
    if (request === null || typeof request !== 'object') return null
    const headers: unknown = Reflect.get(request, 'headers')
    if (headers === null || headers === undefined) return null
    if (typeof (headers as { get?: unknown }).get === 'function') {
        const value = (headers as { get(name: string): string | null }).get(
            name
        )
        return typeof value === 'string' && value.length > 0 ? value : null
    }
    if (typeof headers !== 'object') return null
    const record = headers as Record<string, unknown>
    let value: unknown = record[name]
    if (value === undefined) value = record[name.toLowerCase()]
    if (value === undefined) {
        const matchingKey = Object.keys(record).find(
            (key) => key.toLowerCase() === name.toLowerCase()
        )
        if (matchingKey !== undefined) value = record[matchingKey]
    }
    if (Array.isArray(value)) value = value[0]
    return typeof value === 'string' && value.length > 0 ? value : null
}

export function authorizeG03Request(
    context: unknown,
    errors: RuntimeAppAuthErrorBuilders,
    requiredScopes: readonly RuntimeScope[]
): Effect.Effect<WorkloadAssertionClaims, unknown, PlatformSecret> {
    return Effect.gen(function* () {
        const platformSecret = yield* PlatformSecret
        const secrets = yield* platformSecret.accepted()
        const result = authenticateRuntimeAppRequest({
            header: headerOf(context, WORKLOAD_ASSERTION_HEADER),
            secrets,
            audience: 'runtime',
            requiredScopes,
            headerRequestId: headerOf(context, RUNTIME_REQUEST_ID_HEADER),
            headerTraceparent: headerOf(context, RUNTIME_TRACEPARENT_HEADER),
        })
        if (!result.ok) return yield* failRuntimeAppAuth(errors, result)
        return result.claims
    })
}

/** Body-only RouteBuilder inputs may arrive directly or under `body`. */
export function bodyOf<T>(input: { readonly body: T }): T
export function bodyOf<T>(input: T): T
export function bodyOf(input: unknown): unknown {
    if (typeof input === 'object' && input !== null && 'body' in input) {
        const body = (input as { readonly body?: unknown }).body
        if (body !== undefined) return body
    }
    return input
}

/** Query inputs may arrive directly or under `query`. */
export function queryOf<T extends object>(input: unknown, fallback: T): T {
    if (typeof input !== 'object' || input === null) return fallback
    const record = input as { readonly query?: unknown }
    if (record.query !== undefined && record.query !== null) {
        return record.query as T
    }
    return input as T
}

/** Param inputs may arrive directly or under `params`. */
export function paramsOf<T extends object>(input: unknown, fallback: T): T {
    if (typeof input !== 'object' || input === null) return fallback
    const record = input as { readonly params?: unknown }
    if (record.params !== undefined && record.params !== null) {
        return record.params as T
    }
    return input as T
}
