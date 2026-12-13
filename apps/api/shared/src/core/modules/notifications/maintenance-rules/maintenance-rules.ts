import { partsInZone } from '../on-call/on-call'

/**
 * Scheduled maintenance windows, kept pure.
 *
 * A window answers two independent questions, which is why they are separate
 * columns: does it silence alerts (`notificationsSuppressed`), and what does a
 * release attempt do (`deploymentAction`). A nightly database backup can silence
 * alerts without blocking releases; a migration window can block releases without
 * silencing the alert that says the migration failed.
 *
 * ── RECURRING WINDOWS ARE LOCAL-TIME RANGES ─────────────────────────────────
 * `days` names the day the range STARTS (0 = Sunday, empty = every day), `from` is
 * inclusive and `to` exclusive, `from > to` crosses midnight, and `from === to`
 * covers the whole local day. The zone's own DST rules apply because every
 * boundary is read through `Intl` on the window's wall clock.
 */

export const MAINTENANCE_SCOPES = [
    'platform',
    'project',
    'service',
    'node',
] as const
export type MaintenanceScope = (typeof MAINTENANCE_SCOPES)[number]

export const MAINTENANCE_SCHEDULE_KINDS = ['one_off', 'recurring'] as const
export type MaintenanceScheduleKind =
    (typeof MAINTENANCE_SCHEDULE_KINDS)[number]

export const MAINTENANCE_DEPLOYMENT_ACTIONS = [
    'allow',
    'block',
    'queue',
] as const
export type MaintenanceDeploymentAction =
    (typeof MAINTENANCE_DEPLOYMENT_ACTIONS)[number]

export type MaintenanceWindowDefinition = {
    readonly id: string
    readonly name: string
    readonly scope: MaintenanceScope
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly nodeId: string | null
    readonly scheduleKind: MaintenanceScheduleKind
    readonly startsAt: Date | string | null
    readonly endsAt: Date | string | null
    readonly days: readonly number[]
    /** Local `HH:mm`, inclusive. */
    readonly from: string
    /** Local `HH:mm`, exclusive. */
    readonly to: string
    readonly timezone: string
    readonly suppressNotifications: boolean
    readonly deploymentAction: MaintenanceDeploymentAction
    readonly enabled: boolean
}

export type MaintenanceMatchInput = {
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly nodeId: string | null
    readonly at: Date
}

export type MaintenanceDeploymentDecision = {
    readonly decision: MaintenanceDeploymentAction
    readonly window: MaintenanceWindowDefinition | null
    /** ISO instant the window closes, when it is bounded and active. */
    readonly until: string | null
    readonly reason: string | null
}

export type MaintenanceEvaluation = {
    readonly active: readonly MaintenanceWindowDefinition[]
    readonly notificationsSuppressed: boolean
    /** Latest close among suppressing windows, for the screen. */
    readonly suppressUntil: string | null
    readonly deployment: MaintenanceDeploymentDecision
}

const MILLISECONDS_PER_MINUTE = 60 * 1000
const MAX_WALK_MINUTES = 8 * 24 * 60
const CLOCK_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/

function formatterFor(timezone: string): Intl.DateTimeFormat | null {
    if (timezone.trim() === '') return null
    try {
        return new Intl.DateTimeFormat('en-US', { timeZone: timezone })
    } catch {
        return null
    }
}

export function isValidMaintenanceTimeZone(timezone: string): boolean {
    return formatterFor(timezone) !== null
}

/** `HH:mm[:ss]` → seconds after local midnight; null when it is not a clock time. */
export function parseMaintenanceClock(value: string): number | null {
    const match = CLOCK_PATTERN.exec(value.trim())
    if (match === null) return null
    const hour = Number(match[1])
    const minute = Number(match[2])
    const second = match[3] === undefined ? 0 : Number(match[3])
    return hour * 3600 + minute * 60 + second
}

