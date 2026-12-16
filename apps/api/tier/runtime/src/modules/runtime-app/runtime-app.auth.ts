import { Effect } from 'effect'

import {
    verifyWorkloadAssertion,
    type RuntimeScope,
    type WorkloadAssertionAudience,
    type WorkloadAssertionClaims,
    type WorkloadAssertionVerifyFailureReason,
} from '@deployer/runtime-app-contracts'

/** The audience domain app assertions must be addressed to. */
export const RUNTIME_APP_AUDIENCE = 'runtime' as const

export type RuntimeAppAuthFailureCode =
    'UNAUTHENTICATED' | 'PERMISSION_DENIED' | 'UNAVAILABLE'

export type RuntimeAppAuthFailure = {
    readonly ok: false
    readonly code: RuntimeAppAuthFailureCode
    readonly statusCode: 401 | 403 | 503
    readonly reason: string
    readonly message: string
}

export type RuntimeAppAuthSuccess = {
    readonly ok: true
    readonly claims: WorkloadAssertionClaims
}

export type RuntimeAppAuthResult = RuntimeAppAuthSuccess | RuntimeAppAuthFailure

export type AuthenticateRuntimeAppRequestInput = {
    readonly header: string | null | undefined
    readonly secrets: readonly string[]
    readonly audience: WorkloadAssertionAudience
    readonly requiredScopes: readonly RuntimeScope[]
    readonly headerRequestId?: string | null
    readonly headerTraceparent?: string | null
    readonly nowSeconds?: number
}

const ASSERTION_REASON_BY_VERIFY_FAILURE: Readonly<
    Record<WorkloadAssertionVerifyFailureReason, string>
> = {
    malformed: 'WORKLOAD_ASSERTION_MALFORMED',
    signature_invalid: 'WORKLOAD_ASSERTION_SIGNATURE_INVALID',
    wrong_audience: 'WORKLOAD_ASSERTION_WRONG_AUDIENCE',
    expired: 'WORKLOAD_ASSERTION_EXPIRED',
}

const ASSERTION_MESSAGE_BY_VERIFY_FAILURE: Readonly<
    Record<WorkloadAssertionVerifyFailureReason, string>
> = {
    malformed: 'Workload assertion is missing or malformed',
    signature_invalid: 'Workload assertion signature is invalid',
    wrong_audience: 'Workload assertion audience is invalid',
    expired: 'Workload assertion is expired',
}

function unauthenticated(
    reason: string,
    message: string
): RuntimeAppAuthFailure {
    return {
        ok: false,
        code: 'UNAUTHENTICATED',
        statusCode: 401,
        reason,
        message,
    }
}

function usableSecrets(secrets: readonly string[]): string[] {
    return secrets.filter(
        (secret): secret is string =>
            typeof secret === 'string' && secret.trim().length > 0
    )
}

/**
 * Authenticate one workload delegation assertion for a domain app route.
 *
 * Pure and fail-closed: no secret value, token or assertion is ever included in
 * a failure message or reason. The caller's platform secret ring is supplied by
 * `PlatformSecret.accepted()` (never `get()`), so rotation overlap works.
 */
export function authenticateRuntimeAppRequest(
    input: AuthenticateRuntimeAppRequestInput
): RuntimeAppAuthResult {
    const secrets = usableSecrets(input.secrets)
    if (secrets.length === 0) {
        return {
            ok: false,
            code: 'UNAVAILABLE',
            statusCode: 503,
            reason: 'platform_secret_unavailable',
            message: 'Platform secret is unavailable',
        }
    }

    const header = typeof input.header === 'string' ? input.header.trim() : ''
    if (header.length === 0) {
        return unauthenticated(
            'WORKLOAD_ASSERTION_MISSING',
            'Workload assertion is missing'
        )
    }

    const verified = verifyWorkloadAssertion(
        header,
        secrets,
        input.audience,
        input.nowSeconds
    )
    if (!verified.ok) {
        return unauthenticated(
            ASSERTION_REASON_BY_VERIFY_FAILURE[verified.reason],
            ASSERTION_MESSAGE_BY_VERIFY_FAILURE[verified.reason]
        )
    }
    const claims = verified.claims

    const requestIdHeader =
        typeof input.headerRequestId === 'string'
            ? input.headerRequestId.trim()
            : ''
    if (requestIdHeader.length > 0 && requestIdHeader !== claims.requestId) {
        return unauthenticated(
            'request_id_mismatch',
            'Request id does not match the workload assertion'
        )
    }

    const traceparentHeader =
        typeof input.headerTraceparent === 'string'
            ? input.headerTraceparent.trim()
            : ''
    if (
        traceparentHeader.length > 0 &&
        claims.traceparent !== null &&
        traceparentHeader !== claims.traceparent
    ) {
        return unauthenticated(
            'traceparent_mismatch',
            'Traceparent does not match the workload assertion'
        )
    }

    for (const scope of input.requiredScopes) {
        if (!claims.scopes.includes(scope)) {
            return {
                ok: false,
                code: 'PERMISSION_DENIED',
                statusCode: 403,
                reason: 'scope_missing',
                message: `Workload assertion lacks required scope: ${scope}`,
            }
        }
    }

    return { ok: true, claims }
}

export type RuntimeAppAuthErrorData = {
    readonly statusCode: number
    readonly code: RuntimeAppAuthFailureCode
    readonly message: string
    readonly orpcCode: RuntimeAppAuthFailureCode
    readonly details: { readonly reason: string }
}

export type RuntimeAppAuthErrorOptions = {
    readonly message: string
    readonly data: RuntimeAppAuthErrorData
}

/** The canonical contract error options (`{message, data}`) for an auth failure. */
export function runtimeAppAuthErrorOptions(
    failure: RuntimeAppAuthFailure
): RuntimeAppAuthErrorOptions {
    return {
        message: failure.message,
        data: {
            statusCode: failure.statusCode,
            code: failure.code,
            message: failure.message,
            orpcCode: failure.code,
            details: { reason: failure.reason },
        },
    }
}

export type RuntimeAppAuthErrorBuilders = {
    readonly UNAUTHENTICATED: (options: RuntimeAppAuthErrorOptions) => unknown
    readonly PERMISSION_DENIED: (options: RuntimeAppAuthErrorOptions) => unknown
    readonly UNAVAILABLE: (options: RuntimeAppAuthErrorOptions) => unknown
}

/** Convert a failed auth result into the matching declared contract error. */
export function failRuntimeAppAuth(
    errors: RuntimeAppAuthErrorBuilders,
    failure: RuntimeAppAuthFailure
): Effect.Effect<never, unknown> {
    const options = runtimeAppAuthErrorOptions(failure)
    switch (failure.code) {
        case 'UNAUTHENTICATED':
            return Effect.fail(errors.UNAUTHENTICATED(options))
        case 'PERMISSION_DENIED':
            return Effect.fail(errors.PERMISSION_DENIED(options))
        case 'UNAVAILABLE':
            return Effect.fail(errors.UNAVAILABLE(options))
    }
}
