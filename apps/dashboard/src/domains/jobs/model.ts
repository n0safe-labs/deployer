/**
 * Pure helpers for jobs and the deployment queue: a five-field cron parser, the next runs of a
 * schedule in a time zone, a plain-words description, and the queue's position and wait maths.
 *
 * Nothing here reads the clock or the DOM; callers pass `from` / `now`. That keeps every function
 * testable (see model.spec.ts) and lets a screen show "Next 5 runs" while the form is being typed.
 */

// ── Cron ────────────────────────────────────────────────────────────────────

export interface CronFields {
    minute: string
    hour: string
    dayOfMonth: string
    month: string
    dayOfWeek: string
}

export interface CronSchedule {
    /** The five fields as written (macros expanded). */
    raw: CronFields
    minutes: readonly number[]
    hours: readonly number[]
    daysOfMonth: readonly number[]
    months: readonly number[]
    /** 0 to 6, Sunday is 0 (7 is accepted on input and folded into 0). */
    daysOfWeek: readonly number[]
    /** The field starts with `*`: standard cron then combines the two day fields with AND, not OR. */
    dayOfMonthAny: boolean
    dayOfWeekAny: boolean
}

export type CronParse =
    { ok: true; schedule: CronSchedule } | { ok: false; error: string }

const MACROS: Readonly<Record<string, string>> = {
    '@yearly': '0 0 1 1 *',
    '@annually': '0 0 1 1 *',
    '@monthly': '0 0 1 * *',
    '@weekly': '0 0 * * 0',
    '@daily': '0 0 * * *',
    '@midnight': '0 0 * * *',
    '@hourly': '0 * * * *',
}

const MONTH_NAMES: Readonly<Record<string, number>> = {
    jan: 1,
    feb: 2,
    mar: 3,
    apr: 4,
    may: 5,
    jun: 6,
    jul: 7,
    aug: 8,
    sep: 9,
    oct: 10,
    nov: 11,
    dec: 12,
}
const DAY_NAMES: Readonly<Record<string, number>> = {
    sun: 0,
    mon: 1,
    tue: 2,
    wed: 3,
    thu: 4,
    fri: 5,
    sat: 6,
}

interface FieldSpec {
    label: string
    min: number
    max: number
    /** Upper end of a bare `*` (the weekday field accepts 7 but `*` stops at 6). */
    starMax: number
    names?: Readonly<Record<string, number>>
}

const SPECS = {
    minute: { label: 'Minute', min: 0, max: 59, starMax: 59 },
    hour: { label: 'Hour', min: 0, max: 23, starMax: 23 },
    dayOfMonth: { label: 'Day of month', min: 1, max: 31, starMax: 31 },
    month: { label: 'Month', min: 1, max: 12, starMax: 12, names: MONTH_NAMES },
    dayOfWeek: {
        label: 'Day of week',
        min: 0,
        max: 7,
        starMax: 6,
        names: DAY_NAMES,
    },
} as const satisfies Record<keyof CronFields, FieldSpec>

class CronError extends Error {}

function fieldValue(token: string, spec: FieldSpec): number {
    if (/^\d+$/.test(token)) return Number(token)
    const named = spec.names?.[token.toLowerCase()]
    if (named !== undefined) return named
    throw new CronError(
        `${spec.label}: "${token}" is not a number${spec.names ? ' or a name' : ''}`
    )
}

function parseField(text: string, spec: FieldSpec): number[] {
    const out = new Set<number>()
    for (const part of text.split(',')) {
        if (part === '')
            throw new CronError(
                `${spec.label}: remove the empty item in the list`
            )
        const pieces = part.split('/')
        if (pieces.length > 2)
            throw new CronError(`${spec.label}: use one step, like */5`)
        const rangeText = pieces[0] ?? ''
        const stepText = pieces[1]
        let step = 1
        if (stepText !== undefined) {
            if (!/^\d+$/.test(stepText) || Number(stepText) < 1) {
                throw new CronError(
                    `${spec.label}: the step after / must be 1 or more`
                )
            }
            step = Number(stepText)
        }
        let low: number
        let high: number
        if (rangeText === '*') {
            low = spec.min
            high = spec.starMax
        } else if (rangeText.includes('-')) {
            const ends = rangeText.split('-')
            if (ends.length !== 2)
                throw new CronError(
                    `${spec.label}: "${rangeText}" is not a range`
                )
            low = fieldValue(ends[0] ?? '', spec)
            high = fieldValue(ends[1] ?? '', spec)
            if (low > high)
                throw new CronError(
                    `${spec.label}: the range ${rangeText} runs backwards`
                )
        } else {
            low = fieldValue(rangeText, spec)
            high = stepText === undefined ? low : spec.max
        }
        if (low < spec.min || high > spec.max) {
            throw new CronError(
                `${spec.label}: use ${String(spec.min)} to ${String(spec.max)}`
            )
        }
        for (let value = low; value <= high; value += step) out.add(value)
    }
    return [...out].sort((a, b) => a - b)
}

