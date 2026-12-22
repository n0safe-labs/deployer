import { Controller } from '@nestjs/common'
import { Effect, Option } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import { runtimeSecretsContract } from '@deployer/runtime-app-contracts'

import { RuntimeIdempotencyService } from '../services/runtime-idempotency.service'
import {
    RuntimeSecretWriteInvalidArgumentError,
    RuntimeSecretWriteService,
} from '../services/runtime-secret-write.service'
import { RuntimeUsageMeter } from '../services/runtime-usage-meter.service'

import {
    domainCallOf,
    headerValue,
    jsonBytesOf,
    mapRuntimeError,
    recordUsageBytes,
    runtimeError,
    runtimeGate,
    unwrapBody,
    type RuntimeErrorBuilders,
} from './runtime.controller'

function mapSecretWriteError(
    error: unknown,
    context: UnixContext,
    errors: RuntimeErrorBuilders
): unknown {
    if (error instanceof RuntimeSecretWriteInvalidArgumentError) {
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

/**
 * H03 node-agent procedures for app secret write/bind/revoke. Each procedure
 * requires the `secrets.write` scope through the runtime procedure registry,
 * maps the body to the runtime-domain route and replays through idempotency.
 * Responses never carry secret values; persisted idempotency records store the
 * body hash and the metadata-only response.
 */
@Controller()
export class RuntimeSecretWriteController {
    secretWrite() {
        return procedure(runtimeSecretsContract.write)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/secrets/write', 'POST')
                const body = unwrapBody(input)
                const service = yield* RuntimeSecretWriteService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'secrets.write',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                            persistResponse: true,
                        },
                        () => service.write(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapSecretWriteError(error, context, errors)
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

    secretBind() {
        return procedure(runtimeSecretsContract.bind)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(context, errors, '/v1/secrets/bind', 'POST')
                const body = unwrapBody(input)
                const service = yield* RuntimeSecretWriteService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'secrets.bind',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                            persistResponse: true,
                        },
                        () => service.bind(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapSecretWriteError(error, context, errors)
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

    secretRevoke() {
        return procedure(runtimeSecretsContract.revoke)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* runtimeGate(
                    context,
                    errors,
                    '/v1/secrets/revoke',
                    'POST'
                )
                const body = unwrapBody(input)
                const service = yield* RuntimeSecretWriteService
                const idempotency = yield* RuntimeIdempotencyService
                const result = yield* idempotency
                    .run(
                        {
                            workload: {
                                workloadId: context.workload.workloadId,
                                deploymentId: context.workload.deploymentId,
                            },
                            procedure: 'secrets.revoke',
                            key: headerValue(context, 'idempotency-key'),
                            body,
                            requestId: context.requestId,
                            persistResponse: true,
                        },
                        () => service.revoke(domainCallOf(context), body)
                    )
                    .pipe(
                        Effect.mapError((error) =>
                            mapSecretWriteError(error, context, errors)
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
