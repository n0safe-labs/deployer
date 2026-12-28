import { Effect } from 'effect'

import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { PushRepositoryFailure } from '../push.failures'

/**
 * One Effect-native database boundary: database failures become `PushRepositoryFailure`,
 * preserving the original cause. Typed failures raised inside pass through.
 */
export function mapPushRepositoryFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, PushRepositoryFailure, R> {
    return effect.pipe(
        Effect.mapError((error) =>
            error instanceof PushRepositoryFailure
                ? error
                : new PushRepositoryFailure({
                      cause:
                          error instanceof StorageFailure
                              ? (error.cause ?? error)
                              : error,
                  })
        )
    )
}
