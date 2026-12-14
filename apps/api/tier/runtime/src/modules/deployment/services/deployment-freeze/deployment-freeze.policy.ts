import { isRecord } from '@n0safe-labs/type-guards'

import {
    DEPLOYMENT_APPROVAL_BREAK_GLASS_CAPABILITY,
    breakGlassAuditEvent,
    type DeploymentBreakGlassAuditEvent,
} from '../deployment-approval/deployment-approval.policy'

/**
 * Release freeze windows, kept pure.
 *
 * The setting `releases.freezeWindows` is a JSON string in the settings column
 * (the runtime also tolerates an already-parsed array or an object keyed by
 * window id). A window is a recurring local-time range: `days` names the day the
 * range starts (0 = Sunday, empty = every day), `from` is inclusive and `to` is
 * exclusive, `from > to` crosses midnight and `from === to` covers the whole day.
 * The timezone applies the operator's wall clock, including both sides of a DST
 * transition.
 *
 * The policy is data, not prose: this module validates it, decides whether `now`
 * is frozen, and reports the resume instant so a queue hold can name it.
 */

export const MAX_FREEZE_WINDOWS = 20

const MILLISECONDS_PER_MINUTE = 60 * 1000
const MAX_WALK_MINUTES = 8 * 24 * 60

const CLOCK_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/

/** ISO weekday names as Intl reports them, mapped to 0 = Sunday … 6 = Saturday. */
const WEEKDAY_BY_NAME: Readonly<Record<string, number>> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
}

const formatters = new Map<string, Intl.DateTimeFormat>()

export type FreezeAction = 'block' | 'queue'

export type FreezeWindow = {
    /** Stable identity of the window; assigned from the key or its index. */
    readonly id?: string
    readonly name: string
    /** 0 = Sunday … 6 = Saturday; empty means every day. */
    readonly days: readonly number[]
    /** `HH:MM` or `HH:MM:SS`, inclusive. */
    readonly from: string
    /** `HH:MM` or `HH:MM:SS`, exclusive. */
    readonly to: string
    /** IANA zone name, e.g. `Europe/Paris`. */
    readonly timezone: string
    readonly action: FreezeAction
    readonly enabled: boolean
}

export type FreezeWindowParseResult = {
    readonly windows: readonly FreezeWindow[]
    readonly problems: readonly string[]
}

export type FreezeRefusalCode = 'freeze_window' | 'deployment_policy_invalid'

export type FreezePolicyInput = {
    /** The raw `releases.freezeWindows` setting. */
    readonly value: unknown
    readonly now: Date
    /** A capability the caller holds; only the break-glass constant bypasses. */
    readonly breakGlassCapability?: string | null
    readonly deploymentId?: string | null
    readonly actorId?: string | null
}

export type FreezePolicyDecision = {
    readonly decision: 'allow' | 'block' | 'queue'
    readonly reason?: string
    readonly window?: FreezeWindow
    readonly until?: string
    readonly problems?: readonly string[]
    readonly breakGlass?: boolean
    readonly auditEvent?: DeploymentBreakGlassAuditEvent
    readonly code?: FreezeRefusalCode
}

type FreezeWindowCandidate = {
    readonly value: unknown
    readonly fallbackId: string | null
    readonly label: string
}

type LocalClock = {
    /** 0 = Sunday … 6 = Saturday. */
    readonly weekday: number
    /** Seconds after local midnight. */
    readonly seconds: number
}

function formatterFor(timezone: string): Intl.DateTimeFormat | null {
    const cached = formatters.get(timezone)
    if (cached !== undefined) return cached
    try {
        const formatter = new Intl.DateTimeFormat('en-US', {
            timeZone: timezone,
            hourCycle: 'h23',
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        })
        formatters.set(timezone, formatter)
        return formatter
    } catch {
        return null
    }
}

function isValidTimeZone(timezone: string): boolean {
    return timezone.trim().length > 0 && formatterFor(timezone) !== null
}

