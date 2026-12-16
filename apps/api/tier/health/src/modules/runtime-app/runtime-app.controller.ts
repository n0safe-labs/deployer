import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    healthDomainAppContract,
    WORKLOAD_ASSERTION_HEADER,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import {
    HealthRuntimeAppService,
    RuntimeAppInvalidArgumentError,
    RuntimeAppUnavailableError,
    RuntimeHealthPayloadTooLargeError,
    RuntimeHealthUnsupportedRunnerError,
} from './runtime-app.service'
import {
    authenticateDomainAssertion,
    domainAppErrorOptions,
    failDomainAppAuth,
    type DomainAppErrorOptions,
} from './workload-assertion-auth'

import type {
    RuntimeHealthHistoryQueryInput,
    RuntimeHealthReportInput,
} from './health-report.model'

const DELEGATION_REASON =
    'the node agent forwards a signed workload delegation assertion; the domain verifies it and serves only the workload own data'

const UNAVAILABLE_MESSAGE = 'Domain app resource is unavailable'

type PayloadTooLargeOptions = {
    readonly message: string
    readonly data: {
        readonly statusCode: 413
        readonly code: 'RESOURCE_EXHAUSTED'
        readonly message: string
        readonly reason: 'payload_too_large'
        readonly orpcCode: 'PAYLOAD_TOO_LARGE'
        readonly requestId: string
        readonly details: { readonly reason: 'payload_too_large' }
    }
}

type HealthErrorBuilders = {
    readonly UNAVAILABLE: (options: DomainAppErrorOptions) => unknown
    readonly FAILED_PRECONDITION: (options: DomainAppErrorOptions) => unknown
    readonly INVALID_ARGUMENT: (options: DomainAppErrorOptions) => unknown
    readonly PAYLOAD_TOO_LARGE?: (options: PayloadTooLargeOptions) => unknown
}

function payloadTooLargeError(
    claims: WorkloadAssertionClaims,
    errors: HealthErrorBuilders,
    message: string
): unknown {
    const options: PayloadTooLargeOptions = {
        message,
        data: {
            statusCode: 413,
            code: 'RESOURCE_EXHAUSTED',
            message,
            reason: 'payload_too_large',
            orpcCode: 'PAYLOAD_TOO_LARGE',
            requestId: claims.requestId,
            details: { reason: 'payload_too_large' },
        },
    }
    const builder = errors.PAYLOAD_TOO_LARGE
    return builder !== undefined
        ? builder(options)
        : new ORPCError('PAYLOAD_TOO_LARGE', {
              message: options.message,
              data: options.data,
          })
}

function mapHealthServiceError(
    error: unknown,
    claims: WorkloadAssertionClaims,
    errors: HealthErrorBuilders
): unknown {
    if (error instanceof RuntimeAppUnavailableError) {
        return errors.UNAVAILABLE(
            domainAppErrorOptions(
                'UNAVAILABLE',
                'domain_unavailable',
                UNAVAILABLE_MESSAGE
            )
        )
    }
    if (error instanceof RuntimeHealthUnsupportedRunnerError) {
        return errors.FAILED_PRECONDITION(
            domainAppErrorOptions(
                'FAILED_PRECONDITION',
                'unsupported_runner',
                'Health report runner is not supported'
            )
        )
    }
    if (error instanceof RuntimeHealthPayloadTooLargeError) {
        return payloadTooLargeError(claims, errors, error.message)
    }
    if (error instanceof RuntimeAppInvalidArgumentError) {
        return errors.INVALID_ARGUMENT(
            domainAppErrorOptions(
                'INVALID_ARGUMENT',
                error.reason,
                error.message
            )
        )
    }
    return errors.UNAVAILABLE(
        domainAppErrorOptions(
            'UNAVAILABLE',
            'domain_unavailable',
            UNAVAILABLE_MESSAGE
        )
    )
}

