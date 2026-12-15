import { hostname } from 'node:os'

import { Context, Effect, Schedule } from 'effect'

import type {
    NotificationRouteDigestFlushEntry,
    NotificationRouteDigestFlusherStatus,
} from '@deployer/bff-contracts/modules/notifications'
import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import { NotificationRouteRepository } from '../repositories/notification-route.repository'

import { processClaimedDigest } from './notification-route-digest-delivery'

import type { NotificationRouteDigestDeliveryRequirements } from './notification-route-digest-delivery'
import type {
    NotificationRouteDigestBacklog,
    NotificationRouteDigestFlushCounts,
    NotificationRouteDigestViewRow,
    NotificationRouteDigestWorkerStateRow,
} from '../repositories/notification-route.repository'

/** One pass a minute: route digest windows are minute/hour granularity. */
export const NOTIFICATION_ROUTE_DIGEST_FLUSH_INTERVAL_MS = 60_000
export const NOTIFICATION_ROUTE_DIGEST_FLUSH_BATCH_SIZE = 200
export const NOTIFICATION_ROUTE_DIGEST_CLAIM_TTL_MS = 3 * 60_000

export type NotificationRouteDigestFlusherOptions = {
    readonly intervalMs?: number
    readonly now?: () => Date
    /** Claim/heartbeat owner; defaults to `<hostname>:<pid>`. */
    readonly owner?: string
    readonly batchSize?: number
    /** Claim lease TTL; tests shorten it to exercise takeover. */
    readonly claimTtlMs?: number
}

export type NotificationRouteDigestFlusherShape =
    ServiceLifecycleShape<NotificationRouteDigestDeliveryRequirements> & {
        /**
         * Claim and flush due digests once. Never fails: a storage/claim error
         * is logged and persisted as `lastError` on the flusher heartbeat, and
         * per-digest outcomes are typed statuses.
         */
        readonly flushDue: (
            at?: Date
        ) => Effect.Effect<
            void,
            never,
            NotificationRouteDigestDeliveryRequirements
        >
    }

const zeroCounts = (): NotificationRouteDigestFlushCounts => ({
    claimed: 0,
    flushed: 0,
    failed: 0,
    notConfigured: 0,
    suppressed: 0,
})

function errorText(cause: unknown): string {
    if (cause instanceof Error) return cause.message
    return String(cause)
}

/** Build the persisted-heartbeat view the digests contract exposes. */
export function buildDigestFlusherStatus(input: {
    readonly state: NotificationRouteDigestWorkerStateRow | null
    readonly at: Date
    readonly backlog: NotificationRouteDigestBacklog
    readonly intervalMs?: number
}): NotificationRouteDigestFlusherStatus {
    const { state, at } = input
    const leaseExpiresAt = state?.leaseExpiresAt ?? null
    const running =
        state?.leaseOwner != null &&
        leaseExpiresAt !== null &&
        leaseExpiresAt.getTime() > at.getTime()
    return {
        running,
        leaseOwner: state?.leaseOwner ?? null,
        leaseExpiresAt: leaseExpiresAt?.toISOString() ?? null,
        intervalSeconds: Math.max(
            1,
            Math.round(
                (input.intervalMs ??
                    NOTIFICATION_ROUTE_DIGEST_FLUSH_INTERVAL_MS) / 1_000
            )
        ),
        lastStartedAt: state?.lastStartedAt?.toISOString() ?? null,
        lastFinishedAt: state?.lastFinishedAt?.toISOString() ?? null,
        lastSuccessAt: state?.lastSuccessAt?.toISOString() ?? null,
        lastError: state?.lastError ?? null,
        dueCount: input.backlog.dueCount,
        pendingCount: input.backlog.pendingCount,
        counts: {
            claimed: state?.claimed ?? 0,
            flushed: state?.flushed ?? 0,
            failed: state?.failed ?? 0,
            notConfigured: state?.notConfigured ?? 0,
            suppressed: state?.suppressed ?? 0,
        },
        generatedAt: at.toISOString(),
    }
}

/**
 * The route digest background flusher.
 *
 * ── WHY PER-ROW CLAIMS, NOT ONE WORKER LEASE ────────────────────────────────
 * Digest rows already live in `notification_route_digests` and any replica (or
 * an operator's manual flush) may claim them. Each claim is a TTL lease taken
 * inside the claiming transaction with `FOR UPDATE SKIP LOCKED`, so concurrent
 * workers never send the same row and a crashed worker's claims expire on their
 * own. The singleton heartbeat only reports whether the worker is healthy.
 *
 * ── WHY LAST_SUCCESS_AT IS THE ONLY FRESHNESS PROOF ─────────────────────────
 * Starting a tick records `lastStartedAt`/lease, but a tick that hits a storage
 * or claim failure records `lastError`/`lastFinishedAt` and never advances
 * `lastSuccessAt`. Per-digest delivery failures are typed statuses written to
 * the digest row; they still complete the tick without a worker error.
 */
export class NotificationRouteDigestFlusher extends Context.Service<
    NotificationRouteDigestFlusher,
    NotificationRouteDigestFlusherShape
