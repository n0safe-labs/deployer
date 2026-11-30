import { describe, expect, it } from 'vitest'

import {
    EVENT_CATALOG,
    SWITCHABLE_TYPES,
    eventLabel,
    filterFor,
    resolveReceives,
    unknownTypes,
} from './event-catalog'

describe('the event catalogue', () => {
    it('lists every registry event and offers only the ones something emits', () => {
        expect(EVENT_CATALOG.length).toBeGreaterThan(SWITCHABLE_TYPES.length)
        expect(SWITCHABLE_TYPES).toContain('deployment.failed')
        expect(SWITCHABLE_TYPES).not.toContain('service.down')
        expect(SWITCHABLE_TYPES).not.toContain('approval.expiring')
    })

    it('gives every event a label', () => {
        for (const event of EVENT_CATALOG) {
            expect(event.label.length).toBeGreaterThan(0)
        }
    })

    it('labels a type, and says nothing for a test', () => {
        expect(eventLabel('deployment.failed')).toBe('Release failed')
        expect(eventLabel('mystery.event')).toBe('mystery.event')
        expect(eventLabel(null)).toBeNull()
    })
})

describe('resolveReceives', () => {
    it('reads an empty filter as every switchable event', () => {
        expect(resolveReceives([])).toEqual([...SWITCHABLE_TYPES])
    })

    it('keeps only switchable events of a narrowed filter', () => {
        expect(
            resolveReceives(['node.down', 'service.down', 'mystery.event'])
        ).toEqual(['node.down'])
    })
})

describe('unknownTypes', () => {
    it('names the types the vocabulary has never heard of', () => {
        expect(unknownTypes(['node.down', 'mystery.event'])).toEqual([
            'mystery.event',
        ])
        expect(unknownTypes([])).toEqual([])
    })
})

describe('filterFor', () => {
    it('stores every switchable event as the API all form', () => {
        expect(filterFor([...SWITCHABLE_TYPES])).toEqual([])
    })

    it('stores a narrowed choice as itself, in registry order', () => {
        expect(filterFor(['node.down', 'deployment.failed'])).toEqual(
            SWITCHABLE_TYPES.filter(
                (type) => type === 'deployment.failed' || type === 'node.down'
            )
        )
    })

    it('drops events nothing emits', () => {
        expect(filterFor(['node.down', 'service.down'])).toEqual(['node.down'])
    })
})
