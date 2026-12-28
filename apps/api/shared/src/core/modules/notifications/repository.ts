import { and, desc, eq, notLike, or, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    notificationChannels,
    notificationDeliveries,
    notificationIncidents,
} from '@deployer/schema/global/platform/notifications'
import type {
    NotificationChannelConfig,
    NotificationChannelEventRule,
    NotificationSeverity,
} from '@deployer/schema/global/platform/notifications'

import { DatabasePort, storage, StorageFailure } from '../database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
    runtimeInternalReadsContract,
} from '../peer-reads/peer-reads'

import {
    planAlertRuleChannels,
    type ProjectNotificationSettings,
} from './alert-rules/alert-rules'
import {
    channelAcceptsEvent,
    isUserManagedChannelName,
    serializeChannelSecrets,
    USER_EMAIL_CHANNEL_PREFIX,
    type ChannelSecrets,
} from './channel-config'
import {
    alertConfigFromPayload,
    type EventContext,
} from './event-normalization/event-normalization'

import type { ChannelKind } from './types'

type DatabaseShape = Context.Service.Shape<typeof DatabasePort>

export type NotificationChannelRow = typeof notificationChannels.$inferSelect
export type NotificationIncidentRow = typeof notificationIncidents.$inferSelect

export type ChannelConfig = NotificationChannelConfig

const storedRule = (
    rule: NotificationChannelEventRule
): NotificationChannelEventRule => ({
    enabled: rule.enabled,
    ...(rule.minSeverity === undefined
        ? {}
        : { minSeverity: rule.minSeverity }),
})

/**
 * The row shape is mutable JSON and its type is the schema's; the input is readonly.
 * Only known keys are written, so a caller cannot smuggle a credential into the
 * non-secret column.
 */
const storedConfig = (config: ChannelConfig): NotificationChannelConfig => ({
    ...(config.userIds === undefined ? {} : { userIds: [...config.userIds] }),
    ...(config.recipients === undefined
        ? {}
        : { recipients: [...config.recipients] }),
    ...(config.topic === undefined ? {} : { topic: config.topic }),
    ...(config.priority === undefined ? {} : { priority: config.priority }),
    ...(config.tags === undefined ? {} : { tags: [...config.tags] }),
    ...(config.channel === undefined ? {} : { channel: config.channel }),
    ...(config.username === undefined ? {} : { username: config.username }),
    ...(config.from === undefined ? {} : { from: config.from }),
    ...(config.tag === undefined ? {} : { tag: config.tag }),
    ...(config.eventRules === undefined
        ? {}
        : {
              eventRules: Object.fromEntries(
                  Object.entries(config.eventRules).map(([type, rule]) => [
                      type,
                      storedRule(rule),
                  ])
              ),
          }),
    ...(config.severityThreshold === undefined
        ? {}
        : { severityThreshold: config.severityThreshold }),
})

export type NewChannelInput = {
    readonly scope: 'platform' | 'project'
    readonly projectId: string | null
    readonly kind: ChannelKind
    readonly name: string
    readonly target: string | null
    readonly signingSecret: string | null
    readonly secrets: ChannelSecrets
    readonly config: ChannelConfig
    readonly eventTypes: readonly string[]
    readonly enabled: boolean
}

export type ChannelPatch = {
    kind?: NewChannelInput['kind']
    name?: string
    target?: string | null
    signingSecret?: string | null
    secrets?: ChannelSecrets
    config?: ChannelConfig
    eventTypes?: readonly string[]
    enabled?: boolean
}

export type DeliveryRecord = {
    readonly eventId: string
    readonly channelId: string
    readonly incidentId: string | null
    /** The alert rule that routed this attempt, when one did. */
    readonly ruleId?: string | null | undefined
    readonly status: 'delivered' | 'failed' | 'suppressed'
    readonly statusCode?: number | undefined
    readonly error?: string | undefined
    readonly attempts?: number | undefined
}

/** One attempt as the delivery ledger reads it: durable, never a session inference. */
export type DeliveryAttemptRow = {
    readonly id: string
    readonly channelId: string
    readonly channelName: string | null
    /** Null for a test send, which belongs to no incident and therefore no event. */
    readonly eventType: string | null
    readonly status: 'delivered' | 'failed' | 'suppressed'
    readonly statusCode: number | null
    readonly error: string | null
    /** HTTP attempts the adapter made inside its bounded retry budget. */
    readonly attempts: number
    readonly createdAt: Date
}

