import { partsInZone, zonedTimeToUtc } from '../on-call/on-call'

import type { NotificationSeverity } from '../channel-config'

/**
 * Per-person routing, kept pure.
 *
 * ── WHAT THIS DECIDES ───────────────────────────────────────────────────────
 * Given one person's stored preferences and one event, this module says whether
 * the person is a target at all, whether the event is delivered now, held until
 * quiet hours end, or collected into a digest. The dispatcher and the digest
 * worker both call these functions, so the answer on screen and the answer on the
 * wire cannot diverge.
 *
 * ── WHY QUIET HOURS ARE WALL-CLOCK RANGES ───────────────────────────────────
 * "22:00 to 07:00" is a promise about the person's clock, not about UTC. The range
 * is read through `Intl` with the preference's IANA zone. A DST transition moves
 * the boundary by the zone's own rules, and a nonexistent local time resolves to
 * the first representable moment after the gap (the same documented edge the
 * on-call handoff uses).
 */

export const DIGEST_CADENCES = ['immediate', 'hourly', 'daily'] as const
export type DigestCadence = (typeof DIGEST_CADENCES)[number]

export const MIN_NOTIFICATION_SEVERITIES = [
    'critical',
    'warning',
    'info',
] as const
export type MinNotificationSeverity =
    (typeof MIN_NOTIFICATION_SEVERITIES)[number]

/** The fields the planner reads; storage rows are structurally compatible. */
export type NotificationPreferenceSettings = {
    readonly enabled: boolean
    readonly emailEnabled: boolean
    /** Empty means every notifiable event type. */
    readonly eventTypes: readonly string[]
    readonly minSeverity?: MinNotificationSeverity | null
    readonly quietHoursEnabled: boolean
    readonly quietHoursStart: string
    readonly quietHoursEnd: string
    readonly quietHoursTimezone: string
    readonly quietHoursAllowCritical: boolean
    readonly digestCadence: DigestCadence
    readonly digestHour: number
}

/** The settings a person has before they save anything: quiet hours off, everything on. */
export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferenceSettings =
    {
        enabled: true,
        emailEnabled: true,
        eventTypes: [],
        minSeverity: null,
        quietHoursEnabled: false,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
        quietHoursTimezone: 'UTC',
        quietHoursAllowCritical: true,
        digestCadence: 'immediate',
        digestHour: 9,
    }

export type PreferenceEvent = {
    readonly eventType: string
    readonly severity: NotificationSeverity
}

export type PreferenceDeliveryPlan =
    | { readonly kind: 'immediate'; readonly dueAt: Date }
    | {
          readonly kind: 'held'
          readonly dueAt: Date
          readonly reason: 'quiet_hours'
      }
    | {
          readonly kind: 'digest'
          readonly dueAt: Date
          readonly reason: 'cadence' | 'quiet_hours'
      }

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

const CLOCK_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

/** `HH:mm` → seconds after local midnight; null when it is not a clock time. */
export function parsePreferenceClock(value: string): number | null {
    const match = CLOCK_PATTERN.exec(value.trim())
    if (match === null) return null
    return Number(match[1]) * 3600 + Number(match[2]) * 60
}

type LocalDate = {
    readonly year: number
    readonly month: number
    readonly day: number
}

function addDays(date: LocalDate, days: number): LocalDate {
    const shifted = new Date(
        Date.UTC(date.year, date.month - 1, date.day) + days * DAY_MS
    )
    return {
        year: shifted.getUTCFullYear(),
        month: shifted.getUTCMonth() + 1,
        day: shifted.getUTCDate(),
    }
}

function isKnownTimeZone(timezone: string): boolean {
    if (timezone.trim() === '') return false
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format()
        return true
    } catch {
        return false
    }
}

/** Whether a preference/quiet-hours timezone is an IANA zone this runtime can read. */
export function isPreferenceTimeZoneValid(timezone: string): boolean {
    return isKnownTimeZone(timezone)
}

/**
 * Whether `at` is inside the person's quiet hours.
 *
 * `start === end` is a zero-length range, not a whole day: a preference that
 * accidentally saves the same value twice must not silence every alert forever.
 * An invalid zone or clock fails open (not quiet) for the same reason.
 */
export function isQuietHoursActive(
    settings: NotificationPreferenceSettings,
    at: Date
): boolean {
    if (!settings.quietHoursEnabled) return false
    if (!isKnownTimeZone(settings.quietHoursTimezone)) return false
    const start = parsePreferenceClock(settings.quietHoursStart)
    const end = parsePreferenceClock(settings.quietHoursEnd)
    if (start === null || end === null || start === end) return false

    const local = partsInZone(at, settings.quietHoursTimezone)
    const seconds = local.hour * 3600 + local.minute * 60 + local.second
    if (start < end) return seconds >= start && seconds < end
    // Overnight: 22:00–07:00 is active from 22:00 tonight through 07:00 tomorrow.
    return seconds >= start || seconds < end
}

