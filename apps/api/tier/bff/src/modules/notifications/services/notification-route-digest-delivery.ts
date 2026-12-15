import { Effect } from 'effect'

import type {
    NotificationRouteDigestChannelResult,
    NotificationRouteDigestFlushEntry,
} from '@deployer/bff-contracts/modules/notifications'
import type { ApiEnv } from '@deployer/env'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import {
    NotificationChannelNotFound,
    NotificationDispatchFailed,
    NotificationDispatcher,
    NotificationRepository,
    resolveSmtpConfig,
} from '@deployer/shared/core/modules/notifications/index'
import type { DeliveryOutcome } from '@deployer/shared/core/modules/notifications/index'
import type { NotificationDispatcherShape } from '@deployer/shared/core/modules/notifications/dispatcher/dispatcher'

import { channelReadinessForRoute } from '../notifications.model'
import { NotificationEnvPort } from '../notifications.ports'
import {
    NotificationRouteRepository,
    type NotificationRouteDigestViewRow,
    type NotificationRouteRepositoryShape,
} from '../repositories/notification-route.repository'

export type NotificationRouteDigestDeliveryRequirements =
    | NotificationRouteRepository
    | NotificationRepository
    | NotificationDispatcher
    | NotificationEnvPort

const envSource = (env: {
    readonly get: (key: keyof ApiEnv) => unknown
}): { readonly get: (key: string) => unknown } => ({
    get: (key: string) => env.get(key as keyof ApiEnv),
})

const isSmtpConfigured = (env: {
    readonly get: (key: keyof ApiEnv) => unknown
}): boolean => resolveSmtpConfig(envSource(env)).status === 'configured'

/** The two typed refusals a digest flush turns into a channel result. */
function isDeliveryRefusal(
    error:
        | StorageFailure
        | NotificationDispatchFailed
        | NotificationChannelNotFound
): error is NotificationDispatchFailed | NotificationChannelNotFound {
    return (
        error instanceof NotificationDispatchFailed ||
        error instanceof NotificationChannelNotFound
    )
}

export function digestStatusOf(
    results: readonly NotificationRouteDigestChannelResult[]
): NotificationRouteDigestFlushEntry['status'] {
    if (results.length === 0) return 'not_configured'
    if (results.some((entry) => entry.outcome === 'failed')) return 'failed'
    if (results.some((entry) => entry.outcome === 'not_configured'))
        return 'not_configured'
    return 'flushed'
}

function entryOf(
    digest: NotificationRouteDigestViewRow,
    status: NotificationRouteDigestFlushEntry['status'],
    channels: NotificationRouteDigestChannelResult[]
): NotificationRouteDigestFlushEntry {
    return {
        digestId: digest.id,
        routeId: digest.routeId,
        eventId: digest.eventId,
        deliveryEventId: digest.deliveryEventId,
        status,
        channels,
    }
}

function deliverChannels(
    digest: NotificationRouteDigestViewRow
): Effect.Effect<
    NotificationRouteDigestChannelResult[],
    StorageFailure,
    NotificationRepository | NotificationDispatcher | NotificationEnvPort
> {
    return Effect.gen(function* () {
        const channels = yield* NotificationRepository
        const dispatcher = yield* NotificationDispatcher
        const env = yield* NotificationEnvPort
        const smtp = isSmtpConfigured(env)
        const results: NotificationRouteDigestChannelResult[] = []
        for (const channelId of digest.channelIds) {
            const channel = yield* channels.findChannel(channelId)
            const readiness = channelReadinessForRoute({
                channelId,
                channel,
                smtpConfigured: smtp,
            })
            if (!readiness.configured) {
                results.push({
                    channelId,
                    outcome: 'not_configured',
                    statusCode: null,
                    reason: readiness.reason,
                    attempts: 0,
                })
                continue
            }

            // The ledger's `(event_id, channel_id)` uniqueness is what makes
            // a retried flush skip a channel that already delivered: the
            // delivery id is the row's deterministic `deliveryEventId`.
            const outcome = yield* dispatcher
                .deliverToChannel({
                    channelId,
                    eventId: digest.deliveryEventId,
                    incidentId: null,
                    message: {
                        eventId: digest.deliveryEventId,
                        eventType: digest.eventType,
                        severity: digest.severity,
                        title: digest.title,
                        body: digest.body,
                        resourceKey: digest.resourceKey,
                        projectId: digest.projectId,
                        occurredAt: digest.occurredAt.toISOString(),
                        link: digest.link,
                    },
                })
                .pipe(
                    Effect.catchIf(
                        isDeliveryRefusal,
                        (
                            error
                        ): Effect.Effect<DeliveryOutcome, StorageFailure> =>
                            Effect.succeed({
                                delivered: false,
                                error:
                                    error instanceof NotificationDispatchFailed
                                        ? error.reason
                                        : 'the channel was deleted',
                            })
                    )
                )
            results.push({
                channelId,
                outcome: outcome.delivered ? 'delivered' : 'failed',
                statusCode: outcome.statusCode ?? null,
                reason: outcome.delivered
                    ? null
                    : (outcome.error ?? 'delivery failed'),
                attempts: outcome.attempts ?? 1,
            })
        }
        return results
    })
}

function markDigest(
    repository: NotificationRouteRepositoryShape,
    id: string,
    status: NotificationRouteDigestFlushEntry['status'],
    results: readonly NotificationRouteDigestChannelResult[],
    at: Date,
    owner: string
): Effect.Effect<void, StorageFailure> {
    const reason =
        results.find((entry) => entry.outcome !== 'delivered')?.reason ??
        'no channel can deliver this digest'
    if (status === 'flushed') return repository.markDigestFlushed(id, at, owner)
    if (status === 'suppressed')
        return repository.markDigestSuppressed(id, reason, owner)
    if (status === 'not_configured')
        return repository.markDigestNotConfigured(id, reason, owner)
    return repository.markDigestFailed(id, reason, owner)
}

/**
 * Deliver one already-claimed digest through the shared dispatcher and persist
 * its typed outcome. The claim is released in all paths (success, typed
 * failure, storage failure or defect); a crashed process falls back to the
 * claim TTL.
 *
 * Both the manual flush and the background flusher call this, so route
 * disabled/deleted handling, readiness gating, the deterministic ledger id and
 * the persisted status cannot drift between the two paths.
 */
export function processClaimedDigest(
    digest: NotificationRouteDigestViewRow,
    owner: string,
    at: Date
): Effect.Effect<
    NotificationRouteDigestFlushEntry,
    StorageFailure,
    NotificationRouteDigestDeliveryRequirements
> {
    return Effect.gen(function* () {
        const repository = yield* NotificationRouteRepository
        const program = Effect.gen(function* () {
            const route = yield* repository.findRoute(digest.routeId)
            if (route === null) {
                yield* repository.markDigestFailed(
                    digest.id,
                    'the route was deleted',
                    owner
                )
                return entryOf(digest, 'failed', [])
            }
            if (!route.enabled) {
                yield* repository.markDigestSuppressed(
                    digest.id,
                    'the route is switched off',
                    owner
                )
                return entryOf(digest, 'suppressed', [])
            }

            const channelResults = yield* deliverChannels(digest)
            const status = digestStatusOf(channelResults)
            yield* markDigest(
                repository,
                digest.id,
                status,
                channelResults,
                at,
                owner
            )
            return entryOf(digest, status, channelResults)
        })
        return yield* program.pipe(
            Effect.ensuring(
                repository
                    .releaseDigestClaim(digest.id, owner)
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `route digest claim release failed for ${digest.id}: ${String(cause)}`
                            )
                        )
                    )
            )
        )
    })
}
