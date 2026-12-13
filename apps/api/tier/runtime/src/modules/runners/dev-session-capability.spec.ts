import { describe, expect, it } from 'vitest'

import { probeDevSessionCapability } from './dev-session-capability'

describe('probeDevSessionCapability', () => {
    it('supports dev sessions only when exec and isolation are both explicitly true', () => {
        expect(
            probeDevSessionCapability({
                runnerType: 'docker',
                execSupported: true,
                isolationSupported: true,
            })
        ).toEqual({
            supported: true,
            reason: null,
            execSupported: true,
            isolationSupported: true,
        })
        expect(
            probeDevSessionCapability({
                runnerType: 'swarm',
                capabilities: {
                    execSupported: true,
                    isolationSupported: true,
                },
            }).supported
        ).toBe(true)
    })

    it('refuses a runner that reports no exec/isolation facts, naming the missing fact', () => {
        const probe = probeDevSessionCapability({ runnerType: 'docker' })
        expect(probe.supported).toBe(false)
        expect(probe.execSupported).toBe(false)
        expect(probe.isolationSupported).toBe(false)
        expect(probe.reason).toContain('missing fact')
        expect(probe.reason).toContain('execSupported')
        expect(probe.reason).toContain('Manual path')
    })

    it('refuses explicit false flags and names them', () => {
        const probe = probeDevSessionCapability({
            runnerType: 'kubernetes',
            execSupported: false,
            isolationSupported: true,
        })
        expect(probe.supported).toBe(false)
        expect(probe.reason).toContain('execSupported=false')
    })

    it('refuses null/undefined runners instead of assuming Docker', () => {
        for (const input of [null, undefined] as const) {
            const probe = probeDevSessionCapability(input)
            expect(probe.supported).toBe(false)
            expect(probe.reason).toContain('No runtime runner')
        }
    })

    it('honours an explicit devSessionsSupported=false even with both flags true', () => {
        const probe = probeDevSessionCapability({
            runnerType: 'docker',
            capabilities: {
                execSupported: true,
                isolationSupported: true,
                devSessionsSupported: false,
            },
        })
        expect(probe.supported).toBe(false)
        expect(probe.reason).toContain('devSessionsSupported=false')
    })
})
