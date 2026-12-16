import { Effect } from 'effect'

import {
    verifyWorkloadAssertion,
    type RuntimeScope,
    type WorkloadAssertionAudience,
    type WorkloadAssertionClaims,
    type WorkloadAssertionVerifyFailureReason,
} from '@deployer/runtime-app-contracts'

export type DomainAppErrorCode =
    | 'INVALID_ARGUMENT'
    | 'UNAUTHENTICATED'
    | 'PERMISSION_DENIED'
    | 'NOT_FOUND'
    | 'FAILED_PRECONDITION'
    | 'UNAVAILABLE'

export type DomainAppErrorOptions = {
    readonly message: string
    readonly data: {
        readonly statusCode: number
        readonly code: DomainAppErrorCode
        readonly message: string
        readonly orpcCode: DomainAppErrorCode
        readonly details: { readonly reason: string }
    }
}

const STATUS_BY_ERROR_CODE: Readonly<Record<DomainAppErrorCode, number>> = {
    INVALID_ARGUMENT: 400,
    UNAUTHENTICATED: 401,
    PERMISSION_DENIED: 403,
    NOT_FOUND: 404,
    FAILED_PRECONDITION: 412,
    UNAVAILABLE: 503,
}

/** Canonical contract error options carrying a safe `reason` and no secrets. */
export function domainAppErrorOptions(
    code: DomainAppErrorCode,
    reason: string,
    message: string
): DomainAppErrorOptions {
    return {
        message,
        data: {
            statusCode: STATUS_BY_ERROR_CODE[code],
            code,
            message,
            orpcCode: code,
            details: { reason },
        },
    }
}

export type DomainAssertionAuthFailureCode =
    'UNAUTHENTICATED' | 'PERMISSION_DENIED' | 'UNAVAILABLE'

export type DomainAssertionAuthFailure = {
    readonly ok: false
    readonly code: DomainAssertionAuthFailureCode
    readonly statusCode: 401 | 403 | 503
    readonly reason: string
    readonly message: string
}

export type DomainAssertionAuthSuccess = {
    readonly ok: true
    readonly claims: WorkloadAssertionClaims
}

export type DomainAssertionAuthResult =
    DomainAssertionAuthSuccess | DomainAssertionAuthFailure

export type AuthenticateDomainAssertionInput = {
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
): DomainAssertionAuthFailure {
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
 * a failure message or reason. The platform secret ring is supplied by
 * `PlatformSecret.accepted()` so rotation overlap works.
 */
export function authenticateDomainAssertion(
    input: AuthenticateDomainAssertionInput
): DomainAssertionAuthResult {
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

export type DomainAppAuthErrorBuilders = {
    readonly UNAUTHENTICATED: (options: DomainAppErrorOptions) => unknown
    readonly PERMISSION_DENIED: (options: DomainAppErrorOptions) => unknown
    readonly UNAVAILABLE: (options: DomainAppErrorOptions) => unknown
}

/** Convert a failed auth result into the matching declared contract error. */
export function failDomainAppAuth(
    errors: DomainAppAuthErrorBuilders,
    failure: DomainAssertionAuthFailure
): Effect.Effect<never, unknown> {
    const options = domainAppErrorOptions(
        failure.code,
        failure.reason,
        failure.message
    )
    switch (failure.code) {
        case 'UNAUTHENTICATED':
            return Effect.fail(errors.UNAUTHENTICATED(options))
        case 'PERMISSION_DENIED':
            return Effect.fail(errors.PERMISSION_DENIED(options))
        case 'UNAVAILABLE':
            return Effect.fail(errors.UNAVAILABLE(options))
    }
}
