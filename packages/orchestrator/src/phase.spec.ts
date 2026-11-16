import { describe, expect, it } from 'vitest'

import { decideBoot } from './phase'

describe('decideBoot', () => {
    it('releases the wizard on an unconfigured node', () => {
        expect(decideBoot('not_started')).toEqual({
            action: 'setup',
            phase: 'collecting',
            release: ['setup'],
        })
        expect(decideBoot('setup_in_progress').action).toBe('setup')
    })

    it('releases the tier on a configured node, never the wizard', () => {
        const decision = decideBoot('setup_done')
        expect(decision.action).toBe('tier')
        expect(decision.phase).toBe('launching')
        expect(decision.release).toEqual(['postgres', 'redis', 'traefik'])
    })
})
