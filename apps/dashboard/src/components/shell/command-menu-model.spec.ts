import { describe, expect, it } from 'vitest'

import {
    commandNeedle,
    matchesPaletteQuery,
    paletteEmptyLabel,
    paletteMode,
    SEARCH_EMPTY_COPY,
} from './command-menu-model'

describe('paletteMode', () => {
    it('empty and whitespace queries are the empty state', () => {
        expect(paletteMode('')).toBe('empty')
        expect(paletteMode('   ')).toBe('empty')
    })

    it('a leading > is command mode, everything else searches', () => {
        expect(paletteMode('>')).toBe('commands')
        expect(paletteMode('>settings')).toBe('commands')
        expect(paletteMode('  > board')).toBe('commands')
        expect(paletteMode('settings')).toBe('search')
        expect(paletteMode('a > b')).toBe('search')
    })
})

describe('commandNeedle', () => {
    it('strips the > prefix in command mode only', () => {
        expect(commandNeedle('>dark theme')).toBe('dark theme')
        expect(commandNeedle('>')).toBe('')
        expect(commandNeedle('dark theme')).toBe('dark theme')
    })
})

describe('matchesPaletteQuery', () => {
    it('requires every token, case-insensitively', () => {
        expect(matchesPaletteQuery('Dark theme appearance', 'dark THEME')).toBe(
            true
        )
        expect(matchesPaletteQuery('Dark theme', 'light')).toBe(false)
        expect(matchesPaletteQuery('Board', '')).toBe(true)
    })
})

describe('paletteEmptyLabel', () => {
    it('search no-match says exactly what is searchable', () => {
        expect(paletteEmptyLabel('search')).toBe(
            'No results — search covers projects, services, releases, databases, domains, incidents, schedules, previews, runbooks, and templates.'
        )
        expect(SEARCH_EMPTY_COPY).toBe(paletteEmptyLabel('search'))
    })

    it('command mode keeps the historical nothing-matches line', () => {
        expect(paletteEmptyLabel('commands')).toBe('Nothing matches')
    })
})
