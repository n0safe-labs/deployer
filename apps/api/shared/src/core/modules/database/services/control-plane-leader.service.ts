import { randomUUID } from 'node:crypto'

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

/**
 * How long a recorded hold is trusted after its last renewal.
 *
 * The advisory lock itself lives until the session dies, so this deadline is for PEERS and operators: a row
 * whose `expiresAt` has passed is abandoned even before the engine notices the dead session. `heartbeat`
 * pushes it forward; an acquire records a fresh one.
 */
export const CONTROL_PLANE_LEASE_TTL_MS = 30_000

/** One successful acquisition of a named lease, as the recorder persists it. */
export type ControlPlaneLeaseAcquired = {
    readonly lease: ControlPlaneLease
    readonly holderId: string
    /** Fencing counter for this lease: every acquisition increments it, starting at 1. */
    readonly epoch: number
    readonly acquiredAt: Date
    readonly expiresAt: Date
}

/** A released lease. The row stays; `releasedAt` is the evidence. */
export type ControlPlaneLeaseReleased = {
    readonly lease: ControlPlaneLease
    readonly holderId: string
    readonly epoch: number
    readonly releasedAt: Date
}

/** A heartbeat that proved the holder alive and pushed its deadline forward. */
export type ControlPlaneLeaseRenewed = {
    readonly lease: ControlPlaneLease
    readonly holderId: string
    readonly epoch: number
    readonly renewedAt: Date
    readonly expiresAt: Date
}

/**
 * The optional side channel that records holds for observers (the `control_plane_leases` table).
 *
 * It is deliberately allowed to fail and return a promise: a recorder write is observability plus fencing
 * evidence, and a database blip must never cost this process the leadership the advisory lock already gave it.
 * The service logs a warning and continues.
 */
export type ControlPlaneLeaseRecorder = {
    readonly recordAcquired: (
        record: ControlPlaneLeaseAcquired
    ) => void | Promise<void>
    readonly recordReleased: (
        record: ControlPlaneLeaseReleased
    ) => void | Promise<void>
    readonly recordRenewed: (
        record: ControlPlaneLeaseRenewed
    ) => void | Promise<void>
}

