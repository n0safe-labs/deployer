/**
 * When a scheduled workload runs, and what a due occurrence does while one is running.
 *
 * Pure: the scheduler loads rows and passes them in. Nothing here touches a clock, a
 * database or Docker, so the same functions decide for the loop, the manual trigger and
 * the specs.
 *
 * ── THE CRON SUBSET ─────────────────────────────────────────────────────────
 * Five fields: minute, hour, day-of-month, month, day-of-week (0–7, 0 and 7 are Sunday).
 * Each field accepts `*`, a number, a list (`1,15,30`), a range (`1-5`), a step (`*​/15`,
 * `0-30/5`) and combinations of those. Anything else — names (`JAN`, `MON`), `?`, `L`,
 * `W`, `#`, a seconds field, a `@daily` macro — is REFUSED with the field that holds it,
 * instead of being silently misread as something that runs at the wrong time.
 *
 * Day-of-month and day-of-week follow the classic cron rule: when BOTH restrict, a day
 * matches if EITHER does. When only one restricts, only that one decides.
 */

export type ScheduleKind = 'cron' | 'interval'
export type ScheduleOverlap = 'skip' | 'allow' | 'replace'

export type ScheduleRefusal = {
    readonly ok: false
    readonly reason: string
}

export type CronFields = {
    readonly minutes: readonly number[]
    readonly hours: readonly number[]
    readonly daysOfMonth: readonly number[]
    readonly months: readonly number[]
    readonly daysOfWeek: readonly number[]
    readonly dayOfMonthRestricted: boolean
    readonly dayOfWeekRestricted: boolean
}

export type CronParseResult =
    { readonly ok: true; readonly fields: CronFields } | ScheduleRefusal

export type ScheduleSpec =
    | {
          readonly kind: 'cron'
          readonly expression: string
          readonly timezone?: string | null
      }
    | { readonly kind: 'interval'; readonly expression: string }

export type NextRunResult =
    { readonly ok: true; readonly at: Date } | ScheduleRefusal

export type OverlapDecision =
    | { readonly action: 'run' }
    | { readonly action: 'skip'; readonly reason: string }
    | { readonly action: 'replace'; readonly runId: string }

/** Eight years covers `0 0 29 2 *` from any day after a leap day, with slack. */
const MAX_DAYS_LOOKAHEAD = 366 * 8

type FieldSpec = {
    readonly name: 'minute' | 'hour' | 'day-of-month' | 'month' | 'day-of-week'
    readonly min: number
    readonly max: number
}

const FIELDS: readonly FieldSpec[] = [
    { name: 'minute', min: 0, max: 59 },
    { name: 'hour', min: 0, max: 23 },
    { name: 'day-of-month', min: 1, max: 31 },
    { name: 'month', min: 1, max: 12 },
    { name: 'day-of-week', min: 0, max: 7 },
]

function refusal(field: string, reason: string): ScheduleRefusal {
    return { ok: false, reason: `${field}: ${reason}` }
}

/**
 * One field → the sorted values it selects.
 *
 * Every token is validated against the field's own bound, so `0 90 * * *` fails at
 * `hour` with the number it saw rather than wrapping into a valid-looking schedule.
 */
function parseField(
    raw: string,
    spec: FieldSpec
): { readonly values: number[] } | ScheduleRefusal {
    const values = new Set<number>()

    for (const part of raw.split(',')) {
        if (part.length === 0) {
            return refusal(spec.name, `empty list entry in '${raw}'`)
        }

        const match = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part)
        if (match === null) {
            return refusal(
                spec.name,
                `'${part}' is not a number, '*', a list, a range or a step`
            )
        }

        const [, rangeText = '', stepText] = match
        const step = stepText === undefined ? 1 : Number(stepText)
        if (!Number.isInteger(step) || step <= 0) {
            return refusal(
                spec.name,
                `'${part}' has a step that is not positive`
            )
        }

        let low: number
        let high: number
        if (rangeText === '*') {
            low = spec.min
            high = spec.max
        } else if (rangeText.includes('-')) {
            const [lowText, highText] = rangeText.split('-')
            low = Number(lowText)
            high = Number(highText)
        } else {
            low = Number(rangeText)
            high = low
        }

        for (const value of [low, high]) {
            if (
                !Number.isInteger(value) ||
                value < spec.min ||
                value > spec.max
            ) {
                return refusal(
                    spec.name,
                    `${String(value)} is outside ${String(spec.min)}–${String(spec.max)}`
                )
            }
        }
        if (high < low) {
            return refusal(
                spec.name,
                `range '${rangeText}' ends before it starts`
            )
        }

        for (let value = low; value <= high; value += step) {
            values.add(
                // 7 is Sunday in the classic notation; the rest of the platform uses 0.
                spec.name === 'day-of-week' && value === 7 ? 0 : value
            )
        }
    }

    return { values: [...values].sort((left, right) => left - right) }
}

