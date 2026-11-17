import { describe, expect, it } from 'vitest'

import {
    isEventEnabled,
    NOTIFICATION_EVENTS,
    NOTIFIABLE_EVENT_TYPES,
    toggleEvent,
} from '../events'

const TOGGLED: readonly string[] = NOTIFICATION_EVENTS.map(
    (event) => event.type
)
const NODE = NOTIFIABLE_EVENT_TYPES.filter(
    (type) => !TOGGLED.includes(type)
)

describe('isEventEnabled', () => {
    it('treats an empty list as "every event", which is the API rule', () => {
        expect(isEventEnabled([], 'deployment.failed')).toBe(true)
        expect(isEventEnabled(['service.down'], 'service.down')).toBe(true)
        expect(isEventEnabled(['service.down'], 'deployment.failed')).toBe(
            false
        )
    })
})

describe('toggleEvent', () => {
    it('enabling the last toggled event stores the explicit list, not "all"', () => {
        // `[]` means every event, including node.down/node.up, which this grid
        // does not show. Normalising here would turn on events nobody saw.
        expect(toggleEvent(TOGGLED.slice(0, 3), 'service.up')).toEqual(TOGGLED)
        expect(toggleEvent(TOGGLED.slice(0, 3), 'service.up')).not.toEqual([])
    })

    it('turning one cell off from "all" keeps the untoggled node events on', () => {
        expect(toggleEvent([], 'service.down')).toEqual([
            'deployment.failed',
            'deployment.succeeded',
            'service.up',
            ...NODE,
        ])
    })

    it(
        'turning all four switches off leaves the node events, never "none"',
        () => {
            const result = TOGGLED.reduce<string[]>(
                (types, event) => toggleEvent(types, event),
                []
            )
            expect(result).toEqual(NODE)
            expect(result.length).toBeGreaterThan(0)
        }
    )

    it('refuses to disable the last event: the API cannot store "none"', () => {
        expect(toggleEvent(['service.up'], 'service.up')).toEqual(['service.up'])
    })
})
