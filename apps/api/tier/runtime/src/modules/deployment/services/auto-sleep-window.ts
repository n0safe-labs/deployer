import {
    autoSleepScheduleSchema,
    type AutoSleepSchedule,
} from '@deployer/contracts-entities'

/**
 * The idle sweeper's schedule evaluation, kept pure so the time-zone and
 * overnight cases are testable without a manifest, a clock or a repository.
 *
 * The contract that owns the shape is `autoSleepScheduleSchema`; this module
 * only decides whether "now" falls inside it. An unreadable schedule (bad zone,
 * bad time, a value that does not parse) answers `false`, so the caller keeps
 * the regular idle timeout instead of stopping the sweep.
 */

const CLOCK_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/

const ISO_WEEKDAY_BY_NAME: Readonly<Record<string, number>> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
}

/** The stored schedule, re-validated; `null` when it does not parse. */
export function parseAutoSleepSchedule(
    value: unknown
): AutoSleepSchedule | null {
    const parsed = autoSleepScheduleSchema.safeParse(value)
    return parsed.success ? parsed.data : null
}

/** `HH:MM` → minutes after local midnight, or null when it is not a clock time. */
function minutesOfDay(value: string): number | null {
    const match = CLOCK_PATTERN.exec(value)
    if (match === null) return null
    return Number(match[1]) * 60 + Number(match[2])
}

type LocalClock = {
    /** ISO-8601 weekday in the schedule's zone: 1 = Monday … 7 = Sunday. */
    readonly weekday: number
    /** Minutes after local midnight. */
    readonly minutes: number
}

/**
 * `now` read through the schedule's zone. `Intl` applies the zone's DST rules,
 * so the window follows the operator's wall clock rather than a fixed offset.
 */
function localClock(timezone: string, now: Date): LocalClock | null {
    let parts: Intl.DateTimeFormatPart[]
    try {
        parts = new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            hourCycle: 'h23',
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit',
        }).formatToParts(now)
    } catch {
        return null
    }

    const weekdayName = parts.find((part) => part.type === 'weekday')?.value
    const hour = Number(parts.find((part) => part.type === 'hour')?.value)
    const minute = Number(parts.find((part) => part.type === 'minute')?.value)
    const weekday =
        weekdayName === undefined ? undefined : ISO_WEEKDAY_BY_NAME[weekdayName]
    if (
        weekday === undefined ||
        !Number.isInteger(hour) ||
        hour < 0 ||
        hour > 23 ||
        !Number.isInteger(minute) ||
        minute < 0 ||
        minute > 59
    ) {
        return null
    }
    return { weekday, minutes: hour * 60 + minute }
}

function includesDay(
    days: readonly number[] | undefined,
    weekday: number
): boolean {
    return days === undefined || days.includes(weekday)
}

function previousIsoWeekday(weekday: number): number {
    return weekday === 1 ? 7 : weekday - 1
}

/**
 * Whether `now` is inside the schedule's local sleep window.
 *
 * - `start < end`: a same-day window, on the listed local days.
 * - `start > end`: an overnight window; the day list names the day the window
 *   STARTS, so `days: [1]` with `22:00-06:00` covers Monday night and Tuesday
 *   morning.
 * - `start === end`: the whole day, on the listed days.
 * - `days` absent: every day.
 *
 * Invalid input returns `false`. The sweeper treats that as "no schedule" and
 * falls back to the idle timeout.
 */
export function isInsideAutoSleepWindow(
    schedule: AutoSleepSchedule | null | undefined,
    now: Date
): boolean {
    if (schedule === null || schedule === undefined) return false
    const start = minutesOfDay(schedule.start)
    const end = minutesOfDay(schedule.end)
    if (start === null || end === null) return false
    const clock = localClock(schedule.timezone, now)
    if (clock === null) return false

    if (start === end) {
        return includesDay(schedule.days, clock.weekday)
    }
    if (start < end) {
        return (
            clock.minutes >= start &&
            clock.minutes < end &&
            includesDay(schedule.days, clock.weekday)
        )
    }

    // Overnight: [start, 24:00) belongs to the listed day; [00:00, end) to the
    // day after it. The previous local weekday is what makes Monday night still
    // count at Tuesday 02:00.
    if (clock.minutes >= start) {
        return includesDay(schedule.days, clock.weekday)
    }
    if (clock.minutes < end) {
        return includesDay(schedule.days, previousIsoWeekday(clock.weekday))
    }
    return false
}
