export type DomainSseFrame = {
    readonly event: string
    readonly id: string | null
    readonly data: string
}

export type DomainSseParseOptions = {
    readonly signal?: AbortSignal
}

type ParserState = {
    started: boolean
    buffer: string
    eventName: string
    hasEventField: boolean
    eventId: string | null
    dataLines: string[]
    hasData: boolean
}

function initialState(): ParserState {
    return {
        started: false,
        buffer: '',
        eventName: '',
        hasEventField: false,
        eventId: null,
        dataLines: [],
        hasData: false,
    }
}

function resetFrame(state: ParserState): void {
    state.eventName = ''
    state.hasEventField = false
    state.eventId = null
    state.dataLines = []
    state.hasData = false
}

function dispatch(state: ParserState): DomainSseFrame | null {
    if (!state.hasData && !state.hasEventField) {
        resetFrame(state)
        return null
    }
    const frame: DomainSseFrame = {
        event: state.eventName === '' ? 'message' : state.eventName,
        id: state.eventId,
        data: state.dataLines.join('\n'),
    }
    resetFrame(state)
    return frame
}

function applyLine(state: ParserState, line: string): DomainSseFrame | null {
    if (line === '') return dispatch(state)
    if (line.startsWith(':')) return null

    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)

    switch (field) {
        case 'event':
            state.eventName = value
            state.hasEventField = true
            return null
        case 'data':
            state.dataLines.push(value)
            state.hasData = true
            return null
        case 'id':
            if (!value.includes('\u0000')) state.eventId = value
            return null
        default:
            return null
    }
}

function consume(
    state: ParserState,
    chunk: string | Uint8Array,
    decoder: TextDecoder,
    final: boolean
): DomainSseFrame[] {
    let text =
        typeof chunk === 'string'
            ? chunk
            : decoder.decode(chunk, { stream: !final })
    if (text === '') return []

    if (!state.started) {
        state.started = true
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
        if (text === '') return []
    }

    state.buffer += text
    const frames: DomainSseFrame[] = []
    let lineStart = 0
    let index = 0
    while (index < state.buffer.length) {
        const char = state.buffer[index]
        if (char === '\n') {
            const frame = applyLine(state, state.buffer.slice(lineStart, index))
            if (frame !== null) frames.push(frame)
            index += 1
            lineStart = index
            continue
        }
        if (char === '\r') {
            if (index === state.buffer.length - 1 && !final) break
            const frame = applyLine(state, state.buffer.slice(lineStart, index))
            if (frame !== null) frames.push(frame)
            if (state.buffer[index + 1] === '\n') index += 2
            else index += 1
            lineStart = index
            continue
        }
        index += 1
    }
    state.buffer = state.buffer.slice(lineStart)
    if (final && state.buffer !== '') {
        const frame = applyLine(state, state.buffer)
        if (frame !== null) frames.push(frame)
        state.buffer = ''
    }
    return frames
}

/** Parse a complete SSE text/byte document into frames. */
export function parseSseTextFrames(
    input: string | Uint8Array,
    _options: DomainSseParseOptions = {}
): DomainSseFrame[] {
    const state = initialState()
    const decoder = new TextDecoder()
    const frames = consume(state, input, decoder, true)
    frames.push(...consume(state, decoder.decode(), decoder, true))
    return frames
}

/**
 * Parse a domain HTTP response body as SSE frames.
 *
 * No timers or polling: the body drives the iterator and the caller owns
 * closing the connection. Comments, unknown fields, CR/LF/CRLF line endings,
 * split UTF-8 chunks, BOMs and multi-line data are handled here; frame data is
 * delivered as raw text for the caller to validate.
 */
export async function* parseDomainSseStream(
    body: AsyncIterable<Uint8Array | string>,
    options: DomainSseParseOptions = {}
): AsyncGenerator<DomainSseFrame, void, undefined> {
    const state = initialState()
    const decoder = new TextDecoder()
    const throwIfAborted = () => {
        const signal = options.signal
        if (signal?.aborted !== true) return
        throw signal.reason instanceof Error
            ? signal.reason
            : new DOMException('Aborted', 'AbortError')
    }

    throwIfAborted()
    for await (const chunk of body) {
        throwIfAborted()
        for (const frame of consume(state, chunk, decoder, false)) yield frame
    }
    for (const frame of consume(state, decoder.decode(), decoder, true)) {
        yield frame
    }
}
