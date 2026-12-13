import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import type { Pool } from 'pg'

/** The lifecycle of the shared global pools: it owns the teardown, and nothing else. */
export type GlobalDatabasePoolLifecycleShape = ServiceLifecycleShape

/**
 * The pool lifecycle — owns the teardown of the SHARED global Postgres pools
 * (the request pool and the background pool).
 *
 * WHY a dedicated provider: the pools are built by a DI factory and injected by
 * token, so no single class "owns" them. Without an explicit owner nothing
 * closed them at shutdown, and a `pg.Pool` with `min: 2` /
 * `allowExitOnIdle: false` keeps live sockets (and therefore a live event loop)
 * until the process is force-killed — the app could not exit cleanly on
 * SIGTERM.
 *
 * TIMING: it runs at the context's teardown, after the work that used the pools;
 * a pool's `end()` drains the checked-out clients instead of racing them.
 *
 * The module is `@Global`, so this runs for the main app AND for every sub-app
 * context (setup-wizard, mesh-initializer), which each build their own pools —
 * including the empty-URL placeholder pools created before the database URL is
 * known. All of them are released here.
 */
export class GlobalDatabasePoolLifecycle extends Context.Service<
    GlobalDatabasePoolLifecycle,
    GlobalDatabasePoolLifecycleShape
>()('shared/GlobalDatabasePoolLifecycle') {
    /** The pools are constructor arguments: `onModuleDestroy` has an empty requirement channel. */
    static readonly live = class GlobalDatabasePoolLifecycleImpl implements GlobalDatabasePoolLifecycleShape {
        constructor(
            private readonly pool: Pool | undefined,
            private readonly backgroundPool?: Pool
        ) {}

        onModuleDestroy(): Effect.Effect<void> {
            // BOTH pools close independently: a failure in one must neither skip
            // the other nor fail shutdown. `catch` below turns each into a log line.
            return Effect.all(
                [
                    this.closePool('Global', this.pool),
                    this.closePool('Background', this.backgroundPool),
                ],
                { concurrency: 'unbounded' }
            ).pipe(Effect.asVoid)
        }

        private closePool(
            label: string,
            pool: Pool | undefined
        ): Effect.Effect<void> {
            if (pool === undefined) return Effect.void
            return (
                Effect.tryPromise(() => pool.end())
                    // `end()` drains in-flight queries and closes every idle client.
                    .pipe(
                        Effect.andThen(
                            Effect.logInfo(`🔌 ${label} Postgres pool closed`)
                        )
                    )
                    .pipe(
                        Effect.catch((error: unknown) =>
                            Effect.logWarning(
                                `${label} Postgres pool close failed: ${
                                    error instanceof Error
                                        ? error.message
                                        : String(error)
                                }`
                            )
                        )
                    )
            )
        }
    }
}
