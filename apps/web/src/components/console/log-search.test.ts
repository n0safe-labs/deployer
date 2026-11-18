import { describe, expect, it } from 'vitest'

import {
    DEFAULT_LOG_SEARCH_STATE,
    countLinesAfter,
    countLogLevels,
    filterLogLines,
    matchLogLines,
    parseLogSearchState,
    serialiseLogSearchState,
} from './log-search'
import { parseLogLine } from './parse'

import type { LogLevel, LogLine } from './log-line'

const at = '2026-10-09T12:34:56.789Z'

const line = (id: string, level: LogLevel, message: string): LogLine => ({
    id,
    at,
    level,
    message,
})

const prepared = (id: string, level: LogLevel, message: string) =>
    parseLogLine(line(id, level, message))

describe('matchLogLines', () => {
    const lines = [
        prepared('a', 'info', 'alpha BETA beta'),
        prepared('b', 'warn', 'nothing here'),
        prepared('c', 'error', 'beta gamma'),
    ]

    it('indexes every occurrence per line and across lines', () => {
        const matches = matchLogLines(lines, 'beta')

        expect(matches.total).toBe(3)
        expect(matches.perLine.get('a')).toEqual([
            { start: 6, end: 10 },
            { start: 11, end: 15 },
        ])
        expect(matches.perLine.has('b')).toBe(false)
        expect(matches.perLine.get('c')).toEqual([{ start: 0, end: 4 }])
        expect(matches.flat.map((match) => [match.lineId, match.index])).toEqual(
            [
                ['a', 0],
                ['a', 1],
                ['c', 2],
            ]
        )
    })

    it('returns an empty index for a blank query', () => {
        expect(matchLogLines(lines, '   ').total).toBe(0)
    })

    it('searches ANSI-stripped text, so escape codes do not split a match', () => {
        const coloured = [
            parseLogLine(
                line('z', 'info', 'pre \u001b[31merror\u001b[0m post')
            ),
        ]
        const matches = matchLogLines(coloured, 'error')
        expect(matches.total).toBe(1)
    })
})

describe('filterLogLines / countLogLevels', () => {
    const lines = [
        prepared('e', 'error', 'boom'),
        prepared('w', 'warn', 'careful'),
        prepared('i', 'info', 'hello'),
        prepared('d', 'debug', 'detail'),
        prepared('i2', 'info', 'again'),
    ]

    it('keeps only enabled levels', () => {
        expect(
            filterLogLines(lines, ['error']).map((value) => value.line.id)
        ).toEqual(['e'])
        expect(
            filterLogLines(lines, ['error', 'info']).map(
                (value) => value.line.id
            )
        ).toEqual(['e', 'i', 'i2'])
    })

    it('keeps everything when all four levels are enabled', () => {
        expect(filterLogLines(lines, ['error', 'warn', 'info', 'debug'])).toBe(
            lines
        )
    })

    it('shows nothing when no level is enabled', () => {
        expect(filterLogLines(lines, [])).toEqual([])
    })

    it('counts the buffered window by level', () => {
        expect(countLogLevels(lines)).toEqual({
            error: 1,
            warn: 1,
            info: 2,
            debug: 1,
        })
    })
})

describe('logSearchState URL helpers', () => {
    it('parses defaults from an empty string', () => {
        expect(parseLogSearchState('')).toEqual(DEFAULT_LOG_SEARCH_STATE)
        expect(parseLogSearchState('?container=abc')).toEqual(
            DEFAULT_LOG_SEARCH_STATE
        )
    })

    it('round-trips a non-default view and keeps mount-owned params', () => {
        const state = {
            q: 'oom',
            levels: ['error', 'warn'] as const,
            onlyMatches: true,
            follow: false,
            wrap: false,
            timestamps: false,
        }

        const query = serialiseLogSearchState(
            state,
            'container=abc&since=2026-10-01'
        )
        const params = new URLSearchParams(query)

        expect(params.get('container')).toBe('abc')
        expect(params.get('since')).toBe('2026-10-01')
        expect(params.get('q')).toBe('oom')
        expect(params.get('levels')).toBe('error,warn')
        expect(params.get('only')).toBe('1')
        expect(params.get('follow')).toBe('0')
        expect(params.get('wrap')).toBe('0')
        expect(params.get('time')).toBe('0')
        expect(parseLogSearchState(query)).toEqual(state)
    })

    it('serialises the defaults away', () => {
        expect(serialiseLogSearchState(DEFAULT_LOG_SEARCH_STATE)).toBe('')
    })

    it('round-trips the "no levels" state explicitly', () => {
        const state = { ...DEFAULT_LOG_SEARCH_STATE, levels: [] }
        const query = serialiseLogSearchState(state)

        expect(new URLSearchParams(query).get('levels')).toBe('none')
        expect(parseLogSearchState(query).levels).toEqual([])
    })

    it('ignores unknown level tokens', () => {
        expect(parseLogSearchState('levels=error,bogus').levels).toEqual([
            'error',
        ])
    })
})

describe('countLinesAfter', () => {
    const lines = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

    it('counts newer lines, and everything when the anchor is gone', () => {
        expect(countLinesAfter(lines, 'a')).toBe(2)
        expect(countLinesAfter(lines, 'c')).toBe(0)
        expect(countLinesAfter(lines, 'evicted')).toBe(3)
        expect(countLinesAfter(lines, null)).toBe(0)
    })
})