const CRON_MACROS: Readonly<Record<string, string>> = {
    '@yearly': '0 0 1 1 *',
    '@annually': '0 0 1 1 *',
    '@monthly': '0 0 1 * *',
    '@weekly': '0 0 * * 0',
    '@daily': '0 0 * * *',
    '@midnight': '0 0 * * *',
    '@hourly': '0 * * * *',
}

export function parseCron(expression: string): CronParseResult {
    const trimmed = expression.trim()
    const expanded = CRON_MACROS[trimmed.toLowerCase()]
    if (expanded !== undefined) {
        return parseCron(expanded)
    }
    if (trimmed.startsWith('@')) {
        return refusal(
            'expression',
            `'${trimmed}' is a macro; write the five fields instead (supported: ${Object.keys(CRON_MACROS).join(', ')})`
        )
    }

    const parts = trimmed.split(/\s+/).filter((part) => part.length > 0)
    if (parts.length !== 5) {
        return refusal(
            'expression',
            parts.length === 6
                ? 'six fields (with seconds) are not supported; use five fields'
                : `expected 5 fields, got ${String(parts.length)}`
        )
    }

    const parsed: number[][] = []
    for (const [index, spec] of FIELDS.entries()) {
        const field = parseField(parts[index] as string, spec)
        if (!('values' in field)) return field
        parsed.push(field.values)
    }

    const [minutes, hours, daysOfMonth, months, daysOfWeek] = parsed as [
        number[],
        number[],
        number[],
        number[],
        number[],
    ]

    return {
        ok: true,
        fields: {
            minutes,
            hours,
            daysOfMonth,
            months,
            daysOfWeek,
            dayOfMonthRestricted: (parts[2] as string) !== '*',
            dayOfWeekRestricted: (parts[4] as string) !== '*',
        },
    }
}

export function parseInterval(
    expression: string
): { readonly ok: true; readonly seconds: number } | ScheduleRefusal {
    const match = /^(\d+)\s*(s|m|h|d)$/i.exec(expression.trim())
    if (match === null) {
        return refusal(
            'interval',
            `'${expression.trim()}' is not a duration; write e.g. 30s, 15m, 6h or 1d`
        )
    }
    const amount = Number(match[1])
    const unit = (match[2] as string).toLowerCase()
    const multiplier =
        unit === 's' ? 1 : unit === 'm' ? 60 : unit === 'h' ? 3600 : 86400
    const seconds = amount * multiplier
    if (!Number.isInteger(seconds) || seconds <= 0) {
        return refusal('interval', 'the duration must be at least one second')
    }
    return { ok: true, seconds }
}

// ─── time zones ────────────────────────────────────────────────────────────