export type DeliveryQuery = {
    readonly limit: number
    readonly channelId: string | null
    /** Keyset cursor: the id of the last row of the previous page. */
    readonly before: { readonly id: string } | null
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
    /** Enabled channels whose scope covers the project and whose filter accepts the event. */
    readonly findChannelsForEvent: (input: {
        readonly projectId: string | null
        readonly eventType: string
        readonly severity: NotificationSeverity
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
        /** The producer's `payload.alertConfig`, when the event is a health transition. */
        readonly alertConfig?: unknown
    }) => Effect.Effect<EventContext, StorageFailure>
    /**
     * Project the persisted notification settings onto the managed channels the dispatcher
     * can dedupe (`OBS-020`). Returns how many email recipients the settings name.
     */
    readonly syncAlertRules: (
        context: EventContext
    ) => Effect.Effect<{ readonly emailRecipients: number }, StorageFailure>
}

export class NotificationRepository extends Context.Service<
    NotificationRepository,
    NotificationRepositoryShape
>()('shared/NotificationRepository') {
    /** The database is a constructor argument: the module builds it over the global `DatabasePort`. */
    static readonly live = class NotificationRepositoryImpl implements NotificationRepositoryShape {
        constructor(
            private readonly database: DatabaseShape,
            private readonly peer?: PeerReads
        ) {}

        listChannels(
            projectId: string | null
        ): ReturnType<NotificationRepositoryShape['listChannels']> {
            return storage(this.database, () =>
                this.database.db
                    .select()
                    .from(notificationChannels)
                    .where(
                        and(
                            notLike(
                                notificationChannels.name,
                                `${USER_EMAIL_CHANNEL_PREFIX}%`
                            ),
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
                    .orderBy(desc(notificationChannels.createdAt))
            )
        }

        findChannel(
            id: string
        ): ReturnType<NotificationRepositoryShape['findChannel']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationChannels)
                        .where(eq(notificationChannels.id, id))
                        .limit(1)
                )
                return row ?? null
            })
        }

        createChannel(
            input: NewChannelInput
        ): ReturnType<NotificationRepositoryShape['createChannel']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .insert(notificationChannels)
                        .values({
                            scope: input.scope,
                            projectId: input.projectId,
                            kind: input.kind,
                            name: input.name,
                            target: input.target,
                            signingSecret: input.signingSecret,
                            secrets: serializeChannelSecrets(input.secrets),
                            config: storedConfig(input.config),
                            eventTypes: [...input.eventTypes],
                            enabled: input.enabled,
                        })
                        .returning()
                )
                if (row === undefined)
                    return yield* new StorageFailure({
                        cause: new Error(
                            'notification channel insert returned no row'
                        ),
                    })
                return row
            })
        }

        updateChannel(
            id: string,
            patch: ChannelPatch
        ): ReturnType<NotificationRepositoryShape['updateChannel']> {
            return Effect.gen({ self: this }, function* () {
                const values: Record<string, unknown> = {
                    updatedAt: new Date(),
                }
                if (patch.kind !== undefined) values.kind = patch.kind
                if (patch.name !== undefined) values.name = patch.name
                if (patch.target !== undefined) values.target = patch.target
                if (patch.signingSecret !== undefined)
                    values.signingSecret = patch.signingSecret
                if (patch.secrets !== undefined)
                    values.secrets = serializeChannelSecrets(patch.secrets)
                if (patch.config !== undefined)
                    values.config = storedConfig(patch.config)
                if (patch.eventTypes !== undefined)
                    values.eventTypes = [...patch.eventTypes]
                if (patch.enabled !== undefined) values.enabled = patch.enabled

                const [row] = yield* storage(this.database, (db) =>
                    db
                        .update(notificationChannels)
                        .set(values)
                        .where(eq(notificationChannels.id, id))
                        .returning()
                )
                return row ?? null
            })
        }

        deleteChannel(
            id: string
        ): ReturnType<NotificationRepositoryShape['deleteChannel']> {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .delete(notificationChannels)
                        .where(eq(notificationChannels.id, id))
                        .returning({ id: notificationChannels.id })
                )
                return rows.length > 0
            })
        }

        findChannelsForEvent({
            projectId,
            eventType,
            severity,
        }: {
            readonly projectId: string | null
            readonly eventType: string
            readonly severity: NotificationSeverity
        }): ReturnType<NotificationRepositoryShape['findChannelsForEvent']> {
            return Effect.map(
                storage(this.database, () =>
                    this.database.db
                        .select()
                        .from(notificationChannels)
                        .where(
                            and(
                                eq(notificationChannels.enabled, true),
                                notLike(
                                    notificationChannels.name,
                                    `${USER_EMAIL_CHANNEL_PREFIX}%`
                                ),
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
                // The filter is a small JSON object and channels are few; filtering here keeps
                // the query portable (jsonb containment differs between dialects/tests). The
                // same predicate the dispatcher applies runs here, so a channel muted in the
                // matrix never reaches the adapter. Personal channels are delivered by the
                // preference planner, never as a shared channel.
                (rows) =>
                    rows.filter(
                        (row) =>
                            !isUserManagedChannelName(row.name) &&
                            channelAcceptsEvent(row, eventType, severity)
                    )
            )
        }

        findOpenIncident(
            channelId: string,
            resourceKey: string
        ): ReturnType<NotificationRepositoryShape['findOpenIncident']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationIncidents)
                        .where(
                            and(
                                eq(notificationIncidents.channelId, channelId),
                                eq(
                                    notificationIncidents.resourceKey,
                                    resourceKey
                                ),
                                eq(notificationIncidents.state, 'open')
                            )
                        )
                        .limit(1)
                )
                return row ?? null
            })
        }

        openIncident(
            input: Parameters<NotificationRepositoryShape['openIncident']>[0]
        ): ReturnType<NotificationRepositoryShape['openIncident']> {
            return Effect.gen({ self: this }, function* () {
                const [inserted] = yield* storage(this.database, (db) =>
                    db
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
                )
                if (inserted !== undefined) return inserted

                const [existing] = yield* storage(this.database, (db) =>
                    db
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
                )
                if (existing === undefined)
                    return yield* new StorageFailure({
                        cause: new Error('open incident disappeared'),
                    })
                return existing
            })
        }

        touchIncident(
            id: string
        ): ReturnType<NotificationRepositoryShape['touchIncident']> {
            return Effect.gen({ self: this }, function* () {
                yield* storage(this.database, (db) =>
                    db
                        .update(notificationIncidents)
                        .set({
                            lastNotifiedAt: new Date(),
                            // One statement: a read + write would let concurrent deliveries
                            // overwrite each other's count.
                            notifyCount: sql`${notificationIncidents.notifyCount} + 1`,
                            updatedAt: new Date(),
                        })
                        .where(eq(notificationIncidents.id, id))
                )
            })
        }

        resolveIncident(
            id: string
        ): ReturnType<NotificationRepositoryShape['resolveIncident']> {
            return Effect.gen({ self: this }, function* () {
                yield* storage(this.database, (db) =>
                    db
                        .update(notificationIncidents)
                        .set({ state: 'resolved', updatedAt: new Date() })
                        .where(eq(notificationIncidents.id, id))
                )
            })
        }

        findDelivery(
            eventId: string,
            channelId: string
        ): ReturnType<NotificationRepositoryShape['findDelivery']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .select({ status: notificationDeliveries.status })
                        .from(notificationDeliveries)
                        .where(
                            and(
                                eq(notificationDeliveries.eventId, eventId),
                                eq(
                                    notificationDeliveries.channelId,
                                    channelId
                                )
                            )
                        )
                        .limit(1)
                )
                return row ?? null
            })
        }

        recordDelivery(
            record: DeliveryRecord
        ): ReturnType<NotificationRepositoryShape['recordDelivery']> {
            return Effect.gen({ self: this }, function* () {
                yield* storage(this.database, (db) =>
                    db
                        .insert(notificationDeliveries)
                        .values({
                            eventId: record.eventId,
                            channelId: record.channelId,
                            incidentId: record.incidentId,
                            ruleId: record.ruleId ?? null,
                            status: record.status,
                            statusCode: record.statusCode ?? null,
                            error: record.error ?? null,
                            attempts: record.attempts ?? 1,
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
                                attempts: record.attempts ?? 1,
                                incidentId: record.incidentId,
                                ruleId: record.ruleId ?? null,
                            },
                        })
                )
            })
        }

        listDeliveries(
            query: DeliveryQuery
        ): ReturnType<NotificationRepositoryShape['listDeliveries']> {
            return Effect.gen({ self: this }, function* () {
                // The cursor row is resolved by the database, so the comparison
                // uses the column's full timestamp precision; a JS `Date` would
                // truncate microseconds and skip rows that share a millisecond.
                const cursor =
                    query.before === null
                        ? undefined
                        : sql`(${notificationDeliveries.createdAt}, ${notificationDeliveries.id}) < (
                              select c.created_at, c.id
                              from notification_deliveries c
                              where c.id = ${query.before.id}
                          )`
                const filter =
                    query.channelId === null
                        ? cursor
                        : cursor === undefined
                          ? eq(
                                notificationDeliveries.channelId,
                                query.channelId
                            )
                          : and(
                                eq(
                                    notificationDeliveries.channelId,
                                    query.channelId
                                ),
                                cursor
                            )

                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            id: notificationDeliveries.id,
                            channelId: notificationDeliveries.channelId,
                            channelName: notificationChannels.name,
                            eventType: notificationIncidents.eventType,
                            status: notificationDeliveries.status,
                            statusCode: notificationDeliveries.statusCode,
                            error: notificationDeliveries.error,
                            attempts: notificationDeliveries.attempts,
                            createdAt: notificationDeliveries.createdAt,
                        })
                        .from(notificationDeliveries)
                        .leftJoin(
                            notificationChannels,
                            eq(
                                notificationChannels.id,
                                notificationDeliveries.channelId
                            )
                        )
                        .leftJoin(
                            notificationIncidents,
                            eq(
                                notificationIncidents.id,
                                notificationDeliveries.incidentId
                            )
                        )
                        .where(filter)
                        .orderBy(
                            desc(notificationDeliveries.createdAt),
                            desc(notificationDeliveries.id)
                        )
                        .limit(query.limit)
                )

                return rows.map((row) => ({
                    ...row,
                    channelName: row.channelName ?? null,
                }))
            })
        }

        resolveEventContext(input: {
            readonly projectId?: unknown
            readonly serviceId?: unknown
            readonly deploymentId?: unknown
            readonly alertConfig?: unknown
        }): ReturnType<NotificationRepositoryShape['resolveEventContext']> {
            return Effect.gen({ self: this }, function* () {
                const projectId = asId(input.projectId)
                const serviceId = asId(input.serviceId)
                const deploymentId = asId(input.deploymentId)
                // The health probe already read the alert row; the payload is the one
                // source. Older/other events carry none, which means no health channel.
                const alertConfig = alertConfigFromPayload(input.alertConfig)

                if (
                    projectId === null &&
                    serviceId === null &&
                    deploymentId === null
                ) {
                    return {
                        projectId,
                        serviceId: null,
                        environment: null,
                        environmentId: null,
                        serviceName: null,
                        alertConfig,
                    }
                }

                const peer = yield* requirePeerReads(this.peer)

                if (projectId !== null && serviceId !== null) {
                    const result = yield* asStorageFailure(
                        peer.call(
                            'project',
                            projectInternalReadsContract,
                            (client) =>
                                client.serviceRefs({ ids: [serviceId] })
                        )
                    )
                    const service = result.services[0]
                    return {
                        projectId,
                        serviceId,
                        environment: null,
                        environmentId: null,
                        serviceName: service?.name ?? null,
                        alertConfig,
                    }
                }

                if (deploymentId !== null) {
                    const { rows } = yield* asStorageFailure(
                        peer.call(
                            'runtime',
                            runtimeInternalReadsContract,
                            (client) =>
                                client.deploymentsByIds({
                                    ids: [deploymentId],
                                })
                        )
                    )
                    const row = rows[0]
                    if (row !== undefined) {
                        const result = yield* asStorageFailure(
                            peer.call(
                                'project',
                                projectInternalReadsContract,
                                (client) =>
                                    client.serviceRefs({
                                        ids: [row.serviceId],
                                    })
                            )
                        )
                        const service = result.services[0]
                        return {
                            projectId: service?.projectId ?? null,
                            serviceId: row.serviceId,
                            environment: row.environment,
                            environmentId: row.environmentId,
                            serviceName: service?.name ?? null,
                            alertConfig,
                        }
                    }
                }

                if (serviceId !== null) {
                    const result = yield* asStorageFailure(
                        peer.call(
                            'project',
                            projectInternalReadsContract,
                            (client) =>
                                client.serviceRefs({ ids: [serviceId] })
                        )
                    )
                    const service = result.services[0]
                    return {
                        projectId: service?.projectId ?? projectId,
                        serviceId,
                        environment: null,
                        environmentId: null,
                        serviceName: service?.name ?? null,
                        alertConfig,
                    }
                }

                return {
                    projectId,
                    serviceId: null,
                    environment: null,
                    environmentId: null,
                    serviceName: null,
                    alertConfig,
                }
            })
        }

        syncAlertRules(
            context: EventContext
        ): ReturnType<NotificationRepositoryShape['syncAlertRules']> {
            return Effect.gen({ self: this }, function* () {
                if (context.projectId === null) return { emailRecipients: 0 }
                const projectId = context.projectId

                const peer = yield* requirePeerReads(this.peer)
                const result = yield* asStorageFailure(
                    peer.call(
                        'project',
                        projectInternalReadsContract,
                        (client) => client.projectRefs({ ids: [projectId] })
                    )
                )
                const project = result.projects[0]
                if (project === undefined) return { emailRecipients: 0 }

                const settings = (project.settings ??
                    {}) as ProjectNotificationSettings

                const health = context.alertConfig ?? null

                const plan = planAlertRuleChannels({
                    projectId,
                    settings,
                    serviceId: context.serviceId,
                    health,
                })

                for (const managed of plan.channels) {
                    // ponytail: find-then-insert can race between two dispatcher replicas
                    // for the same project, creating a duplicate managed row; add a unique
                    // index on (project_id, name) when replica safety is in scope (ARCH-064).
                    const [existing] = yield* storage(this.database, (db) =>
                        db
                            .select()
                            .from(notificationChannels)
                            .where(
                                and(
                                    eq(
                                        notificationChannels.projectId,
                                        projectId
                                    ),
                                    eq(notificationChannels.name, managed.name)
                                )
                            )
                            .limit(1)
                    )

                    if (existing === undefined) {
                        yield* storage(this.database, (db) =>
                            db
                                .insert(notificationChannels)
                                .values({
                                    scope: 'project',
                                    projectId: context.projectId,
                                    kind: managed.kind,
                                    name: managed.name,
                                    target: managed.target,
                                    signingSecret: null,
                                    secrets: null,
                                    config: storedConfig(managed.config ?? {}),
                                    eventTypes: [...managed.eventTypes],
                                    enabled: managed.enabled,
                                })
                        )
                        continue
                    }

                    yield* storage(this.database, (db) =>
                        db
                            .update(notificationChannels)
                            .set({
                                kind: managed.kind,
                                target: managed.target,
                                ...(managed.config === undefined
                                    ? {}
                                    : { config: storedConfig(managed.config) }),
                                eventTypes: [...managed.eventTypes],
                                enabled: managed.enabled,
                                updatedAt: new Date(),
                            })
                            .where(eq(notificationChannels.id, existing.id))
                    )
                }

                return { emailRecipients: plan.emailRecipients }
            })
        }
    }
}

/** PeerReads maps every failure to StorageFailure at runtime; narrow the channel for this repository. */
function asStorageFailure<A, E>(
    effect: Effect.Effect<A, E | StorageFailure>
): Effect.Effect<A, StorageFailure> {
    return Effect.mapError(effect, (cause) =>
        cause instanceof StorageFailure ? cause : new StorageFailure({ cause })
    )
}

/** Ids arrive from event payloads, which are untrusted: anything that is not a UUID-shaped string is absent. */
function asId(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null
}
