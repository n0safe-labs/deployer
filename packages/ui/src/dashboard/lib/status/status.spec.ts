import { describe, expect, it } from 'vitest'

import {
    DEPLOYMENT_STATUS,
    deploymentStatus,
    healthStatus,
    worstTone,
} from './status'

describe('deploymentStatus', () => {
    it('maps known states to one word and one tone', () => {
        expect(deploymentStatus('success')).toEqual({
            word: 'Live',
            tone: 'live',
        })
        expect(deploymentStatus('failed').tone).toBe('fault')
        expect(deploymentStatus('deploying').word).toBe('Rolling out')
    })

    it('falls back to an idle Unknown for states it has not heard of', () => {
        expect(deploymentStatus('teleporting')).toEqual({
            word: 'Unknown',
            tone: 'idle',
        })
    })

    it('uses orange (motion) only for work in flight', () => {
        const motion = Object.entries(DEPLOYMENT_STATUS)
            .filter(([, model]) => model.tone === 'motion')
            .map(([key]) => key)
            .sort()
        expect(motion).toEqual(['building', 'deploying', 'pending', 'queued'])
    })
})

describe('healthStatus', () => {
    it('maps health words', () => {
        expect(healthStatus('healthy').tone).toBe('live')
        expect(healthStatus('draining').tone).toBe('motion')
        expect(healthStatus('???').word).toBe('Unknown')
    })
})

describe('worstTone', () => {
    it('picks fault over everything', () => {
        expect(worstTone(['live', 'motion', 'fault'])).toBe('fault')
    })
    it('picks motion over live and idle', () => {
        expect(worstTone(['live', 'idle', 'motion'])).toBe('motion')
    })
    it('is idle for nothing at all', () => {
        expect(worstTone([])).toBe('idle')
    })
})
