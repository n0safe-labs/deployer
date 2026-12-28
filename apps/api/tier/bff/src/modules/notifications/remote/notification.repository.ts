import { Context, Effect } from 'effect'

import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'

import { callIdentityNotifications } from './identity-notifications.client'
import { asDate } from './mapping'

import type {
    ChannelPatch,
    DeliveryAttemptRow,
    DeliveryQuery,
    DeliveryRecord,
    EventContext,
    NewChannelInput,
    NotificationChannelRow,
} from './types'

export type NotificationRepositoryShape = {
    readonly listChannels: (
        projectId: string | null
    ) => Effect.Effect<NotificationChannelRow[], StorageFailure>
    readonly findChannel: (
        id: string
    ) => Effect.Effect<NotificationChannelRow | null, StorageFailure>
    readonly createChannel: (
        input: NewChannelInput
    ) => Effect.Effect<NotificationChannelRow, StorageFailure>
    readonly updateChannel: (
        id: string,
        patch: ChannelPatch
    ) => Effect.Effect<NotificationChannelRow | null, StorageFailure>
    /** Idempotent per (event, channel): a retried outbox row updates, never duplicates. */
    readonly recordDelivery: (
        record: DeliveryRecord
    ) => Effect.Effect<void, StorageFailure>
    /** Recent attempts, newest first (`OBS-024` read side, bounded by a keyset cursor). */
    readonly listDeliveries: (
        query: DeliveryQuery
    ) => Effect.Effect<DeliveryAttemptRow[], StorageFailure>
    /**
     * The project/service/environment an event belongs to. The producer usually names the
     * service or deployment, not the project, so the channel lookup needs this read.
     */
    readonly resolveEventContext: (input: {
        readonly projectId?: unknown
        readonly serviceId?: unknown
        readonly deploymentId?: unknown
        readonly alertConfig?: unknown
    }) => Effect.Effect<EventContext, StorageFailure>
}

const toChannelRow = (row: {
    id: string
    scope: NotificationChannelRow['scope']
    projectId: string | null
    kind: NotificationChannelRow['kind']
    name: string
    target: string | null
    signingSecret: string | null
    secrets: string | null
    config: NotificationChannelRow['config']
    eventTypes: string[]
    enabled: boolean
    createdAt: Date | string
    updatedAt: Date | string
}): NotificationChannelRow => ({
    ...row,
    createdAt: asDate(row.createdAt),
    updatedAt: asDate(row.updatedAt),
})

const channelWriteOf = (input: NewChannelInput) => ({
    scope: input.scope,
    projectId: input.projectId,
    kind: input.kind,
    name: input.name,
    target: input.target,
    signingSecret: input.signingSecret,
    secrets: {
        ...(input.secrets.token === undefined
            ? {}
            : { token: input.secrets.token }),
        ...(input.secrets.userKey === undefined
            ? {}
            : { userKey: input.secrets.userKey }),
        ...(input.secrets.apiKey === undefined
            ? {}
            : { apiKey: input.secrets.apiKey }),
        ...(input.secrets.larkSecret === undefined
            ? {}
            : { larkSecret: input.secrets.larkSecret }),
        ...(input.secrets.urls === undefined
            ? {}
            : { urls: [...input.secrets.urls] }),
    },
    config: input.config,
    eventTypes: [...input.eventTypes],
    enabled: input.enabled,
})

const channelPatchOf = (patch: ChannelPatch) => ({
    ...(patch.kind === undefined ? {} : { kind: patch.kind }),
    ...(patch.name === undefined ? {} : { name: patch.name }),
    ...(patch.target === undefined ? {} : { target: patch.target }),
    ...(patch.signingSecret === undefined
        ? {}
        : { signingSecret: patch.signingSecret }),
    ...(patch.secrets === undefined
        ? {}
        : {
              secrets: {
                  ...(patch.secrets.token === undefined
                      ? {}
                      : { token: patch.secrets.token }),
                  ...(patch.secrets.userKey === undefined
                      ? {}
                      : { userKey: patch.secrets.userKey }),
                  ...(patch.secrets.apiKey === undefined
                      ? {}
                      : { apiKey: patch.secrets.apiKey }),
                  ...(patch.secrets.larkSecret === undefined
                      ? {}
                      : { larkSecret: patch.secrets.larkSecret }),
                  ...(patch.secrets.urls === undefined
                      ? {}
                      : { urls: [...patch.secrets.urls] }),
              },
          }),
    ...(patch.config === undefined ? {} : { config: patch.config }),
    ...(patch.eventTypes === undefined
        ? {}
        : { eventTypes: [...patch.eventTypes] }),
    ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
})