/** Parses a five-field cron expression (or a macro such as `@daily`). Never throws. */
export function parseCron(expression: string): CronParse {
    const trimmed = expression.trim()
    const expanded = MACROS[trimmed.toLowerCase()] ?? trimmed
    if (expanded === '')
        return {
            ok: false,
            error: 'Enter a schedule with five fields, like 0 3 * * *',
        }
    const parts = expanded.split(/\s+/)
    if (parts.length !== 5) {
        return {
            ok: false,
            error: `A schedule has five fields (minute, hour, day, month, weekday); this has ${String(parts.length)}`,
        }
    }
    const [
        minute = '',
        hour = '',
        dayOfMonth = '',
        month = '',
        dayOfWeek = '',
    ] = parts
    const raw: CronFields = { minute, hour, dayOfMonth, month, dayOfWeek }
    try {
        const weekdays = parseField(dayOfWeek, SPECS.dayOfWeek).map((day) =>
            day === 7 ? 0 : day
        )
        return {
            ok: true,
            schedule: {
                raw,
                minutes: parseField(minute, SPECS.minute),
                hours: parseField(hour, SPECS.hour),
                daysOfMonth: parseField(dayOfMonth, SPECS.dayOfMonth),
                months: parseField(month, SPECS.month),
                daysOfWeek: [...new Set(weekdays)].sort((a, b) => a - b),
                dayOfMonthAny: dayOfMonth.startsWith('*'),
                dayOfWeekAny: dayOfWeek.startsWith('*'),
            },
        }
    } catch (error) {
        return {
            ok: false,
            error:
                error instanceof CronError
                    ? error.message
                    : 'Not a valid schedule',
        }
    }
}

export function isValidCron(expression: string): boolean {
    return parseCron(expression).ok
}

// ── Time zones ──────────────────────────────────────────────────────────────

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string): Intl.DateTimeFormat {
    let formatter = formatters.get(timeZone)
    if (formatter === undefined) {
        formatter = new Intl.DateTimeFormat('en-US', {
            timeZone,
            hourCycle: 'h23',
            year: 'numeric',
            month: 'numeric',
            day: 'numeric',
            hour: 'numeric',
            minute: 'numeric',
            second: 'numeric',
        })
        formatters.set(timeZone, formatter)
    }
    return formatter
}

export function isValidTimezone(timeZone: string): boolean {
    try {
        formatterFor(timeZone)
        return true
    } catch {
        return false
    }
}

/** Milliseconds the zone is ahead of UTC at that instant (Paris in January: 3,600,000). */
export function zoneOffsetMs(instantMs: number, timeZone: string): number {
    if (timeZone === 'UTC') return 0
    const parts = formatterFor(timeZone).formatToParts(new Date(instantMs))
    const read = (type: string): number =>
        Number(parts.find((part) => part.type === type)?.value ?? '0')
    const wall = Date.UTC(
        read('year'),
        read('month') - 1,
        read('day'),
        read('hour'),
        read('minute'),
        read('second')
    )
    return wall - Math.floor(instantMs / 1000) * 1000
}

/** The real instant of a wall-clock time (given as UTC fields) in a zone. */
function wallToInstant(wallMs: number, timeZone: string): number {
    const first = wallMs - zoneOffsetMs(wallMs, timeZone)
    return wallMs - zoneOffsetMs(first, timeZone)
}

const MINUTE = 60_000
const HORIZON_MS = 8 * 366 * 24 * 60 * MINUTE

function dayMatches(schedule: CronSchedule, date: Date): boolean {
    const domOk = schedule.daysOfMonth.includes(date.getUTCDate())
    const dowOk = schedule.daysOfWeek.includes(date.getUTCDay())
    // Standard cron: when both day fields are restricted, either one is enough.
    if (!schedule.dayOfMonthAny && !schedule.dayOfWeekAny) return domOk || dowOk
    return domOk && dowOk
}