type CivilParts = {
    readonly year: number
    readonly month: number
    readonly day: number
    readonly hour: number
    readonly minute: number
    readonly second: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat | null {
    const cached = formatters.get(timeZone)
    if (cached !== undefined) return cached
    try {
        const formatter = new Intl.DateTimeFormat('en-US', {
            timeZone,
            hourCycle: 'h23',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        })
        formatters.set(timeZone, formatter)
        return formatter
    } catch {
        return null
    }
}

function zonedParts(date: Date, formatter: Intl.DateTimeFormat): CivilParts {
    const parts: Record<string, number> = {}
    for (const part of formatter.formatToParts(date)) {
        if (part.type === 'literal') continue
        parts[part.type] = Number(part.value)
    }
    return {
        year: parts.year ?? 0,
        month: parts.month ?? 1,
        day: parts.day ?? 1,
        hour: parts.hour ?? 0,
        minute: parts.minute ?? 0,
        second: parts.second ?? 0,
    }
}

/** The zone's offset at `date`, in milliseconds (east of UTC is positive). */
function zoneOffsetMs(date: Date, formatter: Intl.DateTimeFormat): number {
    const parts = zonedParts(date, formatter)
    const asUtc = Date.UTC(
        parts.year,
        parts.month - 1,
        parts.day,
        parts.hour,
        parts.minute,
        parts.second
    )
    return asUtc - date.getTime()
}

/**
 * A wall-clock time in a zone → the instant it denotes, or null when that wall clock does
 * not exist (the hour skipped by a spring-forward transition). An ambiguous fall-back time
 * resolves to its first occurrence.
 */
function instantFromCivil(
    formatter: Intl.DateTimeFormat,
    civil: CivilParts
): Date | null {
    const guess = Date.UTC(
        civil.year,
        civil.month - 1,
        civil.day,
        civil.hour,
        civil.minute
    )
    let instant = guess - zoneOffsetMs(new Date(guess), formatter)
    instant = guess - zoneOffsetMs(new Date(instant), formatter)
    const resolved = new Date(instant)
    const parts = zonedParts(resolved, formatter)
    if (
        parts.year !== civil.year ||
        parts.month !== civil.month ||
        parts.day !== civil.day ||
        parts.hour !== civil.hour ||
        parts.minute !== civil.minute
    ) {
        return null
    }
    return resolved
}

function dayMatches(
    fields: CronFields,
    year: number,
    month: number,
    day: number
): boolean {
    if (!fields.months.includes(month)) return false
    const dayOfMonth = fields.daysOfMonth.includes(day)
    const dayOfWeek = fields.daysOfWeek.includes(
        new Date(Date.UTC(year, month - 1, day)).getUTCDay()
    )
    if (fields.dayOfMonthRestricted && fields.dayOfWeekRestricted) {
        return dayOfMonth || dayOfWeek
    }
    if (fields.dayOfMonthRestricted) return dayOfMonth
    if (fields.dayOfWeekRestricted) return dayOfWeek
    return true
}

/** The first occurrence strictly after `after`, or the reason there is none. */
export function nextRunAt(spec: ScheduleSpec, after: Date): NextRunResult {
    if (!Number.isFinite(after.getTime())) {
        return refusal('after', 'is not a valid date')
    }

    if (spec.kind === 'interval') {
        const interval = parseInterval(spec.expression)
        if (!('seconds' in interval)) return interval
        return {
            ok: true,
            at: new Date(after.getTime() + interval.seconds * 1000),
        }
    }

    const parsed = parseCron(spec.expression)
    if (!('fields' in parsed)) return parsed
    const timeZone = spec.timezone ?? 'UTC'
    const formatter = formatterFor(timeZone)
    if (formatter === null) {
        return refusal('timezone', `'${timeZone}' is not an IANA time zone`)
    }

    const fields = parsed.fields
    const start = zonedParts(after, formatter)
    // Civil dates are stepped in UTC so a DST shift cannot skip or repeat a day.
    const startDay = Date.UTC(start.year, start.month - 1, start.day)
    const afterMs = after.getTime()

    for (let offset = 0; offset < MAX_DAYS_LOOKAHEAD; offset += 1) {
        const civilDay = new Date(startDay + offset * 86_400_000)
        const year = civilDay.getUTCFullYear()
        const month = civilDay.getUTCMonth() + 1
        const day = civilDay.getUTCDate()
        if (!dayMatches(fields, year, month, day)) continue

        for (const hour of fields.hours) {
            for (const minute of fields.minutes) {
                const at = instantFromCivil(formatter, {
                    year,
                    month,
                    day,
                    hour,
                    minute,
                    second: 0,
                })
                if (at !== null && at.getTime() > afterMs) {
                    return { ok: true, at }
                }
            }
        }
    }

    return refusal(
        'expression',
        'no matching occurrence in the next eight years'
    )
}

// ─── overlap ───────────────────────────────────────────────────────────────

export type RunningRun = {
    readonly id: string
    readonly startedAt: Date | null
}

/**
 * What a due occurrence does about a run that has not finished.
 *
 * A run older than the schedule's TTL is dead by definition — the loop reaps it, and the
 * occurrence is not blocked by a process that can no longer be alive.
 */
export function decideOverlap(input: {
    readonly overlap: ScheduleOverlap
    readonly running: RunningRun | null
    readonly ttlSeconds: number
    readonly now: Date
}): OverlapDecision {
    const running = input.running
    if (running === null) return { action: 'run' }

    const startedAt = running.startedAt?.getTime()
    const dead =
        startedAt !== undefined &&
        input.now.getTime() - startedAt > input.ttlSeconds * 1000
    if (dead) return { action: 'run' }

    switch (input.overlap) {
        case 'allow':
            return { action: 'run' }
        case 'replace':
            return { action: 'replace', runId: running.id }
        case 'skip':
            return {
                action: 'skip',
                reason: `a previous run (${running.id}) is still running and overlap is 'skip'`,
            }
    }
}

// ─── the tick ──────────────────────────────────────────────────────────────

export type TickSchedule = {
    readonly id: string
    readonly name: string
    readonly enabled: boolean
    readonly kind: ScheduleKind
    readonly expression: string
    readonly timezone: string | null
    readonly overlap: ScheduleOverlap
    readonly ttlSeconds: number
    readonly createdAt: Date
    /** The last run's start, or null when the schedule never ran. */
    readonly lastRunAt: Date | null
}

export type TickDecision =
    | {
          readonly scheduleId: string
          readonly action: 'run'
          readonly scheduledFor: Date
      }
    | {
          readonly scheduleId: string
          readonly action: 'replace'
          readonly scheduledFor: Date
          readonly runId: string
      }
    | {
          readonly scheduleId: string
          readonly action: 'skip'
          readonly scheduledFor: Date | null
          readonly reason: string
      }

/**
 * One tick's decisions: which due schedules run, replace or skip, and why.
 *
 * A schedule that is not due produces nothing — the caller acts only on what is here.
 * The node and lease gates come first: an unconfigured node or a replica holding another
 * instance's lease must report every schedule as skipped rather than quietly run them.
 */
export function planScheduleTick(input: {
    readonly now: Date
    readonly nodeConfigured: boolean
    readonly leader: boolean
    readonly schedules: readonly {
        readonly schedule: TickSchedule
        readonly running: readonly RunningRun[]
    }[]
}): TickDecision[] {
    const decisions: TickDecision[] = []
    const gate = !input.nodeConfigured
        ? 'this node is not configured; schedules do not run'
        : !input.leader
          ? 'another replica holds the schedule lease'
          : null

    for (const { schedule, running } of input.schedules) {
        const anchor = schedule.lastRunAt ?? schedule.createdAt
        const next = nextRunAt(
            {
                kind: schedule.kind,
                expression: schedule.expression,
                timezone: schedule.timezone,
            },
            anchor
        )
        if (!next.ok) {
            decisions.push({
                scheduleId: schedule.id,
                action: 'skip',
                scheduledFor: null,
                reason: next.reason,
            })
            continue
        }
        if (next.at.getTime() > input.now.getTime()) continue

        const blockedReason =
            gate ?? (schedule.enabled ? null : 'schedule is disabled')
        if (blockedReason !== null) {
            decisions.push({
                scheduleId: schedule.id,
                action: 'skip',
                scheduledFor: next.at,
                reason: blockedReason,
            })
            continue
        }

        const overlap = decideOverlap({
            overlap: schedule.overlap,
            running: running[0] ?? null,
            ttlSeconds: schedule.ttlSeconds,
            now: input.now,
        })
        if (overlap.action === 'skip') {
            decisions.push({
                scheduleId: schedule.id,
                action: 'skip',
                scheduledFor: next.at,
                reason: overlap.reason,
            })
        } else if (overlap.action === 'replace') {
            decisions.push({
                scheduleId: schedule.id,
                action: 'replace',
                scheduledFor: next.at,
                runId: overlap.runId,
            })
        } else {
            decisions.push({
                scheduleId: schedule.id,
                action: 'run',
                scheduledFor: next.at,
            })
        }
    }

    return decisions
}
