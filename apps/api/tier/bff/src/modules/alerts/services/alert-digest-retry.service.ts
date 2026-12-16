import { createHash } from 'node:crypto'

import { Context, Effect } from 'effect'

import type {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import type { NotificationSeverity } from '@deployer/shared/core/modules/notifications/channel-config'
import type { NotificationDispatcherShape } from '@deployer/shared/core/modules/notifications/dispatcher/dispatcher'
import { NotificationDispatcher } from '@deployer/shared/core/modules/notifications/index'

import { AlertEvaluatorRepository } from '../repositories/alert-evaluator.repository'

import type {
    AlertDigestQueueRow,
    AlertDigestRetryStateRow,
    AlertEvaluatorRepositoryShape,
} from '../repositories/alert-evaluator.repository'

export const ALERT_DIGEST_RETRY_MAX_ATTEMPTS = 5
export const ALERT_DIGEST_RETRY_BASE_DELAY_MS = 5 * 60 * 1000
export const ALERT_DIGEST_RETRY_MAX_DELAY_MS = 60 * 60 * 1000
export const ALERT_DIGEST_RETRY_BATCH_SIZE = 200

export type AlertDigestRetryOptions = {
    readonly now?: () => Date
    readonly maxAttempts?: number
    readonly baseDelayMs?: number
    readonly maxDelayMs?: number
    readonly batchSize?: number
}

export type AlertDigestRetryResult = {
    processed: number
    delivered: number
    retried: number
    deadLettered: number
}

export type AlertDigestRetryRepository = Pick<
    AlertEvaluatorRepositoryShape,
    | 'listDueDigestQueueRows'
    | 'listDigestRetryRows'
    | 'findDigestChannel'
    | 'persistDigestRetryOutcome'
>

/** Exponential backoff capped at `maxDelayMs`; `failedAttempt` is 1-based. */
export function digestRetryDelayMs(
    failedAttempt: number,
    options: {
        readonly baseDelayMs?: number | undefined
        readonly maxDelayMs?: number | undefined
    } = {}
): number {
    const base = Math.max(
        1,
        options.baseDelayMs ?? ALERT_DIGEST_RETRY_BASE_DELAY_MS
    )
    const cap = Math.max(
        base,
        options.maxDelayMs ?? ALERT_DIGEST_RETRY_MAX_DELAY_MS
    )
    const exponent = Math.min(Math.max(0, Math.trunc(failedAttempt) - 1), 20)
    return Math.min(cap, base * 2 ** exponent)
}

/**
 * Deterministic digest delivery event id per queue group (sorted row ids):
 * retries reuse the same event id so the dispatcher's `(eventId, channelId)`
 * delivery ledger prevents a duplicate send after an ambiguous failure.
 */
export function digestEventIdForRows(
    rows: readonly Pick<AlertDigestQueueRow, 'id'>[]
): string {
    const digest = createHash('sha256')
        .update(
            `alert-digest:${rows
                .map((row) => row.id)
                .sort()
                .join(',')}`
        )
        .digest('hex')
    const variant = ((parseInt(digest.slice(16, 18), 16) & 0x3f) | 0x80)
        .toString(16)
        .padStart(2, '0')
    return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(
        13,
        16
    )}-${variant}${digest.slice(18, 20)}-${digest.slice(20, 32)}`
}

const severityRank: Readonly<Record<NotificationSeverity, number>> = {
    info: 1,
    warning: 2,
    critical: 3,
    resolved: 0,
}

function digestSeverity(
    rows: readonly AlertDigestQueueRow[]
): NotificationSeverity {
    let chosen: NotificationSeverity = 'resolved'
    for (const row of rows) {
        if (severityRank[row.severity] > severityRank[chosen])
            chosen = row.severity
    }
    return chosen
}

function digestTitle(rows: readonly AlertDigestQueueRow[]): string {
    if (rows.length === 1) return rows[0]?.title ?? 'Deployer notification'
    return `${String(rows.length)} Deployer notifications`
}

function digestBody(rows: readonly AlertDigestQueueRow[]): string {
    return rows.map((row) => `• ${row.title}\n  ${row.body}`).join('\n\n')
}

function errorText(cause: unknown): string {
    if (cause instanceof Error) return cause.message
    return String(cause)
}

type DigestGroup = {
    readonly key: string
    readonly userId: string
    readonly channelId: string
    readonly rows: readonly AlertDigestQueueRow[]
    readonly retries: readonly AlertDigestRetryStateRow[]
}

function maxAttemptsOf(group: DigestGroup, fallback: number): number {
    const values = group.retries.map((row) => row.maxAttempts)
    const max = values.length === 0 ? fallback : Math.max(...values)
    return Math.max(1, Math.trunc(max))
}

function attemptsOf(group: DigestGroup): number {
    const values = group.retries.map((row) => row.attempts)
    return values.length === 0 ? 0 : Math.max(...values)
}

/**
 * Flush due digest groups with persisted attempt count, exponential backoff
 * capped delay, terminal dead-letter state and a deterministic event id.
 * Runs inside the alert evaluator tick (DB + dispatcher requirements already
 * present); never sends after the cap and never marks a failed send delivered.
 */
export function flushAlertDigestRetries(input: {
    readonly at: Date
    readonly repository: AlertDigestRetryRepository
    readonly dispatcher: NotificationDispatcherShape
    readonly maxAttempts?: number
    readonly baseDelayMs?: number
    readonly maxDelayMs?: number
    readonly batchSize?: number
}): Effect.Effect<AlertDigestRetryResult, StorageFailure, DatabasePort> {
    return Effect.gen(function* () {
        const result: AlertDigestRetryResult = {
            processed: 0,
            delivered: 0,
            retried: 0,
            deadLettered: 0,
        }
        const rows = yield* input.repository.listDueDigestQueueRows(
            input.at,
            input.batchSize ?? ALERT_DIGEST_RETRY_BATCH_SIZE
        )
        if (rows.length === 0) return result
        const retries = yield* input.repository.listDigestRetryRows(
            rows.map((row) => row.id)
        )
        const retriesByQueue = new Map(
            retries.map((row) => [row.digestQueueId, row])
        )
        const groups = new Map<string, AlertDigestQueueRow[]>()
        for (const row of rows) {
            const key = `${row.userId}\u0000${row.channelId}`
            const group = groups.get(key)
            if (group === undefined) groups.set(key, [row])
            else group.push(row)
        }
        const maxFallback = input.maxAttempts ?? ALERT_DIGEST_RETRY_MAX_ATTEMPTS
        for (const groupRows of groups.values()) {
            result.processed += 1
            const first = groupRows[0]
            if (first === undefined) continue
            const groupRetries = groupRows
                .map((row) => retriesByQueue.get(row.id))
                .filter(
                    (row): row is AlertDigestRetryStateRow => row !== undefined
                )
            const group: DigestGroup = {
                key: `${first.userId}\u0000${first.channelId}`,
                userId: first.userId,
                channelId: first.channelId,
                rows: groupRows,
                retries: groupRetries,
            }
            if (
                groupRetries.some(
                    (row) =>
                        row.status === 'dead_letter' ||
                        row.status === 'delivered'
                )
            )
                continue
            const attempts = attemptsOf(group)
            const maxAttempts = maxAttemptsOf(group, maxFallback)
            const queueIds = groupRows.map((row) => row.id)
            if (attempts >= maxAttempts) {
                yield* input.repository.persistDigestRetryOutcome({
                    queueIds,
                    attempts,
                    maxAttempts,
                    status: 'dead_letter',
                    nextAttemptAt: input.at,
                    lastError: 'digest retry attempts exhausted',
                    queueStatus: 'failed',
                    now: input.at,
                })
                result.deadLettered += 1
                continue
            }
            const channel = yield* input.repository.findDigestChannel(
                group.channelId
            )
            if (channel === null) {
                yield* input.repository.persistDigestRetryOutcome({
                    queueIds,
                    attempts,
                    maxAttempts,
                    status: 'dead_letter',
                    nextAttemptAt: input.at,
                    lastError: 'the personal notification channel was deleted',
                    queueStatus: 'failed',
                    now: input.at,
                })
                result.deadLettered += 1
                continue
            }
            const eventId = digestEventIdForRows(groupRows)
            const outcome = yield* input.dispatcher
                .deliverToChannel({
                    channelId: group.channelId,
                    eventId,
                    incidentId: null,
                    message: {
                        eventId,
                        eventType: 'notification.digest',
                        severity: digestSeverity(groupRows),
                        title: digestTitle(groupRows),
                        body: digestBody(groupRows),
                        resourceKey: `notification-digest:${group.userId}`,
                        projectId: first.projectId,
                        occurredAt: input.at.toISOString(),
                        link:
                            groupRows.find((row) => row.link !== null)?.link ??
                            null,
                    },
                })
                .pipe(
                    Effect.catch((cause) =>
                        Effect.succeed({
                            delivered: false as const,
                            error: errorText(cause),
                        })
                    )
                )
            const nextAttempts = attempts + 1
            if (outcome.delivered) {
                yield* input.repository.persistDigestRetryOutcome({
                    queueIds,
                    attempts: nextAttempts,
                    maxAttempts,
                    status: 'delivered',
                    nextAttemptAt: input.at,
                    lastError: null,
                    queueStatus: 'delivered',
                    now: input.at,
                })
                result.delivered += 1
                continue
            }
            const reason = outcome.error ?? 'digest delivery failed'
            if (nextAttempts >= maxAttempts) {
                yield* input.repository.persistDigestRetryOutcome({
                    queueIds,
                    attempts: nextAttempts,
                    maxAttempts,
                    status: 'dead_letter',
                    nextAttemptAt: input.at,
                    lastError: reason,
                    queueStatus: 'failed',
                    now: input.at,
                })
                result.deadLettered += 1
                continue
            }
            const nextAttemptAt = new Date(
                input.at.getTime() +
                    digestRetryDelayMs(nextAttempts, {
                        baseDelayMs: input.baseDelayMs,
                        maxDelayMs: input.maxDelayMs,
                    })
            )
            yield* input.repository.persistDigestRetryOutcome({
                queueIds,
                attempts: nextAttempts,
                maxAttempts,
                status: 'retrying',
                nextAttemptAt,
                lastError: reason,
                queueStatus: 'pending',
                queueDueAt: nextAttemptAt,
                now: input.at,
            })
            result.retried += 1
        }
        return result
    })
}

export type AlertDigestRetryServiceShape = {
    readonly flushDue: (
        at?: Date
    ) => Effect.Effect<
        AlertDigestRetryResult,
        StorageFailure,
        AlertEvaluatorRepository | NotificationDispatcher | DatabasePort
    >
}

/**
 * Optional standalone wrapper for the persistent digest retry policy.
 *
 * The alert evaluator already calls `flushAlertDigestRetries` on each tick so
 * no module registration change is required; wiring this service as a provider
 * (with `AlertEvaluatorRepository` and `NotificationDispatcher` imported into
 * `AlertsModule`) lets an operator/manual job call the same policy explicitly.
 */
export class AlertDigestRetryService extends Context.Service<
    AlertDigestRetryService,
    AlertDigestRetryServiceShape
>()('bff/AlertDigestRetryService') {
    static readonly live = class AlertDigestRetryServiceImpl implements AlertDigestRetryServiceShape {
        constructor(private readonly options: AlertDigestRetryOptions = {}) {}

        flushDue(
            at?: Date
        ): ReturnType<AlertDigestRetryServiceShape['flushDue']> {
            const options = this.options
            return Effect.gen(function* () {
                const repository = yield* AlertEvaluatorRepository
                const dispatcher = yield* NotificationDispatcher
                return yield* flushAlertDigestRetries({
                    at: at ?? options.now?.() ?? new Date(),
                    repository,
                    dispatcher,
                    maxAttempts: options.maxAttempts,
                    baseDelayMs: options.baseDelayMs,
                    maxDelayMs: options.maxDelayMs,
                    batchSize: options.batchSize,
                })
            })
        }
    }
}