/**
 * The next `count` run times strictly after `from`, as epoch milliseconds, in `timeZone`.
 * Fewer come back when the schedule never fires within eight years (`0 0 31 2 *`) or is invalid.
 */
export function nextRuns(
    expression: string,
    from: number | Date,
    count: number,
    timeZone = 'UTC'
): number[] {
    const parsed = parseCron(expression)
    if (!parsed.ok || count <= 0 || !isValidTimezone(timeZone)) return []
    const { schedule } = parsed
    const fromMs = typeof from === 'number' ? from : from.getTime()
    const out: number[] = []
    // Walk wall-clock time (kept as UTC fields), jumping over whole months, days and hours.
    const startWall = fromMs + zoneOffsetMs(fromMs, timeZone)
    let cursor = Math.floor(startWall / MINUTE) * MINUTE + MINUTE
    let guard = 0
    while (out.length < count && guard < 200_000) {
        guard += 1
        const date = new Date(cursor)
        const year = date.getUTCFullYear()
        const month = date.getUTCMonth()
        const day = date.getUTCDate()
        const hour = date.getUTCHours()
        if (cursor - startWall > HORIZON_MS) break
        if (!schedule.months.includes(month + 1)) {
            cursor = Date.UTC(year, month + 1, 1)
        } else if (!dayMatches(schedule, date)) {
            cursor = Date.UTC(year, month, day + 1)
        } else if (!schedule.hours.includes(hour)) {
            cursor = Date.UTC(year, month, day, hour + 1)
        } else if (!schedule.minutes.includes(date.getUTCMinutes())) {
            cursor += MINUTE
        } else {
            const instant = wallToInstant(cursor, timeZone)
            if (instant > fromMs && out[out.length - 1] !== instant)
                out.push(instant)
            cursor += MINUTE
        }
    }
    return out
}

/** The smallest gap between consecutive runs over the next `sample` runs, or null when unknown. */
export function minIntervalMs(
    expression: string,
    from: number | Date,
    timeZone = 'UTC',
    sample = 24
): number | null {
    const runs = nextRuns(expression, from, sample, timeZone)
    if (runs.length < 2) return null
    let smallest = Infinity
    for (let index = 1; index < runs.length; index += 1) {
        const gap = (runs[index] ?? 0) - (runs[index - 1] ?? 0)
        if (gap < smallest) smallest = gap
    }
    return smallest
}

/**
 * Whether a run could still be going when the next one starts. `gapMs` is the tightest gap that
 * the timeout does not fit in. Null when it fits, or when the schedule has no two runs to compare.
 */
export function overlapRisk(input: {
    cron: string
    timeoutSeconds: number
    from: number | Date
    timeZone?: string
}): { gapMs: number } | null {
    const gap = minIntervalMs(input.cron, input.from, input.timeZone ?? 'UTC')
    if (gap === null) return null
    return input.timeoutSeconds * 1000 > gap ? { gapMs: gap } : null
}

export interface CronPreset {
    id: 'minute' | 'hourly' | 'daily' | 'weekly'
    label: string
    cron: string
}

export const CRON_PRESETS: readonly CronPreset[] = [
    { id: 'minute', label: 'Every minute', cron: '* * * * *' },
    { id: 'hourly', label: 'Hourly', cron: '0 * * * *' },
    { id: 'daily', label: 'Daily', cron: '0 0 * * *' },
    { id: 'weekly', label: 'Weekly', cron: '0 0 * * 1' },
]

/** The preset an expression equals, or 'custom'. */
export function presetFor(expression: string): CronPreset['id'] | 'custom' {
    const clean = expression.trim().replace(/\s+/g, ' ')
    return CRON_PRESETS.find((preset) => preset.cron === clean)?.id ?? 'custom'
}

// ── Describing a schedule ───────────────────────────────────────────────────

const WEEKDAY_LONG = [
    'Sunday',
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
] as const
const MONTH_LONG = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
] as const

