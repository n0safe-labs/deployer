import type {
    HeartbeatMonitor,
    HeartbeatMonitorEvent,
    HeartbeatMonitorEventKind,
    HeartbeatMonitorPing,
    HeartbeatMonitorState,
    HeartbeatMonitorStatus,
} from '@deployer/bff-contracts/modules/monitors'
import type { Tone } from '@deployer/ui/dashboard'

import { heartbeatCopy } from './copy'

/**
 * Pure presentation helpers for the heartbeat monitors panel.
 *
 * Boundary rules mirror the server evaluator: `age <= interval` is healthy,
 * `interval < age <= interval + grace` is late and `age > interval + grace` is
 * down. A monitor with no ping stays unknown with no invented deadline; a
 * paused/revoked monitor shows no countdown because transitions are suspended.
 */

export function heartbeatStateLabel(state: HeartbeatMonitorState): string {
    switch (state) {
        case 'unknown':
            return heartbeatCopy.stateUnknown
        case 'healthy':
            return heartbeatCopy.stateHealthy
        case 'late':
            return heartbeatCopy.stateLate
        case 'down':
            return heartbeatCopy.stateDown
    }
}

export function heartbeatStateTone(state: HeartbeatMonitorState): Tone {
    switch (state) {
        case 'unknown':
            return 'idle'
        case 'healthy':
            return 'live'
        case 'late':
            return 'motion'
        case 'down':
            return 'fault'
    }
}

export function heartbeatStatusLabel(status: HeartbeatMonitorStatus): string {
    switch (status) {
        case 'active':
            return heartbeatCopy.statusActive
        case 'paused':
            return heartbeatCopy.statusPaused
        case 'revoked':
            return heartbeatCopy.statusRevoked
    }
}

export function heartbeatStatusTone(status: HeartbeatMonitorStatus): Tone {
    switch (status) {
        case 'active':
            return 'live'
        case 'paused':
            return 'idle'
        case 'revoked':
            return 'fault'
    }
}

export type HeartbeatTimingPhase = HeartbeatMonitorState | 'paused' | 'revoked'

export type HeartbeatTiming = {
    readonly phase: HeartbeatTimingPhase
    readonly healthyUntil: string | null
    readonly downAt: string | null
    readonly secondsUntilLate: number | null
    readonly secondsUntilDown: number | null
}

type TimingMonitor = Pick<
    HeartbeatMonitor,
    | 'status'
    | 'state'
    | 'lastPingAt'
    | 'expectedIntervalSeconds'
    | 'graceSeconds'
>

export function heartbeatTiming(
    monitor: TimingMonitor,
    nowIso: string
): HeartbeatTiming {
    if (monitor.status !== 'active') {
        return {
            phase: monitor.status,
            healthyUntil: null,
            downAt: null,
            secondsUntilLate: null,
            secondsUntilDown: null,
        }
    }
    if (monitor.lastPingAt === null) {
        return {
            phase: 'unknown',
            healthyUntil: null,
            downAt: null,
            secondsUntilLate: null,
            secondsUntilDown: null,
        }
    }
    const lastPingMs = Date.parse(monitor.lastPingAt)
    const nowMs = Date.parse(nowIso)
    if (!Number.isFinite(lastPingMs) || !Number.isFinite(nowMs)) {
        return {
            phase: 'unknown',
            healthyUntil: null,
            downAt: null,
            secondsUntilLate: null,
            secondsUntilDown: null,
        }
    }
    const intervalMs = monitor.expectedIntervalSeconds * 1_000
    const graceMs = monitor.graceSeconds * 1_000
    const ageMs = Math.max(0, nowMs - lastPingMs)
    const healthyUntilMs = lastPingMs + intervalMs
    const downAtMs = healthyUntilMs + graceMs
    let phase: HeartbeatTimingPhase
    if (ageMs <= intervalMs) phase = 'healthy'
    else if (ageMs <= intervalMs + graceMs) phase = 'late'
    else phase = 'down'
    return {
        phase,
        healthyUntil: new Date(healthyUntilMs).toISOString(),
        downAt: new Date(downAtMs).toISOString(),
        secondsUntilLate: Math.max(0, Math.ceil((intervalMs - ageMs) / 1_000)),
        secondsUntilDown: Math.max(
            0,
            Math.ceil((intervalMs + graceMs - ageMs) / 1_000)
        ),
    }
}

