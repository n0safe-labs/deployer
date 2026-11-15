import { describe, expect, it } from 'vitest'

import { nodeEngineState } from './node-engine-state'

describe('nodeEngineState', () => {
    it('is down from the engine state, whatever the availability', () => {
        expect(nodeEngineState({ state: 'down' })).toBe('down')
        expect(nodeEngineState({ state: 'down', availability: 'active' })).toBe(
            'down'
        )
        expect(nodeEngineState({ state: 'down', availability: 'drain' })).toBe(
            'down'
        )
    })

    it('is drained for drain and pause availability', () => {
        expect(nodeEngineState({ availability: 'drain' })).toBe('drained')
        expect(nodeEngineState({ availability: 'pause' })).toBe('drained')
        expect(
            nodeEngineState({ state: 'active', availability: 'drain' })
        ).toBe('drained')
    })

    it('is active only from reported engine data', () => {
        expect(nodeEngineState({ state: 'active' })).toBe('active')
        expect(nodeEngineState({ availability: 'active' })).toBe('active')
        expect(
            nodeEngineState({ state: 'active', availability: 'active' })
        ).toBe('active')
    })

    it('is unknown only when no engine data exists', () => {
        expect(nodeEngineState(null)).toBe('unknown')
        expect(nodeEngineState(undefined)).toBe('unknown')
        expect(nodeEngineState({})).toBe('unknown')
    })
})