export type ControlPlaneLeaderShape = ServiceLifecycleShape & {
    /** This process's stable identity for the lease rows (`<uuid>`). */
    readonly holderId: string
    /** Whether THIS process currently holds the named lease (the control-plane lease by default). */
    readonly isLeader: (lease?: ControlPlaneLease) => boolean
    /** The current fencing epoch for the lease; `0` when this process does not hold it. */
    readonly epoch: (lease?: ControlPlaneLease) => number
    /**
     * Try to take the named lease. `true` when this process now holds it; `false` when a
     * peer does.
     */
    readonly tryAcquire: (
        lease?: ControlPlaneLease
    ) => Effect.Effect<boolean, AdvisoryLockFailed>
    /**
     * Prove a held lease is still alive, drop it when the session is gone, and record the renewal.
     * `true` when this process is still the leader; `false` when there was nothing to renew or the
     * session died. Never fails: a failed ping is an answer (`false`), not an error.
     */
    readonly heartbeat: (lease?: ControlPlaneLease) => Effect.Effect<boolean>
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

/** A message from a failed recorder write, without leaking the cause object into the log line. */
function causeMessage(cause: unknown): string {
    if (cause instanceof Error) return cause.message
    if (typeof cause === 'string') return cause
    return 'unknown error'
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
 *
 * ── WHY THE EPOCH AND THE RECORDER ──────────────────────────────────────────
 * The lock stops two processes acting at once, but a process whose session died can keep running with a
 * stale view. `holderId` + a per-lease, per-process fencing `epoch` (incremented on each acquisition) are
 * the facts a consumer can compare before committing a singleton side effect. The optional recorder writes
 * them to `control_plane_leases`; it is a WARNING channel — if the write fails, leadership still stands,
 * because the lock is the authority and the record must not be able to take it away.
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

        /**
         * The fencing counter per duty, kept after release so a later acquisition increments instead of
         * restarting at 1. `epoch()` still reads 0 once the lease is not held.
         */
        private readonly epochs = new Map<ControlPlaneLease, number>()

        /**
         * Acquire records whose write failed (a transient database error, or a migration
         * that had not created `control_plane_leases` yet). The advisory lock still made
         * this process the leader; the record is retried on the next held tick, so a single
         * failed INSERT does not leave a leader with no row and no renewal path.
         */
        private readonly pendingAcquisitions = new Map<
            ControlPlaneLease,
            ControlPlaneLeaseAcquired
        >()

        readonly holderId: string

        constructor(
            private readonly pool: Pool,
            private readonly recorder?: ControlPlaneLeaseRecorder
        ) {
            this.holderId = randomUUID()
        }

        isLeader(lease: ControlPlaneLease = CONTROL_PLANE_LEASE): boolean {
            return this.holders.has(lease)
        }

        epoch(lease: ControlPlaneLease = CONTROL_PLANE_LEASE): number {
            return this.holders.has(lease) ? (this.epochs.get(lease) ?? 0) : 0
        }

        /**
         * A recorder write, demoted to a warning.
         *
         * The call is an abortable boundary: a shutdown between statements stops before the next write instead of
         * starting one the interrupt cannot cancel. A synchronous throw and an async rejection both become the same
         * warning; the caller's result — leadership — is never touched.
         */
        private persist(
            operation: string,
            write: () => void | Promise<void>
        ): Effect.Effect<boolean> {
            return fromAbortable(
                async (signal) => {
                    signal.throwIfAborted()
                    await write()
                    signal.throwIfAborted()
                },
                (cause) => cause
            ).pipe(
                Effect.as(true),
                Effect.catch((cause: unknown) =>
                    Effect.logWarning(
                        `Control-plane lease recorder failed (${operation}): ${causeMessage(cause)}`
                    ).pipe(Effect.as(false))
                )
            )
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
                    const epoch = this.epochs.get(key) ?? 0
                    this.holders.delete(key)
                    this.pendingAcquisitions.delete(key)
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
                    yield* this.persist('release', () =>
                        this.recorder?.recordReleased({
                            lease: key,
                            holderId: this.holderId,
                            epoch,
                            releasedAt: new Date(),
                        })
                    )
                }
            })
        }

        heartbeat(
            lease: ControlPlaneLease = CONTROL_PLANE_LEASE
        ): ReturnType<ControlPlaneLeaderShape['heartbeat']> {
            return Effect.gen({ self: this }, function* () {
                const client = this.holders.get(lease)
                if (client === undefined) return false

                const alive = yield* fromAbortable(
                    async (signal) => {
                        signal.throwIfAborted()
                        await client.query('SELECT 1')
                        signal.throwIfAborted()
                    },
                    (cause) => new AdvisoryLockFailed({ cause })
                ).pipe(
                    Effect.match({
                        onFailure: () => false,
                        onSuccess: () => true,
                    })
                )
                if (!alive) {
                    // The session is gone. Drop it so the next tryAcquire elects instead of trusting a
                    // connection the database already closed.
                    this.holders.delete(lease)
                    this.pendingAcquisitions.delete(lease)
                    yield* Effect.sync(() => {
                        client.release()
                    })
                    return false
                }

                const renewedAt = new Date()
                yield* this.persist('renew', () =>
                    this.recorder?.recordRenewed({
                        lease,
                        holderId: this.holderId,
                        epoch: this.epochs.get(lease) ?? 0,
                        renewedAt,
                        expiresAt: new Date(
                            renewedAt.getTime() + CONTROL_PLANE_LEASE_TTL_MS
                        ),
                    })
                )
                return true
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
                    if (alive) {
                        // The tick that keeps this leader alive calls tryAcquire again, so the
                        // held branch is where renewal happens. A pending acquire record (the
                        // INSERT failed when this process won the lock) is retried first: the
                        // renewal UPDATE cannot write a row that was never inserted.
                        const pending = this.pendingAcquisitions.get(lease)
                        if (pending !== undefined) {
                            const recorded = yield* this.persist(
                                'acquire',
                                () =>
                                    this.recorder?.recordAcquired({
                                        ...pending,
                                        expiresAt: new Date(
                                            Date.now() +
                                                CONTROL_PLANE_LEASE_TTL_MS
                                        ),
                                    })
                            )
                            if (recorded) this.pendingAcquisitions.delete(lease)
                            return true
                        }
                        const renewedAt = new Date()
                        yield* this.persist('renew', () =>
                            this.recorder?.recordRenewed({
                                lease,
                                holderId: this.holderId,
                                epoch: this.epochs.get(lease) ?? 0,
                                renewedAt,
                                expiresAt: new Date(
                                    renewedAt.getTime() +
                                        CONTROL_PLANE_LEASE_TTL_MS
                                ),
                            })
                        )
                        return true
                    }
                    this.holders.delete(lease)
                    this.pendingAcquisitions.delete(lease)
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
                // A record pending from an earlier hold belongs to an older epoch; the fresh
                // acquisition supersedes it, and a failed write below stores the new one.
                this.pendingAcquisitions.delete(lease)
                const epoch = (this.epochs.get(lease) ?? 0) + 1
                this.epochs.set(lease, epoch)
                const acquiredAt = new Date()
                const record: ControlPlaneLeaseAcquired = {
                    lease,
                    holderId: this.holderId,
                    epoch,
                    acquiredAt,
                    expiresAt: new Date(
                        acquiredAt.getTime() + CONTROL_PLANE_LEASE_TTL_MS
                    ),
                }
                const recorded = yield* this.persist('acquire', () =>
                    this.recorder?.recordAcquired(record)
                )
                if (!recorded) this.pendingAcquisitions.set(lease, record)
                return true
            })
        }

        // A lease must not outlive the scope that took it.
        onModuleDestroy(): ReturnType<ControlPlaneLeaderShape['release']> {
            return this.release()
        }
    }
}