export function heartbeatTimingLabel(
    monitor: TimingMonitor,
    nowIso: string
): string {
    const timing = heartbeatTiming(monitor, nowIso)
    switch (timing.phase) {
        case 'unknown':
            return heartbeatCopy.timingUnknown
        case 'paused':
            return heartbeatCopy.timingPaused
        case 'revoked':
            return heartbeatCopy.timingRevoked
        case 'healthy':
            return heartbeatCopy.timingHealthy(timing.secondsUntilLate ?? 0)
        case 'late':
            return heartbeatCopy.timingLate(timing.secondsUntilDown ?? 0)
        case 'down':
            return heartbeatCopy.timingDown
    }
}

export function heartbeatEventKindLabel(
    kind: HeartbeatMonitorEventKind
): string {
    switch (kind) {
        case 'ping':
            return heartbeatCopy.eventPing
        case 'late':
            return heartbeatCopy.eventLate
        case 'down':
            return heartbeatCopy.eventDown
        case 'recovered':
            return heartbeatCopy.eventRecovered
        case 'paused':
            return heartbeatCopy.eventPaused
        case 'resumed':
            return heartbeatCopy.eventResumed
        case 'created':
            return heartbeatCopy.eventCreated
        case 'updated':
            return heartbeatCopy.eventUpdated
        case 'deleted':
            return heartbeatCopy.eventDeleted
        case 'revoked':
            return heartbeatCopy.eventRevoked
    }
}

export function heartbeatEventKindTone(kind: HeartbeatMonitorEventKind): Tone {
    switch (kind) {
        case 'ping':
        case 'recovered':
        case 'resumed':
            return 'live'
        case 'late':
        case 'updated':
            return 'motion'
        case 'down':
        case 'deleted':
        case 'revoked':
            return 'fault'
        case 'paused':
        case 'created':
            return 'idle'
    }
}

export function formatHeartbeatTimelineEvent(
    event: Pick<
        HeartbeatMonitorEvent,
        'kind' | 'previousState' | 'nextState' | 'occurredAt'
    >
): string {
    return heartbeatCopy.timelineLine(
        heartbeatEventKindLabel(event.kind),
        event.previousState === null
            ? heartbeatCopy.timelineNone
            : heartbeatStateLabel(event.previousState),
        event.nextState === null
            ? heartbeatCopy.timelineNone
            : heartbeatStateLabel(event.nextState),
        event.occurredAt
    )
}

export function formatHeartbeatPing(
    ping: Pick<HeartbeatMonitorPing, 'receivedAt' | 'source' | 'userAgent'>
): string {
    return heartbeatCopy.historyLine(
        ping.receivedAt,
        ping.source ?? heartbeatCopy.historySourceUnknown,
        ping.userAgent ?? heartbeatCopy.historyUserAgentUnknown
    )
}

/** Prefix the relative ping path with the API origin for copying a usable URL. */
export function absoluteHeartbeatPingUrl(
    pingUrl: string,
    origin: string
): string {
    if (/^https?:\/\//.test(pingUrl)) return pingUrl
    const base = origin.replace(/\/+$/, '')
    const path = pingUrl.startsWith('/') ? pingUrl : `/${pingUrl}`
    return base === '' ? path : `${base}${path}`
}

export function heartbeatMonitorStateNote(
    monitor: Pick<HeartbeatMonitor, 'state' | 'lastPingAt'>
): string {
    if (monitor.state === 'unknown' || monitor.lastPingAt === null) {
        return heartbeatCopy.noPingYet
    }
    return heartbeatCopy.unknownStateNote
}
