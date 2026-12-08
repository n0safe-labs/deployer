import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Per-person notification control — Settings → Notifications.
 *
 * The screen edits the CALLER's preference row, not a platform-wide setting: quiet
 * hours and digests are personal. Shared delivery channels stay where they are
 * (`integrations.channels`); this contract only adds the routing the person owns.
 *
 * ── WHY THE EVENT CATALOGUE TRAVELS WITH THE READ ───────────────────────────
 * The server owns which events exist and which ones a producer actually emits. The
 * screen renders switches from this list instead of restating the registry, and an
 * empty subscription list keeps the API's "every notifiable event" meaning.
 *
 * Every exported symbol is prefixed `notification…`: the BFF barrel re-exports every
 * module with `export *`.
 */

export const notificationDigestCadenceSchema = z.enum([
    'immediate',
    'hourly',
    'daily',
])
export type NotificationDigestCadence = z.output<
    typeof notificationDigestCadenceSchema
>

export const notificationMinSeveritySchema = z.enum([
    'critical',
    'warning',
    'info',
])
export type NotificationMinSeverity = z.output<
    typeof notificationMinSeveritySchema
>

export const notificationPreferenceEventSchema = z.object({
    type: z.string(),
    severity: z.enum(['critical', 'warning', 'info', 'resolved']),
    /** `live` events have a producer today; `planned` ones are vocabulary only. */
    producer: z.enum(['live', 'planned']),
    /** Whether the switch may offer this event. */
    switchable: z.boolean(),
})
export type NotificationPreferenceEvent = z.output<
    typeof notificationPreferenceEventSchema
>

export const notificationPreferenceSchema = z.object({
    /** Master switch for this person's personal routing. */
    enabled: z.boolean(),
    /** Send the person's own email copy. */
    emailEnabled: z.boolean(),
    /** Empty means every notifiable event type. */
    eventTypes: z.array(z.string()),
    minSeverity: notificationMinSeveritySchema.nullable(),
    quietHours: z.object({
        enabled: z.boolean(),
        /** Local `HH:mm`, inclusive. */
        start: z.string(),
        /** Local `HH:mm`, exclusive. */
        end: z.string(),
        /** IANA zone, e.g. `Europe/Paris`. */
        timezone: z.string(),
        /** Critical and recovery messages break quiet hours when true. */
        allowCritical: z.boolean(),
    }),
    digest: z.object({
        cadence: notificationDigestCadenceSchema,
        /** Local hour (0–23) a daily digest is due. */
        hour: z.number().int().min(0).max(23),
    }),
    updatedAt: z.string().nullable(),
})
export type NotificationPreference = z.output<
    typeof notificationPreferenceSchema
>

export const notificationPreferencesViewSchema = z.object({
    preference: notificationPreferenceSchema,
    /** The address personal email is delivered to. */
    email: z.string().nullable(),
    events: z.array(notificationPreferenceEventSchema),
    /** A real fact from the transport configuration, never a claim of reachability. */
    smtpConfigured: z.boolean(),
    generatedAt: z.string(),
})
export type NotificationPreferencesView = z.output<
    typeof notificationPreferencesViewSchema
>

const clock = z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a local HH:mm time')

export const notificationPreferenceUpdateSchema = z.object({
    enabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
    eventTypes: z.array(z.string().min(1)).max(100).optional(),
    minSeverity: notificationMinSeveritySchema.nullable().optional(),
    quietHours: z
        .object({
            enabled: z.boolean(),
            start: clock,
            end: clock,
            timezone: z.string().trim().min(1).max(100),
            allowCritical: z.boolean(),
        })
        .optional(),
    digest: z
        .object({
            cadence: notificationDigestCadenceSchema,
            hour: z.number().int().min(0).max(23),
        })
        .optional(),
})
export type NotificationPreferenceUpdate = z.output<
    typeof notificationPreferenceUpdateSchema
>

const viewOps = standard.zod(
    notificationPreferencesViewSchema,
    'notificationPreferencesView'
)
const updateOps = standard.zod(
    notificationPreferenceSchema,
    'notificationPreferenceUpdate'
)

export const notificationPreferencesGetContract = viewOps
    .read()
    .path('/notifications/preferences')
    .input(z.object({}))
    .output(notificationPreferencesViewSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const notificationPreferencesUpdateContract = updateOps
    .create()
    .path('/notifications/preferences')
    .input((b) => b.body(notificationPreferenceUpdateSchema))
    .output(notificationPreferenceSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const notificationsContract = oc.router({
    preferences: notificationPreferencesGetContract,
    updatePreferences: notificationPreferencesUpdateContract,
})

export type NotificationsContract = typeof notificationsContract
