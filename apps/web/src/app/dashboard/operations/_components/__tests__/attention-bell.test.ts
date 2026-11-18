import { describe, expect, it } from 'vitest'

import { bellCopy } from '../bell-copy'

describe('bellCopy', () => {
    it('renders no number until the queue has been read', () => {
        expect(bellCopy({ count: undefined, isError: false })).toMatchObject({
            count: null,
            label: 'Inbox',
            title: 'Open the operations inbox',
        })
    })

    it('says the inbox is unavailable when the read failed', () => {
        // A failed read must not look like an empty queue.
        expect(bellCopy({ count: undefined, isError: true })).toMatchObject({
            count: null,
            label: 'Inbox unavailable',
            title: 'The attention queue could not be read',
        })
    })

    it('renders a real zero once the payload proves it', () => {
        expect(bellCopy({ count: 0, isError: false })).toMatchObject({
            count: 0,
            label: 'need you',
        })
    })

    it('uses one singular/plural wording for one and for many', () => {
        expect(bellCopy({ count: 1, isError: false }).ariaLabel).toBe(
            '1 item needs you. Open the operations inbox'
        )
        expect(bellCopy({ count: 3, isError: false }).label).toBe('need you')
    })
})
