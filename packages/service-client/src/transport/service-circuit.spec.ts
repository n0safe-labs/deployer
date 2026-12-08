import { describe, expect, it } from 'vitest'

import { SourceCircuit } from './service-circuit'

/** A clock the test advances by hand, so a cooldown costs no wall-clock time. */
const makeClock = (start = 1_000) => {
    let now = start
    return {
        now: (): number => now,
        advance: (ms: number): void => {
            now += ms
        },
    }
}

const circuitWith = (
    clock: ReturnType<typeof makeClock>,
    options: { failureThreshold?: number; cooldownMs?: number } = {}
): SourceCircuit =>
    new SourceCircuit({
        ...options,
        now: clock.now,
    })

describe('SourceCircuit', () => {
    it('allows a source it has never seen', () => {
        const circuit = new SourceCircuit()

        expect(circuit.allow('projects')).toEqual({ allowed: true })
    })

    it('opens after the consecutive failure threshold', () => {
        const clock = makeClock()
        const circuit = circuitWith(clock)

        circuit.recordFailure('runtime')
        circuit.recordFailure('runtime')
        expect(circuit.allow('runtime')).toEqual({ allowed: true })

        circuit.recordFailure('runtime')

        expect(circuit.allow('runtime')).toEqual({
            allowed: false,
            retryInMs: 15_000,
        })
    })

    it('fast-fails during the cooldown and reports the time left', () => {
        const clock = makeClock()
        const circuit = circuitWith(clock)
        for (let i = 0; i < 3; i += 1) circuit.recordFailure('runtime')

        clock.advance(5_000)

        expect(circuit.allow('runtime')).toEqual({
            allowed: false,
            retryInMs: 10_000,
        })
    })

    it('half-opens after the cooldown', () => {
        const clock = makeClock()
        const circuit = circuitWith(clock)
        for (let i = 0; i < 3; i += 1) circuit.recordFailure('runtime')

        clock.advance(15_000)

        expect(circuit.allow('runtime')).toEqual({ allowed: true })
    })

    it('re-opens on a failed half-open probe and restarts the cooldown', () => {
        const clock = makeClock()
        const circuit = circuitWith(clock)
        for (let i = 0; i < 3; i += 1) circuit.recordFailure('runtime')
        clock.advance(15_000)
        expect(circuit.allow('runtime')).toEqual({ allowed: true })

        circuit.recordFailure('runtime')

        expect(circuit.allow('runtime')).toEqual({
            allowed: false,
            retryInMs: 15_000,
        })
    })

    it('closes on the first success after opening', () => {
        const clock = makeClock()
        const circuit = circuitWith(clock)
        for (let i = 0; i < 3; i += 1) circuit.recordFailure('runtime')
        clock.advance(15_000)

        circuit.recordSuccess('runtime')

        expect(circuit.allow('runtime')).toEqual({ allowed: true })
    })

    it('resets the failure count on success, so failures must be consecutive', () => {
        const clock = makeClock()
        const circuit = circuitWith(clock)

        circuit.recordFailure('runtime')
        circuit.recordFailure('runtime')
        circuit.recordSuccess('runtime')
        circuit.recordFailure('runtime')
        circuit.recordFailure('runtime')

        expect(circuit.allow('runtime')).toEqual({ allowed: true })

        circuit.recordFailure('runtime')
        expect(circuit.allow('runtime')).toEqual({
            allowed: false,
            retryInMs: 15_000,
        })
    })

    it('keeps one source open without affecting another', () => {
        const clock = makeClock()
        const circuit = circuitWith(clock)
        for (let i = 0; i < 3; i += 1) circuit.recordFailure('runtime')

        expect(circuit.allow('runtime').allowed).toBe(false)
        expect(circuit.allow('projects')).toEqual({ allowed: true })
    })

    it('honours a custom threshold and cooldown', () => {
        const clock = makeClock()
        const circuit = circuitWith(clock, {
            failureThreshold: 2,
            cooldownMs: 1_000,
        })

        circuit.recordFailure('runtime')
        expect(circuit.allow('runtime')).toEqual({ allowed: true })
        circuit.recordFailure('runtime')
        expect(circuit.allow('runtime')).toEqual({
            allowed: false,
            retryInMs: 1_000,
        })

        clock.advance(1_000)
        expect(circuit.allow('runtime')).toEqual({ allowed: true })
    })

    it('reset forgets one source, or all of them', () => {
        const clock = makeClock()
        const circuit = circuitWith(clock)
        for (const name of ['runtime', 'projects']) {
            for (let i = 0; i < 3; i += 1) circuit.recordFailure(name)
        }

        circuit.reset('runtime')
        expect(circuit.allow('runtime')).toEqual({ allowed: true })
        expect(circuit.allow('projects').allowed).toBe(false)

        circuit.reset()
        expect(circuit.allow('projects')).toEqual({ allowed: true })
    })
})
