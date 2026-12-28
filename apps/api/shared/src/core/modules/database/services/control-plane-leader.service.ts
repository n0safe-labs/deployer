import { randomUUID } from 'node:crypto'

import { Cause, Context, Effect, Exit, Scope } from 'effect'

import { fromAbortable } from '@n0safe-labs/effect-core'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { AdvisoryLockFailed } from '../database.errors'

import type { SqlConnection } from 'effect/sql'

/** The full PgClient service shape (`PgClient` + `SqlClient`). */
type PgClientShape = Context.Service.Shape<
    typeof import('@effect/sql-pg/PgClient').PgClient
>

type HeldLease = {
    readonly connection: SqlConnection.Connection
    readonly scope: Scope.Closeable
}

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

/** Recorder write failed because migration 0131's table is not visible yet. */
export class LeaseStoreNotReadyError extends Error {
    readonly _tag = 'LeaseStoreNotReadyError'

    constructor() {
        super(
            'control_plane_leases is not ready (migration 0131 has not been applied)'
        )
        this.name = 'LeaseStoreNotReadyError'
    }
}

export type ControlPlaneLeaderOptions = {
    readonly now?: () => number
    readonly random?: () => number
    readonly baseBackoffMs?: number
    readonly maxBackoffMs?: number
}

const MAX_CAUSE_HOPS = 8
const MAX_CAUSE_TEXT_LENGTH = 500
const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/
const GENERIC_CAUSE_MESSAGE = /^the store is unavailable\.?$/i
const UNSAFE_CAUSE_TEXT_PATTERNS: ReadonlyArray<RegExp> = [
    /failed query\s*:/i,
    /params\s*:/i,
    /\b(?:postgres(?:ql)?|mysql|redis|https?):\/\//i,
    /\b(?:authorization|cookie|cookies|headers?)\s*[:=]/i,
    /\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]/i,
    /^\s*(?:select|insert|update|delete|create|alter|drop|truncate|with)\b/i,
]

function isObjectRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

function collapseCauseText(value: string): string {
    return value.replace(/\s+/g, ' ').trim()
}

function unsafeCauseText(value: string): boolean {
    return UNSAFE_CAUSE_TEXT_PATTERNS.some((pattern) => pattern.test(value))
}

function safeCauseMessage(
    value: unknown
): { readonly text: string; readonly generic: boolean } | null {
    let raw: string | undefined
    if (typeof value === 'string') {
        raw = value
    } else if (isObjectRecord(value)) {
        try {
            if (typeof value.message === 'string') raw = value.message
        } catch {
            raw = undefined
        }
    }
    if (raw === undefined || unsafeCauseText(raw)) return null
    const text = collapseCauseText(raw)
    if (text === '') return null
    return { text, generic: GENERIC_CAUSE_MESSAGE.test(text) }
}

function safeCauseField(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const text = collapseCauseText(value)
    if (
        text === '' ||
        text.length > 128 ||
        unsafeCauseText(text)
    ) {
        return null
    }
    return text
}

function truncateCauseText(value: string): string {
    if (value.length <= MAX_CAUSE_TEXT_LENGTH) return value
    return `${value.slice(0, MAX_CAUSE_TEXT_LENGTH - 3)}...`
}

/**
 * A safe one-line description of a failed recorder write.
 *
 * Walks wrapped causes (Effect causes, `cause`/`reason` fields, StorageFailure,
 * Drizzle and pg errors) with a hop bound and cycle guard, keeping only safe
 * structured facts: a SQLSTATE, the outer tag/name chain, the deepest safe
 * message (never Drizzle's SQL/params wrapper text), and pg table/schema/
 * constraint names. The cause object itself never reaches a log line.
 */
