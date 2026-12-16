import { describe, expect, it } from 'vitest'

import {
    parseDomainSseStream,
    parseSseTextFrames,
    type DomainSseFrame,
} from './runtime-domain-sse'

async function collect(
    stream: AsyncIterable<DomainSseFrame>
): Promise<DomainSseFrame[]> {
    const frames: DomainSseFrame[] = []
    for await (const frame of stream) frames.push(frame)
    return frames
}

async function* bytesInChunks(
    wire: string,
    chunkSize: number
): AsyncGenerator<Uint8Array, void, undefined> {
    await Promise.resolve()
    const bytes = new TextEncoder().encode(wire)
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        yield bytes.slice(offset, offset + chunkSize)
    }
}

describe('parseSseTextFrames', () => {
    it('parses default and named events, ids, comments, unknown fields and multi-line data', () => {
        const frames = parseSseTextFrames(
            ': heartbeat\n' +
                'event: message\n' +
                'id: cursor_1\n' +
                'retry: 1500\n' +
                'unknown: ignored\n' +
                'data: line one\n' +
                'data: line two\n' +
                '\n' +
                'data: raw value\n' +
                '\n'
        )
        expect(frames).toEqual([
            {
                event: 'message',
                id: 'cursor_1',
                data: 'line one\nline two',
            },
            { event: 'message', id: null, data: 'raw value' },
        ])
    })

    it('handles LF, CRLF, CR, BOM, empty data, close frames and invalid ids', () => {
        const frames = parseSseTextFrames(
            '\ufeffevent: message\r\nid: crlf\r\ndata: a\r\n\r\n' +
                'event: message\rid: cr\rdata: b\r\r' +
                'event: close\r\n\r\n' +
                'data:\n\n' +
                'id: bad\u0000id\ndata: ok\n\n' +
                'event: message\nid: \ndata: empty-id\n\n'
        )
        expect(frames).toEqual([
            { event: 'message', id: 'crlf', data: 'a' },
            { event: 'message', id: 'cr', data: 'b' },
            { event: 'close', id: null, data: '' },
            { event: 'message', id: null, data: '' },
            { event: 'message', id: null, data: 'ok' },
            { event: 'message', id: '', data: 'empty-id' },
        ])
    })

    it('does not dispatch an unterminated frame at end of input', () => {
        expect(parseSseTextFrames('event: message\ndata: tail')).toEqual([])
        expect(parseSseTextFrames('data: tail\n')).toEqual([])
        expect(parseSseTextFrames('')).toEqual([])
    })
})

describe('parseDomainSseStream', () => {
    it('handles split chunks, split CRLF, multibyte UTF-8 and raw malformed data', async () => {
        const wire =
            ': comment\r\n\r\n' +
            'event: message\r\nid: cur_1\r\n' +
            'data: {"text":"héllo 😀"}\r\n' +
            'data: second\r\n\r\n' +
            'data: raw {not json}\r\n\r\n' +
            'event: close\r\n\r\n'
        const frames = await collect(
            parseDomainSseStream(bytesInChunks(wire, 1))
        )
        expect(frames).toEqual([
            {
                event: 'message',
                id: 'cur_1',
                data: '{"text":"héllo 😀"}\nsecond',
            },
            { event: 'message', id: null, data: 'raw {not json}' },
            { event: 'close', id: null, data: '' },
        ])
    })

    it('handles string chunks split between CR and LF and BOM chunks', async () => {
        async function* source(): AsyncGenerator<string, void, undefined> {
            await Promise.resolve()
            yield '\ufeffevent: message\r'
            yield '\nid: one\r\n'
            yield 'data: first\r'
            yield '\n\r'
            yield '\n'
            yield 'data: second\n\n'
        }
        const frames = await collect(parseDomainSseStream(source()))
        expect(frames).toEqual([
            { event: 'message', id: 'one', data: 'first' },
            { event: 'message', id: null, data: 'second' },
        ])
    })

    it('dispatches a blank-line event with no data and stops delivering after caller closes', async () => {
        async function* source(): AsyncGenerator<Uint8Array, void, undefined> {
            await Promise.resolve()
            yield new TextEncoder().encode('event: close\n\ndata: after\n\n')
        }
        const frames = await collect(parseDomainSseStream(source()))
        expect(frames).toEqual([
            { event: 'close', id: null, data: '' },
            { event: 'message', id: null, data: 'after' },
        ])

        async function* endless(): AsyncGenerator<string, void, undefined> {
            await Promise.resolve()
            yield 'data: one\n\n'
            yield 'data: two\n\n'
        }
        const iterator = parseDomainSseStream(endless())[Symbol.asyncIterator]()
        await expect(iterator.next()).resolves.toEqual({
            done: false,
            value: { event: 'message', id: null, data: 'one' },
        })
        await iterator.return(undefined)
    })

    it('honours an abort signal between chunks', async () => {
        const controller = new AbortController()
        async function* source(): AsyncGenerator<string, void, undefined> {
            await Promise.resolve()
            yield 'data: one\n\n'
            controller.abort(new Error('stop'))
            yield 'data: two\n\n'
        }
        const stream = parseDomainSseStream(source(), {
            signal: controller.signal,
        })
        const received: DomainSseFrame[] = []
        await expect(
            (async () => {
                for await (const frame of stream) received.push(frame)
            })()
        ).rejects.toThrow('stop')
        expect(received).toEqual([{ event: 'message', id: null, data: 'one' }])
    })
})
