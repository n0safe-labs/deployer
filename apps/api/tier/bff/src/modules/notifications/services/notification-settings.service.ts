import { Context, Effect } from 'effect'

import type {
    NotificationPreference,
    NotificationPreferenceUpdate,
    NotificationPreferencesView,
} from '@deployer/bff-contracts/modules/notifications'
import type { ApiEnv } from '@deployer/env'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'
import { DEFAULT_NOTIFICATION_PREFERENCES, isPreferenceTimeZoneValid } from '@deployer/shared/core/modules/notifications/preference-rules/preference-rules'
import { EVENT_REGISTRY, NOTIFIABLE_EVENT_TYPES, TOGGLABLE_EVENT_TYPES } from '@deployer/shared/core/modules/notifications/events.registry'
import { resolveSmtpConfig } from '@deployer/shared/core/modules/notifications/channels/smtp/smtp'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { NotificationSettingsInvalidError } from '../notifications.errors'
import { NotificationEnvPort } from '../notifications.ports'
import { NotificationControlRepository } from '../remote/control.repository'
import { toPreferenceSettings } from '../remote/mappers'

import type {
    NotificationPreferencePatch,
    NotificationPreferenceRow,
} from '../remote/types'

export type NotificationSettingsActor = {
    readonly userId: string
    readonly label: string
}

export type NotificationSettingsServiceShape = {
    readonly preferences: (
        userId: string
    ) => Effect.Effect<
        NotificationPreferencesView,
        StorageFailure,
        NotificationControlRepository | NotificationEnvPort
    >
    readonly update: (
        userId: string,
        actor: NotificationSettingsActor,
        input: NotificationPreferenceUpdate
    ) => Effect.Effect<
        NotificationPreference,
        StorageFailure | NotificationSettingsInvalidError,
        | NotificationControlRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | ServiceClients | PlatformSecret
    >
}

const toPreference = (
    row: NotificationPreferenceRow | null
): NotificationPreference => {
    const settings =
        row === null
            ? DEFAULT_NOTIFICATION_PREFERENCES
            : toPreferenceSettings(row)
    return {
        enabled: settings.enabled,
        emailEnabled: settings.emailEnabled,
        eventTypes: [...settings.eventTypes],
        minSeverity: settings.minSeverity ?? null,
        quietHours: {
            enabled: settings.quietHoursEnabled,
            start: settings.quietHoursStart,
            end: settings.quietHoursEnd,
            timezone: settings.quietHoursTimezone,
            allowCritical: settings.quietHoursAllowCritical,
        },
        digest: {
            cadence: settings.digestCadence,
            hour: settings.digestHour,
        },
        updatedAt: row?.updatedAt.toISOString() ?? null,
    }
}

const envSource = (env: {
    readonly get: (key: keyof ApiEnv) => unknown
}): { readonly get: (key: string) => unknown } => ({
    get: (key: string) => env.get(key as keyof ApiEnv),
})

const invalid = (reason: string) =>
    new NotificationSettingsInvalidError({ reason })

/**
 * The caller's own notification preferences.
 *
 * The row is per user, and the screen reads it together with the event catalogue and
 * the real SMTP configuration. A preference that "sends email" while SMTP is missing
 * must not read as configured: the view carries `smtpConfigured` from the same
 * resolver the adapter uses.
 */
export class NotificationSettingsService extends Context.Service<
    NotificationSettingsService,
    NotificationSettingsServiceShape
>()('bff/NotificationSettingsService') {
    static readonly live = class NotificationSettingsServiceImpl implements NotificationSettingsServiceShape {
        preferences(
            userId: string
        ): ReturnType<NotificationSettingsServiceShape['preferences']> {
            return Effect.gen(function* () {
                const repository = yield* NotificationControlRepository
                const env = yield* NotificationEnvPort
                const [row, email] = yield* Effect.all([
                    repository.getPreferences(userId),
                    repository.findUserEmail(userId),
                ])
                const smtp = resolveSmtpConfig(envSource(env))
                return {
                    preference: toPreference(row),
                    email,
                    events: EVENT_REGISTRY.map((event) => ({
                        type: event.type,
                        severity: event.severity,
                        producer: event.producer,
                        switchable: (
                            TOGGLABLE_EVENT_TYPES as readonly string[]
                        ).includes(event.type),
                    })),
                    smtpConfigured: smtp.status === 'configured',
                    generatedAt: new Date().toISOString(),
                }
            })
        }

        update(
            userId: string,
            actor: NotificationSettingsActor,
            input: NotificationPreferenceUpdate
        ): ReturnType<NotificationSettingsServiceShape['update']> {
            return Effect.gen(function* () {
                const repository = yield* NotificationControlRepository
                const audit = yield* PlatformAuditService

                const patch: {
                    -readonly [
                        K in keyof NotificationPreferencePatch
                    ]: NotificationPreferencePatch[K]
                } = {}
                const changed: string[] = []
                if (input.enabled !== undefined) {
                    patch.enabled = input.enabled
                    changed.push('enabled')
                }
                if (input.emailEnabled !== undefined) {
                    patch.emailEnabled = input.emailEnabled
                    changed.push('emailEnabled')
                }
                if (input.minSeverity !== undefined) {
                    patch.minSeverity = input.minSeverity
                    changed.push('minSeverity')
                }
                if (input.eventTypes !== undefined) {
                    const known = new Set<string>(NOTIFIABLE_EVENT_TYPES)
                    const unknown = input.eventTypes.find(
                        (type) => !known.has(type)
                    )
                    if (unknown !== undefined)
                        return yield* Effect.fail(
                            invalid(
                                `'${unknown}' is not a notifiable event type`
                            )
                        )
                    patch.eventTypes = [...new Set(input.eventTypes)]
                    changed.push('eventTypes')
                }

                if (input.quietHours !== undefined) {
                    if (
                        !isPreferenceTimeZoneValid(
                            input.quietHours.timezone.trim()
                        )
                    )
                        return yield* Effect.fail(
                            invalid(
                                `'${input.quietHours.timezone}' is not an IANA timezone`
                            )
                        )
                    patch.quietHoursEnabled = input.quietHours.enabled
                    patch.quietHoursStart = input.quietHours.start
                    patch.quietHoursEnd = input.quietHours.end
                    patch.quietHoursTimezone = input.quietHours.timezone.trim()
                    patch.quietHoursAllowCritical =
                        input.quietHours.allowCritical
                    changed.push(
                        'quietHours.enabled',
                        'quietHours.start',
                        'quietHours.end',
                        'quietHours.timezone',
                        'quietHours.allowCritical'
                    )
                }

                if (input.digest !== undefined) {
                    patch.digestCadence = input.digest.cadence
                    patch.digestHour = input.digest.hour
                    changed.push('digest.cadence', 'digest.hour')
                }

                const row = yield* repository.upsertPreferences(userId, patch)

                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'notification.preferences.updated',
                    resourceType: 'notification_preferences',
                    resourceId: row.id,
                    summary:
                        changed.length === 0
                            ? 'Saved personal notification preferences'
                            : `Saved personal notification preferences (${changed.join(', ')})`,
                    metadata: requestAuditMetadata(
                        'PATCH',
                        '/notifications/preferences',
                        200,
                        changed
                    ),
                })

                return toPreference(row)
            })
        }
    }
}
