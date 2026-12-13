/**
 * Docker's log framing, decoded into lines a caller can tag.
 *
 * A non-TTY container's stream is multiplexed: an 8-byte frame header (stream type, then payload length, big-endian),
 * then the payload. A TTY container's is plain text. Both arrive on the same API, so the decoder recognises the framing
 * and falls back to text when the bytes are not frames — guessing wrongly would either lose lines or print headers.
 */

export type LogFrame = {
    readonly stream: 'stdout' | 'stderr'
    readonly line: string
}

const toBuffer = (chunk: unknown): Buffer | null =>
    typeof chunk === 'string'
        ? Buffer.from(chunk, 'utf8')
        : Buffer.isBuffer(chunk) || chunk instanceof Uint8Array
          ? Buffer.from(chunk)
          : null

/** The stream a Docker frame type names: 0 stdin, 1 stdout, 2 stderr. */
const streamOf = (type: number): 'stdout' | 'stderr' =>
    type === 2 ? 'stderr' : 'stdout'

/**
 * The lines in one complete chunk. `pending` is carried between chunks because a frame (and a line) can be split at
 * any byte.
 */
export function framesOf(
    chunk: Buffer,
    pending: Buffer
): { frames: LogFrame[]; pending: Buffer } {
    const frames: LogFrame[] = []
    let buffer: Buffer = Buffer.concat([pending, chunk])
    for (;;) {
        if (buffer.length < 8) break
        const type = buffer[0] ?? 0
        if (type !== 0 && type !== 1 && type !== 2) {
            // Not multiplexed: the whole buffer is text. Emit it as stdout and wait for the next chunk.
            for (const line of buffer.toString('utf8').split('\n')) {
                if (line.length > 0) {
                    frames.push({ stream: 'stdout', line })
                }
            }
            buffer = Buffer.alloc(0)
            break
        }
        const length = buffer.readUInt32BE(4)
        const end = 8 + length
        if (buffer.length < end) break
        const payload = buffer.subarray(8, end)
        const stream = streamOf(type)
        for (const line of payload.toString('utf8').split('\n')) {
            if (line.length > 0) frames.push({ stream, line })
        }
        buffer = buffer.subarray(end)
    }
    return { frames, pending: buffer }
}

/** A complete payload (the non-follow API answers a Buffer) as frames. */
export function framesOfPayload(payload: Buffer): LogFrame[] {
    const { frames, pending } = framesOf(payload, Buffer.alloc(0))
    const rest = pending.toString('utf8')
    return rest.length > 0
        ? [...frames, { stream: 'stdout', line: rest }]
        : frames
}

/**
 * A followed engine stream as lines. Stops as soon as the consumer stops, which destroys the engine stream through
 * `for await`'s own `return`.
 */
export async function* logFrames(
    stream: AsyncIterable<unknown>
): AsyncGenerator<LogFrame> {
    let pending: Buffer = Buffer.alloc(0)
    for await (const chunk of stream) {
        const buffer = toBuffer(chunk)
        if (buffer === null) continue
        const decoded = framesOf(buffer, pending)
        pending = decoded.pending
        yield* decoded.frames
    }
    const rest = pending.toString('utf8').trim()
    if (rest.length > 0) yield { stream: 'stdout', line: rest }
}
