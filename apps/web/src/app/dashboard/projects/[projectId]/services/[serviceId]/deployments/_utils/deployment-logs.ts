import type { DeploymentLog } from '@deployer/contracts-entities'

/** Lines retained in the viewer. Older lines beyond this are dropped, and said so. */
const LOG_BUFFER_LIMIT = 5_000

/**
 * Merge the REST history with the streamed `logAppended` events.
 *
 * The stream replays recent events on subscribe, so the same log id can arrive
 * twice. Deduplicate by id and order by timestamp — a stream event that lands
 * before the history response must still render in time order. Equal timestamps
 * tie-break on id so the order is stable across re-renders, which is what keeps
 * a replayed window from reshuffling lines the operator already read.
 */
export function mergeDeploymentLogs(
    history: readonly DeploymentLog[],
    streamed: readonly DeploymentLog[]
): DeploymentLog[] {
    const byId = new Map<string, DeploymentLog>()
    for (const log of history) byId.set(log.id, log)
    for (const log of streamed) byId.set(log.id, log)
    return [...byId.values()].sort((left, right) => {
        const byTime =
            new Date(left.timestamp).getTime() -
            new Date(right.timestamp).getTime()
        return byTime !== 0 ? byTime : left.id.localeCompare(right.id)
    })
}

/** Keep the NEWEST `limit` lines; report how many fell off the front. */
export function trimDeploymentLogs(
    logs: readonly DeploymentLog[],
    limit = LOG_BUFFER_LIMIT
): { logs: DeploymentLog[]; trimmed: number } {
    if (logs.length <= limit) return { logs: [...logs], trimmed: 0 }
    return {
        logs: logs.slice(logs.length - limit),
        trimmed: logs.length - limit,
    }
}

/**
 * Build output carries CSI colour codes; the pane is plain text, so they would
 * otherwise render as `[0;32m` noise in the middle of a line.
 *
 * The ESC byte is built with `String.fromCharCode(27)`: writing it as a control
 * escape in the pattern trips `no-control-regex`.
 */
const ESC = String.fromCharCode(27)
const ANSI_ESCAPE = new RegExp(`${ESC}\\[[0-9;?]*[ -/]*[@-~]`, 'g')

export function stripAnsi(text: string): string {
    return text.replace(ANSI_ESCAPE, '')
}

/** The log lines carried by `logAppended` events, in arrival order. */
export function streamedLogs(
    events: readonly { type: string; log?: DeploymentLog }[]
): DeploymentLog[] {
    return events.flatMap((event) =>
        event.type === 'logAppended' && event.log ? [event.log] : []
    )
}

/** The newest `statusChanged` status, or the last one the page already knew. */
export function streamedStatus(
    events: readonly { type: string; status?: string }[],
    fallback: string
): string {
    let status = fallback
    for (const event of events) {
        if (event.type === 'statusChanged' && event.status) {
            status = event.status
        }
    }
    return status
}

export interface DeploymentStreamDiagnostics {
    /** A reconnect restarted the numbering: the stream is live again. */
    restarts: number
    /** Sequence numbers missing BETWEEN two events of one subscription. */
    drops: number
    /** Milliseconds since the newest event's `emittedAt`, or null when unknown. */
    lagMs: number | null
}

interface SequencedEvent {
    sequence?: number
    emittedAt?: Date | string
}

/**
 * What the stream is doing, in numbers the viewer can show.
 *
 * `sequence` is monotonic WITHIN one subscription; a reconnect starts a new one
 * at 1. So a number back at 1 is a restart (expected, not an error), while a
 * forward GAP is the only honest sign of a dropped event — the replay and the
 * live tail are numbered by the same counter.
 *
 * Counting restarts as "anything that goes backwards" would over-report: a
 * reconnect re-appends every replayed event, so the accumulated list holds the
 * whole old run followed by the whole new one.
 */
export function streamDiagnostics(
    events: readonly SequencedEvent[],
    now: number
): DeploymentStreamDiagnostics {
    let lastSequence: number | null = null
    let newest = Number.NEGATIVE_INFINITY
    let restarts = 0
    let drops = 0

    for (const event of events) {
        if (event.emittedAt !== undefined) {
            const time = new Date(event.emittedAt).getTime()
            if (Number.isFinite(time) && time > newest) newest = time
        }
        if (typeof event.sequence !== 'number') continue
        if (lastSequence !== null) {
            if (event.sequence === 1) {
                restarts += 1
            } else if (event.sequence > lastSequence + 1) {
                drops += event.sequence - lastSequence - 1
            }
        }
        lastSequence = event.sequence
    }

    return {
        restarts,
        drops,
        lagMs: Number.isFinite(newest) ? Math.max(0, now - newest) : null,
    }
}