/** `HH:MM[:SS]` → seconds after midnight; null when it is not a clock time. */
function secondsOfDay(value: string): number | null {
    const match = CLOCK_PATTERN.exec(value.trim())
    if (match === null) return null
    const hour = Number(match[1])
    const minute = Number(match[2])
    const second = match[3] === undefined ? 0 : Number(match[3])
    return hour * 3600 + minute * 60 + second
}

/** `now` read through the window's zone; the zone's DST rules apply. */
function localClock(timezone: string, now: Date): LocalClock | null {
    const formatter = formatterFor(timezone)
    if (formatter === null) return null
    let parts: Intl.DateTimeFormatPart[]
    try {
        parts = formatter.formatToParts(now)
    } catch {
        return null
    }
    const weekdayName = parts.find((part) => part.type === 'weekday')?.value
    const hour = Number(parts.find((part) => part.type === 'hour')?.value)
    const minute = Number(parts.find((part) => part.type === 'minute')?.value)
    const second = Number(parts.find((part) => part.type === 'second')?.value)
    const weekday =
        weekdayName === undefined ? undefined : WEEKDAY_BY_NAME[weekdayName]
    if (
        weekday === undefined ||
        !Number.isInteger(hour) ||
        hour < 0 ||
        hour > 23 ||
        !Number.isInteger(minute) ||
        minute < 0 ||
        minute > 59 ||
        !Number.isInteger(second) ||
        second < 0 ||
        second > 59
    ) {
        return null
    }
    return { weekday, seconds: hour * 3600 + minute * 60 + second }
}

function parseDays(value: unknown): number[] | null {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) return null
    const days: number[] = []
    for (const entry of value) {
        if (
            typeof entry !== 'number' ||
            !Number.isInteger(entry) ||
            entry < 0 ||
            entry > 6
        ) {
            return null
        }
        days.push(entry)
    }
    return days
}

function normalizeFreezeWindow(
    raw: Record<string, unknown>,
    fallbackId: string | null,
    label: string
): { window: FreezeWindow | null; problems: readonly string[] } {
    const problems: string[] = []
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (name.length === 0) problems.push(`${label} needs a name`)

    const days = parseDays(raw.days)
    if (days === null) {
        problems.push(
            `${label} has days that are not whole numbers from 0 (Sunday) to 6 (Saturday)`
        )
    }

    const rawFrom = typeof raw.from === 'string' ? raw.from : null
    const rawTo = typeof raw.to === 'string' ? raw.to : null
    const from = rawFrom === null ? null : secondsOfDay(rawFrom)
    const to = rawTo === null ? null : secondsOfDay(rawTo)
    if (from === null) {
        problems.push(
            `${label} has an invalid from time; use HH:MM or HH:MM:SS`
        )
    }
    if (to === null) {
        problems.push(`${label} has an invalid to time; use HH:MM or HH:MM:SS`)
    }

    const timezone = typeof raw.timezone === 'string' ? raw.timezone.trim() : ''
    if (!isValidTimeZone(timezone)) {
        problems.push(`${label} has an invalid timezone '${timezone}'`)
    }

    const action =
        raw.action === 'block' || raw.action === 'queue' ? raw.action : null
    if (action === null) {
        problems.push(`${label} needs an action of 'block' or 'queue'`)
    }

    const enabled =
        raw.enabled === undefined
            ? true
            : typeof raw.enabled === 'boolean'
              ? raw.enabled
              : null
    if (enabled === null) {
        problems.push(`${label} has a non-boolean enabled flag`)
    }

    const id =
        typeof raw.id === 'string' && raw.id.trim().length > 0
            ? raw.id.trim()
            : fallbackId

    if (
        name.length === 0 ||
        days === null ||
        rawFrom === null ||
        rawTo === null ||
        from === null ||
        to === null ||
        !isValidTimeZone(timezone) ||
        action === null ||
        enabled === null
    ) {
        return { window: null, problems }
    }

    return {
        window: {
            ...(id === null ? {} : { id }),
            name,
            days,
            from: rawFrom,
            to: rawTo,
            timezone,
            action,
            enabled,
        },
        problems,
    }
}

