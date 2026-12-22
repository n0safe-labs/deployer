import type {
    OnCallCurrent,
    OnCallEscalationEvent,
    OnCallOverview,
    OnCallOverride,
} from '@deployer/bff-contracts'

import { compactCopy } from '../copy'
import { eventStatusWords, eventTone } from '../model'

/**
 * Pure compact view model for the mobile-first `/oncall` screen.
 *
 * Empty current rotations, nobody on call, missing coverage source and missing
 * handoffs stay explicit; it never fabricates a covered/healthy answer.
 */

export type CompactOnCallStateName = 'covered' | 'nobody' | 'unknown'

export type CompactOnCallTone = 'live' | 'fault' | 'idle' | 'motion'

export interface CompactOnCallNowRow {
    readonly scheduleId: string
    readonly scheduleName: string
    readonly timezone: string
    readonly state: CompactOnCallStateName
    readonly stateWord: string
    readonly tone: CompactOnCallTone
    readonly personName: string | null
    readonly email: string | null
    readonly sourceWord: string
    readonly since: string | null
    readonly until: string | null
    readonly overrideReason: string | null
    readonly scheduleDisabled: boolean
}

export interface CompactOverrideRow {
    readonly id: string
    readonly scheduleName: string
    readonly personName: string
    readonly email: string | null
    readonly startsAt: string
    readonly endsAt: string
    readonly reason: string | null
}

export interface CompactHandoff {
    readonly scheduleName: string
    readonly timezone: string
    readonly personName: string | null
    readonly until: string
}

export interface CompactAttemptRow {
    readonly id: string
    readonly resourceKey: string
    readonly eventType: string
    readonly policyName: string | null
    readonly stepLabel: string
    readonly statusWord: string
    readonly tone: CompactOnCallTone
    readonly scheduledFor: string
    readonly error: string | null
}

export interface CompactOnCallView {
    readonly generatedAt: string
    readonly now: readonly CompactOnCallNowRow[]
    readonly activeOverrides: readonly CompactOverrideRow[]
    readonly nextHandoff: CompactHandoff | null
    readonly attempts: readonly CompactAttemptRow[]
}

const MAX_ATTEMPTS = 5

/** Parse an ISO instant / Date / ms number; null when unreadable. */
export function compactInstantMs(
    value: string | number | Date | null | undefined
): number | null {
    if (value === null || value === undefined) return null
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    if (value instanceof Date) {
        const ms = value.getTime()
        return Number.isFinite(ms) ? ms : null
    }
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms : null
}

/** Half-open intervals: active when `startsAt <= now < endsAt`. */
export function activeOnCallOverrides(
    overrides: readonly OnCallOverride[],
    now: string | number | Date
): readonly OnCallOverride[] {
    const nowMs = compactInstantMs(now)
    if (nowMs === null) return []
    return overrides.filter((override) => {
        const start = compactInstantMs(override.startsAt)
        const end = compactInstantMs(override.endsAt)
        if (start === null || end === null) return false
        return start <= nowMs && nowMs < end
    })
}

/** Earliest future coverage end across the current rotation rows. */
export function nextOnCallHandoff(
    current: readonly OnCallCurrent[],
    now: string | number | Date
): CompactHandoff | null {
    const nowMs = compactInstantMs(now)
    if (nowMs === null) return null
    const candidates = current.flatMap((row) => {
        if (row.until === null) return []
        const ms = compactInstantMs(row.until)
        if (ms === null || ms <= nowMs) return []
        return [{ row, ms }]
    })
    candidates.sort((left, right) => {
        if (left.ms !== right.ms) return left.ms - right.ms
        return left.row.scheduleName.localeCompare(right.row.scheduleName)
    })
    const earliest = candidates[0]
    if (earliest === undefined) return null
    const row = earliest.row
    return {
        scheduleName: row.scheduleName,
        timezone: row.timezone,
        personName: row.userId === null ? null : (row.userName ?? row.userId),
        until: row.until ?? '',
    }
}

function currentState(row: OnCallCurrent): {
    state: CompactOnCallStateName
    word: string
    tone: CompactOnCallTone
} {
    if (row.userId === null) {
        return {
            state: 'nobody',
            word: compactCopy.now.state.nobody,
            tone: 'idle',
        }
    }
    if (row.source === null) {
        return {
            state: 'unknown',
            word: compactCopy.now.state.unknown,
            tone: 'idle',
        }
    }
    return {
        state: 'covered',
        word: compactCopy.now.state.covered,
        tone: 'live',
    }
}

function sourceWord(source: OnCallCurrent['source']): string {
    if (source === 'override') return compactCopy.now.source.override
    if (source === 'rotation') return compactCopy.now.source.rotation
    return compactCopy.now.source.none
}

function attemptRow(event: OnCallEscalationEvent): CompactAttemptRow {
    return {
        id: event.id,
        resourceKey: event.resourceKey,
        eventType: event.eventType,
        policyName: event.policyName,
        stepLabel: compactCopy.attempts.step(event.stepPosition, event.cycle),
        statusWord: eventStatusWords(event.status),
        tone: eventTone(event.status),
        scheduledFor: event.scheduledFor,
        error: event.error,
    }
}

export function compactOnCallView(
    overview: OnCallOverview,
    now: string | number | Date = Date.now()
): CompactOnCallView {
    const scheduleById = new Map(
        overview.schedules.map((schedule) => [schedule.id, schedule])
    )
    const nowRows: CompactOnCallNowRow[] = overview.current.map((row) => {
        const state = currentState(row)
        const schedule = scheduleById.get(row.scheduleId)
        return {
            scheduleId: row.scheduleId,
            scheduleName: row.scheduleName,
            timezone: row.timezone,
            state: state.state,
            stateWord: state.word,
            tone: state.tone,
            personName:
                row.userId === null ? null : (row.userName ?? row.userId),
            email: row.userId === null ? null : row.email,
            sourceWord: sourceWord(row.source),
            since: row.since,
            until: row.until,
            overrideReason: row.overrideReason,
            scheduleDisabled: schedule?.enabled === false,
        }
    })

    const activeOverrides: CompactOverrideRow[] = activeOnCallOverrides(
        overview.overrides,
        now
    ).map((override) => ({
        id: override.id,
        scheduleName: override.scheduleName,
        personName: override.userName ?? override.userId,
        email: override.email,
        startsAt: override.startsAt,
        endsAt: override.endsAt,
        reason: override.reason,
    }))

    return {
        generatedAt: overview.generatedAt,
        now: nowRows,
        activeOverrides,
        nextHandoff: nextOnCallHandoff(overview.current, now),
        attempts: overview.events.slice(0, MAX_ATTEMPTS).map(attemptRow),
    }
}
