import { describe, expect, it } from 'vitest'

import { gateFor } from './gate'

describe('gateFor', () => {
    it('releases setup first and withdraws it once the tier is ready', () => {
        expect(gateFor('collecting', 'setup').allowed).toBe(true)
        expect(gateFor('launching', 'setup').allowed).toBe(true)
        expect(gateFor('ready', 'setup').allowed).toBe(false)
        expect(gateFor('running', 'setup').allowed).toBe(false)
    })

    it('tells the caller when refusal is terminal', () => {
        expect(gateFor('ready', 'setup')).toMatchObject({
            allowed: false,
            code: 'already-configured',
        })
        expect(gateFor('launching', 'bff')).toMatchObject({
            allowed: false,
            code: 'not-yet',
        })
        expect(gateFor('inactive', 'bff').code).toBe('unconfigured')
        expect(gateFor('failed', 'bff').code).toBe('failed')
        expect(gateFor('recovering', 'bff').code).toBe('recovering')
        expect(gateFor('running', 'database').code).toBe('unknown-resource')
    })

    it('releases infrastructure before services and the BFF last', () => {
        expect(gateFor('launching', 'postgres').allowed).toBe(true)
        expect(gateFor('launching', 'health').allowed).toBe(false)
        expect(gateFor('ready', 'health').allowed).toBe(true)
        expect(gateFor('ready', 'bff').allowed).toBe(false)
        expect(gateFor('running', 'bff').allowed).toBe(true)
        expect(gateFor('running', 'web').allowed).toBe(true)
    })

    it('refuses everything while inactive, failed or recovering', () => {
        for (const phase of ['inactive', 'failed', 'recovering'] as const) {
            expect(gateFor(phase, 'bff').allowed).toBe(false)
        }
    })

    it('names an unknown resource instead of allowing it', () => {
        const decision = gateFor('running', 'database')
        expect(decision.allowed).toBe(false)
        expect(decision.reason).toContain('Unknown resource')
    })
})
