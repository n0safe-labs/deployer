import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    RUNTIME_REQUEST_ID_HEADER,
    RUNTIME_TRACEPARENT_HEADER,
    WORKLOAD_ASSERTION_HEADER,
    runtimeDomainAppContract,
    type RuntimeScope,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    authenticateRuntimeAppRequest,
    failRuntimeAppAuth,
    type RuntimeAppAuthErrorBuilders,
} from './runtime-app.auth'
import {
    RuntimeAppSecretsConflictError,
    RuntimeAppSecretsForbiddenError,
    RuntimeAppSecretsInvalidArgumentError,
    RuntimeAppSecretsNotFoundError,
    RuntimeAppSecretsPreconditionError,
    RuntimeAppSecretsService,
    RuntimeAppSecretsUnavailableError,
} from './runtime-app.secrets.service'

const DELEGATED_REASON =
    'the node agent signs the short-lived workload delegation assertion; this domain verifies its signature, audience, expiry, request/trace binding and required workload scope, then serves only the workload\u2019s own tenant secret metadata and actions'

const SECRETS_LIST_SCOPES = [
    'secrets.metadata',
] as const satisfies readonly RuntimeScope[]
const SECRETS_READ_SCOPES = [
    'secrets.read',
] as const satisfies readonly RuntimeScope[]
const SECRETS_ROTATE_SCOPES = [
    'secrets.rotate',
] as const satisfies readonly RuntimeScope[]

type ErrorPayload = {
    readonly statusCode: number
    readonly code:
        | 'INVALID_ARGUMENT'
        | 'NOT_FOUND'
        | 'PERMISSION_DENIED'
        | 'CONFLICT'
        | 'FAILED_PRECONDITION'
        | 'UNAVAILABLE'
    readonly message: string
    readonly reason?: string
    readonly orpcCode: string
    readonly requestId?: string
    readonly details: Record<string, unknown>
}

type ContractErrorOptions = {
    readonly message: string
    readonly data: ErrorPayload
}

type SecretsErrorBuilders = {
    readonly UNAUTHENTICATED: (options: ContractErrorOptions) => unknown
    readonly PERMISSION_DENIED: (options: ContractErrorOptions) => unknown
    readonly UNAVAILABLE: (options: ContractErrorOptions) => unknown
    readonly NOT_FOUND: (options: ContractErrorOptions) => unknown
    readonly INVALID_ARGUMENT: (options: ContractErrorOptions) => unknown
    readonly FAILED_PRECONDITION: (options: ContractErrorOptions) => unknown
    readonly CONFLICT: (options: ContractErrorOptions) => unknown
}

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

function authorizeRequest(
    context: unknown,
    errors: SecretsErrorBuilders,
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
        if (!result.ok)
            return yield* failRuntimeAppAuth(
                errors as unknown as RuntimeAppAuthErrorBuilders,
                result
            )
        return result.claims
    })
}

function detailFields(
    claims: WorkloadAssertionClaims,
    reason: string,
    extra: Record<string, unknown> = {}
): Record<string, unknown> {
    return {
        reason,
        ...extra,
        ...(claims.traceparent === null
            ? {}
            : { traceparent: claims.traceparent }),
    }
}

function errorOptions(
    claims: WorkloadAssertionClaims,
    statusCode: number,
    code: ErrorPayload['code'],
    message: string,
    reason: string,
    extraDetails: Record<string, unknown> = {}
): ContractErrorOptions {
    return {
        message,
        data: {
            statusCode,
            code,
            reason,
            message,
            orpcCode: code,
            requestId: claims.requestId,
            details: detailFields(claims, reason, extraDetails),
        },
    }
}

function mapSecretsError(
    error: unknown,
    claims: WorkloadAssertionClaims,
    errors: SecretsErrorBuilders
): unknown {
    if (error instanceof RuntimeAppSecretsInvalidArgumentError) {
        return errors.INVALID_ARGUMENT(
            errorOptions(
                claims,
                400,
                'INVALID_ARGUMENT',
                error.message,
                error.reason
            )
        )
    }
    if (error instanceof RuntimeAppSecretsForbiddenError) {
        return errors.PERMISSION_DENIED(
            errorOptions(
                claims,
                403,
                'PERMISSION_DENIED',
                error.message,
                error.reason
            )
        )
    }
    if (error instanceof RuntimeAppSecretsNotFoundError) {
        return errors.NOT_FOUND(
            errorOptions(claims, 404, 'NOT_FOUND', error.message, error.reason)
        )
    }
    if (error instanceof RuntimeAppSecretsPreconditionError) {
        return errors.FAILED_PRECONDITION(
            errorOptions(
                claims,
                412,
                'FAILED_PRECONDITION',
                error.message,
                error.reason,
                error.details
            )
        )
    }
    if (error instanceof RuntimeAppSecretsConflictError) {
        return errors.CONFLICT(
            errorOptions(claims, 409, 'CONFLICT', error.message, error.reason)
        )
    }
    if (error instanceof RuntimeAppSecretsUnavailableError) {
        return errors.UNAVAILABLE(
            errorOptions(
                claims,
                503,
                'UNAVAILABLE',
                error.message,
                error.reason,
                error.details
            )
        )
    }
    return errors.UNAVAILABLE(
        errorOptions(
            claims,
            503,
            'UNAVAILABLE',
            'Runtime app service is unavailable',
            'runtime_app_unavailable'
        )
    )
}

function bodyOf<T>(input: T): T {
    return typeof input === 'object' &&
        input !== null &&
        'body' in input &&
        (input as { readonly body?: unknown }).body !== undefined
        ? (input as { readonly body: T }).body
        : input
}

/**
 * Runtime-domain app secret routes served for delegated workloads.
 *
 * Each procedure authenticates the workload assertion itself and declares
 * exactly one access middleware. Secret values are only returned by the single
 * `secretRead` procedure; metadata, leases and audit rows never carry values.
 */
@Controller()
export class RuntimeAppSecretsController {
    @Implement(runtimeDomainAppContract.secrets)
    secrets() {
        return procedure(runtimeDomainAppContract.secrets)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    SECRETS_LIST_SCOPES
                )
                const service = yield* RuntimeAppSecretsService
                return yield* service
                    .list(claims, input.query ?? {})
                    .pipe(
                        Effect.mapError((error) =>
                            mapSecretsError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.secretRead)
    secretRead() {
        return procedure(runtimeDomainAppContract.secretRead)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    SECRETS_READ_SCOPES
                )
                const service = yield* RuntimeAppSecretsService
                return yield* service
                    .read(claims, bodyOf(input))
                    .pipe(
                        Effect.mapError((error) =>
                            mapSecretsError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(runtimeDomainAppContract.secretRotate)
    secretRotate() {
        return procedure(runtimeDomainAppContract.secretRotate)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeRequest(
                    context,
                    errors,
                    SECRETS_ROTATE_SCOPES
                )
                const service = yield* RuntimeAppSecretsService
                return yield* service
                    .rotate(claims, bodyOf(input))
                    .pipe(
                        Effect.mapError((error) =>
                            mapSecretsError(error, claims, errors)
                        )
                    )
            })
    }
}
