import { describe, expect, it } from 'vitest'

import { detectLevel, parseLogText, splitHighlight, tail } from './log-model'

describe('parseLogText', () => {
    it('splits lines and drops one trailing newline', () => {
        expect(parseLogText('a\nb\n').map((l) => l.text)).toEqual(['a', 'b'])
    })
    it('keeps blank lines inside the text', () => {
        expect(parseLogText('a\n\nb').map((l) => l.text)).toEqual([
            'a',
            '',
            'b',
        ])
    })
    it('handles windows line endings and empty input', () => {
        expect(parseLogText('a\r\nb').map((l) => l.text)).toEqual(['a', 'b'])
        expect(parseLogText('')).toEqual([])
    })
    it('tags error and warn lines', () => {
        const lines = parseLogText('ok\nERROR boom\nwarning: slow')
        expect(lines.map((l) => l.level)).toEqual([undefined, 'error', 'warn'])
    })
})

describe('detectLevel', () => {
    it('does not match words that merely contain the level', () => {
        expect(detectLevel('terrorist')).toBeUndefined()
        expect(detectLevel('Unwarned')).toBeUndefined()
    })
})

describe('splitHighlight', () => {
    it('returns one plain segment without a query', () => {
        expect(splitHighlight('hello', '')).toEqual([
            { text: 'hello', match: false },
        ])
    })
    it('marks every case-insensitive match and keeps the original casing', () => {
        expect(splitHighlight('Error: error', 'ERR')).toEqual([
            { text: 'Err', match: true },
            { text: 'or: ', match: false },
            { text: 'err', match: true },
            { text: 'or', match: false },
        ])
    })
    it('treats the query literally, not as a regex', () => {
        expect(splitHighlight('a.b', '.')).toEqual([
            { text: 'a', match: false },
            { text: '.', match: true },
            { text: 'b', match: false },
        ])
    })
    it('returns the text when nothing matches', () => {
        expect(splitHighlight('abc', 'z')).toEqual([
            { text: 'abc', match: false },
        ])
    })
})

describe('tail', () => {
    it('keeps the last lines and counts what was cut', () => {
        expect(tail([1, 2, 3, 4], 2)).toEqual({ visible: [3, 4], cut: 2 })
        expect(tail([1, 2], 5)).toEqual({ visible: [1, 2], cut: 0 })
    })
})
