import { Context, Effect } from 'effect'

import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'

import {
    NotificationChannelNotFound,
    NotificationDispatchFailed,
} from '../notifications.errors'
import { callIdentityNotifications } from './identity-notifications.client'

import type { DeliveryOutcome, NotificationMessage } from './types'

export type NotificationDispatcherShape = {
    /**
     * A caller-composed message, delivered by identity through the same channel lookup,
     * maintenance/silence evaluation and delivery ledger as an outbox event.
     */
    readonly dispatchAlert: (input: {
        readonly message: NotificationMessage
        readonly ruleId?: string | null
        readonly channelIds?: readonly string[] | null
        readonly cooldownMs?: number | null
        readonly severity?: 'critical' | 'warning' | 'info' | null
        readonly projectId?: string | null
        readonly serviceId?: string | null
        readonly nodeId?: string | null
        readonly labels?: Readonly<Record<string, string>>
    }) => Effect.Effect<void, StorageFailure | NotificationDispatchFailed>
    /**
     * One delivery to one channel, outside the cooldown/incident rules.
     */
    readonly deliverToChannel: (input: {
        readonly channelId: string
        readonly eventId: string
        readonly incidentId: string | null
        readonly message: NotificationMessage
    }) => Effect.Effect<
        DeliveryOutcome,
        | StorageFailure
        | NotificationChannelNotFound
        | NotificationDispatchFailed
    >
}

const isOrpcFailure = (
    cause: unknown
): cause is { readonly code: string; readonly message: string } =>
    cause !== null &&
    typeof cause === 'object' &&
    'code' in cause &&
    typeof (cause as { readonly code: unknown }).code === 'string' &&
    'message' in cause &&
    typeof (cause as { readonly message: unknown }).message === 'string'

/**
 * Identity-owned notification dispatch, reached through identity's peer-only
 * internal contract with a signed system-actor claim. Identity runs the shared
 * dispatcher over its own channel/rule/maintenance/silence rows, so the BFF
 * never opens a second connection to those tables.
 */
export class NotificationDispatcher extends Context.Service<
    NotificationDispatcher,
    NotificationDispatcherShape
>()('bff/NotificationDispatcher') {
    static readonly live = class NotificationDispatcherImpl implements NotificationDispatcherShape {
        dispatchAlert(
            input: Parameters<NotificationDispatcherShape['dispatchAlert']>[0]
        ): ReturnType<NotificationDispatcherShape['dispatchAlert']> {
            return callIdentityNotifications(
                (client) =>
                    client
                        .dispatchAlert({
                            message: {
                                eventId: input.message.eventId,
                                eventType: input.message.eventType,
                                severity: input.message.severity,
                                title: input.message.title,
                                body: input.message.body,
                                resourceKey: input.message.resourceKey,
                                projectId: input.message.projectId,
                                occurredAt: input.message.occurredAt,
                                link: input.message.link,
                            },
                            ...(input.ruleId === undefined
                                ? {}
                                : { ruleId: input.ruleId }),
                            ...(input.channelIds === undefined
                                ? {}
                                : {
                                      channelIds:
                                          input.channelIds === null
                                              ? null
                                              : [...input.channelIds],
                                  }),
                            ...(input.cooldownMs === undefined
                                ? {}
                                : { cooldownMs: input.cooldownMs }),
                            ...(input.severity === undefined
                                ? {}
                                : { severity: input.severity }),
                            ...(input.projectId === undefined
                                ? {}
                                : { projectId: input.projectId }),
                            ...(input.serviceId === undefined
                                ? {}
                                : { serviceId: input.serviceId }),
                            ...(input.nodeId === undefined
                                ? {}
                                : { nodeId: input.nodeId }),
                            ...(input.labels === undefined
                                ? {}
                                : { labels: { ...input.labels } }),
                        })
                        .pipe(Effect.asVoid),
                (cause) => {
                    if (isOrpcFailure(cause) && cause.code === 'FAILED_DEPENDENCY') {
                        return new NotificationDispatchFailed({
                            channelId: '',
                            eventId: input.message.eventId,
                            reason: cause.message,
                        })
                    }
                    return new StorageFailure({ cause })
                }
            )
        }

        deliverToChannel(
            input: Parameters<
                NotificationDispatcherShape['deliverToChannel']
            >[0]
        ): ReturnType<NotificationDispatcherShape['deliverToChannel']> {
            return callIdentityNotifications(
                (client) =>
                    client
                        .deliverToChannel({
                            channelId: input.channelId,
                            eventId: input.eventId,
                            incidentId: input.incidentId,
                            message: {
                                eventId: input.message.eventId,
                                eventType: input.message.eventType,
                                severity: input.message.severity,
                                title: input.message.title,
                                body: input.message.body,
                                resourceKey: input.message.resourceKey,
                                projectId: input.message.projectId,
                                occurredAt: input.message.occurredAt,
                                link: input.message.link,
                            },
                        })
                        .pipe(
                            Effect.map(
                                (outcome) =>
                                    ({
                                        delivered: outcome.delivered,
                                        ...(outcome.statusCode === undefined
                                            ? {}
                                            : { statusCode: outcome.statusCode }),
                                        ...(outcome.error === undefined
                                            ? {}
                                            : { error: outcome.error }),
                                        ...(outcome.gone === undefined
                                            ? {}
                                            : { gone: outcome.gone }),
                                        ...(outcome.attempts === undefined
                                            ? {}
                                            : { attempts: outcome.attempts }),
                                    }) satisfies DeliveryOutcome
                            )
                        ),
                (cause) => {
                    if (isOrpcFailure(cause) && cause.code === 'NOT_FOUND') {
                        return new NotificationChannelNotFound({
                            channelId: input.channelId,
                        })
                    }
                    if (isOrpcFailure(cause) && cause.code === 'FAILED_DEPENDENCY') {
                        return new NotificationDispatchFailed({
                            channelId: input.channelId,
                            eventId: input.eventId,
                            reason: cause.message,
                        })
                    }
                    return new StorageFailure({ cause })
                }
            )
        }
    }
}
