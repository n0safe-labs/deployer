import { describe, expect, it } from 'vitest'

import { gateFor } from './gate'

describe('gateFor', () => {
    it('releases setup first and withdraws it once running', () => {
        expect(gateFor('collecting', 'setup').allowed).toBe(true)
        expect(gateFor('launching', 'setup').allowed).toBe(true)
        expect(gateFor('running', 'setup').allowed).toBe(false)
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