export function describeRecorderCause(cause: unknown): string {
    const seen = new Set<object>()
    const queue: Array<{ readonly value: unknown; readonly hops: number }> = [
        { value: cause, hops: 0 },
    ]
    const chain: string[] = []
    const addLabel = (label: unknown): void => {
        if (typeof label !== 'string' || chain.length >= 8) return
        const text = collapseCauseText(label)
        if (text === '' || unsafeCauseText(text) || chain.includes(text)) return
        chain.push(text)
    }
    let sqlState: string | null = null
    let schema: string | null = null
    let table: string | null = null
    let constraint: string | null = null
    const bestMessage: {
        specific: { readonly text: string; readonly hops: number } | null
        generic: { readonly text: string; readonly hops: number } | null
    } = { specific: null, generic: null }

    const rememberMessage = (
        candidate: { readonly text: string; readonly generic: boolean } | null,
        hops: number
    ): void => {
        if (candidate === null) return
        if (candidate.generic) {
            if (
                bestMessage.generic === null ||
                hops >= bestMessage.generic.hops
            ) {
                bestMessage.generic = { text: candidate.text, hops }
            }
            return
        }
        if (
            bestMessage.specific === null ||
            hops >= bestMessage.specific.hops
        ) {
            bestMessage.specific = { text: candidate.text, hops }
        }
    }

    for (let head = 0; head < queue.length; head += 1) {
        const { value, hops } = queue[head]!
        if (typeof value === 'string') {
            rememberMessage(safeCauseMessage(value), hops)
            continue
        }
        if (!isObjectRecord(value) || seen.has(value)) continue
        seen.add(value)

        try {
            addLabel(value._tag)
            if (value instanceof Error) {
                addLabel(value.name)
                addLabel(value.constructor?.name)
            } else {
                addLabel(value.name)
            }
        } catch {
            // A hostile getter must not break the log-line builder.
        }

        rememberMessage(safeCauseMessage(value), hops)
        try {
            const rawCode =
                typeof value.code === 'string'
                    ? value.code
                    : typeof value.sqlState === 'string'
                      ? value.sqlState
                      : null
            if (
                sqlState === null &&
                rawCode !== null &&
                SQLSTATE_PATTERN.test(rawCode)
            ) {
                sqlState = rawCode
            }
        } catch {
            // Ignore throwing accessors on unknown wrappers.
        }
        try {
            const nextSchema = safeCauseField(value.schema)
            if (nextSchema !== null) schema = nextSchema
            const nextTable = safeCauseField(value.table)
            if (nextTable !== null) table = nextTable
            const nextConstraint = safeCauseField(value.constraint)
            if (nextConstraint !== null) constraint = nextConstraint
        } catch {
            // Ignore throwing accessors on unknown wrappers.
        }

        if (hops >= MAX_CAUSE_HOPS) continue
        const enqueue = (next: unknown): void => {
            queue.push({ value: next, hops: hops + 1 })
        }
        try {
            if (Cause.isCause(value)) {
                for (const reason of value.reasons) {
                    if (Cause.isFailReason(reason)) enqueue(reason.error)
                    else if (Cause.isDieReason(reason)) enqueue(reason.defect)
                }
                continue
            }
            if ('cause' in value) enqueue(value.cause)
            if ('reason' in value) enqueue(value.reason)
        } catch {
            // Ignore throwing accessors on unknown wrappers.
        }
    }

    const message =
        bestMessage.specific?.text ??
        bestMessage.generic?.text ??
        'unknown error'
    const details = [
        schema === null ? null : `schema=${schema}`,
        table === null ? null : `table=${table}`,
        constraint === null ? null : `constraint=${constraint}`,
    ].filter((entry): entry is string => entry !== null)
    const codePrefix = sqlState === null ? '' : `[${sqlState}] `
    const chainPrefix = chain.length === 0 ? '' : `${chain.join(' > ')}: `
    const suffix = details.length === 0 ? '' : ` (${details.join(', ')})`
    return truncateCauseText(
        collapseCauseText(`${codePrefix}${chainPrefix}${message}${suffix}`)
    )
}

