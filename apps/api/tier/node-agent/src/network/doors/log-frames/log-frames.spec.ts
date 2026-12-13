import { describe, expect, it } from 'vitest'

import { framesOf, framesOfPayload, logFrames } from './log-frames'

/** One Docker multiplexed frame: 8-byte header, then the payload. */
function frame(stream: 1 | 2, text: string): Buffer {
    const payload = Buffer.from(text, 'utf8')
    const header = Buffer.alloc(8)
    header[0] = stream
    header.writeUInt32BE(payload.length, 4)
    return Buffer.concat([header, payload])
}

async function* chunks(...values: readonly Buffer[]): AsyncGenerator<Buffer> {
    // An async iterator matches what dockerode hands back for a followed stream.
    await Promise.resolve()
    for (const value of values) yield value
}

const collect = async (iterable: AsyncIterable<unknown>) => {
    const frames: unknown[] = []
    for await (const value of iterable) frames.push(value)
    return frames
}

describe('framesOf', () => {
    it('decodes stdout and stderr frames', () => {
        const { frames, pending } = framesOf(
            Buffer.concat([frame(1, 'hello\n'), frame(2, 'oops\n')]),
            Buffer.alloc(0)
        )

        expect(frames).toEqual([
            { stream: 'stdout', line: 'hello' },
            { stream: 'stderr', line: 'oops' },
        ])
        expect(pending.length).toBe(0)
    })

    it('carries a frame split across chunks until it is complete', () => {
        const one = frame(1, 'split line\n')
        const first = framesOf(one.subarray(0, 5), Buffer.alloc(0))
        expect(first.frames).toEqual([])
        expect(first.pending.length).toBe(5)

        const second = framesOf(one.subarray(5), first.pending)
        expect(second.frames).toEqual([
            { stream: 'stdout', line: 'split line' },
        ])
        expect(second.pending.length).toBe(0)
    })

    it('reads a TTY payload as plain stdout text', () => {
        const { frames } = framesOf(
            Buffer.from('plain\ntext\n'),
            Buffer.alloc(0)
        )

        expect(frames).toEqual([
            { stream: 'stdout', line: 'plain' },
            { stream: 'stdout', line: 'text' },
        ])
    })
})

describe('framesOfPayload', () => {
    it('decodes a complete multiplexed buffer', () => {
        expect(
            framesOfPayload(Buffer.concat([frame(1, 'a\n'), frame(2, 'b\n')]))
        ).toEqual([
            { stream: 'stdout', line: 'a' },
            { stream: 'stderr', line: 'b' },
        ])
    })

    it('keeps a final line without a trailing newline', () => {
        expect(framesOfPayload(Buffer.from('tail without newline'))).toEqual([
            { stream: 'stdout', line: 'tail without newline' },
        ])
    })
})

describe('logFrames', () => {
    it('streams frames as the chunks arrive', async () => {
        await expect(
            collect(logFrames(chunks(frame(1, 'one\n'), frame(2, 'two\n'))))
        ).resolves.toEqual([
            { stream: 'stdout', line: 'one' },
            { stream: 'stderr', line: 'two' },
        ])
    })
})
