import { describe, expect, it } from 'vitest'

import { parseSse, parseSseChunks, SseParser } from './sse'

describe('SseParser', () => {
    it('handles byte-split chunks, CRLF, comments, retry, multiline data and close', () => {
        const wire =
            ': heartbeat\r\n\r\n' +
            'event: message\r\nid: cur_1\r\ndata: {"id":"cur_1",\r\ndata: "text":"héllo 😀"}\r\n\r\n' +
            'retry: 1500\n: another comment\n\n' +
            'event: close\r\n\r\n'
        const bytes = new TextEncoder().encode(wire)
        const parsed = parseSseChunks(
            [...bytes].map((byte) => new Uint8Array([byte]))
        )
        expect(parsed.frames).toEqual([
            {
                event: 'message',
                id: 'cur_1',
                data: { id: 'cur_1', text: 'héllo 😀' },
                rawData: '{"id":"cur_1",\n"text":"héllo 😀"}',
            },
            {
                event: 'close',
                rawData: '',
            },
        ])
        expect(parsed.comments).toBe(2)
        expect(parsed.retry).toBe(1500)
        expect(parsed.lastEventId).toBe('cur_1')
    })

    it('waits on a trailing CR split across chunks and handles CR-only endings', () => {
        const parser = new SseParser()
        parser.push('id: 1\r')
        expect(parser.end().frames).toEqual([])
        const crlf = new SseParser()
        crlf.push('id: 1\r')
        crlf.push('\ndata: {"ok":true}\r')
        crlf.push('\n\r')
        crlf.push('\n')
        const result = crlf.end()
        expect(result.frames).toEqual([
            {
                event: 'message',
                id: '1',
                data: { ok: true },
                rawData: '{"ok":true}',
            },
        ])
        const crOnly = parseSse('event: message\rid: 2\rdata: {"x":1}\r\r')
        expect(crOnly.frames).toEqual([
            {
                event: 'message',
                id: '2',
                data: { x: 1 },
                rawData: '{"x":1}',
            },
        ])
    })

    it('ignores empty blocks, bad retry/id values and keeps non-JSON data as text', () => {
        const parsed = parseSse(
            '\n\n: comment only\n\nretry: nope\nid: bad\u0000id\ndata: raw text\n\n'
        )
        expect(parsed.frames).toEqual([
            {
                event: 'message',
                data: 'raw text',
                rawData: 'raw text',
            },
        ])
        expect(parsed.retry).toBeUndefined()
        expect(parsed.lastEventId).toBeUndefined()
        expect(parsed.comments).toBe(1)
    })

    it('parses escaped NUL strings into a single U+0000 code point', () => {
        const parsed = parseSse(
            'event: message\nid: u1\ndata: {"text":"a\\u0000b"}\n\n'
        )
        expect(parsed.frames[0]?.data).toEqual({ text: 'a\u0000b' })
    })
})
