import type {
    FleetServiceOperation,
    FleetTaskHistoryItem,
} from '@deployer/bff-contracts'

/**
 * Pure label rules for persisted task history and service provenance. Old rows may predate
 * node tagging; an unresolved node record is never turned into a fabricated name.
 */

export type HistoryNodeFields = {
    readonly nodeId: string | null
    readonly nodeName: string | null
    readonly nodeStatus: 'active' | 'down' | 'unknown' | null
}

export function nodeHistoryLabel(node: HistoryNodeFields): string {
    if (node.nodeId === null) return 'Not recorded (older event)'
    if (node.nodeStatus === 'unknown') return 'Node record unavailable'
    const name = node.nodeName ?? node.nodeId
    return node.nodeStatus === 'down' ? `${name} (down)` : name
}

export function eventNodeLabel(node: HistoryNodeFields): string {
    if (node.nodeId === null) return 'Not recorded'
    if (node.nodeStatus === 'unknown') return 'Node record unavailable'
    const name = node.nodeName ?? node.nodeId
    return node.nodeStatus === 'down' ? `${name} (down)` : name
}

export function taskStateTransition(
    item: Pick<FleetTaskHistoryItem, 'previousState' | 'state'>
): string {
    return item.previousState !== null && item.previousState !== ''
        ? `${item.previousState} → ${item.state}`
        : item.state
}

export function taskEventKindLabel(
    kind: FleetTaskHistoryItem['eventKind']
): string {
    return kind === 'state-change' ? 'State change' : 'Observed'
}

export function provenanceDetailText(
    detail: FleetServiceOperation['detail']
): string | null {
    if (detail === null) return null
    if (Object.keys(detail).length === 0) return null
    try {
        return JSON.stringify(detail)
    } catch {
        return String(detail)
    }
}

export function taskSourceLabel(
    source: FleetTaskHistoryItem['source']
): string {
    if (source === 'docker-event') return 'Docker event'
    if (source === 'poll') return 'Poll snapshot'
    return 'Not recorded'
}

export function taskHistorySinceIso(value: string): string | undefined {
    const trimmed = value.trim()
    if (trimmed === '') return undefined
    const ms = Date.parse(trimmed)
    if (Number.isNaN(ms)) return undefined
    return new Date(ms).toISOString()
}