/** Give every parsed window a stable, unique id; a bad or duplicate id uses its index. */
function withUniqueIds(
    windows: readonly FreezeWindow[]
): readonly FreezeWindow[] {
    const used = new Set<string>()
    return windows.map((window, index) => {
        let id = window.id
        if (id === undefined || used.has(id)) id = String(index)
        while (used.has(id)) id = `${id}-${String(index)}`
        used.add(id)
        return { ...window, id }
    })
}

function collectCandidates(
    source: unknown,
    problems: string[]
): FreezeWindowCandidate[] {
    if (source === undefined || source === null) return []
    if (typeof source === 'string') {
        const trimmed = source.trim()
        if (trimmed.length === 0) return []
        let parsed: unknown
        try {
            parsed = JSON.parse(trimmed)
        } catch {
            problems.push('the stored value is not valid JSON')
            return []
        }
        return collectCandidates(parsed, problems)
    }
    if (Array.isArray(source)) {
        const entries = source as readonly unknown[]
        return entries.map((entry, index) => ({
            value: entry,
            fallbackId: String(index),
            label: `freeze window #${String(index + 1)}`,
        }))
    }
    if (isRecord(source)) {
        return Object.entries(source).map(([key, entry]) => ({
            value: entry,
            fallbackId: key,
            label: `freeze window '${key}'`,
        }))
    }
    problems.push(
        'the stored value must be an array or an object keyed by window id'
    )
    return []
}

/**
 * Re-validate the stored setting. Invalid windows are reported and dropped; any
 * problem means the caller must refuse rather than silently deploy unfrozen.
 */
export function parseFreezeWindowsSetting(
    value: unknown
): FreezeWindowParseResult {
    const problems: string[] = []
    const candidates = collectCandidates(value, problems)
    if (candidates.length > MAX_FREEZE_WINDOWS) {
        problems.push(
            `at most ${String(MAX_FREEZE_WINDOWS)} freeze windows may be configured`
        )
    }

    const windows: FreezeWindow[] = []
    for (const candidate of candidates.slice(0, MAX_FREEZE_WINDOWS)) {
        let raw = candidate.value
        if (typeof raw === 'string') {
            const trimmed = raw.trim()
            if (trimmed.length === 0) {
                problems.push(`${candidate.label} is empty`)
                continue
            }
            try {
                raw = JSON.parse(trimmed)
            } catch {
                problems.push(`${candidate.label} is not valid JSON`)
                continue
            }
        }
        if (!isRecord(raw)) {
            problems.push(`${candidate.label} is not an object`)
            continue
        }
        const normalized = normalizeFreezeWindow(
            raw,
            candidate.fallbackId,
            candidate.label
        )
        problems.push(...normalized.problems)
        if (normalized.window !== null) windows.push(normalized.window)
    }

    return { windows: withUniqueIds(windows), problems }
}

function dayMatches(window: FreezeWindow, weekday: number): boolean {
    return window.days.length === 0 || window.days.includes(weekday)
}

/**
 * Whether `now` is inside the window's local range.
 *
 * - `from < to`: a same-day window on the listed local days.
 * - `from > to`: an overnight window; the day list names the day the range
 *   starts, so `22:00-06:00` on Monday still covers Tuesday 02:00.
 * - `from === to`: the whole day, on the listed days.
 * - `days` empty: every day.
 */
export function isFreezeWindowActive(window: FreezeWindow, now: Date): boolean {
    const from = secondsOfDay(window.from)
    const to = secondsOfDay(window.to)
    if (from === null || to === null) return false
    const clock = localClock(window.timezone, now)
    if (clock === null) return false

    if (from === to) return dayMatches(window, clock.weekday)
    if (from < to) {
        return (
            dayMatches(window, clock.weekday) &&
            clock.seconds >= from &&
            clock.seconds < to
        )
    }
    if (clock.seconds >= from) return dayMatches(window, clock.weekday)
    if (clock.seconds < to) {
        const previousWeekday = clock.weekday === 0 ? 6 : clock.weekday - 1
        return dayMatches(window, previousWeekday)
    }
    return false
}

