import { Cause, Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

/** The lifecycle of the shared global pools: it owns the teardown, and nothing else. */
export type GlobalDatabasePoolLifecycleShape = ServiceLifecycleShape

/**
 * The pool lifecycle — owns the teardown of the dynamic global Postgres clients (main + background).
 *
 * WHY a dedicated provider: the clients are built lazily inside the dynamic proxies; no single
 * class "owns" them. Without an explicit owner nothing closed their scopes at shutdown, leaving
 * sockets (and therefore a live event loop) until the process was force-killed — the app could not
 * exit cleanly on SIGTERM.
 *
 * TIMING: it runs at the context's teardown, after the work that used the pools; closing a PgClient
 * scope drains the pool instead of racing checked-out clients.
 *
 * The module is `@Global`, so this runs for the main app AND for every sub-app context
 * (setup-wizard, mesh-initializer), which each build their own clients — including the
 * empty-URL placeholder clients created before the database URL is known. All are released here.
 */
export class GlobalDatabasePoolLifecycle extends Context.Service<
    GlobalDatabasePoolLifecycle,
    GlobalDatabasePoolLifecycleShape
>()('shared/GlobalDatabasePoolLifecycle') {
    /** The close functions are constructor arguments: shutdown has an empty requirement channel. */
    static readonly live = class GlobalDatabasePoolLifecycleImpl implements GlobalDatabasePoolLifecycleShape {
        constructor(
            private readonly closeMain?: () => Effect.Effect<void>,
            private readonly closeBackground?: () => Effect.Effect<void>
        ) {}

        onModuleDestroy(): Effect.Effect<void> {
            // Every resource closes independently: a failure in one must neither skip
            // the others nor fail shutdown. `catchCause` below turns each into a log line.
            return Effect.all(
                [
                    this.closeClients('Global', this.closeMain),
                    this.closeClients('Background', this.closeBackground),
                ],
                { concurrency: 'unbounded' }
            ).pipe(Effect.asVoid)
        }

        private closeClients(
            label: string,
            close: (() => Effect.Effect<void>) | undefined
        ): Effect.Effect<void> {
            if (close === undefined) return Effect.void
            return Effect.suspend(close).pipe(
                Effect.andThen(
                    Effect.logInfo(`🔌 ${label} Postgres pool closed`)
                ),
                Effect.catchCause((cause) =>
                    Effect.logWarning(
                        `${label} Postgres pool close failed: ${Cause.pretty(cause)}`
                    )
                )
            )
        }
    }
}