>()('bff/NotificationRouteDigestFlusher') {
    static readonly live = class NotificationRouteDigestFlusherImpl implements NotificationRouteDigestFlusherShape {
        constructor(
            private readonly options: NotificationRouteDigestFlusherOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private intervalMs(): number {
            return Math.max(
                1,
                this.options.intervalMs ??
                    NOTIFICATION_ROUTE_DIGEST_FLUSH_INTERVAL_MS
            )
        }

        private claimTtlMs(): number {
            return Math.max(
                1,
                this.options.claimTtlMs ??
                    NOTIFICATION_ROUTE_DIGEST_CLAIM_TTL_MS
            )
        }

        private batchSize(): number {
            const value = Math.trunc(
                this.options.batchSize ??
                    NOTIFICATION_ROUTE_DIGEST_FLUSH_BATCH_SIZE
            )
            return Math.min(Math.max(value, 1), 500)
        }

        private owner(): string {
            return this.options.owner ?? `${hostname()}:${String(process.pid)}`
        }

        run(): Effect.Effect<
            void,
            unknown,
            NotificationRouteDigestDeliveryRequirements
        > {
            return Effect.repeat(
                Effect.suspend(() => this.flushDue()).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `route digest flusher tick failed: ${errorText(cause)}`
                        )
                    )
                ),
                Schedule.spaced(this.intervalMs())
            ).pipe(Effect.asVoid)
        }

        flushDue(
            at: Date = this.now()
        ): ReturnType<NotificationRouteDigestFlusherShape['flushDue']> {
            const owner = this.owner()
            return Effect.gen({ self: this }, function* () {
                const repository = yield* NotificationRouteRepository
                const startError = yield* repository
                    .startDigestWorkerTick({
                        owner,
                        at,
                        leaseTtlMs: this.claimTtlMs(),
                    })
                    .pipe(
                        Effect.map((): string | null => null),
                        Effect.catchCause((cause) =>
                            Effect.succeed(errorText(cause))
                        )
                    )
                if (startError !== null) {
                    yield* Effect.logWarning(
                        `route digest flusher heartbeat start failed: ${startError}`
                    )
                    yield* this.finish(
                        repository,
                        owner,
                        startError,
                        zeroCounts()
                    )
                    return
                }

                const claim = yield* repository
                    .claimDueDigests({
                        owner,
                        at,
                        routeId: null,
                        limit: this.batchSize(),
                        claimTtlMs: this.claimTtlMs(),
                    })
                    .pipe(
                        Effect.map(
                            (
                                rows
                            ): {
                                rows: NotificationRouteDigestViewRow[]
                                error: string | null
                            } => ({
                                rows,
                                error: null,
                            })
                        ),
                        Effect.catchCause((cause) => {
                            const message = errorText(cause)
                            const failed: {
                                rows: NotificationRouteDigestViewRow[]
                                error: string
                            } = {
                                rows: [],
                                error: message,
                            }
                            return Effect.logWarning(
                                `route digest flusher claim failed: ${message}`
                            ).pipe(Effect.as(failed))
                        })
                    )
                let failure = claim.error
                const counts = {
                    claimed: claim.rows.length,
                    flushed: 0,
                    failed: 0,
                    notConfigured: 0,
                    suppressed: 0,
                }

                const processRows = Effect.gen({ self: this }, function* () {
                    for (const digest of claim.rows) {
                        const result = yield* processClaimedDigest(
                            digest,
                            owner,
                            at
                        ).pipe(
                            Effect.map(
                                (
                                    entry
                                ): {
                                    entry: NotificationRouteDigestFlushEntry
                                    error: null
                                } => ({
                                    entry,
                                    error: null,
                                })
                            ),
                            Effect.catchCause((cause) => {
                                const message = errorText(cause)
                                const failed: {
                                    entry: null
                                    error: string
                                } = {
                                    entry: null,
                                    error: message,
                                }
                                return Effect.logWarning(
                                    `route digest flusher failed for ${digest.id}: ${message}`
                                ).pipe(Effect.as(failed))
                            })
                        )
                        if (result.entry === null) {
                            failure =
                                failure ??
                                `digest ${digest.id}: ${result.error}`
                            continue
                        }
                        switch (result.entry.status) {
                            case 'flushed':
                                counts.flushed += 1
                                break
                            case 'failed':
                                counts.failed += 1
                                break
                            case 'not_configured':
                                counts.notConfigured += 1
                                break
                            case 'suppressed':
                                counts.suppressed += 1
                                break
                        }
                    }
                })

                yield* processRows.pipe(
                    Effect.ensuring(
                        Effect.forEach(
                            claim.rows,
                            (row) =>
                                repository
                                    .releaseDigestClaim(row.id, owner)
                                    .pipe(
                                        Effect.catchCause((cause) =>
                                            Effect.logWarning(
                                                `route digest flusher claim release failed for ${row.id}: ${errorText(cause)}`
                                            )
                                        )
                                    ),
                            { discard: true }
                        ).pipe(Effect.asVoid)
                    )
                )

                yield* this.finish(repository, owner, failure, counts)
            })
        }

        private finish(
            repository: Context.Service.Shape<
                typeof NotificationRouteRepository
            >,
            owner: string,
            error: string | null,
            counts: NotificationRouteDigestFlushCounts
        ): Effect.Effect<void> {
            return Effect.gen({ self: this }, function* () {
                const finishError = yield* repository
                    .finishDigestWorkerTick({
                        owner,
                        finishedAt: this.now(),
                        error,
                        counts,
                    })
                    .pipe(
                        Effect.map((): string | null => null),
                        Effect.catchCause((cause) =>
                            Effect.succeed(errorText(cause))
                        )
                    )
                if (finishError !== null) {
                    yield* Effect.logWarning(
                        `route digest flusher heartbeat finish failed: ${finishError}`
                    )
                }
            }).pipe(Effect.asVoid)
        }
    }
}