/**
 * The instant the current quiet range closes, in the preference's zone.
 *
 * When the range is not active this returns `at` unchanged: callers use it to
 * adjust a delivery that would otherwise land in the range, and no adjustment is
 * needed outside it.
 */
export function quietHoursEndAt(
    settings: NotificationPreferenceSettings,
    at: Date
): Date {
    if (!isQuietHoursActive(settings, at)) return at
    const start = parsePreferenceClock(settings.quietHoursStart)
    const end = parsePreferenceClock(settings.quietHoursEnd)
    if (start === null || end === null) return at

    const local = partsInZone(at, settings.quietHoursTimezone)
    const date: LocalDate = {
        year: local.year,
        month: local.month,
        day: local.day,
    }
    const seconds = local.hour * 3600 + local.minute * 60 + local.second
    // Before 07:00 the range closes today; from 22:00 onward it closes tomorrow.
    const closesOn = seconds < end ? date : addDays(date, 1)
    return zonedTimeToUtc(
        {
            ...closesOn,
            hour: Math.floor(end / 3600),
            minute: Math.floor((end % 3600) / 60),
        },
        settings.quietHoursTimezone
    )
}

/**
 * The next digest instant before quiet hours are applied.
 *
 * Hourly cadence is an interval, so its boundary is the next whole hour in
 * absolute time. Daily cadence is a wall-clock promise (`09:00` in the person's
 * zone), so it is computed as a local date/time and converted through the zone.
 */
export function nextDigestAt(
    cadence: Exclude<DigestCadence, 'immediate'>,
    settings: Pick<
        NotificationPreferenceSettings,
        'digestHour' | 'quietHoursTimezone'
    >,
    at: Date
): Date {
    if (cadence === 'hourly')
        return new Date((Math.floor(at.getTime() / HOUR_MS) + 1) * HOUR_MS)

    const hour =
        Number.isInteger(settings.digestHour) &&
        settings.digestHour >= 0 &&
        settings.digestHour <= 23
            ? settings.digestHour
            : 9
    const timezone = isKnownTimeZone(settings.quietHoursTimezone)
        ? settings.quietHoursTimezone
        : 'UTC'
    const local = partsInZone(at, timezone)
    const date: LocalDate = {
        year: local.year,
        month: local.month,
        day: local.day,
    }
    const candidate = zonedTimeToUtc({ ...date, hour, minute: 0 }, timezone)
    if (candidate.getTime() > at.getTime()) return candidate
    return zonedTimeToUtc({ ...addDays(date, 1), hour, minute: 0 }, timezone)
}

const severityRank: Readonly<Record<MinNotificationSeverity, number>> = {
    info: 1,
    warning: 2,
    critical: 3,
}

/**
 * Whether the person subscribed to the event.
 *
 * An empty list means "everything", the same rule the channel matrix uses. The
 * minimum severity never silences a recovery: `resolved` is the message that
 * closes an incident and a threshold is about opening one.
 */
export function preferenceAcceptsEvent(
    settings: NotificationPreferenceSettings,
    event: PreferenceEvent
): boolean {
    if (!settings.enabled) return false
    if (
        settings.eventTypes.length > 0 &&
        !settings.eventTypes.includes(event.eventType)
    ) {
        return false
    }
    if (event.severity === 'resolved') return true
    const minimum = settings.minSeverity ?? null
    if (minimum === null) return true
    return severityRank[event.severity] >= severityRank[minimum]
}

/** A critical (or recovery) message breaks quiet hours unless the person opted out. */
function breaksQuietHours(
    settings: NotificationPreferenceSettings,
    severity: NotificationSeverity
): boolean {
    if (!settings.quietHoursAllowCritical) return false
    return severity === 'critical' || severity === 'resolved'
}

/**
 * The delivery plan for one person and one event, or null when the person is not
 * a target.
 *
 * Order of decisions is deliberate: subscription first (a muted event is not a
 * candidate), then cadence (a digest is never pre-empted by an immediate quiet
 * hold), then quiet hours for immediate delivery. A digest whose due instant
 * lands inside quiet hours is moved to the range's close, so the daily email does
 * not arrive at 03:00 just because the hour was chosen before a zone change.
 */
export function planPreferenceDelivery(
    settings: NotificationPreferenceSettings,
    event: PreferenceEvent,
    at: Date
): PreferenceDeliveryPlan | null {
    if (!preferenceAcceptsEvent(settings, event)) return null
    if (!settings.emailEnabled) return null

    if (settings.digestCadence !== 'immediate') {
        const nominal = nextDigestAt(settings.digestCadence, settings, at)
        const quiet = isQuietHoursActive(settings, nominal)
        return {
            kind: 'digest',
            reason: quiet ? 'quiet_hours' : 'cadence',
            dueAt: quiet ? quietHoursEndAt(settings, nominal) : nominal,
        }
    }

    if (
        isQuietHoursActive(settings, at) &&
        !breaksQuietHours(settings, event.severity)
    ) {
        return {
            kind: 'held',
            dueAt: quietHoursEndAt(settings, at),
            reason: 'quiet_hours',
        }
    }

    return { kind: 'immediate', dueAt: at }
}