@Controller()
export class HealthRuntimeAppController {
    @Implement(healthDomainAppContract.context)
    context() {
        return procedure(healthDomainAppContract.context)
            .use(accessDelegated(DELEGATION_REASON))
            .effect(function* ({ context, errors }) {
                const secret = yield* PlatformSecret
                const accepted = yield* secret.accepted()
                const auth = authenticateDomainAssertion({
                    header: context.request.headers.get(
                        WORKLOAD_ASSERTION_HEADER
                    ),
                    secrets: accepted,
                    audience: 'health',
                    requiredScopes: [],
                    headerRequestId:
                        context.request.headers.get('x-request-id'),
                    headerTraceparent:
                        context.request.headers.get('traceparent'),
                })
                if (!auth.ok) {
                    return yield* failDomainAppAuth(errors, auth)
                }
                const service = yield* HealthRuntimeAppService
                return yield* service.context(auth.claims)
            })
    }

    @Implement(healthDomainAppContract.service)
    service() {
        return procedure(healthDomainAppContract.service)
            .use(accessDelegated(DELEGATION_REASON))
            .effect(function* ({ context, errors }) {
                const secret = yield* PlatformSecret
                const accepted = yield* secret.accepted()
                const auth = authenticateDomainAssertion({
                    header: context.request.headers.get(
                        WORKLOAD_ASSERTION_HEADER
                    ),
                    secrets: accepted,
                    audience: 'health',
                    requiredScopes: ['identity'],
                    headerRequestId:
                        context.request.headers.get('x-request-id'),
                    headerTraceparent:
                        context.request.headers.get('traceparent'),
                })
                if (!auth.ok) {
                    return yield* failDomainAppAuth(errors, auth)
                }
                const service = yield* HealthRuntimeAppService
                return yield* service
                    .service(auth.claims)
                    .pipe(
                        Effect.mapError(() =>
                            errors.UNAVAILABLE(
                                domainAppErrorOptions(
                                    'UNAVAILABLE',
                                    'domain_unavailable',
                                    UNAVAILABLE_MESSAGE
                                )
                            )
                        )
                    )
            })
    }

    @Implement(healthDomainAppContract.report)
    report() {
        return procedure(healthDomainAppContract.report)
            .use(accessDelegated(DELEGATION_REASON))
            .effect(function* ({ input, context, errors }) {
                const secret = yield* PlatformSecret
                const accepted = yield* secret.accepted()
                const auth = authenticateDomainAssertion({
                    header: context.request.headers.get(
                        WORKLOAD_ASSERTION_HEADER
                    ),
                    secrets: accepted,
                    audience: 'health',
                    requiredScopes: ['health.report'],
                    headerRequestId:
                        context.request.headers.get('x-request-id'),
                    headerTraceparent:
                        context.request.headers.get('traceparent'),
                })
                if (!auth.ok) {
                    return yield* failDomainAppAuth(errors, auth)
                }
                const claims = auth.claims
                const body =
                    typeof input === 'object' &&
                    'body' in input &&
                    (input as { readonly body?: unknown }).body !== undefined
                        ? (input as { readonly body: RuntimeHealthReportInput })
                              .body
                        : input
                const service = yield* HealthRuntimeAppService
                return yield* service
                    .report(claims, body)
                    .pipe(
                        Effect.mapError((error) =>
                            mapHealthServiceError(error, claims, errors)
                        )
                    )
            })
    }

    @Implement(healthDomainAppContract.history)
    history() {
        return procedure(healthDomainAppContract.history)
            .use(accessDelegated(DELEGATION_REASON))
            .effect(function* ({ input, context, errors }) {
                const secret = yield* PlatformSecret
                const accepted = yield* secret.accepted()
                const auth = authenticateDomainAssertion({
                    header: context.request.headers.get(
                        WORKLOAD_ASSERTION_HEADER
                    ),
                    secrets: accepted,
                    audience: 'health',
                    requiredScopes: ['health.read'],
                    headerRequestId:
                        context.request.headers.get('x-request-id'),
                    headerTraceparent:
                        context.request.headers.get('traceparent'),
                })
                if (!auth.ok) {
                    return yield* failDomainAppAuth(errors, auth)
                }
                const claims = auth.claims
                const query =
                    typeof input === 'object' &&
                    'query' in input &&
                    (input as { readonly query?: unknown }).query !== undefined
                        ? (
                              input as {
                                  readonly query: RuntimeHealthHistoryQueryInput
                              }
                          ).query
                        : (input as RuntimeHealthHistoryQueryInput)
                const service = yield* HealthRuntimeAppService
                return yield* service
                    .history(claims, query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapHealthServiceError(error, claims, errors)
                        )
                    )
            })
    }
}
