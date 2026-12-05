/**
 * On-call rotation arithmetic.
 *
 * A schedule is a weekly rotation in ONE IANA timezone: the member at
 * `weeks since anchor % member count` is on call between two consecutive handoffs
 * (handoff weekday + local handoff time). Overrides are half-open intervals and
 * win over the rotation for as long as they are active.
 *
 * Everything here is a pure function of the schedule, the members, the overrides
 * and an instant. The worker and the screen both call the same resolver, so the
 * page cannot show a different person from the one the pager used.
 */

export type OnCallScheduleDefinition = {
    readonly timezone: string
    readonly enabled: boolean
    /** Local calendar date (`YYYY-MM-DD`) of the first rotation week. */
    readonly rotationAnchor: string
    /** 0 = Sunday … 6 = Saturday, in the schedule's timezone. */
    readonly handoffWeekday: number
    /** Local `HH:mm`. */
    readonly handoffTime: string
}

export type OnCallMemberDefinition = {
    readonly userId: string
    readonly position: number
}

export type OnCallOverrideDefinition = {
    readonly userId: string
    readonly startsAt: Date | string
    readonly endsAt: Date | string
    readonly createdAt?: Date | string | undefined
    /** Higher wins when two overrides started at the same instant. */
    readonly id?: string | undefined
    readonly reason?: string | null | undefined
}

export type OnCallResolution = {
    readonly userId: string
    readonly source: 'rotation' | 'override'
    readonly since: Date
    readonly until: Date
    readonly overrideReason: string | null
}

export type LocalDate = {
    readonly year: number
    readonly month: number
    readonly day: number
}

const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * 60 * MINUTE_MS

/** `HH:mm` → minutes after local midnight; null when the shape is wrong. */
export function parseHandoffTime(value: string): number | null {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
    if (match === null) return null
    return Number(match[1]) * 60 + Number(match[2])
}

export function isValidTimeZone(timezone: string): boolean {
    if (timezone.trim() === '') return false
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format()
        return true
    } catch {
        return false
    }
}

export function isValidRotationAnchor(value: string): boolean {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (match === null) return false
    const year = Number(match[1])
    const month = Number(match[2])
    const day = Number(match[3])
    const date = new Date(Date.UTC(year, month - 1, day))
    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    )
}

/** The local calendar fields of an instant in a zone. */
export function partsInZone(
    instant: Date,
    timezone: string
): LocalDate & {
    readonly hour: number
    readonly minute: number
    readonly second: number
} {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(instant)
    const valueOf = (type: Intl.DateTimeFormatPartTypes): number => {
        const part = parts.find((entry) => entry.type === type)
        return part === undefined ? 0 : Number(part.value)
    }
    return {
        year: valueOf('year'),
        month: valueOf('month'),
        day: valueOf('day'),
        // `hourCycle: 'h23'` still reports 24 for midnight on some ICU builds.
        hour: valueOf('hour') % 24,
        minute: valueOf('minute'),
        second: valueOf('second'),
    }
}

/** The zone's UTC offset at an instant, in milliseconds. */
function offsetMsAt(instant: Date, timezone: string): number {
    const parts = partsInZone(instant, timezone)
    return (
        Date.UTC(
            parts.year,
            parts.month - 1,
            parts.day,
            parts.hour,
            parts.minute,
            parts.second
        ) - instant.getTime()
    )
}

/**
 * The instant a local wall-clock time denotes in a zone.
 *
 * Two offset passes are enough for every ordinary transition; a nonexistent local
 * time (the spring-forward gap) resolves to the instant the offset iteration lands
 * on, which is the first representable moment after the gap. The handoff is a
 * wall-clock promise, not a UTC one; this is the documented edge.
 */
export function zonedTimeToUtc(
    local: LocalDate & { readonly hour: number; readonly minute: number },
    timezone: string
): Date {
    const base = Date.UTC(
        local.year,
        local.month - 1,
        local.day,
        local.hour,
        local.minute,
        0
    )
    let timestamp = base - offsetMsAt(new Date(base), timezone)
    timestamp = base - offsetMsAt(new Date(timestamp), timezone)
    timestamp = base - offsetMsAt(new Date(timestamp), timezone)
    return new Date(timestamp)
}

