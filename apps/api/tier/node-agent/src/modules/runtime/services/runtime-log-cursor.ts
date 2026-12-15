/**
 * Opaque, sortable stream cursor for `logs.stream`.
 *
 * Shape: `<at ISO timestamp>|<containerId>|<sequence>` where `sequence` is the
 * container-local frame ordinal in the stream read. The timestamp comes first
 * so lexicographic order matches time order for same-width RFC 3339 stamps;
 * clients treat the whole value as opaque and pass it back as `after` or
 * `Last-Event-ID`.
 */
export type RuntimeLogCursor = {
    readonly at: string
    readonly atMs: number
    readonly containerId: string
    readonly sequence: number
}

export class RuntimeLogCursorInvalid extends Error {
    readonly code = 'INVALID_CURSOR' as const

    constructor() {
        super('Malformed log cursor')
        this.name = 'RuntimeLogCursorInvalid'
    }
}

const CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/

export function formatRuntimeLogCursor(input: {
    readonly at: string
    readonly containerId: string
    readonly sequence: number
}): string {
    return `${input.at}|${input.containerId}|${String(input.sequence)}`
}

/** Parse an opaque cursor; null means malformed (a typed 400 at the door). */
export function parseRuntimeLogCursor(value: string): RuntimeLogCursor | null {
    const first = value.indexOf('|')
    const last = value.lastIndexOf('|')
    if (first <= 0 || last <= first + 1 || last === value.length - 1) {
        return null
    }
    const at = value.slice(0, first)
    const containerId = value.slice(first + 1, last)
    const sequenceText = value.slice(last + 1)
    if (
        containerId.includes('|') ||
        !CURSOR_TIMESTAMP.test(at) ||
        !/^\d+$/.test(sequenceText)
    ) {
        return null
    }
    const sequence = Number(sequenceText)
    if (!Number.isSafeInteger(sequence) || sequence < 0) return null
    const atMs = Date.parse(at)
    if (Number.isNaN(atMs)) return null
    return {
        at: new Date(atMs).toISOString(),
        atMs,
        containerId,
        sequence,
    }
}

export function compareRuntimeLogCursors(
    a: RuntimeLogCursor,
    b: RuntimeLogCursor
): number {
    if (a.atMs !== b.atMs) return a.atMs - b.atMs
    const container = a.containerId.localeCompare(b.containerId)
    if (container !== 0) return container
    return a.sequence - b.sequence
}
