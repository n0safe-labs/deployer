import type { SseFanoutMessage, SseFanoutPayload } from './sse-fanout.port'

/** Parse the payload of a published SSE envelope; malformed payloads are dropped. */
export function parseSseFanoutPayload(value: unknown): SseFanoutPayload | null {
    if (value === null || typeof value !== 'object') return null
    const record = value as Record<string, unknown>
    if (typeof record.event !== 'string' || record.event === '') return null
    return { event: record.event, data: record.data }
}

/** Format one SSE frame (`Last-Event-ID` resumes after its `id:` line). */
export function formatSseFanoutFrame(message: SseFanoutMessage): string {
    const data = JSON.stringify(message.data ?? null)
    return `id: ${message.eventId}\nevent: ${message.event}\ndata: ${data}\n\n`
}
