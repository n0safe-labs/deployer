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

/**
 * ── SUPPRESSIBILITY POLICY ───────────────────────────────────────────────────
 *
 * Not every hard failure may be silenced by a maintenance window. Fault-shaped
 * means "the window itself explains the failure": the operator planned the
 * maintenance that caused it, so the page that would report it is noise the
 * window already accounts for. Those (`fault`, and their `recovery` counterparts)
 * are suppressible.
 *
 * Everything else is NOT suppressible, and the dispatcher delivers it normally
 * (recording a `suppressed: false` ledger row) instead of returning early:
 *
 * - an approval expiring (`approval.requested`, `approval.expiring`) and an
 *   on-call escalation (`on_call.escalated`) are decisions/pages that cannot be
 *   deferred — a window passing over them does not answer them;
 * - token expiry (`api_token.expiring`, `api_token.expired`) is a
 *   credential-security failure: silencing it hides a credential going stale;
 * - an evacuation (`node.workloads.evacuated`) needs an operator action, not
 *   quiet;
 * - an unknown type must not be silenced because the platform cannot vouch that
 *   it is fault-shaped. Default is deny suppression; deliver.
 */
export const MAINTENANCE_SUPPRESSIBLE_FAULT_EVENT_TYPES = [
    'deployment.failed',
    'deployment.succeeded',
    'service.down',
    'node.down',
    'node.silent',
    'mesh.link.down',
    'mesh.link.relayed',
    'mesh.handshake.stale',
    'certificate.expiring',
    'certificate.expired',
    'platform.health.down',
    'backup.failed',
] as const

export const MAINTENANCE_SUPPRESSIBLE_RECOVERY_EVENT_TYPES = [
    'deployment.recovered',
    'service.up',
    'node.up',
    'mesh.link.up',
    'certificate.renewed',
    'platform.health.up',
] as const

export const MAINTENANCE_NEVER_SUPPRESSIBLE_EVENT_TYPES = [
    'approval.requested',
    'approval.expiring',
    'on_call.escalated',
    'api_token.expiring',
    'api_token.expired',
    'node.workloads.evacuated',
] as const

/** Fault + recovery: the event types a window may silence. */
export const MAINTENANCE_SUPPRESSIBLE_EVENT_TYPES = [
    ...MAINTENANCE_SUPPRESSIBLE_FAULT_EVENT_TYPES,
    ...MAINTENANCE_SUPPRESSIBLE_RECOVERY_EVENT_TYPES,
] as const

export type MaintenanceSuppressionCategory =
    'fault' | 'recovery' | 'hard' | 'unknown'

export function maintenanceSuppressionCategoryOf(
    eventType: string
): MaintenanceSuppressionCategory {
    if (
        (
            MAINTENANCE_SUPPRESSIBLE_FAULT_EVENT_TYPES as readonly string[]
        ).includes(eventType)
    )
        return 'fault'
    if (
        (
            MAINTENANCE_SUPPRESSIBLE_RECOVERY_EVENT_TYPES as readonly string[]
        ).includes(eventType)
    )
        return 'recovery'
    if (
        (
            MAINTENANCE_NEVER_SUPPRESSIBLE_EVENT_TYPES as readonly string[]
        ).includes(eventType)
    )
        return 'hard'
    return 'unknown'
}

/** True only for fault-shaped and recovery event types; everything else delivers. */
export function isMaintenanceSuppressible(eventType: string): boolean {
    const category = maintenanceSuppressionCategoryOf(eventType)
    return category === 'fault' || category === 'recovery'
}

/**
 * ── OVERLAP REFUSAL ──────────────────────────────────────────────────────────
 *
 * Two ENABLED windows on the SAME scope (platform; project with the same
 * `projectId`; service with the same `serviceId`; node with the same `nodeId`)
 * must not overlap: an overlap would make the screen's "active window" answer
 * depend on which row a reader happens to pick first.
 *
 * Limitation: this refuses a provable overlap, it is not a calendar solver.
 * Recurring windows are compared as local `[start, end)` minute ranges per
 * weekday in each window's own zone (timezone offsets between the two windows
 * and DST transitions are not solved), and a one-off is only walked for eight
 * days against a recurring range; anything longer or open-ended is refused
 * conservatively instead of being proven disjoint.
 */

