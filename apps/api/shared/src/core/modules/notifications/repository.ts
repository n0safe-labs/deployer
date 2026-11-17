import { and, desc, eq, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    notificationChannels,
    notificationDeliveries,
    notificationIncidents,
} from '@deployer/nest-schema/global/platform/notifications'

import { DatabasePort, storage, type StorageFailure } from '../database/storage'

type DatabaseShape = Context.Service.Shape<typeof DatabasePort>

export type NotificationChannelRow = typeof notificationChannels.$inferSelect
export type NotificationIncidentRow = typeof notificationIncidents.$inferSelect

export type NewChannelInput = {
    readonly scope: 'platform' | 'project'
    readonly projectId: string | null
    readonly kind: 'slack' | 'discord' | 'webhook' | 'push'
    readonly name: string
    readonly target: string | null
    readonly signingSecret: string | null
    readonly config: { readonly userIds?: readonly string[] }
    readonly eventTypes: readonly string[]
    readonly enabled: boolean
}

export type ChannelPatch = {
    kind?: NewChannelInput['kind']
    name?: string
    target?: string | null
    signingSecret?: string | null
    config?: { readonly userIds?: readonly string[] }
    eventTypes?: readonly string[]
    enabled?: boolean
}

export type DeliveryRecord = {
    readonly eventId: string
    readonly channelId: string
    readonly incidentId: string | null
    readonly status: 'delivered' | 'failed' | 'suppressed'
    readonly statusCode?: number | undefined
    readonly error?: string | undefined
}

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
    readonly deleteChannel: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure>
    /** Enabled channels whose scope covers the project and whose filter accepts the type. */
    readonly findChannelsForEvent: (input: {
        readonly projectId: string | null
        readonly eventType: string
    }) => Effect.Effect<NotificationChannelRow[], StorageFailure>
    readonly findOpenIncident: (
        channelId: string,
        resourceKey: string
    ) => Effect.Effect<NotificationIncidentRow | null, StorageFailure>
    readonly openIncident: (input: {
        readonly channelId: string
        readonly resourceKey: string
        readonly eventType: string
    }) => Effect.Effect<NotificationIncidentRow, StorageFailure>
    /** Record a successful notification and bump the count. */
    readonly touchIncident: (id: string) => Effect.Effect<void, StorageFailure>
    readonly resolveIncident: (
        id: string
    ) => Effect.Effect<void, StorageFailure>
    readonly findDelivery: (
        eventId: string,
        channelId: string
    ) => Effect.Effect<{ readonly status: string } | null, StorageFailure>
    /** Idempotent per (event, channel): a retried outbox row updates, never duplicates. */
    readonly recordDelivery: (
        record: DeliveryRecord
    ) => Effect.Effect<void, StorageFailure>
    /** Recent attempts, newest first (`OBS-024` read side, bounded). */
    readonly recentDeliveries: (
        limit: number
    ) => Effect.Effect<
        (typeof notificationDeliveries.$inferSelect)[],
        StorageFailure
    >
}

export class NotificationRepository extends Context.Service<
    NotificationRepository,
    NotificationRepositoryShape
