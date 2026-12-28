import { and, asc, desc, eq, inArray, lte, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { user } from '@deployer/schema/global/identity/auth'
import {
    maintenanceWindows,
    notificationChannels,
    notificationDigestQueue,
    notificationPreferences,
} from '@deployer/schema/global/platform/notifications'

import { DatabasePort, storage, StorageFailure } from '../database/storage'

import { USER_EMAIL_CHANNEL_PREFIX } from './channel-config'
import { evaluateMaintenance } from './maintenance-rules/maintenance-rules'
import { planPreferenceDelivery } from './preference-rules/preference-rules'

import type {
    MaintenanceDeploymentAction,
    MaintenanceEvaluation,
    MaintenanceMatchInput,
    MaintenanceScheduleKind,
    MaintenanceScope,
    MaintenanceWindowDefinition,
} from './maintenance-rules/maintenance-rules'
import type {
    DigestCadence,
    MinNotificationSeverity,
    NotificationPreferenceSettings,
    PreferenceDeliveryPlan,
} from './preference-rules/preference-rules'
import type { NotificationChannelRow } from './repository'
import type { NotificationMessage } from './types'

type DatabaseShape = Context.Service.Shape<typeof DatabasePort>

export type NotificationPreferenceRow =
    typeof notificationPreferences.$inferSelect
export type NotificationDigestRow = typeof notificationDigestQueue.$inferSelect
export type MaintenanceWindowRow = typeof maintenanceWindows.$inferSelect

/** The fields a screen may change; `userId` and timestamps are never writable. */
export type NotificationPreferencePatch = {
    readonly enabled?: boolean | undefined
    readonly emailEnabled?: boolean | undefined
    readonly eventTypes?: readonly string[] | undefined
    readonly minSeverity?: MinNotificationSeverity | null | undefined
    readonly quietHoursEnabled?: boolean | undefined
    readonly quietHoursStart?: string | undefined
    readonly quietHoursEnd?: string | undefined
    readonly quietHoursTimezone?: string | undefined
    readonly quietHoursAllowCritical?: boolean | undefined
    readonly digestCadence?: DigestCadence | undefined
    readonly digestHour?: number | undefined
}

export type MaintenanceWindowWrite = {
    readonly name: string
    readonly scope: MaintenanceScope
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly nodeId: string | null
    readonly scheduleKind: MaintenanceScheduleKind
    readonly startsAt: Date | null
    readonly endsAt: Date | null
    readonly days: readonly number[]
    readonly from: string
    readonly to: string
    readonly timezone: string
    readonly suppressNotifications: boolean
    readonly deploymentAction: MaintenanceDeploymentAction
    readonly enabled: boolean
    readonly reason: string | null
    readonly createdBy: string | null
}

export type MaintenanceWindowPatch = Partial<MaintenanceWindowWrite>

/** One person the event should reach, with the channel the ledger records against. */
export type PreferenceTarget = {
    readonly userId: string
    readonly email: string
    readonly channel: NotificationChannelRow
    readonly plan: PreferenceDeliveryPlan
}

export type DigestEnqueueInput = {
    readonly userId: string
    readonly channelId: string
    readonly dueAt: Date
    readonly message: NotificationMessage
}

export type NotificationControlRepositoryShape = {
    readonly getPreferences: (
        userId: string
    ) => Effect.Effect<NotificationPreferenceRow | null, StorageFailure>
    /** The address personal email is delivered to. */
    readonly findUserEmail: (
        userId: string
    ) => Effect.Effect<string | null, StorageFailure>
    readonly upsertPreferences: (
        userId: string,
        patch: NotificationPreferencePatch,
        at?: Date
    ) => Effect.Effect<NotificationPreferenceRow, StorageFailure>
    readonly listMaintenanceWindows: () => Effect.Effect<
        MaintenanceWindowRow[],
        StorageFailure
    >
    readonly findMaintenanceWindow: (
        id: string
    ) => Effect.Effect<MaintenanceWindowRow | null, StorageFailure>
    readonly createMaintenanceWindow: (
        input: MaintenanceWindowWrite
    ) => Effect.Effect<MaintenanceWindowRow, StorageFailure>
    readonly updateMaintenanceWindow: (
        id: string,
        patch: MaintenanceWindowPatch,
        at?: Date
    ) => Effect.Effect<MaintenanceWindowRow | null, StorageFailure>
    readonly deleteMaintenanceWindow: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure>
    /** Every enabled window that covers this project/service/node now. */
    readonly evaluateMaintenance: (
        input: MaintenanceMatchInput
    ) => Effect.Effect<MaintenanceEvaluation, StorageFailure>
    /**
     * The people an event should reach, with the personal channel materialized from
     * their preference row. A muted or below-threshold event returns nobody.
     */
    readonly resolvePreferenceTargets: (input: {
        readonly message: NotificationMessage
        readonly at: Date
    }) => Effect.Effect<PreferenceTarget[], StorageFailure>
    readonly enqueueDigest: (
        input: DigestEnqueueInput
    ) => Effect.Effect<void, StorageFailure>
    readonly listDueDigests: (
        at: Date,
        limit: number
    ) => Effect.Effect<NotificationDigestRow[], StorageFailure>
    readonly findChannel: (
        id: string
    ) => Effect.Effect<NotificationChannelRow | null, StorageFailure>
    readonly markDigestDelivered: (
        ids: readonly string[],
        at: Date
    ) => Effect.Effect<void, StorageFailure>
    readonly bumpDigestAttempt: (
        ids: readonly string[],
        error: string,
        dueAt: Date
    ) => Effect.Effect<void, StorageFailure>
    readonly markDigestFailed: (
        ids: readonly string[],
        error: string
    ) => Effect.Effect<void, StorageFailure>
}

/** Map a stored preference row to the planner's immutable shape. */
export function preferenceSettingsOf(
    row: NotificationPreferenceRow
): NotificationPreferenceSettings {
    return {
        enabled: row.enabled,
        emailEnabled: row.emailEnabled,
        eventTypes: row.eventTypes,
        minSeverity: row.minSeverity ?? null,
        quietHoursEnabled: row.quietHoursEnabled,
        quietHoursStart: row.quietHoursStart,
        quietHoursEnd: row.quietHoursEnd,
        quietHoursTimezone: row.quietHoursTimezone,
        quietHoursAllowCritical: row.quietHoursAllowCritical,
        digestCadence: row.digestCadence,
        digestHour: row.digestHour,
    }
}

/** Map a stored window to the pure rule shape. */
export function maintenanceWindowDefinitionOf(
    row: MaintenanceWindowRow
): MaintenanceWindowDefinition {
    return {
        id: row.id,
        name: row.name,
        scope: row.scope,
        projectId: row.projectId,
        serviceId: row.serviceId,
        nodeId: row.nodeId,
        scheduleKind: row.scheduleKind,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        days: row.days,
        from: row.fromTime,
        to: row.toTime,
        timezone: row.timezone,
        suppressNotifications: row.suppressNotifications,
        deploymentAction: row.deploymentAction,
        enabled: row.enabled,
    }
}

/** The name of the managed channel a person's email is delivered through. */
export function userEmailChannelName(userId: string): string {
    return `${USER_EMAIL_CHANNEL_PREFIX}${userId}`
}

/**
 * The preference/digest/maintenance store.
 *
 * It is deliberately separate from `NotificationRepository`: the dispatcher's channel
 * shape is consumed by other services (identity, email settings) whose fakes must not
 * grow a method every time a new control is added. This repository is the BFF's
 * settings store and the dispatcher's personal-routing source.
 */
export class NotificationControlRepository extends Context.Service<
    NotificationControlRepository,
    NotificationControlRepositoryShape
>()('shared/NotificationControlRepository') {
    static readonly live = class NotificationControlRepositoryImpl implements NotificationControlRepositoryShape {
        constructor(private readonly database: DatabaseShape) {}

        getPreferences(
            userId: string
        ): ReturnType<NotificationControlRepositoryShape['getPreferences']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationPreferences)
                        .where(eq(notificationPreferences.userId, userId))
                        .limit(1)
                )
                return row ?? null
            })
        }

        findUserEmail(
            userId: string
        ): ReturnType<NotificationControlRepositoryShape['findUserEmail']> {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .select({ email: user.email })
                        .from(user)
                        .where(eq(user.id, userId))
                        .limit(1)
                )
                return row?.email ?? null
            })
        }

        upsertPreferences(
            userId: string,
            patch: NotificationPreferencePatch,
            at: Date = new Date()
        ): ReturnType<NotificationControlRepositoryShape['upsertPreferences']> {
            return Effect.gen({ self: this }, function* () {
                const values: Partial<
                    typeof notificationPreferences.$inferInsert
                > = {
                    userId,
                    updatedAt: at,
                }
                if (patch.enabled !== undefined) values.enabled = patch.enabled
                if (patch.emailEnabled !== undefined)
                    values.emailEnabled = patch.emailEnabled
                if (patch.eventTypes !== undefined)
                    values.eventTypes = [...patch.eventTypes]
                if (patch.minSeverity !== undefined)
                    values.minSeverity = patch.minSeverity
                if (patch.quietHoursEnabled !== undefined)
                    values.quietHoursEnabled = patch.quietHoursEnabled
                if (patch.quietHoursStart !== undefined)
                    values.quietHoursStart = patch.quietHoursStart
                if (patch.quietHoursEnd !== undefined)
                    values.quietHoursEnd = patch.quietHoursEnd
                if (patch.quietHoursTimezone !== undefined)
                    values.quietHoursTimezone = patch.quietHoursTimezone
                if (patch.quietHoursAllowCritical !== undefined)
                    values.quietHoursAllowCritical =
                        patch.quietHoursAllowCritical
                if (patch.digestCadence !== undefined)
                    values.digestCadence = patch.digestCadence
                if (patch.digestHour !== undefined)
                    values.digestHour = patch.digestHour

                const [row] = yield* storage(this.database, (db) =>
                    db
                        .insert(notificationPreferences)
                        .values(
                            values as unknown as typeof notificationPreferences.$inferInsert
                        )
                        .onConflictDoUpdate({
                            target: notificationPreferences.userId,
                            set: values,
                        })
                        .returning()
                )
                if (row === undefined)
                    return yield* new StorageFailure({
                        cause: new Error(
                            'notification preference upsert returned no row'
                        ),
                    })
                return row
            })
        }

        listMaintenanceWindows(): ReturnType<
            NotificationControlRepositoryShape['listMaintenanceWindows']
        > {
            return storage(this.database, () =>
                this.database.db
                    .select()
                    .from(maintenanceWindows)
                    .orderBy(
                        desc(maintenanceWindows.enabled),
                        asc(maintenanceWindows.name)
                    )
            )
        }

        findMaintenanceWindow(
            id: string
        ): ReturnType<
            NotificationControlRepositoryShape['findMaintenanceWindow']
        > {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(maintenanceWindows)
                        .where(eq(maintenanceWindows.id, id))
                        .limit(1)
                )
                return row ?? null
            })
        }

        createMaintenanceWindow(
            input: MaintenanceWindowWrite
        ): ReturnType<
            NotificationControlRepositoryShape['createMaintenanceWindow']
        > {
            return Effect.gen({ self: this }, function* () {
                const [row] = yield* storage(this.database, (db) =>
                    db
                        .insert(maintenanceWindows)
                        .values({
                            name: input.name,
                            scope: input.scope,
                            projectId: input.projectId,
                            serviceId: input.serviceId,
                            nodeId: input.nodeId,
                            scheduleKind: input.scheduleKind,
                            startsAt: input.startsAt,
                            endsAt: input.endsAt,
                            days: [...input.days],
                            fromTime: input.from,
                            toTime: input.to,
                            timezone: input.timezone,
                            suppressNotifications: input.suppressNotifications,
                            deploymentAction: input.deploymentAction,
                            enabled: input.enabled,
                            reason: input.reason,
                            createdBy: input.createdBy,
                        })
                        .returning()
                )
                if (row === undefined)
                    return yield* new StorageFailure({
                        cause: new Error(
                            'maintenance window insert returned no row'
                        ),
                    })
                return row
            })
        }

        updateMaintenanceWindow(
            id: string,
            patch: MaintenanceWindowPatch,
            at: Date = new Date()
        ): ReturnType<
            NotificationControlRepositoryShape['updateMaintenanceWindow']
        > {
            return Effect.gen({ self: this }, function* () {
                const values: Record<string, unknown> = { updatedAt: at }
                if (patch.name !== undefined) values.name = patch.name
                if (patch.scope !== undefined) values.scope = patch.scope
                if (patch.projectId !== undefined)
                    values.projectId = patch.projectId
                if (patch.serviceId !== undefined)
                    values.serviceId = patch.serviceId
                if (patch.nodeId !== undefined) values.nodeId = patch.nodeId
                if (patch.scheduleKind !== undefined)
                    values.scheduleKind = patch.scheduleKind
                if (patch.startsAt !== undefined)
                    values.startsAt = patch.startsAt
                if (patch.endsAt !== undefined) values.endsAt = patch.endsAt
                if (patch.days !== undefined) values.days = [...patch.days]
                if (patch.from !== undefined) values.fromTime = patch.from
                if (patch.to !== undefined) values.toTime = patch.to
                if (patch.timezone !== undefined)
                    values.timezone = patch.timezone
                if (patch.suppressNotifications !== undefined)
                    values.suppressNotifications = patch.suppressNotifications
                if (patch.deploymentAction !== undefined)
                    values.deploymentAction = patch.deploymentAction
                if (patch.enabled !== undefined) values.enabled = patch.enabled
                if (patch.reason !== undefined) values.reason = patch.reason

                const [row] = yield* storage(this.database, (db) =>
                    db
                        .update(maintenanceWindows)
                        .set(values)
                        .where(eq(maintenanceWindows.id, id))
                        .returning()
                )
                return row ?? null
            })
        }

        deleteMaintenanceWindow(
            id: string
        ): ReturnType<
            NotificationControlRepositoryShape['deleteMaintenanceWindow']
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .delete(maintenanceWindows)
                        .where(eq(maintenanceWindows.id, id))
                        .returning({ id: maintenanceWindows.id })
                )
                return rows.length > 0
            })
        }

        evaluateMaintenance(
            input: MaintenanceMatchInput
        ): ReturnType<
            NotificationControlRepositoryShape['evaluateMaintenance']
        > {
            return Effect.map(
                storage(this.database, () =>
                    this.database.db
                        .select()
                        .from(maintenanceWindows)
                        .where(eq(maintenanceWindows.enabled, true))
                ),
                (rows) =>
                    evaluateMaintenance(
                        rows.map(maintenanceWindowDefinitionOf),
                        input
                    )
            )
        }

        resolvePreferenceTargets(input: {
            readonly message: NotificationMessage
            readonly at: Date
        }): ReturnType<
            NotificationControlRepositoryShape['resolvePreferenceTargets']
        > {
            return Effect.gen({ self: this }, function* () {
                const rows = yield* storage(this.database, (db) =>
                    db
                        .select({
                            id: notificationPreferences.id,
                            userId: notificationPreferences.userId,
                            enabled: notificationPreferences.enabled,
                            emailEnabled: notificationPreferences.emailEnabled,
                            eventTypes: notificationPreferences.eventTypes,
                            minSeverity: notificationPreferences.minSeverity,
                            quietHoursEnabled:
                                notificationPreferences.quietHoursEnabled,
                            quietHoursStart:
                                notificationPreferences.quietHoursStart,
                            quietHoursEnd:
                                notificationPreferences.quietHoursEnd,
                            quietHoursTimezone:
                                notificationPreferences.quietHoursTimezone,
                            quietHoursAllowCritical:
                                notificationPreferences.quietHoursAllowCritical,
                            digestCadence:
                                notificationPreferences.digestCadence,
                            digestHour: notificationPreferences.digestHour,
                            createdAt: notificationPreferences.createdAt,
                            updatedAt: notificationPreferences.updatedAt,
                            email: user.email,
                        })
                        .from(notificationPreferences)
                        .innerJoin(
                            user,
                            eq(user.id, notificationPreferences.userId)
                        )
                        .where(
                            and(
                                eq(notificationPreferences.enabled, true),
                                eq(notificationPreferences.emailEnabled, true)
                            )
                        )
                )

                const targets: PreferenceTarget[] = []
                for (const row of rows) {
                    const email = row.email.trim()
                    if (email === '') continue
                    const settings = preferenceSettingsOf(row)
                    const plan = planPreferenceDelivery(
                        settings,
                        {
                            eventType: input.message.eventType,
                            severity: input.message.severity,
                        },
                        input.at
                    )
                    if (plan === null) continue
                    const channel = yield* this.ensureUserChannel(
                        row.userId,
                        email,
                        input.at
                    )
                    targets.push({
                        userId: row.userId,
                        email,
                        channel,
                        plan,
                    })
                }
                return targets
            })
        }

        /**
         * Materialize (or refresh) the person's managed email channel.
         *
         * The row is the ledger/dedupe identity, not a user-managed channel: the name
         * uses the reserved `user-email:` prefix, and every shared channel read excludes
         * it. Updating the recipient here means changing an account's email address
         * changes where the next alert goes without an operator editing a channel.
         */
        private ensureUserChannel(
            userId: string,
            email: string,
            at: Date
        ): Effect.Effect<NotificationChannelRow, StorageFailure> {
            return Effect.gen({ self: this }, function* () {
                const name = userEmailChannelName(userId)
                const [existing] = yield* storage(this.database, (db) =>
                    db
                        .select()
                        .from(notificationChannels)
                        .where(eq(notificationChannels.name, name))
                        .limit(1)
                )
                if (existing !== undefined) {
                    const recipients = existing.config.recipients ?? []
                    if (
                        existing.kind === 'email' &&
                        existing.target === null &&
                        existing.enabled &&
                        recipients.length === 1 &&
                        recipients[0]?.toLowerCase() === email.toLowerCase()
                    )
                        return existing
                    const [updated] = yield* storage(this.database, (db) =>
                        db
                            .update(notificationChannels)
                            .set({
                                kind: 'email',
                                target: null,
                                config: { recipients: [email] },
                                eventTypes: [],
                                enabled: true,
                                updatedAt: at,
                            })
                            .where(eq(notificationChannels.id, existing.id))
                            .returning()
                    )
                    if (updated !== undefined) return updated
                    return { ...existing, config: { recipients: [email] } }
                }

                const [created] = yield* storage(this.database, (db) =>
                    db
                        .insert(notificationChannels)
                        .values({
                            scope: 'platform',
                            projectId: null,
                            kind: 'email',
                            name,
                            target: null,
                            signingSecret: null,
                            secrets: null,
                            config: { recipients: [email] },
                            eventTypes: [],
                            enabled: true,
                        })
                        .returning()
                )
                if (created === undefined)
                    return yield* new StorageFailure({
                        cause: new Error(
                            'personal notification channel insert returned no row'
                        ),
                    })
                return created
            })
        }

        enqueueDigest(
            input: DigestEnqueueInput
        ): ReturnType<NotificationControlRepositoryShape['enqueueDigest']> {
            return Effect.gen({ self: this }, function* () {
                yield* storage(this.database, (db) =>
                    db
                        .insert(notificationDigestQueue)
                        .values({
                            userId: input.userId,
                            channelId: input.channelId,
                            eventId: input.message.eventId,
                            eventType: input.message.eventType,
                            severity: input.message.severity,
                            title: input.message.title,
                            body: input.message.body,
                            resourceKey: input.message.resourceKey,
                            projectId: input.message.projectId,
                            link: input.message.link,
                            occurredAt: new Date(input.message.occurredAt),
                            dueAt: input.dueAt,
                        })
                        .onConflictDoNothing()
                )
            })
        }

        listDueDigests(
            at: Date,
            limit: number
        ): ReturnType<NotificationControlRepositoryShape['listDueDigests']> {
            return storage(this.database, () =>
                this.database.db
                    .select()
                    .from(notificationDigestQueue)
                    .where(
                        and(
                            eq(notificationDigestQueue.status, 'pending'),
                            lte(notificationDigestQueue.dueAt, at)
                        )
                    )
                    .orderBy(asc(notificationDigestQueue.dueAt))
                    .limit(limit)
            )
        }

        findChannel(
            id: string
        ): ReturnType<NotificationControlRepositoryShape['findChannel']> {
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

        markDigestDelivered(
            ids: readonly string[],
            at: Date
        ): ReturnType<
            NotificationControlRepositoryShape['markDigestDelivered']
        > {
            if (ids.length === 0) return Effect.void
            return Effect.gen({ self: this }, function* () {
                yield* storage(this.database, (db) =>
                    db
                        .update(notificationDigestQueue)
                        .set({
                            status: 'delivered',
                            deliveredAt: at,
                            lastError: null,
                            attempts: sql`${notificationDigestQueue.attempts} + 1`,
                        })
                        .where(inArray(notificationDigestQueue.id, [...ids]))
                )
            })
        }

        bumpDigestAttempt(
            ids: readonly string[],
            error: string,
            dueAt: Date
        ): ReturnType<NotificationControlRepositoryShape['bumpDigestAttempt']> {
            if (ids.length === 0) return Effect.void
            return Effect.gen({ self: this }, function* () {
                yield* storage(this.database, (db) =>
                    db
                        .update(notificationDigestQueue)
                        .set({
                            attempts: sql`${notificationDigestQueue.attempts} + 1`,
                            lastError: error.slice(0, 1000),
                            dueAt,
                        })
                        .where(inArray(notificationDigestQueue.id, [...ids]))
                )
            })
        }

        markDigestFailed(
            ids: readonly string[],
            error: string
        ): ReturnType<NotificationControlRepositoryShape['markDigestFailed']> {
            if (ids.length === 0) return Effect.void
            return Effect.gen({ self: this }, function* () {
                yield* storage(this.database, (db) =>
                    db
                        .update(notificationDigestQueue)
                        .set({
                            status: 'failed',
                            lastError: error.slice(0, 1000),
                            attempts: sql`${notificationDigestQueue.attempts} + 1`,
                        })
                        .where(inArray(notificationDigestQueue.id, [...ids]))
                )
            })
        }
    }
}
