import type { ServiceObservabilityLogLine } from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

/** The newest lines the log panel keeps; older lines live in the Logs explorer. */
export const MAX_LOG_LINES = 2_000

export interface LogStreamStatus {
    tone: Tone
    word: string
}

/**
 * What the log stream is doing, in one word.
 *
 * Pause wins over every connection state: the operator stopped the stream. A failed stream
 * outranks a scheduled retry, so "Stream stopped" only appears once the automatic retries
 * gave up; until then the panel says "Reconnecting". Silence before the first connection is
 * "Connecting", never "Streaming".
 */
export function logStreamStatus({
    paused,
    streaming,
    retrying,
    error,
}: {
    paused: boolean
    streaming: boolean
    retrying: boolean
    error: string | null
}): LogStreamStatus {
    if (paused) return { tone: 'idle', word: 'Paused' }
    if (error !== null && !retrying) {
        return { tone: 'fault', word: 'Stream stopped' }
    }
    if (retrying) return { tone: 'motion', word: 'Reconnecting' }
    if (streaming) return { tone: 'live', word: 'Streaming' }
    return { tone: 'idle', word: 'Connecting' }
}

/**
 * Whether another history page can still add lines.
 *
 * The merge keeps only the newest `maxLines`, so at the cap a prepended page is pruned
 * immediately; offering "Load older" there would fetch lines the panel throws away.
 */
export function canLoadOlder(
    cursor: string | null,
    lineCount: number,
    maxLines: number = MAX_LOG_LINES
): boolean {
    return cursor !== null && lineCount < maxLines
}

/** The node label for a persisted line, or null when the line has no node attribution. */
export function logLineNodeLabel(
    line: Pick<ServiceObservabilityLogLine, 'nodeId' | 'nodeName'>
): string | null {
    if (line.nodeId === null) return null
    return line.nodeName ?? line.nodeId
}

/** Distinct node options present in the loaded lines, for the local selector. */
export function logNodeOptions(
    lines: readonly Pick<ServiceObservabilityLogLine, 'nodeId' | 'nodeName'>[]
): { value: string; label: string }[] {
    const byId = new Map<string, string>()
    for (const line of lines) {
        if (line.nodeId === null || byId.has(line.nodeId)) continue
        byId.set(line.nodeId, line.nodeName ?? line.nodeId)
    }
    return [...byId.entries()]
        .map(([value, label]) => ({ value, label }))
        .sort((left, right) => left.label.localeCompare(right.label))
}

/** Filter lines by node id; an empty selection keeps every line including unattributed ones. */
export function filterLogLinesByNode<
    T extends Pick<ServiceObservabilityLogLine, 'nodeId'>,
>(lines: readonly T[], nodeId: string): T[] {
    if (nodeId === '') return [...lines]
    return lines.filter((line) => line.nodeId === nodeId)
}
