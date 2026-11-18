import { describe, expect, it } from 'vitest'

import { isEventEnabled, NOTIFICATION_EVENTS, toggleEvent } from '../events'

const ALL = NOTIFICATION_EVENTS.map((event) => event.type)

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
    it('normalises a fully-enabled channel back to the empty "all" form', () => {
        expect(toggleEvent(ALL.slice(0, 3), 'service.up')).toEqual([])
    })

    it('turning one cell off from "all" stores the other three', () => {
        expect(toggleEvent([], 'service.down')).toEqual([
            'deployment.failed',
            'deployment.succeeded',
            'service.up',
        ])
    })

    it('refuses to disable the last event: the API cannot store "none"', () => {
        expect(toggleEvent(['service.up'], 'service.up')).toEqual([
            'service.up',
        ])
    })
})
