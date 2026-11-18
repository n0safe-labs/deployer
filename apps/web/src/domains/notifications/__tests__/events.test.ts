import { describe, expect, it } from 'vitest'

import {
    isEventEnabled,
    NOTIFICATION_EVENTS,
    NOTIFIABLE_EVENT_TYPES,
    PLANNED_EVENT_TYPES,
    toggleEvent,
} from '../events'

const TOGGLED: readonly string[] = NOTIFICATION_EVENTS.map(
    (event) => event.type
)

describe('isEventEnabled', () => {
    it('treats an empty list as "every event", which is the API rule', () => {
        expect(isEventEnabled([], 'deployment.failed')).toBe(true)
        expect(isEventEnabled(['node.silent'], 'node.silent')).toBe(true)
        expect(isEventEnabled(['node.silent'], 'deployment.failed')).toBe(false)
    })
})

describe('the vocabulary', () => {
    it('offers node.down and node.up as switches', () => {
        expect(TOGGLED).toContain('node.down')
        expect(TOGGLED).toContain('node.up')
    })

    it('never offers a type with no producer as a switch', () => {
        for (const type of PLANNED_EVENT_TYPES) {
            expect(TOGGLED).not.toContain(type)
            // Still accepted by the API's filter validator.
            expect(NOTIFIABLE_EVENT_TYPES).toContain(type)
        }
    })

    it('states that platform health is not a deployed service', () => {
        const platform = NOTIFICATION_EVENTS.find(
            (event) => event.type === 'platform.health.down'
        )
        expect(platform?.description).toContain('not a deployed service')
    })
})

describe('toggleEvent', () => {
    it('enabling an event that was off stores the explicit list', () => {
        expect(
            toggleEvent(['deployment.failed', 'node.down'], 'approval.requested')
        ).toEqual(['deployment.failed', 'node.down', 'approval.requested'])
    })

    it('normalises a complete set back to [] (the API "all" form)', () => {
        const allButLast = TOGGLED.slice(0, TOGGLED.length - 1)
        expect(toggleEvent(allButLast, TOGGLED.at(-1)!)).toEqual([])
    })

    it('turning one cell off from "all" keeps every other toggled event on', () => {
        const next = toggleEvent([], 'node.down')

        expect(next).not.toContain('node.down')
        expect(next).toContain('node.up')
        expect(next).toContain('deployment.failed')
        expect(next).toContain('approval.requested')
    })

    it('turning every switch off leaves one event, never "none"', () => {
        const result = TOGGLED.reduce<string[]>(
            (types, event) => toggleEvent(types, event),
            []
        )
        expect(result).toHaveLength(1)
    })

    it('refuses to disable the last event: the API cannot store "none"', () => {
        expect(toggleEvent(['node.up'], 'node.up')).toEqual(['node.up'])
    })

    it('drops a planned type an old filter still stores', () => {
        const next = toggleEvent(['service.down', 'node.down'], 'node.silent')

        expect(next).not.toContain('service.down')
        expect(next).toEqual(['node.down', 'node.silent'])
    })
})
