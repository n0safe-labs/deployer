import { describe, expect, it, vi } from 'vitest'

import { DevtoolsRegistry } from './devtools-registry'

describe('devtools registry', () => {
    it('publishes a stable sorted snapshot and notifies subscribers', () => {
        const registry = new DevtoolsRegistry()
        const listener = vi.fn()
        const unsubscribe = registry.subscribe(listener)

        expect(registry.getSnapshot()).toEqual([])

        registry.register({ id: 'b', title: 'Beta', fields: { rows: 2 } })
        registry.register({ id: 'a', title: 'Alpha', fields: { rows: 1 } })

        expect(registry.getSnapshot().map((record) => record.title)).toEqual([
            'Alpha',
            'Beta',
        ])
        expect(listener).toHaveBeenCalledTimes(2)

        // Re-registering the same id is an update, not a duplicate.
        registry.register({ id: 'a', title: 'Alpha', fields: { rows: 9 } })
        expect(registry.getSnapshot()).toHaveLength(2)
        expect(registry.getSnapshot()[0]?.fields.rows).toBe(9)

        registry.unregister('b')
        expect(registry.getSnapshot().map((record) => record.id)).toEqual(['a'])

        unsubscribe()
        registry.register({ id: 'c', title: 'Gamma', fields: {} })
        expect(listener).toHaveBeenCalledTimes(4)
    })

    it('keeps the snapshot identity until something changes', () => {
        const registry = new DevtoolsRegistry()
        registry.register({ id: 'a', title: 'Alpha', fields: {} })
        const snapshot = registry.getSnapshot()

        expect(registry.getSnapshot()).toBe(snapshot)
        // eslint-disable-next-line @typescript-eslint/no-confusing-void-expression -- asserting a void return is the point
        expect(registry.unregister('missing')).toBeUndefined()
        expect(registry.getSnapshot()).toBe(snapshot)
    })
})
