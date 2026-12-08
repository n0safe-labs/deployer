import { Context, Effect } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { AdvisoryLockFailed } from '../database.errors'

import type { Pool, PoolClient } from 'pg'

/**
 * A named singleton duty.
 *
 * The control-plane lease is the default; other duties (a scheduler that must run once
 * per fleet, for example) name themselves. Each name is a different advisory-lock key on
 * the same election, so one duty never blocks another and no duty needs a second lock.
 */
export type ControlPlaneLease = string

/** The supervisor/control-plane duty's lease, held by the process that converges infrastructure. */
export const CONTROL_PLANE_LEASE: ControlPlaneLease = 'control-plane'

export type ControlPlaneLeaderShape = ServiceLifecycleShape & {
    /** Whether THIS process currently holds the named lease (the control-plane lease by default). */
    readonly isLeader: (lease?: ControlPlaneLease) => boolean
    /**
     * Try to take the named lease. `true` when this process now holds it; `false` when a
     * peer does.
     */
    readonly tryAcquire: (
        lease?: ControlPlaneLease
    ) => Effect.Effect<boolean, AdvisoryLockFailed>
    /**
     * Give one named lease up, or every lease this process holds when no name is given
     * (idempotent). Never fails.
     */
    readonly release: (lease?: ControlPlaneLease) => Effect.Effect<void>
}

/** Names the CONTROL-PLANE lease, distinct from the boot lock (`ARCH-042`). */
const CLASS_ID = 0x0002_5eed
const CONTROL_PLANE_OBJECT_ID = 1

/**
 * A stable, positive int4 key for a duty name.
 *
 * The control-plane duty keeps its historical key. Other names are hashed into the rest
 * of the int4 range: a collision between two names would only serialise those two duties
 * (one waits for the other), never split one duty across two leaders.
 */
function leaseObjectId(lease: ControlPlaneLease): number {
    if (lease === CONTROL_PLANE_LEASE) return CONTROL_PLANE_OBJECT_ID
    let hash = 0x811c9dc5
    for (let index = 0; index < lease.length; index += 1) {
        hash ^= lease.charCodeAt(index)
        hash = Math.imul(hash, 0x01000193)
    }
    return 2 + ((hash >>> 0) % 2_147_483_645)
}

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
 *
 * ── WHY A DUTY NAME, NOT A SECOND LOCK ──────────────────────────────────────
 * Several singleton duties can run in different processes (the supervisor drift control, a fleet
 * scheduler). Naming the lease gives each one its own advisory-lock key on this same election, held on
 * its own session. A duty never waits behind another, and no module needs to invent its own lock.
 */
export class ControlPlaneLeaderService extends Context.Service<
    ControlPlaneLeaderService,
    ControlPlaneLeaderShape
>()('shared/ControlPlaneLeaderService') {
    static readonly live = class ControlPlaneLeaderServiceImpl implements ControlPlaneLeaderShape {
        /**
         * One dedicated session per held duty.
         *
         * Advisory locks are session-scoped, so every lease keeps the connection it was
         * taken on until it is released or its liveness ping fails.
         */
        private readonly holders = new Map<ControlPlaneLease, PoolClient>()

        constructor(private readonly pool: Pool) {}

        isLeader(lease: ControlPlaneLease = CONTROL_PLANE_LEASE): boolean {
            return this.holders.has(lease)
        }

        release(
            lease?: ControlPlaneLease
        ): ReturnType<ControlPlaneLeaderShape['release']> {
            return Effect.gen({ self: this }, function* () {
                const leases =
                    lease === undefined ? [...this.holders.keys()] : [lease]
                for (const key of leases) {
                    const client = this.holders.get(key)
                    if (client === undefined) continue
                    this.holders.delete(key)
                    yield* Effect.tryPromise(() =>
                        client.query('SELECT pg_advisory_unlock($1, $2)', [
                            CLASS_ID,
                            leaseObjectId(key),
                        ])
                    ).pipe(
                        Effect.catch((error: unknown) =>
                            Effect.logWarning(
                                `Control-plane lease '${key}' release failed: ${error instanceof Error ? error.message : String(error)}`
                            )
                        ),
                        Effect.ensuring(
                            Effect.sync(() => {
                                client.release()
                            })
                        )
                    )
                }
            })
        }

        tryAcquire(
            lease: ControlPlaneLease = CONTROL_PLANE_LEASE
        ): ReturnType<ControlPlaneLeaderShape['tryAcquire']> {
            return Effect.gen({ self: this }, function* () {
                // Already holding it: prove the session is alive, and drop a dead one so the retry can
                // elect a new leader instead of trusting a connection the database already closed.
                const held = this.holders.get(lease)
                if (held !== undefined) {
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
                    this.holders.delete(lease)
                    yield* Effect.sync(() => {
                        held.release()
                    })
                }

                const client = yield* Effect.tryPromise({
                    try: () => this.pool.connect(),
                    catch: (cause) => new AdvisoryLockFailed({ cause }),
                })
                const locked = yield* fromAbortable(
                    async (signal) => {
                        // pg has no AbortSignal; stop at the call's boundaries.
                        signal.throwIfAborted()
                        const result = await client.query<{ locked: boolean }>(
                            'SELECT pg_try_advisory_lock($1, $2) AS locked',
                            [CLASS_ID, leaseObjectId(lease)]
                        )
                        signal.throwIfAborted()
                        return result
                    },
                    (cause) => new AdvisoryLockFailed({ cause })
                ).pipe(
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
                this.holders.set(lease, client)
                return true
            })
        }

        // A lease must not outlive the scope that took it.
        onModuleDestroy(): ReturnType<ControlPlaneLeaderShape['release']> {
            return this.release()
        }
    }
}
