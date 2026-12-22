import { Controller } from '@nestjs/common'
import { Effect, Option } from 'effect'

import type { UnixContext } from '@deployer/effect-unix'
import { procedure } from '@deployer/nest-effect'
import { runtimeStorageFreeSpaceContract } from '@deployer/runtime-app-contracts'

import {
    RuntimeStorageStatInvalidArgumentError,
    RuntimeStorageStatService,
} from '../services/runtime-storage-stat.service'
import { RuntimeUsageMeter } from '../services/runtime-usage-meter.service'
import { RuntimeService, type RuntimeInfo } from '../services/runtime.service'

import {
    domainCallOf,
    featureUnsupported,
    jsonBytesOf,
    mapRuntimeError,
    permissionDenied,
    recordUsageBytes,
    runtimeError,
    runtimeGate,
    scopeDeniedMessage,
    type RuntimeErrorBuilders,
} from './runtime.controller'

function gate(
    context: UnixContext,
    errors: RuntimeErrorBuilders
): Effect.Effect<RuntimeInfo, unknown, RuntimeService> {
    const path = '/v1/storage/free-space'
    try {
        return runtimeGate(context, errors, path, 'GET')
    } catch (error) {
        // ponytail: fallback until the shared protocol registry includes the
        // H03 storage.freeSpace addition; remove when registry is wired.
        if (
            !(error instanceof Error) ||
            !error.message.startsWith('No procedure is mapped')
        ) {
            throw error
        }
        if (!context.workload.scopes.includes('storage.read')) {
            return Effect.fail(
                errors.PERMISSION_DENIED(
                    permissionDenied(
                        scopeDeniedMessage('storage.read'),
                        context
                    )
                )
            )
        }
        return Effect.gen(function* () {
            const runtime = yield* RuntimeService
            const info = yield* runtime.info()
            if (!info.features.includes('storage')) {
                return yield* Effect.fail(
                    errors.FAILED_PRECONDITION(
                        featureUnsupported('storage', info, context)
                    )
                )
            }
            return info
        })
    }
}

function mapStorageStatError(
    error: unknown,
    context: UnixContext,
    errors: RuntimeErrorBuilders
): unknown {
    if (error instanceof RuntimeStorageStatInvalidArgumentError) {
        return errors.INVALID_ARGUMENT(
            runtimeError(context, {
                statusCode: 400,
                code: 'INVALID_ARGUMENT',
                message: error.message,
                reason: error.reason,
            })
        )
    }
    return mapRuntimeError(error, context, errors, {
        reason: 'storage_stat_unavailable',
        message: 'Storage free-space stat is unavailable',
    })
}

/** Workload runtime door: `/v1/storage/free-space` own volume stats. */
@Controller()
export class RuntimeStorageStatController {
    freeSpace() {
        return procedure(runtimeStorageFreeSpaceContract)
            .$context<UnixContext>()
            .effect(function* ({ input, context, errors }) {
                yield* gate(context, errors)
                const service = yield* RuntimeStorageStatService
                const query =
                    typeof input === 'object' && 'query' in input
                        ? ((input as { readonly query?: unknown }).query ?? {})
                        : {}
                const result = yield* service
                    .freeSpace(domainCallOf(context), query)
                    .pipe(
                        Effect.mapError((error) =>
                            mapStorageStatError(error, context, errors)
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
}
