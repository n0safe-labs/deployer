import { describe, expect, it } from 'vitest'

import {
    containerMark,
    formatCpu,
    formatMemoryMb,
    nodeActionConsequence,
    presenceMark,
    schedulingMark,
    toPercent,
} from './labels'

describe('fleet labels', () => {
    it('never shows an unread value as zero', () => {
        expect(toPercent(null)).toBeNull()
        expect(formatCpu(null)).toBe('—')
        expect(formatMemoryMb(null)).toBe('—')
    })

    it('clamps a fraction into a percentage', () => {
        expect(toPercent(0.456)).toBe(46)
        expect(toPercent(3)).toBe(100)
    })

    it('formats capacity', () => {
        expect(formatCpu(2500)).toBe('2.5 vCPU')
        expect(formatMemoryMb(8192)).toBe('8 GiB')
        expect(formatMemoryMb(512)).toBe('512 MiB')
    })

    it('says unknown scheduling is not checked, not accepting tasks', () => {
        expect(schedulingMark(null).word).toBe('Not checked')
        expect(schedulingMark('schedulable').tone).toBe('live')
    })

    it('marks an offline node as a fault by word and tone', () => {
        expect(presenceMark('offline')).toEqual({
            tone: 'fault',
            word: 'Offline',
        })
    })

    it('reports an unhealthy container before its run state', () => {
        expect(containerMark('running', 'unhealthy').word).toBe('Unhealthy')
        expect(containerMark('exited', 'none').word).toBe('Exited')
    })

    it('does not claim a task count it did not read', () => {
        expect(nodeActionConsequence('drain', 'alpha', null)).toContain(
            'not checked'
        )
        expect(nodeActionConsequence('drain', 'alpha', 2)).toContain(
            '2 running tasks'
        )
    })
})
