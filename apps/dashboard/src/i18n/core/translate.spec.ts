import { describe, expect, it } from 'vitest'

import { createTranslator, formatMessage } from './translate'

import type { MessageKey } from '../messages/en'

describe('formatMessage', () => {
    it('replaces named placeholders', () => {
        expect(
            formatMessage('{shown} of {total} deployments', {
                shown: 3,
                total: 12,
            })
        ).toBe('3 of 12 deployments')
    })

    it('leaves a missing parameter visible instead of blanking it', () => {
        expect(formatMessage('{count} now', {})).toBe('{count} now')
        expect(formatMessage('{shown} of {total}', { shown: 1 })).toBe(
            '1 of {total}'
        )
    })

    it('returns the template unchanged without params', () => {
        expect(formatMessage('Nothing is rolling out')).toBe(
            'Nothing is rolling out'
        )
    })
})

describe('createTranslator', () => {
    it('translates in the requested locale', () => {
        expect(createTranslator('en')('nav.board')).toBe('Board')
        expect(createTranslator('de')('nav.board')).toBe('Übersicht')
    })

    it('interpolates through the translator', () => {
        expect(
            createTranslator('de')('shell.inboxCountMany', { count: 4 })
        ).toBe('Posteingang, 4 Einträge brauchen dich')
    })

    it('falls back to English when a catalog is incomplete', () => {
        const translator = createTranslator('de', { de: {} })
        expect(translator('nav.board')).toBe('Board')
    })

    it('renders an unknown key as the key itself', () => {
        expect(createTranslator('de')('missing.key' as MessageKey)).toBe(
            'missing.key'
        )
    })
})
