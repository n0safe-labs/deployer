import { describe, expect, it } from 'vitest'

import { SseParser, parseSse } from './sse'

describe('SseParser', () => {
    it('parses message, id, event, retry and comments across chunks', () => {
        const parser = new SseParser()
        const stream = [
            ': heartbeat\n\n',
            'event: message\nid: c1\nretry: 250\ndata: {"id":"c1"}\n\n',
            ': another\n',
            'event: close\ndata: {}\n\n',
        ]
        const messages = []
        for (const part of stream) {
            messages.push(...parser.feed(part))
        }
        messages.push(...parser.end())

        expect(messages).toEqual([
            {
                event: 'message',
                id: 'c1',
                retry: 250,
                data: '{"id":"c1"}',
            },
            { event: 'close', data: '{}' },
        ])
        expect(parser.comments).toEqual(['heartbeat', 'another'])
        expect(parser.lastEventId).toBe('c1')
    })

    it('handles CRLF split across chunks, multi-line data and arbitrary byte splits', () => {
        const wire =
            'id: 1\r\ndata: line one\r\ndata: line two\r\n\r\n' +
            'id: 2\r\ndata: {"ok":true}\r\n\r\n'
        const bytes = new TextEncoder().encode(wire)
        const parser = new SseParser()
        const messages = []
        for (const byte of bytes) {
            messages.push(...parser.feed(new Uint8Array([byte])))
        }
        messages.push(...parser.end())

        expect(messages).toEqual([
            { event: 'message', id: '1', data: 'line one\nline two' },
            { event: 'message', id: '2', data: '{"ok":true}' },
        ])
    })

    it('defaults event to message and ignores malformed retry/id fields', () => {
        expect(
            parseSse('data: value\nid: bad\u0000ignored\nretry: nope\n\n')
        ).toEqual([{ event: 'message', data: 'value' }])
    })

    it('flushes a final event without trailing blank line on end', () => {
        const parser = new SseParser()
        expect(parser.feed('id: last\ndata: tail')).toEqual([])
        expect(parser.end()).toEqual([
            { event: 'message', id: 'last', data: 'tail' },
        ])
    })

    it('reports comments via callback and keeps data lines intact', () => {
        const comments: string[] = []
        const parser = new SseParser({
            onComment: (comment) => comments.push(comment),
        })
        parser.feed(':hb 1\n: hb 2\ndata:  spaced\n\n')
        parser.end()
        expect(comments).toEqual(['hb 1', 'hb 2'])
    })

    it('ignores empty blocks and supports unknown fields', () => {
        expect(
            parseSse('\n\n: only a comment\n\nfoo: bar\ndata: x\n\n')
        ).toEqual([{ event: 'message', data: 'x' }])
    })
})
