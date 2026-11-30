import { describe, expect, it } from 'vitest'

import { errorMessage, failureTitle } from './toast'

describe('failureTitle', () => {
    it('reuses the button verb phrase', () => {
        expect(failureTitle('Rename project')).toBe('Couldn’t rename project')
        expect(failureTitle('  Roll back to v2.13.2 ')).toBe(
            'Couldn’t roll back to v2.13.2'
        )
    })
})

describe('errorMessage', () => {
    it('reads strings, errors and objects with a message', () => {
        expect(errorMessage('Port in use')).toBe('Port in use')
        expect(errorMessage(new Error('Conflict'))).toBe('Conflict')
        expect(errorMessage({ message: 'Forbidden' })).toBe('Forbidden')
    })
    it('never prints [object Object]', () => {
        expect(errorMessage({})).toBe('The API did not say why. Try again.')
        expect(errorMessage(null)).toBe('The API did not say why. Try again.')
        expect(errorMessage(new Error('  '))).toBe(
            'The API did not say why. Try again.'
        )
    })
})