export function parseMaintenanceDays(value: unknown): number[] | null {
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

function asDate(value: Date | string | null): Date | null {
    if (value === null) return null
    const date = value instanceof Date ? value : new Date(value)
    return Number.isFinite(date.getTime()) ? date : null
}

/**
 * Validate a stored or submitted window.
 *
 * The service refuses a window with problems instead of saving a row whose
 * meaning depends on which field the reader ignores. `label` is used in messages
 * and never contains a secret.
 */
export function maintenanceWindowProblems(
    window: MaintenanceWindowDefinition
): readonly string[] {
    const problems: string[] = []
    if (window.name.trim() === '') problems.push('the window needs a name')

    if (window.scope === 'project' && window.projectId === null)
        problems.push('a project window needs a project')
    if (window.scope === 'service' && window.serviceId === null)
        problems.push('a service window needs a service')
    if (window.scope === 'node' && (window.nodeId ?? '').trim() === '')
        problems.push('a node window needs a node id')
    if (window.scope !== 'project' && window.projectId !== null)
        problems.push('only a project window may name a project')
    if (window.scope !== 'service' && window.serviceId !== null)
        problems.push('only a service window may name a service')
    if (window.scope !== 'node' && window.nodeId !== null)
        problems.push('only a node window may name a node')

    if (!MAINTENANCE_DEPLOYMENT_ACTIONS.includes(window.deploymentAction))
        problems.push(
            "the deployment action must be 'allow', 'block' or 'queue'"
        )

    if (window.scheduleKind === 'one_off') {
        const startsAt = asDate(window.startsAt)
        const endsAt = asDate(window.endsAt)
        if (startsAt === null) problems.push('a one-off window needs a start')
        if (endsAt === null) problems.push('a one-off window needs an end')
        if (
            startsAt !== null &&
            endsAt !== null &&
            endsAt.getTime() <= startsAt.getTime()
        )
            problems.push('a one-off window must end after it starts')
    } else {
        const days = parseMaintenanceDays(window.days)
        if (days === null)
            problems.push(
                'days must be whole numbers from 0 (Sunday) to 6 (Saturday)'
            )
        const from = parseMaintenanceClock(window.from)
        const to = parseMaintenanceClock(window.to)
        if (from === null)
            problems.push('from must be a local HH:mm or HH:mm:ss time')
        if (to === null)
            problems.push('to must be a local HH:mm or HH:mm:ss time')
        if (!isValidMaintenanceTimeZone(window.timezone))
            problems.push(`'${window.timezone}' is not an IANA timezone`)
    }
    return problems
}

function dayMatches(
    window: MaintenanceWindowDefinition,
    weekday: number
): boolean {
    return window.days.length === 0 || window.days.includes(weekday)
}

/** Whether `at` is inside the window, on the window's own wall clock. */
export function isMaintenanceWindowActive(
    window: MaintenanceWindowDefinition,
    at: Date
): boolean {
    if (!window.enabled) return false

    if (window.scheduleKind === 'one_off') {
        const startsAt = asDate(window.startsAt)
        const endsAt = asDate(window.endsAt)
        if (startsAt === null || endsAt === null) return false
        return at >= startsAt && at < endsAt
    }

    const from = parseMaintenanceClock(window.from)
    const to = parseMaintenanceClock(window.to)
    if (from === null || to === null) return false
    if (!isValidMaintenanceTimeZone(window.timezone)) return false
    const local = partsInZone(at, window.timezone)
    const seconds = local.hour * 3600 + local.minute * 60 + local.second
    const weekday = new Date(
        Date.UTC(local.year, local.month - 1, local.day)
    ).getUTCDay()

    if (from === to) return dayMatches(window, weekday)
    if (from < to)
        return dayMatches(window, weekday) && seconds >= from && seconds < to
    if (seconds >= from) return dayMatches(window, weekday)
    if (seconds < to) {
        const previousWeekday = weekday === 0 ? 6 : weekday - 1
        return dayMatches(window, previousWeekday)
    }
    return false
}

/**
 * The instant the window closes, as ISO-8601, or null when it never closes inside
 * the bounded search. Recurring windows close on a minute boundary, so the walk
 * reads the zone's local clock at every step and DST gaps/repeats are the zone's
 * rules.
 */
export function nextMaintenanceWindowEnd(
    window: MaintenanceWindowDefinition,
    at: Date
): string | null {
    if (window.scheduleKind === 'one_off') {
        const endsAt = asDate(window.endsAt)
        return endsAt !== null && endsAt > at ? endsAt.toISOString() : null
    }
    const step = MILLISECONDS_PER_MINUTE
    let candidate = Math.ceil(at.getTime() / step) * step
    if (candidate <= at.getTime()) candidate += step
    const limit = candidate + MAX_WALK_MINUTES * step
    while (candidate <= limit) {
        if (!isMaintenanceWindowActive(window, new Date(candidate)))
            return new Date(candidate).toISOString()
        candidate += step
    }
    return null
}

/** Whether a window covers the project/service/node the event is about. */
export function maintenanceMatchesScope(
    window: MaintenanceWindowDefinition,
    input: Pick<MaintenanceMatchInput, 'projectId' | 'serviceId' | 'nodeId'>
): boolean {
    switch (window.scope) {
        case 'platform':
            return true
        case 'project':
            return (
                window.projectId !== null &&
                input.projectId !== null &&
                window.projectId === input.projectId
            )
        case 'service':
            return (
                window.serviceId !== null &&
                input.serviceId !== null &&
                window.serviceId === input.serviceId
            )
        case 'node':
            return (
                window.nodeId !== null &&
                input.nodeId !== null &&
                window.nodeId === input.nodeId
            )
    }
}

const latest = (
    windows: readonly MaintenanceWindowDefinition[],
    at: Date
): { window: MaintenanceWindowDefinition | null; until: string | null } => {
    let chosen: MaintenanceWindowDefinition | null = null
    let until: string | null = null
    for (const window of windows) {
        const end = nextMaintenanceWindowEnd(window, at)
        if (end === null) continue
        if (until === null || Date.parse(end) > Date.parse(until)) {
            until = end
            chosen = window
        }
    }
    return { window: chosen ?? windows[0] ?? null, until }
}

/**
 * Evaluate every window for one event/release.
 *
 * Block beats queue; among the same action the LATEST close wins, so a release
 * held for two overlapping windows does not land inside the later one. A window
 * with no computable end still blocks/queues and says why it cannot name `until`.
 */
export function evaluateMaintenance(
    windows: readonly MaintenanceWindowDefinition[],
    input: MaintenanceMatchInput
): MaintenanceEvaluation {
    const active = windows.filter(
        (window) =>
            maintenanceMatchesScope(window, input) &&
            isMaintenanceWindowActive(window, input.at)
    )

    const suppressing = active.filter((window) => window.suppressNotifications)
    const suppressUntil =
        suppressing.length === 0 ? null : latest(suppressing, input.at).until

    const blocking = active.filter(
        (window) => window.deploymentAction === 'block'
    )
    if (blocking.length > 0) {
        const chosen = latest(blocking, input.at)
        return {
            active,
            notificationsSuppressed: suppressing.length > 0,
            suppressUntil,
            deployment: {
                decision: 'block',
                window: chosen.window,
                until: chosen.until,
                reason:
                    chosen.until === null
                        ? `Maintenance window '${chosen.window?.name ?? 'unknown'}' blocks deployments.`
                        : `Maintenance window '${chosen.window?.name ?? 'unknown'}' blocks deployments until ${chosen.until}.`,
            },
        }
    }

    const queued = active.filter(
        (window) => window.deploymentAction === 'queue'
    )
    if (queued.length > 0) {
        const chosen = latest(queued, input.at)
        return {
            active,
            notificationsSuppressed: suppressing.length > 0,
            suppressUntil,
            deployment: {
                decision: 'queue',
                window: chosen.window,
                until: chosen.until,
                reason:
                    chosen.until === null
                        ? `Maintenance window '${chosen.window?.name ?? 'unknown'}' queues deployments.`
                        : `Maintenance window '${chosen.window?.name ?? 'unknown'}' queues deployments until ${chosen.until}.`,
            },
        }
    }

    return {
        active,
        notificationsSuppressed: suppressing.length > 0,
        suppressUntil,
        deployment: {
            decision: 'allow',
            window: null,
            until: null,
            reason: null,
        },
    }
}

/**
 * The release-side answer only.
 *
 * This is the interface the deployment freeze policy consumes (B3). It is a pure
 * function of the windows and the attempt, so the runtime can evaluate it inside
 * the same transaction that approves a release without another service hop.
 */
export function evaluateMaintenanceDeployment(
    windows: readonly MaintenanceWindowDefinition[],
    input: MaintenanceMatchInput
): MaintenanceDeploymentDecision {
    return evaluateMaintenance(windows, input).deployment
}
