import { Controller } from '@nestjs/common'
import { Effect, Option } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import type { RuntimeScope } from '@deployer/runtime-app-contracts'
import {
    PLATFORM_SECRET_BINDING_FEATURE,
    PLATFORM_SECRET_BINDING_METADATA_SCOPE,
    PLATFORM_SECRET_BINDING_READ_SCOPE,
    runtimeStepUpIssueInputSchema,
    secretBindingResolveContract,
    secretBindingsListContract,
    runtimeStepUpIssueContract,
} from '@deployer/runtime-app-contracts/modules/platform-secret-bindings/index'

import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import {
    RuntimePlatformSecretBindingsInvalidArgumentError,
    RuntimePlatformSecretBindingsService,
} from '../services/runtime-platform-secret-bindings.service'
import { RuntimeUsageMeter } from '../services/runtime-usage-meter.service'
import { RuntimeService, type RuntimeInfo } from '../services/runtime.service'

import {
    domainCallOf,
    featureUnsupported,
    headerValue,
    jsonBytesOf,
    mapRuntimeError,
    recordUsageBytes,
    runtimeError,
    scopeDeniedMessage,
    unwrapBody,
    type RuntimeErrorBuilders,
} from './runtime.controller'

function gateRuntime(
    context: UnixContext,
    errors: RuntimeErrorBuilders,
    scope: RuntimeScope
): Effect.Effect<RuntimeInfo, unknown, RuntimeService> {
    if (!context.workload.scopes.includes(scope)) {
        return Effect.fail(
            errors.PERMISSION_DENIED(
                runtimeError(context, {
                    statusCode: 403,
                    code: 'PERMISSION_DENIED',
                    message: scopeDeniedMessage(scope),
                    reason: 'scope_missing',
                    details: { scope },
                })
            )
        )
    }
    return Effect.gen(function* () {
        const runtime = yield* RuntimeService
        const info = yield* runtime.info()
        if (
            !(info.features as readonly string[]).includes(
                PLATFORM_SECRET_BINDING_FEATURE
            )
        ) {
            return yield* Effect.fail(
                errors.FAILED_PRECONDITION(
                    featureUnsupported(
                        PLATFORM_SECRET_BINDING_FEATURE,
                        info,
                        context
                    )
                )
            )
        }
        return info
    })
}

function mapBindingsError(
    error: unknown,
    context: UnixContext,
    errors: RuntimeErrorBuilders
): unknown {
    if (error instanceof RuntimePlatformSecretBindingsInvalidArgumentError) {
        return errors.INVALID_ARGUMENT(
            runtimeError(context, {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                message: error.message,
                reason: error.reason,
            })
        )
    }
    return mapRuntimeError(error, context, errors)
}

/** Workload runtime door: platform-secret bindings and step-up proofs. */
@Controller()
export class RuntimePlatformSecretBindingsController {
    secretBindingsList() {
        return procedure(secretBindingsListContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* gateRuntime(
                    context,
                    errors,
                    PLATFORM_SECRET_BINDING_METADATA_SCOPE
                )
                const service = yield* RuntimePlatformSecretBindingsService
                const result = yield* service
                    .list(domainCallOf(context), input.query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapBindingsError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    0,
                    jsonBytesOf(result)
                )
                return result
            })
    }

    secretBindingResolve() {
        return procedure(secretBindingResolveContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* gateRuntime(
                    context,
                    errors,
                    PLATFORM_SECRET_BINDING_READ_SCOPE
                )
                const body = unwrapBody(input)
                const service = yield* RuntimePlatformSecretBindingsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'secretBindings.resolve',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                            persistResponse: false,
                        },
                        () => service.resolve(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapBindingsError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }

    stepUpIssue() {
        return procedure(runtimeStepUpIssueContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                const body = unwrapBody(input)
                const parsed = runtimeStepUpIssueInputSchema.safeParse(body)
                if (!parsed.success) {
                    return yield* Effect.fail(
                        errors.INVALID_ARGUMENT(
                            runtimeError(context, {
                                statusCode: 400,
                                code: 'INVALID_ARGUMENT',
                                message: 'Step-up issue request is invalid',
                                reason: 'invalid_step_up_input',
                            })
                        )
                    )
                }
                const requiredScope: RuntimeScope =
                    parsed.data.action === 'secret.bind' ||
                    parsed.data.action === 'secret.write'
                        ? 'secrets.write'
                        : PLATFORM_SECRET_BINDING_READ_SCOPE
                yield* gateRuntime(context, errors, requiredScope)
                const service = yield* RuntimePlatformSecretBindingsService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'stepUp.issue',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                            persistResponse: false,
                        },
                        () => service.issueStepUp(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapBindingsError(error, context, errors)
                        )
                    )
                const meter = yield* Effect.serviceOption(RuntimeUsageMeter)
                recordUsageBytes(
                    Option.isSome(meter) ? meter.value : undefined,
                    context,
                    jsonBytesOf(body),
                    jsonBytesOf(result.value)
                )
                return result.value
            })
    }
}
