import { randomUUID } from 'node:crypto'

import { Context, Effect, Schedule } from 'effect'

import {
    serviceLifecycle,
    type ServiceLifecycleShape,
} from '@deployer/nest-effect'

import type { NotificationSeverity } from '../channel-config'
import type {
    NotificationControlRepositoryShape,
    NotificationDigestRow,
} from '../control.repository'
import type { NotificationDispatcherShape } from '../dispatcher/dispatcher'

/** One pass a minute: digests are hour/day granularity, so this is ample. */
export const DIGEST_POLL_INTERVAL_MS = 60_000
export const DIGEST_BATCH_SIZE = 200
export const MAX_DIGEST_ATTEMPTS = 5
export const DIGEST_RETRY_MS = 5 * 60 * 1000

export type NotificationDigestOptions = {
    readonly intervalMs?: number
    readonly now?: () => Date
    readonly batchSize?: number
}

export type NotificationDigestShape = ServiceLifecycleShape & {
    /** One flush at `at`; tests pass their own clock. Never fails: a failed digest is logged and retried. */
    readonly flushDue: (at?: Date) => Effect.Effect<void>
}

const severityRank: Readonly<Record<NotificationSeverity, number>> = {
    info: 1,
    warning: 2,
    critical: 3,
    resolved: 0,
}

/** The strongest severity in the batch; an all-recovery digest stays a recovery. */
function digestSeverity(
    rows: readonly NotificationDigestRow[]
): NotificationSeverity {
    let chosen: NotificationSeverity = 'resolved'
    for (const row of rows) {
        if (severityRank[row.severity] > severityRank[chosen])
            chosen = row.severity
    }
    return chosen
}

function digestTitle(rows: readonly NotificationDigestRow[]): string {
    if (rows.length === 1) {
        const only = rows[0]
        return only === undefined ? 'Deployer notification' : only.title
    }
    return `${String(rows.length)} Deployer notifications`
}

function digestBody(rows: readonly NotificationDigestRow[]): string {
    return rows.map((row) => `• ${row.title}\n  ${row.body}`).join('\n\n')
}

function errorText(cause: unknown): string {
    if (cause instanceof Error) return cause.message
    return String(cause)
}

type DigestGroup = {
    readonly userId: string
    readonly channelId: string
    readonly rows: NotificationDigestRow[]
}

/**
 * The digest worker.
 *
 * ── WHY A QUEUE, NOT A DELAYED TIMER ────────────────────────────────────────
 * A timer lives in one process; a restart loses the scheduled email. The queue row
 * is durable, and `(user_id, event_id)` is unique, so the outbox can retry the
 * source envelope without queueing the same event twice.
 *
 * ── SELECTION ───────────────────────────────────────────────────────────────
 * The dispatcher only enqueues a target the pure planner marked `digest` or
 * `held`; this worker delivers exactly those rows once `due_at` passes. A row
 * whose attempt budget is exhausted becomes `failed` and stays in the ledger
 * instead of being retried forever.
 */
export class NotificationDigest extends Context.Service<
    NotificationDigest,
    NotificationDigestShape
>()('shared/NotificationDigest') {
    static readonly live = class NotificationDigestImpl implements NotificationDigestShape {
        constructor(
            private readonly repository: NotificationControlRepositoryShape,
            private readonly dispatcher: NotificationDispatcherShape,
            private readonly options: NotificationDigestOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        flushDue(at: Date = this.now()): Effect.Effect<void> {
            const { repository } = this
            return Effect.gen({ self: this }, function* () {
                const rows = yield* repository
                    .listDueDigests(
                        at,
                        this.options.batchSize ?? DIGEST_BATCH_SIZE
                    )
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `digest queue read failed: ${errorText(cause)}`
                            ).pipe(Effect.as([]))
                        )
                    )
                if (rows.length === 0) return

                const groups = new Map<string, DigestGroup>()
                for (const row of rows) {
                    const key = `${row.userId}\u0000${row.channelId}`
                    const group = groups.get(key)
                    if (group === undefined) {
                        groups.set(key, {
                            userId: row.userId,
                            channelId: row.channelId,
                            rows: [row],
                        })
                    } else {
                        group.rows.push(row)
                    }
                }

                for (const group of groups.values()) {
                    yield* this.deliverGroup(group, at).pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `digest for ${group.userId} failed: ${errorText(cause)}`
                            )
                        )
                    )
                }
            })
        }

        private deliverGroup(group: DigestGroup, at: Date) {
            const { repository, dispatcher } = this
            return Effect.gen({ self: this }, function* () {
                const channel = yield* repository.findChannel(group.channelId)
                if (channel === null) {
                    yield* repository.markDigestFailed(
                        group.rows.map((row) => row.id),
                        'the personal notification channel was deleted'
                    )
                    return
                }

                const eventId = randomUUID()
                const rows = group.rows
                const outcome = yield* dispatcher.deliverToChannel({
                    channelId: group.channelId,
                    eventId,
                    incidentId: null,
                    message: {
                        eventId,
                        eventType: 'notification.digest',
                        severity: digestSeverity(rows),
                        title: digestTitle(rows),
                        body: digestBody(rows),
                        resourceKey: `notification-digest:${group.userId}`,
                        projectId: rows[0]?.projectId ?? null,
                        occurredAt: at.toISOString(),
                        link:
                            rows.find((row) => row.link !== null)?.link ?? null,
                    },
                })

                if (outcome.delivered) {
                    yield* repository.markDigestDelivered(
                        rows.map((row) => row.id),
                        at
                    )
                    return
                }

                const attempts = Math.max(...rows.map((row) => row.attempts))
                const reason = outcome.error ?? 'digest delivery failed'
                if (attempts + 1 >= MAX_DIGEST_ATTEMPTS) {
                    yield* repository.markDigestFailed(
                        rows.map((row) => row.id),
                        reason
                    )
                    return
                }
                yield* repository.bumpDigestAttempt(
                    rows.map((row) => row.id),
                    reason,
                    new Date(at.getTime() + DIGEST_RETRY_MS)
                )
            })
        }

        run(): Effect.Effect<void> {
            const interval = this.options.intervalMs ?? DIGEST_POLL_INTERVAL_MS
            return this.flushDue().pipe(
                Effect.repeat(Schedule.spaced(interval)),
                Effect.asVoid
            )
        }
    }
}

export const notificationDigestLifecycle = () =>
    serviceLifecycle(NotificationDigest)
