import { describe, expect, it } from 'vitest'

import { isRunInFlight, SETUP_ALREADY_RUNNING } from './setup-run'

import type { SetupPhase } from '../setup-phase/setup-phase.types'

describe('isRunInFlight', () => {
    it.each<SetupPhase>([
        'clustering',
        'launching',
        'provisioning',
        'handover',
    ])('treats %s as a running install', (phase) => {
        expect(isRunInFlight(phase)).toBe(true)
    })

    it.each<SetupPhase>(['awaiting', 'collecting', 'failed', 'ready'])(
        'lets a trigger through in %s',
        (phase) => {
            expect(isRunInFlight(phase)).toBe(false)
        }
    )

    it('carries a message the wizard can recognise', () => {
        expect(SETUP_ALREADY_RUNNING).toMatch(/already running/i)
    })
})