const OVERLAP_WALK_MS = 8 * 24 * 60 * 60 * 1000
const SECONDS_PER_DAY = 24 * 60 * 60

function sameMaintenanceScope(
    left: MaintenanceWindowDefinition,
    right: MaintenanceWindowDefinition
): boolean {
    if (left.scope !== right.scope) return false
    switch (left.scope) {
        case 'platform':
            return true
        case 'project':
            return left.projectId !== null && left.projectId === right.projectId
        case 'service':
            return left.serviceId !== null && left.serviceId === right.serviceId
        case 'node':
            return left.nodeId !== null && left.nodeId === right.nodeId
    }
}

type RecurringIntervalsByWeekday = ReadonlyMap<
    number,
    readonly (readonly [number, number])[]
>

/**
 * A recurring window normalized to `[start, end)` second ranges per CALENDAR
 * weekday (the weekday a minute falls on, in the window's own zone): an
 * overnight range contributes its evening segment to its start day and its
 * early-morning segment to the next day, and `from === to` is the whole start
 * day. Null when the range cannot be read.
 */
function recurringIntervalsByWeekday(
    window: MaintenanceWindowDefinition
): RecurringIntervalsByWeekday | null {
    const from = parseMaintenanceClock(window.from)
    const to = parseMaintenanceClock(window.to)
    const days = parseMaintenanceDays(window.days)
    if (from === null || to === null || days === null) return null

    const startDays =
        days.length === 0 ? [0, 1, 2, 3, 4, 5, 6] : [...new Set(days)]
    const byWeekday = new Map<number, [number, number][]>()
    const add = (weekday: number, interval: [number, number]): void => {
        const existing = byWeekday.get(weekday) ?? []
        existing.push(interval)
        byWeekday.set(weekday, existing)
    }

    for (const day of startDays) {
        if (from === to) {
            add(day, [0, SECONDS_PER_DAY])
        } else if (from < to) {
            add(day, [from, to])
        } else {
            add(day, [from, SECONDS_PER_DAY])
            if (to > 0) add((day + 1) % 7, [0, to])
        }
    }
    return byWeekday
}

function recurringRangesOverlap(
    left: MaintenanceWindowDefinition,
    right: MaintenanceWindowDefinition
): boolean | null {
    const leftRanges = recurringIntervalsByWeekday(left)
    const rightRanges = recurringIntervalsByWeekday(right)
    if (leftRanges === null || rightRanges === null) return null
    for (const [weekday, leftIntervals] of leftRanges) {
        const rightIntervals = rightRanges.get(weekday)
        if (rightIntervals === undefined) continue
        for (const [leftStart, leftEnd] of leftIntervals) {
            for (const [rightStart, rightEnd] of rightIntervals) {
                if (leftStart < rightEnd && rightStart < leftEnd) return true
            }
        }
    }
    return false
}

/**
 * Whether a bounded one-off touches a recurring range: the one-off's instant
 * range is walked minute by minute (bounded to eight days) and tested against
 * the recurring window on its local weekday. A one-off longer than eight days,
 * open-ended, or paired with an unreadable recurring range cannot be proven
 * disjoint, so it is refused with a problem naming why.
 */
