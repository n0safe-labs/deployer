import {
    DeployerInvalidResponseError,
    DeployerStreamError,
    httpErrorFromResponse,
    normalizeError,
    parseErrorBody,
    redactBody,
    redactSecret,
} from './errors'

import type { FetchLike } from './http'

/**
 * A Server-Sent Event frame.
 *
 * The BFF's oRPC streams write `event: message`, `data: <json>` and, for the
 * release log, `id: <log line id>`. `close` ends the stream; `error` carries a
 * serialized error. Comments (`:` lines) are the keep-alive.
 */
export type SseEvent = {
    readonly event: string
    readonly data: string
    readonly id?: string
    readonly retry?: number
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null

type Line = { readonly line: string; readonly rest: string }

/**
 * Take one complete line. A trailing lone `\r` is held back because the next
 * chunk may begin with `\n`; splitting there would invent an empty line and
 * dispatch a partial event.
 */
function takeLine(buffer: string): Line | undefined {
    const match = /\r\n|\r|\n/u.exec(buffer)
    if (match === null) return undefined
    if (
        match[0] === '\r' &&
        match.index === buffer.length - 1 &&
        buffer.length > 0
    ) {
        return undefined
    }
    return {
        line: buffer.slice(0, match.index),
        rest: buffer.slice(match.index + match[0].length),
    }
}

type FrameState = {
    data: string[]
    event: string
    id: string | undefined
    retry: number | undefined
}

const emptyFrame = (): FrameState => ({
    data: [],
    event: '',
    id: undefined,
    retry: undefined,
})

function takeFrame(state: FrameState): SseEvent | undefined {
    const hasContent =
        state.data.length > 0 ||
        state.event !== '' ||
        state.id !== undefined ||
        state.retry !== undefined
    if (!hasContent) return undefined
    const event: SseEvent = {
        event: state.event === '' ? 'message' : state.event,
        data: state.data.join('\n'),
        ...(state.id === undefined ? {} : { id: state.id }),
        ...(state.retry === undefined ? {} : { retry: state.retry }),
    }
    state.data = []
    state.event = ''
    state.id = undefined
    state.retry = undefined
    return event
}

function applyLine(state: FrameState, line: string): void {
    if (line === '') return
    if (line.startsWith(':')) return

    const separator = line.indexOf(':')
    const field = separator === -1 ? line : line.slice(0, separator)
    let value = separator === -1 ? '' : line.slice(separator + 1)
    if (value.startsWith(' ')) value = value.slice(1)

    switch (field) {
        case 'data':
            state.data.push(value)
            return
        case 'event':
            state.event = value
            return
        case 'id':
            if (!value.includes('\u0000')) {
                state.id = value === '' ? undefined : value
            }
            return
        case 'retry': {
            const parsed = Number(value)
            if (Number.isInteger(parsed) && parsed >= 0) state.retry = parsed
            return
        }
        default:
            // An unknown field is ignored, as the SSE specification requires.
            return
    }
}

/**
 * Parse an SSE body into frames.
 *
 * This is a generator rather than a callback API so a consumer's `break`
 * cancels the reader and, through it, the HTTP request.
 */
export async function* parseSse(
    body: ReadableStream<Uint8Array>
): AsyncGenerator<SseEvent, void, undefined> {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    const state = emptyFrame()
    let buffer = ''

    try {
        for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })

            for (;;) {
                const next = takeLine(buffer)
                if (next === undefined) break
                buffer = next.rest
                if (next.line === '') {
                    const frame = takeFrame(state)
                    if (frame !== undefined) yield frame
                } else {
                    applyLine(state, next.line)
                }
            }
        }

        buffer += decoder.decode()
        if (buffer !== '') {
            for (const line of buffer.split(/\r\n|\r|\n/u)) {
                if (line === '') {
                    const frame = takeFrame(state)
                    if (frame !== undefined) yield frame
                } else {
                    applyLine(state, line)
                }
            }
        }
        // The spec does not dispatch an event without its terminating blank
        // line, but a server that closes cleanly after the final data line
        // still meant to send it. Dispatching here loses nothing and makes a
        // truncated-but-complete last frame readable.
        const last = takeFrame(state)
        if (last !== undefined) yield last
    } finally {
        try {
            await reader.cancel()
        } catch {
            // Cancelling a stream that already failed is not a second error.
        }
        reader.releaseLock()
    }
}

export type SseRequest = {
    readonly url: string
    readonly headers: Readonly<Record<string, string>>
    readonly signal?: AbortSignal | undefined
    readonly fetch: FetchLike
    readonly token?: string | undefined
    readonly procedure?: readonly string[] | undefined
}

/**
 * Open one SSE response and yield its frames.
 *
 * A non-2xx answer is decoded and thrown as the same `DeployerHttpError` a
 * unary call produces; a broken frame or an `error` event becomes a
 * `DeployerStreamError`/`DeployerInvalidResponseError`. Nothing polls.
 */
export async function* openSse(
    request: SseRequest
): AsyncGenerator<SseEvent, void, undefined> {
    let response: Response
    try {
        response = await request.fetch(request.url, {
            method: 'GET',
            headers: request.headers,
            signal: request.signal,
            redirect: 'error',
            cache: 'no-store',
        })
    } catch (error) {
        throw normalizeError(error, {
            token: request.token,
            callerSignal: request.signal,
            procedure: request.procedure,
        })
    }

    if (!response.ok) {
        const text = await response.text().catch(() => '')
        throw httpErrorFromResponse(response.status, parseErrorBody(text), {
            token: request.token,
            procedure: request.procedure,
        })
    }

    if (response.body === null) {
        throw new DeployerInvalidResponseError(
            'The Deployer API returned a stream response without a body.',
            { status: response.status }
        )
    }

    try {
        yield* parseSse(response.body)
    } catch (error) {
        if (error instanceof DeployerInvalidResponseError) throw error
        if (error instanceof DeployerStreamError) throw error
        throw normalizeError(error, {
            token: request.token,
            callerSignal: request.signal,
            procedure: request.procedure,
        })
    }
}

/**
 * Turn one SSE `error` frame into a typed exception. The BFF serializes the
 * oRPC error JSON (`{ code, message, data }`) in the frame's data.
 */
export function streamErrorFromFrame(
    frame: SseEvent,
    options: { readonly token?: string; readonly procedure?: readonly string[] }
): DeployerStreamError {
    const parsed = parseErrorBody(frame.data)
    const body = redactBody(parsed, options.token)
    const upstreamMessage =
        typeof parsed === 'string' && parsed.trim() !== ''
            ? parsed
            : isRecord(parsed) && typeof parsed.message === 'string'
              ? parsed.message
              : undefined
    const code =
        isRecord(parsed) && typeof parsed.code === 'string'
            ? parsed.code
            : undefined
    const label =
        options.procedure !== undefined && options.procedure.length > 0
            ? ` for ${options.procedure.join('.')}`
            : ''
    return new DeployerStreamError({
        message: redactSecret(
            upstreamMessage ??
                `The Deployer API ended the stream${label} with an error.`,
            options.token
        ),
        code,
        body,
    })
}