function joinWords(items: readonly string[]): string {
    if (items.length <= 1) return items[0] ?? ''
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1] ?? ''}`
}

function pad(value: number): string {
    return String(value).padStart(2, '0')
}

function stepOf(raw: string): number | null {
    const match = /^\*\/(\d+)$/.exec(raw)
    return match === null ? null : Number(match[1])
}

function isPlainList(raw: string): boolean {
    return /^[\d,-]+$/.test(raw)
}

function weekdayPhrase(days: readonly number[]): {
    every: string
    plural: string
} {
    const key = days.join(',')
    if (key === '1,2,3,4,5')
        return { every: 'Every weekday', plural: 'weekdays' }
    if (key === '0,6') return { every: 'Every weekend', plural: 'weekends' }
    const names = days.map((day) => WEEKDAY_LONG[day] ?? '')
    return { every: `Every ${joinWords(names)}`, plural: joinWords(names) }
}

/** "Every weekday at 09:00", "Every 15 minutes", "On day 1 of the month at 00:00". Never throws. */
export function describeCron(expression: string): string {
    const parsed = parseCron(expression)
    if (!parsed.ok) return 'Not a valid schedule'
    const { schedule: s } = parsed
    const { raw } = s
    const monthAny = raw.month === '*'
    const months = joinWords(
        s.months.map((month) => MONTH_LONG[month - 1] ?? '')
    )
    const dayRestricted = !s.dayOfMonthAny || !s.dayOfWeekAny || !monthAny

    // Times of day, when minute and hour both name exact values.
    const exactTimes =
        isPlainList(raw.minute) &&
        isPlainList(raw.hour) &&
        s.minutes.length * s.hours.length <= 4
            ? s.hours.flatMap((hour) =>
                  s.minutes.map((minute) => `${pad(hour)}:${pad(minute)}`)
              )
            : null

    if (exactTimes !== null) {
        let subject: string
        if (!s.dayOfMonthAny && !s.dayOfWeekAny) {
            subject = `On day ${joinWords(s.daysOfMonth.map(String))} and ${weekdayPhrase(s.daysOfWeek).every.replace(/^Every /, 'every ')}`
        } else if (!s.dayOfMonthAny) {
            subject = `On day ${joinWords(s.daysOfMonth.map(String))}${monthAny ? ' of the month' : ''}`
        } else if (!s.dayOfWeekAny) {
            subject = weekdayPhrase(s.daysOfWeek).every
        } else {
            subject = 'Every day'
        }
        const inMonths = monthAny ? '' : ` in ${months}`
        return `${subject}${inMonths} at ${joinWords(exactTimes)}`
    }

    let frequency: string
    const minuteStep = stepOf(raw.minute)
    const hourStep = stepOf(raw.hour)
    if (raw.minute === '*' && raw.hour === '*') {
        frequency = 'Every minute'
    } else if (minuteStep !== null && raw.hour === '*') {
        frequency =
            minuteStep === 1
                ? 'Every minute'
                : `Every ${String(minuteStep)} minutes`
    } else if (
        isPlainList(raw.minute) &&
        s.minutes.length === 1 &&
        raw.hour === '*'
    ) {
        const minute = s.minutes[0] ?? 0
        frequency =
            minute === 0
                ? 'Every hour, on the hour'
                : `Every hour at minute ${String(minute)}`
    } else if (
        isPlainList(raw.minute) &&
        s.minutes.length === 1 &&
        hourStep !== null
    ) {
        const minute = s.minutes[0] ?? 0
        const hours =
            hourStep === 1 ? 'Every hour' : `Every ${String(hourStep)} hours`
        frequency =
            minute === 0
                ? `${hours}, on the hour`
                : `${hours} at minute ${String(minute)}`
    } else if (raw.minute === '*' && isPlainList(raw.hour)) {
        const first = s.hours[0] ?? 0
        const last = s.hours[s.hours.length - 1] ?? 0
        const contiguous = last - first + 1 === s.hours.length
        frequency = contiguous
            ? `Every minute from ${pad(first)}:00 to ${pad(last)}:59`
            : `Every minute during hours ${joinWords(s.hours.map(String))}`
    } else if (minuteStep !== null && isPlainList(raw.hour)) {
        const first = s.hours[0] ?? 0
        const last = s.hours[s.hours.length - 1] ?? 0
        frequency = `Every ${String(minuteStep)} minutes from ${pad(first)}:00 to ${pad(last)}:59`
    } else {
        frequency = `At minute ${raw.minute}, hour ${raw.hour}`
    }

    if (!dayRestricted) return frequency
    const qualifiers: string[] = []
    if (!s.dayOfWeekAny) qualifiers.push(weekdayPhrase(s.daysOfWeek).plural)
    if (!s.dayOfMonthAny)
        qualifiers.push(
            `day ${joinWords(s.daysOfMonth.map(String))} of the month`
        )
    if (qualifiers.length > 0) {
        const joined = qualifiers.join(' and ')
        frequency = `${frequency}, on ${joined}`
    }
    if (!monthAny) frequency = `${frequency}, in ${months}`
    return frequency
}

// ── Retry policies ──────────────────────────────────────────────────────────

export type BackoffStrategy =
    'fixed' | 'linear' | 'exponential' | 'exponential_jitter'

export interface BackoffSettings {
    strategy: BackoffStrategy
    initialBackoffMs: number
    maxBackoffMs: number
    multiplier: number
    jitterRatio: number
}

export const BACKOFF_LABEL: Readonly<Record<BackoffStrategy, string>> = {
    fixed: 'Fixed',
    linear: 'Linear',
    exponential: 'Exponential',
    exponential_jitter: 'Exponential with jitter',
}

/**
 * The wait before attempt `attempt + 1`, after attempt number `attempt` (1-based) failed.
 * Without the random part: jitter is a ratio the runtime applies on top, shown by the screen.
 */
export function backoffDelayMs(
    settings: BackoffSettings,
    attempt: number
): number {
    const failures = Math.max(1, Math.floor(attempt))
    let delay: number
    switch (settings.strategy) {
        case 'fixed':
            delay = settings.initialBackoffMs
            break
        case 'linear':
            delay = settings.initialBackoffMs * failures
            break
        default:
            delay =
                settings.initialBackoffMs *
                Math.pow(settings.multiplier, failures - 1)
    }
    return Math.min(delay, settings.maxBackoffMs)
}

function shortSpan(ms: number): string {
    if (ms < 1000) return `${String(ms)} ms`
    const seconds = Math.round(ms / 1000)
    if (seconds < 60) return `${String(seconds)} s`
    const minutes = Math.floor(seconds / 60)
    const rest = seconds % 60
    if (minutes < 60)
        return rest === 0
            ? `${String(minutes)} min`
            : `${String(minutes)} min ${String(rest)} s`
    const hours = Math.floor(minutes / 60)
    const restMinutes = minutes % 60
    return restMinutes === 0
        ? `${String(hours)} h`
        : `${String(hours)} h ${String(restMinutes)} min`
}

/** "Exponential, 10 s up to 5 min" / "Fixed, 30 s". */
export function describeBackoff(settings: BackoffSettings): string {
    const name = BACKOFF_LABEL[settings.strategy]
    if (settings.strategy === 'fixed')
        return `${name}, ${shortSpan(settings.initialBackoffMs)}`
    return `${name}, ${shortSpan(settings.initialBackoffMs)} up to ${shortSpan(settings.maxBackoffMs)}`
}

// ── Queue ───────────────────────────────────────────────────────────────────

/** 1-based place in line among the queued ids (oldest first); null when the id is not waiting. */
export function queuePosition(
    waiting: readonly { id: string; createdAt: string }[],
    id: string
): number | null {
    const ordered = [...waiting].sort(
        (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)
    )
    const index = ordered.findIndex((item) => item.id === id)
    return index === -1 ? null : index + 1
}

/**
 * How long a job at `position` waits for a slot. Running jobs are assumed to be half done, so the
 * first slot opens after half an average run and every further wave after a whole one.
 * Null when the limit leaves no slot at all.
 */
export function estimateWaitMs(input: {
    position: number
    running: number
    limit: number
    averageMs: number
}): number | null {
    if (input.limit <= 0 || input.position < 1) return null
    const free = Math.max(0, input.limit - input.running)
    if (input.position <= free) return 0
    const needed = input.position - free
    const waves = Math.ceil(needed / input.limit)
    return Math.round(input.averageMs / 2 + (waves - 1) * input.averageMs)
}

export type HeartbeatState = 'healthy' | 'slow' | 'stale'

/** A worker that has not reported for a minute is presumed lost; its job goes back in line. */
export function heartbeatState(ageMs: number): HeartbeatState {
    if (ageMs < 15_000) return 'healthy'
    if (ageMs < 60_000) return 'slow'
    return 'stale'
}

/** Used share of a limit as a percent; 100 when the limit is zero and something runs. */
export function usagePercent(used: number, limit: number): number {
    if (limit <= 0) return used > 0 ? 100 : 0
    return Math.min(100, Math.round((used / limit) * 100))
}
