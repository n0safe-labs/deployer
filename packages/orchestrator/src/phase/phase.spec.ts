import { describe, expect, it } from 'vitest'

import { decideBoot } from './phase'

describe('decideBoot', () => {
    it('releases the wizard on an unconfigured node', () => {
        expect(decideBoot('not_started', 'swarm')).toEqual({
            action: 'setup',
            phase: 'collecting',
            release: ['setup'],
        })
        expect(decideBoot('setup_in_progress', 'swarm').action).toBe('setup')
    })

    it('releases the tier on a configured swarm node in launching', () => {
        const decision = decideBoot('setup_done', 'swarm')
        expect(decision.action).toBe('tier')
        expect(decision.phase).toBe('launching')
        expect(decision.release).toEqual(['postgres', 'redis', 'traefik'])
    })

    it('starts a configured compose node in ready: compose already ran the infra', () => {
        const decision = decideBoot('setup_done', 'compose')
        expect(decision.action).toBe('tier')
        expect(decision.phase).toBe('ready')
        expect(decision.release).toEqual(['postgres', 'redis', 'traefik'])
    })

    it('keeps the wizard decision identical in both modes', () => {
        expect(decideBoot('not_started', 'compose')).toEqual(
            decideBoot('not_started', 'swarm')
        )
    })
})
