import { Effect } from 'effect'

import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { UserRepositoryFailure } from '../user.failures'

/**
 * One Effect-native database boundary: database failures become `UserRepositoryFailure`,
 * preserving the original cause. Typed failures raised inside a transaction pass through.
 */
export function mapUserRepositoryFailure<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, UserRepositoryFailure, R> {
    return effect.pipe(
        Effect.mapError((error) =>
            error instanceof UserRepositoryFailure
                ? error
                : new UserRepositoryFailure({
                      cause:
                          error instanceof StorageFailure
                              ? (error.cause ?? error)
                              : error,
                  })
        )
    )
}
