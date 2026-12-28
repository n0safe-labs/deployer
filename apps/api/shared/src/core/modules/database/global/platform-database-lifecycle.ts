import { Cause, Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

/**
 * The lifecycle of the dedicated platform pool — owns its teardown, and nothing else.
 *
 * `PlatformDatabaseResource.closeAll()` always closes the dedicated `platform_db` client when one
 * was created.
 */
export class PlatformDatabaseLifecycle extends Context.Service<
    PlatformDatabaseLifecycle,
    ServiceLifecycleShape
>()('shared/PlatformDatabaseLifecycle') {
    /** The close function is a constructor argument: shutdown has an empty requirement channel. */
    static readonly live = class PlatformDatabaseLifecycleImpl implements ServiceLifecycleShape {
        constructor(private readonly closePlatform?: () => Effect.Effect<void>) {}

        onModuleDestroy(): Effect.Effect<void> {
            if (this.closePlatform === undefined) return Effect.void
            return Effect.suspend(this.closePlatform).pipe(
                Effect.andThen(
                    Effect.logInfo('🔌 Platform Postgres pool closed')
                ),
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `Platform Postgres pool close failed: ${Cause.pretty(cause)}`
                    )
                )
            )
        }
    }
}
