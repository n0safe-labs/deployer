import { describe, expect, it } from 'vitest'

import { createSseParser, eventKey, interpretFrame } from './sse'

describe('createSseParser', () => {
    it('parses a frame', () => {
        const parser = createSseParser()
        expect(parser.push('event: message\ndata: {"a":1}\n\n')).toEqual([
            { event: 'message', data: '{"a":1}' },
        ])
    })

    it('defaults the event name to message and joins multi-line data', () => {
        const parser = createSseParser()
        expect(parser.push('data: one\ndata: two\n\n')).toEqual([
            { event: 'message', data: 'one\ntwo' },
        ])
    })

    it('survives a frame split across chunks, mid-line and mid-CRLF', () => {
        const parser = createSseParser()
        expect(parser.push('event: mess')).toEqual([])
        expect(parser.push('age\r\ndata: {"x"')).toEqual([])
        expect(parser.push(':1}\r')).toEqual([])
        expect(parser.push('\n\r\n')).toEqual([
            { event: 'message', data: '{"x":1}' },
        ])
    })

    it('returns several frames from one chunk and ignores comments', () => {
        const parser = createSseParser()
        expect(parser.push(': keep-alive\n\ndata: a\n\ndata: b\n\n')).toEqual([
            { event: 'message', data: 'a' },
            { event: 'message', data: 'b' },
        ])
    })

    it('carries the id and drops a leading byte-order mark', () => {
        const parser = createSseParser()
        expect(parser.push('﻿id: 7\ndata: a\n\n')).toEqual([
            { event: 'message', data: 'a', id: '7' },
        ])
    })

    it('emits nothing for a frame that has not ended', () => {
        expect(createSseParser().push('data: partial\n')).toEqual([])
    })
})

describe('interpretFrame', () => {
    const frame = (event: string, data: string) => ({ event, data })

    it('reads a setup event', () => {
        expect(
            interpretFrame(
                frame('message', '{"type":"heartbeat","seq":1,"ts":"x"}')
            )
        ).toEqual({
            kind: 'event',
            event: { type: 'heartbeat', seq: 1, ts: 'x' },
        })
    })

    it('ignores what it does not know', () => {
        expect(
            interpretFrame(frame('message', '{"type":"mystery"}')).kind
        ).toBe('ignored')
        expect(interpretFrame(frame('message', 'not json')).kind).toBe(
            'ignored'
        )
        expect(interpretFrame(frame('message', '')).kind).toBe('ignored')
        expect(interpretFrame(frame('retry-later', '{}')).kind).toBe('ignored')
    })

    it('treats `done` as the normal end and `error` as a transport failure', () => {
        expect(interpretFrame(frame('done', '')).kind).toBe('done')
        expect(
            interpretFrame(frame('error', '{"message":"upstream gone"}'))
        ).toEqual({
            kind: 'stream-error',
            message: 'upstream gone',
        })
        expect(interpretFrame(frame('error', '')).kind).toBe('stream-error')
    })
})

describe('eventKey', () => {
    it('is equal for a replay and different for a different payload', () => {
        expect(eventKey({ event: 'message', data: 'a' })).toBe(
            eventKey({ event: 'message', data: 'a' })
        )
        expect(eventKey({ event: 'message', data: 'a' })).not.toBe(
            eventKey({ event: 'message', data: 'b' })
        )
    })
})