const toAttemptRow = (row: {
    id: string
    channelId: string
    channelName: string | null
    eventType: string | null
    status: DeliveryAttemptRow['status']
    statusCode: number | null
    error: string | null
    attempts: number
    createdAt: Date | string
}): DeliveryAttemptRow => ({ ...row, createdAt: asDate(row.createdAt) })

/**
 * Identity-owned notification channels, the delivery ledger and event context,
 * reached through identity's peer-only internal contract.
 */
export class NotificationRepository extends Context.Service<
    NotificationRepository,
    NotificationRepositoryShape
>()('bff/NotificationRepository') {
    static readonly live = class NotificationRepositoryImpl implements NotificationRepositoryShape {
        listChannels(
            projectId: string | null
        ): ReturnType<NotificationRepositoryShape['listChannels']> {
            return callIdentityNotifications((client) =>
                client
                    .listChannels({ projectId })
                    .pipe(Effect.map((rows) => rows.map(toChannelRow)))
            )
        }

        findChannel(
            id: string
        ): ReturnType<NotificationRepositoryShape['findChannel']> {
            return callIdentityNotifications((client) =>
                client.findChannel({ id }).pipe(
                    Effect.map((row) =>
                        row === null ? null : toChannelRow(row)
                    )
                )
            )
        }

        createChannel(
            input: NewChannelInput
        ): ReturnType<NotificationRepositoryShape['createChannel']> {
            return callIdentityNotifications((client) =>
                client
                    .createChannel(channelWriteOf(input))
                    .pipe(Effect.map(toChannelRow))
            )
        }

        updateChannel(
            id: string,
            patch: ChannelPatch
        ): ReturnType<NotificationRepositoryShape['updateChannel']> {
            return callIdentityNotifications((client) =>
                client
                    .updateChannel({
                        id,
                        patch: channelPatchOf(patch),
                    })
                    .pipe(
                        Effect.map((row) =>
                            row === null ? null : toChannelRow(row)
                        )
                    )
            )
        }

        recordDelivery(
            record: DeliveryRecord
        ): ReturnType<NotificationRepositoryShape['recordDelivery']> {
            return callIdentityNotifications((client) =>
                client
                    .recordDelivery({
                        eventId: record.eventId,
                        channelId: record.channelId,
                        incidentId: record.incidentId,
                        ruleId: record.ruleId ?? null,
                        status: record.status,
                        statusCode: record.statusCode ?? null,
                        error: record.error ?? null,
                        attempts: record.attempts ?? null,
                    })
                    .pipe(Effect.asVoid)
            )
        }

        listDeliveries(
            query: DeliveryQuery
        ): ReturnType<NotificationRepositoryShape['listDeliveries']> {
            return callIdentityNotifications((client) =>
                client
                    .listDeliveries({
                        limit: query.limit,
                        channelId: query.channelId,
                        before: query.before,
                    })
                    .pipe(Effect.map((rows) => rows.map(toAttemptRow)))
            )
        }

        resolveEventContext(input: {
            readonly projectId?: unknown
            readonly serviceId?: unknown
            readonly deploymentId?: unknown
            readonly alertConfig?: unknown
        }): ReturnType<NotificationRepositoryShape['resolveEventContext']> {
            return callIdentityNotifications((client) =>
                client
                    .resolveEventContext({
                        ...(input.projectId === undefined
                            ? {}
                            : { projectId: input.projectId }),
                        ...(input.serviceId === undefined
                            ? {}
                            : { serviceId: input.serviceId }),
                        ...(input.deploymentId === undefined
                            ? {}
                            : { deploymentId: input.deploymentId }),
                        ...(input.alertConfig === undefined
                            ? {}
                            : { alertConfig: input.alertConfig }),
                    })
                    .pipe(
                        Effect.map((context) => ({
                            ...context,
                            alertConfig: context.alertConfig ?? null,
                        }))
                    )
            )
        }
    }
}
