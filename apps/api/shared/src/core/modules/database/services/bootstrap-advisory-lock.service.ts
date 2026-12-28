import { Context, Effect, Exit, Scope } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { AdvisoryLockFailed } from '../database.errors'

import type { SqlConnection } from 'effect/sql'

/** The full PgClient service shape (`PgClient` + `SqlClient`). */
type PgClientShape = Context.Service.Shape<
    typeof import('@effect/sql-pg/PgClient').PgClient
>

export type BootstrapAdvisoryLockServiceShape = ServiceLifecycleShape & {
    /**
     * Try to take the boot lock. `true` when THIS replica now owns the sequence and should run it; `false` when another
     * replica holds it (skip, do not wait).
     */
    readonly acquire: () => Effect.Effect<boolean, AdvisoryLockFailed>
    /** Release the lock (idempotent), returning the reserved connection to the pool. Never fails. */
    readonly release: () => Effect.Effect<void>
}

const CLASS_ID = 0x0001_5eed
const OBJECT_ID = 1

type HeldLock = {
    readonly connection: SqlConnection.Connection
    readonly scope: Scope.Closeable
}

/**
 * A Postgres advisory lock around the boot-time side effects.
 *
 * ── WHY ─────────────────────────────────────────────────────────────────────
 * Migrations, the default-admin upsert and the supervisor convergence are CONVERGENT but not atomic: two replicas booting
 * at the same moment run the same DDL and the same INSERT, and the loser gets a duplicate-object error (or, worse, both
 * create an admin on a boundary). Drizzle's journal does not serialise them across processes.
 *
 * A `pg_try_advisory_lock` makes "one replica does the boot work, the rest proceed" explicit. The try-variant, not the
 * blocking one: a replica that loses is not wrong to start, and must not hang behind a slow peer.
 *
 * ── WHY A DEDICATED SESSION ──────────────────────────────────────────────────
 * Advisory locks are SESSION-scoped. A pooled statement may run on a different connection, so locking through the client
 * would release the lock the moment that statement ends. The connection is therefore RESERVED from the Effect `PgClient`
 * inside its own `Scope` and kept until release. The key is fixed: it names the BOOT sequence, not a caller, so every
 * replica contends on purpose.
 */
export class BootstrapAdvisoryLockService extends Context.Service<
    BootstrapAdvisoryLockService,
    BootstrapAdvisoryLockServiceShape
>()('shared/BootstrapAdvisoryLockService') {
    static readonly live = class BootstrapAdvisoryLockServiceImpl implements BootstrapAdvisoryLockServiceShape {
        /** The reserved session holding the lock; `null` when this replica does not hold it. */
        private holder: HeldLock | null = null

        constructor(private readonly client: PgClientShape) {}

        release(): ReturnType<BootstrapAdvisoryLockServiceShape['release']> {
            return Effect.gen({ self: this }, function* () {
                const held = this.holder
                if (held === null) return
                this.holder = null

                // The scope is closed below either way; a lost unlock cannot be recovered here, and it only lasts for the
                // life of that session.
                yield* held.connection
                    .executeUnprepared(
                        'SELECT pg_advisory_unlock($1, $2)',
                        [CLASS_ID, OBJECT_ID],
                        undefined
                    )
                    .pipe(
                        Effect.catch((error: unknown) =>
                            Effect.logWarning(
                                `Advisory lock release failed: ${error instanceof Error ? error.message : String(error)}`
                            )
                        ),
                        Effect.ensuring(Scope.close(held.scope, Exit.void))
                    )
            })
        }

        acquire(): ReturnType<BootstrapAdvisoryLockServiceShape['acquire']> {
            return Effect.gen({ self: this }, function* () {
                if (this.holder !== null) return true

                const scope = yield* Scope.make()
                const connection = yield* this.client.reserve.pipe(
                    Effect.provideService(Scope.Scope, scope),
                    Effect.mapError(
                        (cause) => new AdvisoryLockFailed({ cause })
                    ),
                    Effect.catch((error) =>
                        Scope.close(scope, Exit.void).pipe(
                            Effect.andThen(Effect.fail(error))
                        )
                    )
                )
                const locked = yield* connection
                    .executeUnprepared(
                        'SELECT pg_try_advisory_lock($1, $2) AS locked',
                        [CLASS_ID, OBJECT_ID],
                        undefined
                    )
                    .pipe(
                        Effect.map(
                            (rows) =>
                                (
                                    rows[0] as
                                        | { locked?: boolean }
                                        | undefined
                                )?.locked === true
                        ),
                        Effect.mapError(
                            (cause) => new AdvisoryLockFailed({ cause })
                        ),
                        Effect.catch((error) =>
                            Scope.close(scope, Exit.void).pipe(
                                Effect.andThen(Effect.fail(error))
                            )
                        )
                    )

                if (!locked) {
                    yield* Scope.close(scope, Exit.void)
                    return false
                }
                this.holder = { connection, scope }
                return true
            })
        }

        // Teardown safety net: a lock must not outlive the scope that took it.
        onModuleDestroy(): ReturnType<
            BootstrapAdvisoryLockServiceShape['release']
        > {
            return this.release()
        }
    }
}
