import { describe, expect, it } from 'vitest'

import {
    EMBEDDED_REGISTRY_PHASE,
    embeddedConnectionMark,
    embeddedDaemonTrustMark,
} from './embedded-model'

describe('embedded registry model', () => {
    it('says every phase as a word and a tone', () => {
        expect(EMBEDDED_REGISTRY_PHASE.running).toEqual({
            tone: 'live',
            word: 'Running',
        })
        expect(EMBEDDED_REGISTRY_PHASE.disabled.word).toBe('Disabled')
        expect(EMBEDDED_REGISTRY_PHASE.unsupported.tone).toBe('idle')
        expect(EMBEDDED_REGISTRY_PHASE.enabled.tone).toBe('motion')
        expect(EMBEDDED_REGISTRY_PHASE.degraded.word).toBe('Degraded')
    })

    it('does not turn an unreported daemon trust into a failure', () => {
        expect(embeddedDaemonTrustMark(true)).toEqual({
            tone: 'live',
            word: 'Trusted',
        })
        expect(embeddedDaemonTrustMark(false)).toEqual({
            tone: 'fault',
            word: 'Not trusted',
        })
        expect(embeddedDaemonTrustMark(null)).toEqual({
            tone: 'idle',
            word: 'Not reported',
        })
    })

    it('maps a live probe result to a mark', () => {
        expect(embeddedConnectionMark(true).word).toBe('Reachable')
        expect(embeddedConnectionMark(false).tone).toBe('fault')
    })
})