/**
 * Leader election for the duties that must have exactly one owner.
 *
 * ── WHY A POSTGRES ADVISORY LOCK ────────────────────────────────────────────
 * The orchestrator runs the platform supervisors (and, through the boot lock, migrations and the default admin).
 * Those converge the SAME infrastructure from every replica: two orchestrator replicas would schedule the same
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
        private readonly holders = new Map<ControlPlaneLease, HeldLease>()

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

        /** Per lease+operation failure state: dedupe warnings and throttle retries. */
        private readonly failureStates = new Map<
            string,
            {
                readonly signature: string
                readonly failures: number
                readonly suppressed: number
                readonly nextAttemptAt: number
                readonly deferred: boolean
            }
        >()

        private readonly now: () => number
        private readonly random: () => number
        private readonly baseBackoffMs: number
        private readonly maxBackoffMs: number

        readonly holderId: string

        constructor(
            private readonly client: PgClientShape,
            private readonly recorder?: ControlPlaneLeaseRecorder,
            options: ControlPlaneLeaderOptions = {}
        ) {
            this.holderId = randomUUID()
            this.now = options.now ?? Date.now
            this.random = options.random ?? Math.random
            this.baseBackoffMs = options.baseBackoffMs ?? 5_000
            this.maxBackoffMs = options.maxBackoffMs ?? 60_000
        }

        isLeader(lease: ControlPlaneLease = CONTROL_PLANE_LEASE): boolean {
            return this.holders.has(lease)
        }

        epoch(lease: ControlPlaneLease = CONTROL_PLANE_LEASE): number {
            return this.holders.has(lease) ? (this.epochs.get(lease) ?? 0) : 0
        }

        private backoffMs(failures: number): number {
            const exponent = Math.min(Math.max(failures - 1, 0), 30)
            const capped = Math.min(
                this.maxBackoffMs,
                this.baseBackoffMs * 2 ** exponent
            )
            const sample = Math.min(1, Math.max(0, this.random()))
            return Math.floor(capped / 2 + (sample * capped) / 2)
        }

        /**
         * A recorder write, demoted to a warning.
         *
         * The call is an abortable boundary: a shutdown between statements stops before the next write instead of
         * starting one the interrupt cannot cancel. A synchronous throw and an async rejection both become the same
         * warning; the caller's result — leadership — is never touched. Repeated identical failures are deduplicated
         * and retried with capped exponential backoff; a missing lease table is a quiet deferral, not a warning.
         */
        private persist(
            lease: ControlPlaneLease,
            operation: string,
            write: () => void | Promise<void>
        ): Effect.Effect<boolean> {
            return Effect.gen({ self: this }, function* () {
                const key = `${lease}\u0000${operation}`
                const now = this.now()
                const prior = this.failureStates.get(key)
                if (prior !== undefined && now < prior.nextAttemptAt) return false

                const outcome = yield* fromAbortable(
                    async (signal) => {
                        signal.throwIfAborted()
                        await write()
                        signal.throwIfAborted()
                    },
                    (cause) => cause
                ).pipe(
                    Effect.as({ ok: true as const }),
                    Effect.catch((cause: unknown) =>
                        Effect.succeed({ ok: false as const, cause })
                    )
                )

                if (outcome.ok) {
                    if (prior !== undefined) {
                        this.failureStates.delete(key)
                        if (prior.suppressed > 0) {
                            yield* Effect.logInfo(
                                `Control-plane lease recorder recovered (${operation}) after ${prior.suppressed} suppressed failure(s)`
                            )
                        }
                    }
                    return true
                }

                const message = describeRecorderCause(outcome.cause)
                const deferred =
                    outcome.cause instanceof LeaseStoreNotReadyError
                const priorWithSameSignature =
                    prior !== undefined && prior.signature === message
                        ? prior
                        : undefined
                const sameSignature = priorWithSameSignature !== undefined
                const failures =
                    priorWithSameSignature === undefined
                        ? 1
                        : priorWithSameSignature.failures + 1
                const suppressed =
                    priorWithSameSignature === undefined
                        ? 0
                        : priorWithSameSignature.suppressed + 1
                this.failureStates.set(key, {
                    signature: message,
                    failures,
                    suppressed,
                    nextAttemptAt: now + this.backoffMs(failures),
                    deferred,
                })

                if (deferred) {
                    if (prior === undefined || !prior.deferred) {
                        yield* Effect.logInfo(
                            `Control-plane lease recorder deferred (${operation}): ${message}`
                        )
                    }
                } else if (!sameSignature || prior?.deferred === true) {
                    yield* Effect.logWarning(
                        `Control-plane lease recorder failed (${operation}): ${message}`
                    )
                }
                return false
            })
        }

        release(
            lease?: ControlPlaneLease
        ): ReturnType<ControlPlaneLeaderShape['release']> {
            return Effect.gen({ self: this }, function* () {
                const leases =
                    lease === undefined ? [...this.holders.keys()] : [lease]
                for (const key of leases) {
                    const held = this.holders.get(key)
                    if (held === undefined) continue
                    const epoch = this.epochs.get(key) ?? 0
                    this.holders.delete(key)
                    this.pendingAcquisitions.delete(key)
                    yield* held.connection
                        .executeUnprepared(
                            'SELECT pg_advisory_unlock($1, $2)',
                            [CLASS_ID, leaseObjectId(key)],
                            undefined
                        )
                        .pipe(
                            Effect.catch((error: unknown) =>
                                Effect.logWarning(
                                    `Control-plane lease '${key}' release failed: ${error instanceof Error ? error.message : String(error)}`
                                )
                            ),
                            Effect.ensuring(Scope.close(held.scope, Exit.void))
                        )
                    yield* this.persist(key, 'release', () =>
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
                const held = this.holders.get(lease)
                if (held === undefined) return false

                const alive = yield* held.connection
                    .executeUnprepared('SELECT 1', [], undefined)
                    .pipe(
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
                    yield* Scope.close(held.scope, Exit.void)
                    return false
                }

                const renewedAt = new Date()
                yield* this.persist(lease, 'renew', () =>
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
                    const alive = yield* held.connection
                        .executeUnprepared('SELECT 1', [], undefined)
                        .pipe(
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
                                lease,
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
                        yield* this.persist(lease, 'renew', () =>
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
                    yield* Scope.close(held.scope, Exit.void)
                }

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
                        [CLASS_ID, leaseObjectId(lease)],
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
                this.holders.set(lease, { connection, scope })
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
                const recorded = yield* this.persist(lease, 'acquire', () =>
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
