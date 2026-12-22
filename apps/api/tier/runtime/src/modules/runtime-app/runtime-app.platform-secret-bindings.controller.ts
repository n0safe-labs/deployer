import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import type {
    RuntimeScope,
    WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import {
    domainAppSecretBindingResolveContract,
    domainAppSecretBindingsListContract,
    domainAppStepUpIssueContract,
    runtimeStepUpIssueInputSchema,
} from '@deployer/runtime-app-contracts/modules/platform-secret-bindings/index'

import type { RuntimeAppAuthErrorBuilders } from './runtime-app.auth'
import {
    G03_DELEGATED_REASON,
    authorizeG03Request,
    bodyOf,
    queryOf,
} from './runtime-app.g03.controller-helpers'
import {
    RuntimeAppPlatformSecretBindingsError,
    RuntimeAppPlatformSecretBindingsService,
} from './runtime-app.platform-secret-bindings.service'
import {
    RuntimeAppStepUpError,
    RuntimeAppStepUpService,
} from './runtime-app.step-up.service'

const LIST_SCOPES = [
    'secrets.metadata',
] as const satisfies readonly RuntimeScope[]
const READ_SCOPES = ['secrets.read'] as const satisfies readonly RuntimeScope[]

const DELEGATED_REASON =
    'the node agent signs the short-lived workload delegation assertion; this domain verifies its signature, audience, expiry, request/trace binding and required workload scope, then serves only the workload\u2019s own tenant bindings and step-up-gated secret resolution'

type ErrorPayload = {
    readonly statusCode: number
    readonly code:
        | 'INVALID_ARGUMENT'
        | 'UNAUTHENTICATED'
        | 'PERMISSION_DENIED'
        | 'NOT_FOUND'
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

type ErrorBuilders = {
    readonly INVALID_ARGUMENT: (options: ContractErrorOptions) => unknown
    readonly UNAUTHENTICATED: (options: ContractErrorOptions) => unknown
    readonly PERMISSION_DENIED: (options: ContractErrorOptions) => unknown
    readonly NOT_FOUND: (options: ContractErrorOptions) => unknown
    readonly CONFLICT: (options: ContractErrorOptions) => unknown
    readonly FAILED_PRECONDITION: (options: ContractErrorOptions) => unknown
    readonly UNAVAILABLE: (options: ContractErrorOptions) => unknown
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
            details: {
                reason,
                ...extraDetails,
                ...(claims.traceparent === null
                    ? {}
                    : { traceparent: claims.traceparent }),
            },
        },
    }
}

function mapSecretBindingError(
    error: unknown,
    claims: WorkloadAssertionClaims,
    errors: ErrorBuilders
): unknown {
    if (
        !(error instanceof RuntimeAppPlatformSecretBindingsError) &&
        !(error instanceof RuntimeAppStepUpError)
    ) {
        return errors.UNAVAILABLE(
            errorOptions(
                claims,
                503,
                'UNAVAILABLE',
                'Runtime app secret binding service is unavailable',
                'runtime_app_unavailable'
            )
        )
    }
    const options = errorOptions(
        claims,
        error.statusCode,
        error.code,
        error.message,
        error.reason,
        error.details
    )
    switch (error.code) {
        case 'INVALID_ARGUMENT':
            return errors.INVALID_ARGUMENT(options)
        case 'PERMISSION_DENIED':
            return errors.PERMISSION_DENIED(options)
        case 'NOT_FOUND':
            return errors.NOT_FOUND(options)
        case 'CONFLICT':
            return errors.CONFLICT(options)
        case 'FAILED_PRECONDITION':
            return errors.FAILED_PRECONDITION(options)
        case 'UNAVAILABLE':
            return errors.UNAVAILABLE(options)
    }
}

/**
 * Runtime-domain H03 routes: platform-secret binding metadata, step-up proof
 * issuance and step-up-gated secret resolution. Values exist only in resolve
 * responses; audits, leases and errors never carry them.
 */
@Controller()
export class RuntimeAppPlatformSecretBindingsController {
    @Implement(domainAppSecretBindingsListContract)
    secretBindingsList() {
        return procedure(domainAppSecretBindingsListContract)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors as unknown as RuntimeAppAuthErrorBuilders,
                    LIST_SCOPES
                )
                const service = yield* RuntimeAppPlatformSecretBindingsService
                const builders = errors as unknown as ErrorBuilders
                return yield* service
                    .list(claims, queryOf(input?.query ?? {}, { limit: 20 }))
                    .pipe(
                        Effect.mapError((error) =>
                            mapSecretBindingError(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppSecretBindingResolveContract)
    secretBindingResolve() {
        return procedure(domainAppSecretBindingResolveContract)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors as unknown as RuntimeAppAuthErrorBuilders,
                    READ_SCOPES
                )
                const service = yield* RuntimeAppPlatformSecretBindingsService
                const builders = errors as unknown as ErrorBuilders
                return yield* service
                    .resolve(claims, bodyOf(input))
                    .pipe(
                        Effect.mapError((error) =>
                            mapSecretBindingError(error, claims, builders)
                        )
                    )
            })
    }

    @Implement(domainAppStepUpIssueContract)
    stepUpIssue() {
        return procedure(domainAppStepUpIssueContract)
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input, context, errors }) {
                const claims = yield* authorizeG03Request(
                    context,
                    errors as unknown as RuntimeAppAuthErrorBuilders,
                    []
                )
                const builders = errors as unknown as ErrorBuilders
                const parsed = runtimeStepUpIssueInputSchema.safeParse(
                    bodyOf(input)
                )
                if (!parsed.success) {
                    return yield* Effect.fail(
                        mapSecretBindingError(
                            new RuntimeAppPlatformSecretBindingsError(
                                400,
                                'INVALID_ARGUMENT',
                                'invalid_step_up_input',
                                'Step-up issue request is invalid'
                            ),
                            claims,
                            builders
                        )
                    )
                }
                const requiredScope: RuntimeScope =
                    parsed.data.action === 'secret.bind' ||
                    parsed.data.action === 'secret.write'
                        ? 'secrets.write'
                        : 'secrets.read'
                if (!claims.scopes.includes(requiredScope)) {
                    return yield* Effect.fail(
                        mapSecretBindingError(
                            new RuntimeAppPlatformSecretBindingsError(
                                403,
                                'PERMISSION_DENIED',
                                'scope_missing',
                                `Workload token lacks required scope: ${requiredScope}`,
                                { scope: requiredScope }
                            ),
                            claims,
                            builders
                        )
                    )
                }
                const stepUp = yield* RuntimeAppStepUpService
                return yield* stepUp
                    .issue(claims, parsed.data)
                    .pipe(
                        Effect.mapError((error) =>
                            mapSecretBindingError(error, claims, builders)
                        )
                    )
            })
    }
}
