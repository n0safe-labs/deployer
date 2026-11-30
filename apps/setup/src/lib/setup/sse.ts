import type { SetupStreamEvent } from '@deployer/contracts-entities'

/**
 * Server-sent events, parsed by hand.
 *
 * The install stream is the one place the wizard needs more control than a generic client gives:
 * a silent socket must be abandoned in seconds, a drop must reconnect and SAY so, and a replay
 * after a reconnect must not duplicate what is already on screen. A small, pure parser keeps all
 * of that testable.
 */

export interface SseFrame {
    /** The `event:` field; `message` when absent. */
    event: string
    /** The `data:` lines joined with a newline. */
    data: string
    id?: string
}

export interface SseParser {
    /** Feed decoded text; returns every frame completed by it. */
    push(chunk: string): SseFrame[]
}

/** A streaming parser: chunks may split a line, a frame or a CRLF anywhere. */
export function createSseParser(): SseParser {
    let buffer = ''
    let started = false
    let event = ''
    let data: string[] = []
    let id: string | undefined

    function dispatch(frames: SseFrame[]): void {
        if (data.length > 0 || event !== '') {
            frames.push({
                event: event === '' ? 'message' : event,
                data: data.join('\n'),
                ...(id === undefined ? {} : { id }),
            })
        }
        event = ''
        data = []
        id = undefined
    }

    function line(text: string, frames: SseFrame[]): void {
        if (text === '') {
            dispatch(frames)
            return
        }
        // A comment (also what a keep-alive looks like).
        if (text.startsWith(':')) return
        const colon = text.indexOf(':')
        const field = colon === -1 ? text : text.slice(0, colon)
        let value = colon === -1 ? '' : text.slice(colon + 1)
        if (value.startsWith(' ')) value = value.slice(1)
        if (field === 'event') event = value
        else if (field === 'data') data.push(value)
        else if (field === 'id') id = value
        // `retry` and unknown fields are ignored: reconnection is the hook's decision.
    }

    return {
        push(chunk: string): SseFrame[] {
            if (!started) {
                started = true
                if (chunk.startsWith('﻿')) chunk = chunk.slice(1)
            }
            buffer += chunk
            const frames: SseFrame[] = []
            // Lines end in CRLF, LF or CR. A trailing CR may be half of a CRLF, so it waits.
            for (;;) {
                const match = /\r\n|\n|\r(?!$)/.exec(buffer)
                if (match === null) break
                line(buffer.slice(0, match.index), frames)
                buffer = buffer.slice(match.index + match[0].length)
            }
            return frames
        },
    }
}

const EVENT_TYPES: ReadonlySet<string> = new Set([
    'step_detail',
    'snapshot',
    'log',
    'heartbeat',
    'completed',
    'error',
])

export type SseMessage =
    | { kind: 'event'; event: SetupStreamEvent }
    /** The server ended the stream normally (`event: done`). */
    | { kind: 'done' }
    /** The transport reported a failure (`event: error`); not a setup `error` event. */
    | { kind: 'stream-error'; message: string }
    | { kind: 'ignored' }

/**
 * What a frame means.
 *
 * Only the shape needed to route an event is checked here (an object with a known `type`): the
 * orchestrator's contract validates the payload, and a field the contract adds must not break the
 * wizard. A frame that is not JSON, or has an unknown `type`, is ignored rather than fatal.
 */
export function interpretFrame(frame: SseFrame): SseMessage {
    if (frame.event === 'done') return { kind: 'done' }

    let parsed: unknown
    try {
        parsed = frame.data === '' ? undefined : JSON.parse(frame.data)
    } catch {
        parsed = undefined
    }

    if (frame.event === 'error') {
        const message =
            typeof parsed === 'object' && parsed !== null && 'message' in parsed
                ? String((parsed as { message: unknown }).message)
                : 'The setup stream reported an error.'
        return { kind: 'stream-error', message }
    }
    if (frame.event !== 'message') return { kind: 'ignored' }

    if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'type' in parsed &&
        typeof (parsed as { type: unknown }).type === 'string' &&
        EVENT_TYPES.has((parsed as { type: string }).type)
    ) {
        return { kind: 'event', event: parsed as SetupStreamEvent }
    }
    return { kind: 'ignored' }
}

/**
 * A key for de-duplicating a replay.
 *
 * The orchestrator replays past events to a late or reconnecting subscriber, and after the
 * handover a different process answers on the same URL. Two producers number their events
 * independently, so `seq` alone would collide; the whole payload does not.
 */
export function eventKey(frame: SseFrame): string {
    return `${frame.event}\u0000${frame.data}`
}