>()('shared/NotificationRepository') {
    /** The database is a constructor argument: the module builds it over the global `DatabasePort`. */
    static readonly live = class NotificationRepositoryImpl implements NotificationRepositoryShape {
        constructor(private readonly database: DatabaseShape) {}

        listChannels(
            projectId: string | null
        ): ReturnType<NotificationRepositoryShape['listChannels']> {
            return storage(this.database, () =>
                this.database.db
                    .select()
                    .from(notificationChannels)
                    .where(
                        projectId === null
                            ? eq(notificationChannels.scope, 'platform')
                            : or(
                                  eq(notificationChannels.scope, 'platform'),
                                  eq(notificationChannels.projectId, projectId)
                              )
                    )
                    .orderBy(desc(notificationChannels.createdAt))
            )
        }

        findChannel(
            id: string
        ): ReturnType<NotificationRepositoryShape['findChannel']> {
            return storage(this.database, async () => {
                const [row] = await this.database.db
                    .select()
                    .from(notificationChannels)
                    .where(eq(notificationChannels.id, id))
                    .limit(1)
                return row ?? null
            })
        }

        createChannel(
            input: NewChannelInput
        ): ReturnType<NotificationRepositoryShape['createChannel']> {
            return storage(this.database, async () => {
                const [row] = await this.database.db
                    .insert(notificationChannels)
                    .values({
                        scope: input.scope,
                        projectId: input.projectId,
                        kind: input.kind,
                        name: input.name,
                        target: input.target,
                        signingSecret: input.signingSecret,
                        config:
                            input.config.userIds === undefined
                                ? {}
                                : { userIds: [...input.config.userIds] },
                        eventTypes: [...input.eventTypes],
                        enabled: input.enabled,
                    })
                    .returning()
                if (row === undefined)
                    throw new Error(
                        'notification channel insert returned no row'
                    )
                return row
            })
        }

        updateChannel(
            id: string,
            patch: ChannelPatch
        ): ReturnType<NotificationRepositoryShape['updateChannel']> {
            return storage(this.database, async () => {
                const values: Record<string, unknown> = {
                    updatedAt: new Date(),
                }
                if (patch.kind !== undefined) values.kind = patch.kind
                if (patch.name !== undefined) values.name = patch.name
                if (patch.target !== undefined) values.target = patch.target
                if (patch.signingSecret !== undefined)
                    values.signingSecret = patch.signingSecret
                if (patch.config !== undefined)
                    values.config =
                        patch.config.userIds === undefined
                            ? {}
                            : { userIds: [...patch.config.userIds] }
                if (patch.eventTypes !== undefined)
                    values.eventTypes = [...patch.eventTypes]
                if (patch.enabled !== undefined) values.enabled = patch.enabled

                const [row] = await this.database.db
                    .update(notificationChannels)
                    .set(values)
                    .where(eq(notificationChannels.id, id))
                    .returning()
                return row ?? null
            })
        }

        deleteChannel(
            id: string
        ): ReturnType<NotificationRepositoryShape['deleteChannel']> {
            return storage(this.database, async () => {
                const rows = await this.database.db
                    .delete(notificationChannels)
                    .where(eq(notificationChannels.id, id))
                    .returning({ id: notificationChannels.id })
                return rows.length > 0
            })
        }

        findChannelsForEvent({
            projectId,
            eventType,
        }: {
            readonly projectId: string | null
            readonly eventType: string
        }): ReturnType<NotificationRepositoryShape['findChannelsForEvent']> {
            return Effect.map(
                storage(this.database, () =>
                    this.database.db
                        .select()
                        .from(notificationChannels)
                        .where(
                            and(
                                eq(notificationChannels.enabled, true),
                                projectId === null
                                    ? eq(notificationChannels.scope, 'platform')
                                    : or(
                                          eq(
                                              notificationChannels.scope,
                                              'platform'
                                          ),
                                          eq(
                                              notificationChannels.projectId,
                                              projectId
                                          )
                                      )
                            )
                        )
                ),
                // The filter is a small JSON array and channels are few; filtering here keeps
                // the query portable (jsonb containment differs between dialects/tests).
                (rows) =>
                    rows.filter(
                        (row) =>
                            row.eventTypes.length === 0 ||
                            row.eventTypes.includes(eventType)
                    )
            )
        }

        findOpenIncident(
            channelId: string,
            resourceKey: string
        ): ReturnType<NotificationRepositoryShape['findOpenIncident']> {
            return storage(this.database, async () => {
                const [row] = await this.database.db
                    .select()
                    .from(notificationIncidents)
                    .where(
                        and(
                            eq(notificationIncidents.channelId, channelId),
                            eq(notificationIncidents.resourceKey, resourceKey),
                            eq(notificationIncidents.state, 'open')
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        }

        openIncident(
            input: Parameters<NotificationRepositoryShape['openIncident']>[0]
        ): ReturnType<NotificationRepositoryShape['openIncident']> {
            return storage(this.database, async () => {
                const [inserted] = await this.database.db
                    .insert(notificationIncidents)
                    .values({
                        channelId: input.channelId,
                        resourceKey: input.resourceKey,
                        eventType: input.eventType,
                    })
                    // Concurrent dispatchers race on the partial unique index; the winner's
                    // row is what the loser reads below.
                    .onConflictDoNothing()
                    .returning()
                if (inserted !== undefined) return inserted

                const [existing] = await this.database.db
                    .select()
                    .from(notificationIncidents)
                    .where(
                        and(
                            eq(
                                notificationIncidents.channelId,
                                input.channelId
                            ),
                            eq(
                                notificationIncidents.resourceKey,
                                input.resourceKey
                            ),
                            eq(notificationIncidents.state, 'open')
                        )
                    )
                    .limit(1)
                if (existing === undefined)
                    throw new Error('open incident disappeared')
                return existing
            })
        }

        touchIncident(
            id: string
        ): ReturnType<NotificationRepositoryShape['touchIncident']> {
            return storage(this.database, async () => {
                await this.database.db
                    .update(notificationIncidents)
                    .set({
                        lastNotifiedAt: new Date(),
                        // One statement: a read + write would let concurrent deliveries
                        // overwrite each other's count.
                        notifyCount: sql`${notificationIncidents.notifyCount} + 1`,
                        updatedAt: new Date(),
                    })
                    .where(eq(notificationIncidents.id, id))
            })
        }

        resolveIncident(
            id: string
        ): ReturnType<NotificationRepositoryShape['resolveIncident']> {
            return storage(this.database, async () => {
                await this.database.db
                    .update(notificationIncidents)
                    .set({ state: 'resolved', updatedAt: new Date() })
                    .where(eq(notificationIncidents.id, id))
            })
        }

        findDelivery(
            eventId: string,
            channelId: string
        ): ReturnType<NotificationRepositoryShape['findDelivery']> {
            return storage(this.database, async () => {
                const [row] = await this.database.db
                    .select({ status: notificationDeliveries.status })
                    .from(notificationDeliveries)
                    .where(
                        and(
                            eq(notificationDeliveries.eventId, eventId),
                            eq(notificationDeliveries.channelId, channelId)
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        }

        recordDelivery(
            record: DeliveryRecord
        ): ReturnType<NotificationRepositoryShape['recordDelivery']> {
            return storage(this.database, async () => {
                await this.database.db
                    .insert(notificationDeliveries)
                    .values({
                        eventId: record.eventId,
                        channelId: record.channelId,
                        incidentId: record.incidentId,
                        status: record.status,
                        statusCode: record.statusCode ?? null,
                        error: record.error ?? null,
                    })
                    .onConflictDoUpdate({
                        target: [
                            notificationDeliveries.eventId,
                            notificationDeliveries.channelId,
                        ],
                        set: {
                            status: record.status,
                            statusCode: record.statusCode ?? null,
                            error: record.error ?? null,
                            incidentId: record.incidentId,
                        },
                    })
            })
        }

        recentDeliveries(
            limit: number
        ): ReturnType<NotificationRepositoryShape['recentDeliveries']> {
            return storage(this.database, () =>
                this.database.db
                    .select()
                    .from(notificationDeliveries)
                    .orderBy(desc(notificationDeliveries.createdAt))
                    .limit(limit)
            )
        }
    }
}
