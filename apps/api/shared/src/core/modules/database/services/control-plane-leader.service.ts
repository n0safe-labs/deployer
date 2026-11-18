import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { AdvisoryLockFailed } from '../database.errors'

import type { Pool, PoolClient } from 'pg'

export type ControlPlaneLeaderShape = ServiceLifecycleShape & {
    /** Whether THIS process currently holds the control-plane lease. */
    readonly isLeader: () => boolean
    /** Try to take the lease. `true` when this process now holds it; `false` when a peer does. */
    readonly tryAcquire: () => Effect.Effect<boolean, AdvisoryLockFailed>
    /** Give the lease up (idempotent). Never fails. */
    readonly release: () => Effect.Effect<void>
}

/** Names the CONTROL-PLANE lease, distinct from the boot lock (`ARCH-042`). */
const CLASS_ID = 0x0002_5eed
const OBJECT_ID = 1

/**
 * Leader election for the duties that must have exactly one owner.
 *
 * ── WHY A POSTGRES ADVISORY LOCK ────────────────────────────────────────────
 * The BFF runs the platform supervisors (and, through the boot lock, migrations and the default admin).
 * Those converge the SAME infrastructure from every replica: two BFF replicas would schedule the same
 * swarm service twice, or both open the same alert. Only one replica may do it, and the database is the
 * one dependency the replicas already share — a lock there needs no new infrastructure (`ARCH-064`).
 *
 * The lock is SESSION-scoped and must be held on a DEDICATED connection: `pool.query()` may hand each
 * statement a different session, which would drop the lock when the statement ends. The holder is kept
 * until the process exits or liveness fails.
 *
 * ── WHY NOTHING IS ELECTED AT BOOT ──────────────────────────────────────────
 * The lock is a lease on a DUTY, not a process-wide role: only a wired consumer (the supervisor drift
 * loop) asks for it, and keeps asking. That is what stops a service that imports this module from winning
 * the lease and never using it. Each retry also pings a held session, so a dead connection turns into a
 * fresh election instead of a silent split.
 */
export class ControlPlaneLeaderService extends Context.Service<
    ControlPlaneLeaderService,
    ControlPlaneLeaderShape
>()('shared/ControlPlaneLeaderService') {
    static readonly live = class ControlPlaneLeaderServiceImpl implements ControlPlaneLeaderShape {
        private holder: PoolClient | null = null
        private lastWasLeader = false

        constructor(private readonly pool: Pool) {}

        isLeader(): boolean {
            return this.holder !== null
        }

        release(): ReturnType<ControlPlaneLeaderShape['release']> {
            return Effect.gen({ self: this }, function* () {
                const client = this.holder
                if (client === null) return
                this.holder = null
                yield* Effect.tryPromise(() =>
                    client.query('SELECT pg_advisory_unlock($1, $2)', [
                        CLASS_ID,
                        OBJECT_ID,
                    ])
                ).pipe(
                    Effect.catch((error: unknown) =>
                        Effect.logWarning(
                            `Control-plane lease release failed: ${error instanceof Error ? error.message : String(error)}`
                        )
                    ),
                    Effect.ensuring(
                        Effect.sync(() => {
                            client.release()
                        })
                    )
                )
            })
        }

        tryAcquire(): ReturnType<ControlPlaneLeaderShape['tryAcquire']> {
            return Effect.gen({ self: this }, function* () {
                // Already holding it: prove the session is alive, and drop a dead one so the retry can
                // elect a new leader instead of trusting a connection the database already closed.
                if (this.holder !== null) {
                    const held = this.holder
                    const alive = yield* Effect.tryPromise({
                        try: () => held.query('SELECT 1'),
                        catch: (cause) => new AdvisoryLockFailed({ cause }),
                    }).pipe(
                        Effect.match({
                            onFailure: () => false,
                            onSuccess: () => true,
                        })
                    )
                    if (alive) return true
                    const dead = this.holder
                    this.holder = null
                    yield* Effect.sync(() => {
                        dead.release()
                    })
                }

                const client = yield* Effect.tryPromise({
                    try: () => this.pool.connect(),
                    catch: (cause) => new AdvisoryLockFailed({ cause }),
                })
                const locked = yield* Effect.tryPromise({
                    try: () =>
                        client.query<{ locked: boolean }>(
                            'SELECT pg_try_advisory_lock($1, $2) AS locked',
                            [CLASS_ID, OBJECT_ID]
                        ),
                    catch: (cause) => new AdvisoryLockFailed({ cause }),
                }).pipe(
                    Effect.tapError(() =>
                        Effect.sync(() => {
                            client.release()
                        })
                    )
                )

                if (locked.rows[0]?.locked !== true) {
                    client.release()
                    return false
                }
                this.holder = client
                return true
            })
        }

        // A lease must not outlive the scope that took it.
        onModuleDestroy(): ReturnType<ControlPlaneLeaderShape['release']> {
            return this.release()
        }
    }
}