/**
 * The next instant the window closes, as ISO-8601, or null when it never closes
 * within the bounded search (an all-day window with every day selected).
 *
 * A minute walk is enough because the window boundaries are minute-granular and
 * it reads the local clock at every step, so DST gaps and repeated hours are the
 * zone's own rules rather than a fixed offset.
 */
export function nextFreezeWindowEnd(
    window: FreezeWindow,
    now: Date
): string | null {
    const step = MILLISECONDS_PER_MINUTE
    let candidate = Math.ceil(now.getTime() / step) * step
    if (candidate <= now.getTime()) candidate += step
    const limit = candidate + MAX_WALK_MINUTES * step
    while (candidate <= limit) {
        if (!isFreezeWindowActive(window, new Date(candidate))) {
            return new Date(candidate).toISOString()
        }
        candidate += step
    }
    return null
}

function describeProblem(problems: readonly string[]): string {
    return problems[0] ?? 'the stored value could not be read'
}

/**
 * The freeze decision for one attempt.
 *
 * A broken stored policy blocks (a release must not slip through a typo), an
 * active `block` window beats an active `queue` window, and queue holds until
 * the LATEST close among active queue windows so the deploy cannot land inside
 * another one. Break glass is only the explicit capability, never a role.
 */
export function evaluateFreezePolicy(
    input: FreezePolicyInput
): FreezePolicyDecision {
    const parsed = parseFreezeWindowsSetting(input.value)
    if (parsed.problems.length > 0) {
        return {
            decision: 'block',
            code: 'deployment_policy_invalid',
            reason: `The saved freeze-window policy is invalid: ${describeProblem(parsed.problems)}`,
            problems: parsed.problems,
        }
    }

    const active = parsed.windows.filter(
        (window) => window.enabled && isFreezeWindowActive(window, input.now)
    )
    if (active.length === 0) return { decision: 'allow' }

    if (
        input.breakGlassCapability ===
        DEPLOYMENT_APPROVAL_BREAK_GLASS_CAPABILITY
    ) {
        const window =
            active.find((entry) => entry.action === 'block') ?? active[0]
        if (window === undefined) return { decision: 'allow' }
        const reason = `Release window '${window.name}' was bypassed with deployment break glass`
        return {
            decision: 'allow',
            breakGlass: true,
            window,
            reason,
            auditEvent: breakGlassAuditEvent({
                deploymentId: input.deploymentId,
                actorId: input.actorId,
                scope: 'freeze',
                reason,
                at: input.now,
            }),
        }
    }

    const blocked = active.filter((window) => window.action === 'block')
    if (blocked.length > 0) {
        const window = blocked[0]
        if (window === undefined) return { decision: 'allow' }
        const until = nextFreezeWindowEnd(window, input.now)
        return {
            decision: 'block',
            code: 'freeze_window',
            window,
            ...(until === null ? {} : { until }),
            reason:
                until === null
                    ? `Release window '${window.name}' blocks deployments in ${window.timezone}.`
                    : `Release window '${window.name}' blocks deployments until ${until} (${window.timezone}).`,
        }
    }

    const queued = active.filter((window) => window.action === 'queue')
    let chosen: FreezeWindow | undefined
    let latest: string | undefined
    for (const window of queued) {
        const until = nextFreezeWindowEnd(window, input.now)
        if (until === null) continue
        if (latest === undefined || Date.parse(until) > Date.parse(latest)) {
            latest = until
            chosen = window
        }
    }
    const window = chosen ?? queued[0]
    if (window === undefined) return { decision: 'allow' }
    // A queue hold needs an end: without one the caller would have to release the
    // job immediately, which is the silent drop this policy exists to prevent. An
    // all-day queue window with every day selected is the shape that reaches here.
    if (latest === undefined) {
        return {
            decision: 'block',
            code: 'freeze_window',
            window,
            reason: `Release window '${window.name}' queues deployments but does not close within the supported horizon (${window.timezone}); make the window bounded or change it to a block.`,
        }
    }
    return {
        decision: 'queue',
        code: 'freeze_window',
        window,
        until: latest,
        reason: `Release window '${window.name}' queues deployments until ${latest} (${window.timezone}).`,
    }
}
