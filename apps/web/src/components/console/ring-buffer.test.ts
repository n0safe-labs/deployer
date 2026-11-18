import { describe, expect, it } from 'vitest'

import { LogRingBuffer, DEFAULT_CONSOLE_CAP } from './ring-buffer'

interface Row {
    id: string
    text: string
}

const row = (id: string, text = 'x'): Row => ({ id, text })
const measure = (value: Row) => value.text.length
const buffer = (maxLines: number, maxBytes = 10_000) =>
    new LogRingBuffer<Row>({ maxLines, maxBytes }, measure, (value) => value.id)

describe('LogRingBuffer', () => {
    it('keeps the newest lines when the line cap is reached', () => {
        const log = buffer(3)
        log.push([row('1'), row('2'), row('3')])
        log.push([row('4'), row('5')])

        expect(log.snapshot().map((value) => value.id)).toEqual(['3', '4', '5'])
        expect(log.lineCount).toBe(3)
        expect(log.dropped).toBe(2)
    })

    it('drops the oldest lines when the byte cap is reached', () => {
        const log = buffer(1_000, 12)
        log.push([row('a', 'aaaa'), row('b', 'bbbb'), row('c', 'cccc')])

        expect(log.bytes).toBe(12)
        expect(log.snapshot().map((value) => value.id)).toEqual(['a', 'b', 'c'])

        log.push([row('d', 'dddd')])
        expect(log.bytes).toBeLessThanOrEqual(12)
        expect(log.snapshot().map((value) => value.id)).toEqual(['b', 'c', 'd'])
        expect(log.dropped).toBe(1)
    })

    it('dedupes replayed ids and reports no change', () => {
        const log = buffer(10)
        expect(log.push([row('a'), row('b')])).toBe(true)
        expect(log.push([row('b'), row('a')])).toBe(false)
        expect(log.snapshot()).toHaveLength(2)
        expect(log.bytes).toBe(2)
    })

    it('keeps the newest line even when it alone exceeds the byte cap', () => {
        const log = buffer(10, 4)
        log.push([row('huge', 'xxxxxxxxxx')])

        expect(log.snapshot().map((value) => value.id)).toEqual(['huge'])
        expect(log.dropped).toBe(0)
    })

    it('clear resets lines, bytes and the dropped counter', () => {
        const log = buffer(2)
        log.push([row('a'), row('b'), row('c')])
        log.clear()

        expect(log.snapshot()).toEqual([])
        expect(log.bytes).toBe(0)
        expect(log.dropped).toBe(0)
        expect(log.has('c')).toBe(false)
    })

    it('exposes a disclosed default cap', () => {
        expect(DEFAULT_CONSOLE_CAP.maxLines).toBeGreaterThan(0)
        expect(DEFAULT_CONSOLE_CAP.maxBytes).toBeGreaterThan(0)
    })
})