function oneOffVersusRecurringProblem(
    oneOff: MaintenanceWindowDefinition,
    recurring: MaintenanceWindowDefinition
): string | null {
    const startsAt = asDate(oneOff.startsAt)
    const endsAt = asDate(oneOff.endsAt)
    if (startsAt === null || endsAt === null)
        return `one-off maintenance window '${oneOff.name}' is open-ended, so it cannot be proven disjoint from recurring window '${recurring.name}'`
    if (endsAt.getTime() <= startsAt.getTime())
        return `one-off maintenance window '${oneOff.name}' must end after it starts, so it cannot be proven disjoint from recurring window '${recurring.name}'`
    if (endsAt.getTime() - startsAt.getTime() > OVERLAP_WALK_MS)
        return `one-off maintenance window '${oneOff.name}' spans more than 8 days, so it cannot be proven disjoint from recurring window '${recurring.name}'`
    if (!isValidMaintenanceTimeZone(recurring.timezone))
        return `recurring maintenance window '${recurring.name}' has an unreadable timezone, so one-off window '${oneOff.name}' cannot be proven disjoint from it`

    if (isMaintenanceWindowActive(recurring, startsAt))
        return `one-off maintenance window '${oneOff.name}' overlaps recurring maintenance window '${recurring.name}' on the same scope`

    const step = MILLISECONDS_PER_MINUTE
    let candidate = Math.ceil(startsAt.getTime() / step) * step
    if (candidate <= startsAt.getTime()) candidate += step
    while (candidate < endsAt.getTime()) {
        if (isMaintenanceWindowActive(recurring, new Date(candidate)))
            return `one-off maintenance window '${oneOff.name}' overlaps recurring maintenance window '${recurring.name}' on the same scope`
        candidate += step
    }
    return null
}

/**
 * Why `candidate` may not be saved next to `existing`: one problem per enabled
 * window on the same scope whose range provably overlaps it (see the limitation
 * above). Empty means the candidate is disjoint from every existing window.
 */
export function maintenanceWindowOverlapProblems(
    candidate: MaintenanceWindowDefinition,
    existing: readonly MaintenanceWindowDefinition[]
): readonly string[] {
    if (!candidate.enabled) return []

    const problems: string[] = []
    for (const other of existing) {
        if (other.id === candidate.id) continue
        if (!other.enabled) continue
        if (!sameMaintenanceScope(candidate, other)) continue

        if (
            candidate.scheduleKind === 'one_off' &&
            other.scheduleKind === 'one_off'
        ) {
            const candidateStart = asDate(candidate.startsAt)
            const candidateEnd = asDate(candidate.endsAt)
            const otherStart = asDate(other.startsAt)
            const otherEnd = asDate(other.endsAt)
            if (
                candidateStart === null ||
                candidateEnd === null ||
                otherStart === null ||
                otherEnd === null ||
                candidateEnd.getTime() <= candidateStart.getTime() ||
                otherEnd.getTime() <= otherStart.getTime()
            ) {
                problems.push(
                    `one-off maintenance windows '${candidate.name}' and '${other.name}' cannot be proven disjoint because one of them is open-ended or inverted`
                )
            } else if (
                candidateStart.getTime() < otherEnd.getTime() &&
                otherStart.getTime() < candidateEnd.getTime()
            ) {
                problems.push(
                    `maintenance window '${other.name}' overlaps one-off maintenance window '${candidate.name}' on the same scope`
                )
            }
        } else if (
            candidate.scheduleKind === 'recurring' &&
            other.scheduleKind === 'recurring'
        ) {
            const overlap = recurringRangesOverlap(candidate, other)
            if (overlap === null) {
                problems.push(
                    `recurring maintenance windows '${candidate.name}' and '${other.name}' cannot be proven disjoint because one of their local time ranges cannot be read`
                )
            } else if (overlap) {
                problems.push(
                    `recurring maintenance window '${other.name}' overlaps recurring maintenance window '${candidate.name}' on the same scope`
                )
            }
        } else {
            const oneOff =
                candidate.scheduleKind === 'one_off' ? candidate : other
            const recurring =
                candidate.scheduleKind === 'recurring' ? candidate : other
            const problem = oneOffVersusRecurringProblem(oneOff, recurring)
            if (problem !== null) problems.push(problem)
        }
    }
    return problems
}
