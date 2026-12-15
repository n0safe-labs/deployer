/** Server-sent events parsing for protocol v1 and conformance vectors. */

export type SseFrame = {
    readonly event: string
    readonly id?: string
    readonly data?: unknown
    readonly rawData: string
}

export type SseParseResult = {
    readonly frames: readonly SseFrame[]
    readonly comments: number
    readonly retry?: number
    readonly lastEventId?: string
}

/**
 * Incremental SSE parser. Handles arbitrary chunk boundaries (including
 * multibyte UTF-8 and CRLF split across pushes), CR/LF/CRLF line endings,
 * comments, multi-line `data`, `retry`, `id` and `event` fields. Protocol
 * event data is JSON and is parsed into `data`; non-JSON data is kept as text.
 */
export class SseParser {
    private readonly decoder = new TextDecoder('utf-8')
    private buffer = ''
    private eventType: string | undefined
    private eventId: string | undefined
    private dataLines: string[] = []
    private lastId: string | undefined
    private frameList: SseFrame[] = []
    comments = 0
    retry: number | undefined

    push(chunk: string | Uint8Array): void {
        this.buffer +=
            typeof chunk === 'string'
                ? chunk
                : this.decoder.decode(chunk, { stream: true })
        this.drain(false)
    }

    end(): SseParseResult {
        this.buffer += this.decoder.decode()
        this.drain(true)
        return {
            frames: this.frameList,
            comments: this.comments,
            ...(this.retry === undefined ? {} : { retry: this.retry }),
            ...(this.lastId === undefined ? {} : { lastEventId: this.lastId }),
        }
    }

    private drain(final: boolean): void {
        let lineStart = 0
        let index = 0
        while (index < this.buffer.length) {
            const char = this.buffer[index]
            if (char === '\n') {
                this.processLine(this.buffer.slice(lineStart, index))
                index += 1
                lineStart = index
                continue
            }
            if (char === '\r') {
                if (index === this.buffer.length - 1 && !final) break
                this.processLine(this.buffer.slice(lineStart, index))
                if (this.buffer[index + 1] === '\n') index += 2
                else index += 1
                lineStart = index
                continue
            }
            index += 1
        }
        this.buffer = this.buffer.slice(lineStart)
        if (final && this.buffer.length > 0) {
            this.processLine(this.buffer)
            this.buffer = ''
        }
    }

    private processLine(line: string): void {
        if (line === '') {
            this.dispatch()
            return
        }
        if (line.startsWith(':')) {
            this.comments += 1
            return
        }
        const colon = line.indexOf(':')
        const field = colon === -1 ? line : line.slice(0, colon)
        let value = colon === -1 ? '' : line.slice(colon + 1)
        if (value.startsWith(' ')) value = value.slice(1)

        switch (field) {
            case 'event':
                this.eventType = value === '' ? undefined : value
                break
            case 'data':
                this.dataLines.push(value)
                break
            case 'id':
                if (!value.includes('\0')) {
                    this.eventId = value
                    this.lastId = value
                }
                break
            case 'retry':
                if (/^\d+$/.test(value)) this.retry = Number.parseInt(value, 10)
                break
            default:
                break
        }
    }

    private dispatch(): void {
        if (this.dataLines.length === 0 && this.eventType === undefined) {
            this.eventId = undefined
            return
        }
        const rawData = this.dataLines.join('\n')
        let data: unknown
        if (this.dataLines.length > 0) {
            data = rawData
            try {
                data = JSON.parse(rawData) as unknown
            } catch {
                // Non-JSON data remains the raw text; protocol events are JSON.
            }
        }
        const frame: SseFrame = {
            event: this.eventType ?? 'message',
            ...(this.eventId === undefined ? {} : { id: this.eventId }),
            ...(data === undefined ? {} : { data }),
            rawData,
        }
        this.frameList.push(frame)
        this.eventType = undefined
        this.eventId = undefined
        this.dataLines = []
    }
}

/** Parse one complete SSE byte/text stream. */
export function parseSse(input: string | Uint8Array): SseParseResult {
    const parser = new SseParser()
    parser.push(input)
    return parser.end()
}

/** Parse a stream split into chunks (used by split-chunk vectors/tests). */
export function parseSseChunks(
    chunks: readonly (string | Uint8Array)[]
): SseParseResult {
    const parser = new SseParser()
    for (const chunk of chunks) parser.push(chunk)
    return parser.end()
}
