/**
 * A small, spec-following Server-Sent Events parser.
 *
 * It is deliberately independent of the transport and of oRPC: the SDK's
 * `logs.stream` consumes the same frames over a Unix socket, and tests can
 * feed bytes split at arbitrary boundaries to prove CRLF, multi-line `data`
 * and comment heartbeats are handled without guessing.
 */
export type SseMessage = {
    /** SSE event name; defaults to `message` when `event:` is omitted. */
    readonly event: string
    /** Joined `data:` lines (`\n` between lines). */
    readonly data: string
    /** Frame id, when the frame carried one. */
    readonly id?: string | undefined
    /** Server reconnect hint in milliseconds, when present. */
    readonly retry?: number | undefined
}

export type SseParserOptions = {
    readonly onMessage?: ((message: SseMessage) => void) | undefined
    readonly onComment?: ((comment: string) => void) | undefined
}

const INVALID_ID_CHARS = /[\r\n\0]/u

export class SseParser {
    private readonly decoder = new TextDecoder()
    private readonly onMessage: ((message: SseMessage) => void) | undefined
    private readonly onComment: ((comment: string) => void) | undefined
    private buffer = ''
    private eventName: string | undefined
    private hasEventField = false
    private dataLines: string[] = []
    private hasData = false
    private eventId: string | undefined
    private retry: number | undefined
    private started = false
    /** All comments observed so far (heartbeats). */
    readonly comments: string[] = []
    /** The last id seen, persisted across frames per the SSE spec. */
    lastEventId: string | undefined

    constructor(options: SseParserOptions = {}) {
        this.onMessage = options.onMessage
        this.onComment = options.onComment
    }

    /** Feed one text or byte chunk; returns every complete event it produced. */
    feed(chunk: string | Uint8Array): SseMessage[] {
        const text =
            typeof chunk === 'string'
                ? chunk
                : this.decoder.decode(chunk, { stream: true })
        return this.consume(text)
    }

    /** Flush the decoder and a trailing unterminated line/frame. */
    end(): SseMessage[] {
        const tail = this.decoder.decode()
        const messages = tail === '' ? [] : this.consume(tail)
        if (this.buffer !== '') {
            const line = this.buffer
            this.buffer = ''
            this.processLine(line, messages)
        }
        this.dispatch(messages)
        return messages
    }

    reset(): void {
        this.buffer = ''
        this.eventName = undefined
        this.hasEventField = false
        this.dataLines = []
        this.hasData = false
        this.eventId = undefined
        this.retry = undefined
        this.comments.length = 0
        this.lastEventId = undefined
        this.started = false
        this.decoder.decode()
    }

    private consume(text: string): SseMessage[] {
        if (text === '') return []
        if (!this.started) {
            this.started = true
            if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
        }
        const messages: SseMessage[] = []
        this.buffer += text

        for (;;) {
            let index = -1
            let ending: '\r\n' | '\r' | '\n' | undefined
            for (let i = 0; i < this.buffer.length; i++) {
                const code = this.buffer.charCodeAt(i)
                if (code === 0x0a) {
                    index = i
                    ending = '\n'
                    break
                }
                if (code === 0x0d) {
                    if (i === this.buffer.length - 1) {
                        // A trailing CR may be the first half of CRLF; wait for
                        // the next chunk instead of dispatching early.
                        return messages
                    }
                    index = i
                    ending =
                        this.buffer.charCodeAt(i + 1) === 0x0a ? '\r\n' : '\r'
                    break
                }
            }
            if (index === -1 || ending === undefined) break
            const line = this.buffer.slice(0, index)
            this.buffer = this.buffer.slice(index + ending.length)
            this.processLine(line, messages)
        }
        return messages
    }

    private processLine(line: string, out: SseMessage[]): void {
        if (line === '') {
            this.dispatch(out)
            return
        }
        if (line.startsWith(':')) {
            const comment = line.slice(1).trimStart()
            this.comments.push(comment)
            this.onComment?.(comment)
            return
        }
        const colon = line.indexOf(':')
        const field = colon === -1 ? line : line.slice(0, colon)
        let value = colon === -1 ? '' : line.slice(colon + 1)
        if (value.startsWith(' ')) value = value.slice(1)

        switch (field) {
            case 'event':
                this.eventName = value
                this.hasEventField = true
                break
            case 'data':
                this.dataLines.push(value)
                this.hasData = true
                break
            case 'id':
                if (!INVALID_ID_CHARS.test(value)) {
                    this.eventId = value
                    this.lastEventId = value
                }
                break
            case 'retry': {
                if (/^\d+$/u.test(value)) {
                    const parsed = Number.parseInt(value, 10)
                    if (Number.isSafeInteger(parsed) && parsed >= 0) {
                        this.retry = parsed
                    }
                }
                break
            }
            default:
                // Unknown fields are ignored by the SSE specification.
                break
        }
    }

    private dispatch(out: SseMessage[]): void {
        const hasSomething = this.hasData || this.hasEventField
        if (hasSomething) {
            const message: SseMessage = {
                event: this.eventName ?? 'message',
                data: this.dataLines.join('\n'),
                ...(this.eventId === undefined ? {} : { id: this.eventId }),
                ...(this.retry === undefined ? {} : { retry: this.retry }),
            }
            out.push(message)
            this.onMessage?.(message)
        }
        this.eventName = undefined
        this.hasEventField = false
        this.dataLines = []
        this.hasData = false
        this.eventId = undefined
        this.retry = undefined
    }
}

/** Parse a complete SSE document in one call (useful for vectors/tests). */
export function parseSse(input: string | Uint8Array): SseMessage[] {
    const parser = new SseParser()
    const messages = parser.feed(input)
    messages.push(...parser.end())
    return messages
}