function utcDayNumber(date: LocalDate): number {
    return Math.round(Date.UTC(date.year, date.month - 1, date.day) / DAY_MS)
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

function weekdayOf(date: LocalDate): number {
    return new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()
}

type WeekStart = {
    readonly localDate: LocalDate
    readonly instant: Date
}

/**
 * The most recent handoff at or before `instant`.
 *
 * If today is the handoff weekday but the local time is before the handoff, the
 * current rotation is still the one that started seven days ago.
 */
export function rotationWeekStart(
    instant: Date,
    schedule: OnCallScheduleDefinition
): WeekStart {
    const handoffMinute = parseHandoffTime(schedule.handoffTime) ?? 9 * 60
    const local = partsInZone(instant, schedule.timezone)
    const date: LocalDate = {
        year: local.year,
        month: local.month,
        day: local.day,
    }
    let daysBack = (weekdayOf(date) - schedule.handoffWeekday + 7) % 7
    const beforeHandoff =
        daysBack === 0 && local.hour * 60 + local.minute < handoffMinute
    if (beforeHandoff) daysBack = 7
    const localDate = addDays(date, -daysBack)
    return {
        localDate,
        instant: zonedTimeToUtc(
            {
                ...localDate,
                hour: Math.floor(handoffMinute / 60),
                minute: handoffMinute % 60,
            },
            schedule.timezone
        ),
    }
}

/** The handoff that ends the rotation week containing `instant`. */
export function nextHandoffAt(
    instant: Date,
    schedule: OnCallScheduleDefinition
): Date {
    const start = rotationWeekStart(instant, schedule)
    const nextDate = addDays(start.localDate, 7)
    const handoffMinute = parseHandoffTime(schedule.handoffTime) ?? 9 * 60
    return zonedTimeToUtc(
        {
            ...nextDate,
            hour: Math.floor(handoffMinute / 60),
            minute: handoffMinute % 60,
        },
        schedule.timezone
    )
}

/** The anchor's own week start. An anchor mid-week belongs to the week that began before it. */
function anchorWeekStart(schedule: OnCallScheduleDefinition): WeekStart {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(schedule.rotationAnchor)
    if (match === null) {
        return rotationWeekStart(new Date(0), schedule)
    }
    const anchorDate: LocalDate = {
        year: Number(match[1]),
        month: Number(match[2]),
        day: Number(match[3]),
    }
    const daysBack = (weekdayOf(anchorDate) - schedule.handoffWeekday + 7) % 7
    const localDate = addDays(anchorDate, -daysBack)
    const handoffMinute = parseHandoffTime(schedule.handoffTime) ?? 9 * 60
    return {
        localDate,
        instant: zonedTimeToUtc(
            {
                ...localDate,
                hour: Math.floor(handoffMinute / 60),
                minute: handoffMinute % 60,
            },
            schedule.timezone
        ),
    }
}

function weekIndex(anchor: LocalDate, current: LocalDate): number {
    return Math.round((utcDayNumber(current) - utcDayNumber(anchor)) / 7)
}

/** Positive modulo, so a date before the anchor still has a member. */
function positiveModulo(value: number, divisor: number): number {
    return ((value % divisor) + divisor) % divisor
}

function activeOverride(
    overrides: readonly OnCallOverrideDefinition[],
    at: Date
): (OnCallOverrideDefinition & { startsAt: Date; endsAt: Date }) | null {
    const active: {
        startsAt: Date
        endsAt: Date
        createdAt: number
        id: string
        override: OnCallOverrideDefinition
    }[] = []
    for (const override of overrides) {
        const startsAt =
            override.startsAt instanceof Date
                ? override.startsAt
                : new Date(override.startsAt)
        const endsAt =
            override.endsAt instanceof Date
                ? override.endsAt
                : new Date(override.endsAt)
        if (
            !Number.isFinite(startsAt.getTime()) ||
            !Number.isFinite(endsAt.getTime()) ||
            endsAt <= startsAt ||
            at < startsAt ||
            at >= endsAt
        ) {
            continue
        }
        active.push({
            startsAt,
            endsAt,
            createdAt:
                override.createdAt === undefined
                    ? 0
                    : new Date(override.createdAt).getTime(),
            id: override.id ?? '',
            override,
        })
    }
    // Latest start wins; ties use creation order and then id, so the answer is
    // stable even when two operators record a swap at the same instant.
    active.sort((a, b) => {
        const byStart = b.startsAt.getTime() - a.startsAt.getTime()
        if (byStart !== 0) return byStart
        const byCreated = b.createdAt - a.createdAt
        if (byCreated !== 0) return byCreated
        return b.id.localeCompare(a.id)
    })
    const winner = active[0]
    if (winner === undefined) return null
    return {
        ...winner.override,
        startsAt: winner.startsAt,
        endsAt: winner.endsAt,
    }
}

/**
 * Who is on call at `at`.
 *
 * Order: active override (latest start wins), then the weekly rotation. A disabled
 * schedule resolves to nobody even when it has members: "disabled" means the pager
 * must not infer a person the operator switched off.
 */
export function resolveOnCall(
    schedule: OnCallScheduleDefinition,
    members: readonly OnCallMemberDefinition[],
    overrides: readonly OnCallOverrideDefinition[],
    at: Date
): OnCallResolution | null {
    if (!schedule.enabled) return null

    const override = activeOverride(overrides, at)
    if (override !== null) {
        return {
            userId: override.userId,
            source: 'override',
            since: override.startsAt,
            until: override.endsAt,
            overrideReason: override.reason ?? null,
        }
    }

    const ordered = [...members].sort(
        (a, b) => a.position - b.position || a.userId.localeCompare(b.userId)
    )
    if (ordered.length === 0) return null

    const current = rotationWeekStart(at, schedule)
    const anchor = anchorWeekStart(schedule)
    const index = positiveModulo(
        weekIndex(anchor.localDate, current.localDate),
        ordered.length
    )
    const member = ordered[index]
    if (member === undefined) return null

    return {
        userId: member.userId,
        source: 'rotation',
        since: current.instant,
        until: nextHandoffAt(at, schedule),
        overrideReason: null,
    }
}

/** Exposed for tests and for the screen's "next handoff" label. */
export function rotationIndexAt(
    schedule: OnCallScheduleDefinition,
    at: Date
): number {
    const current = rotationWeekStart(at, schedule)
    const anchor = anchorWeekStart(schedule)
    return weekIndex(anchor.localDate, current.localDate)
}
