import { describe, expect, it } from 'vitest'

import { sparklineGeometry } from './sparkline-model'
import { clampPercent } from './progress-bar'

describe('sparklineGeometry', () => {
    it('draws nothing for no data', () => {
        expect(sparklineGeometry([], 100, 20)).toEqual({
            line: null,
            area: null,
            last: null,
        })
        expect(sparklineGeometry([Number.NaN], 100, 20).line).toBeNull()
    })

    it('maps min to the bottom and max to the top, left to right', () => {
        const { line, last } = sparklineGeometry([0, 10], 102, 22, 2)
        expect(line).toBe('M2 20 L100 2')
        expect(last).toEqual({ x: 100, y: 2 })
    })

    it('draws a constant series as a flat line in the middle', () => {
        const { line } = sparklineGeometry([5, 5, 5], 102, 22, 2)
        expect(line).toBe('M2 11 L51 11 L100 11')
    })

    it('draws a single point as a flat line across the width', () => {
        const { line, last } = sparklineGeometry([7], 102, 22, 2)
        expect(line).toBe('M2 11 L100 11')
        expect(last).toEqual({ x: 51, y: 11 })
    })

    it('ignores non finite values', () => {
        const a = sparklineGeometry([0, Number.NaN, 10], 102, 22, 2)
        const b = sparklineGeometry([0, 10], 102, 22, 2)
        expect(a.line).toBe(b.line)
    })

    it('closes the area down to the baseline', () => {
        const { area } = sparklineGeometry([0, 10], 102, 22, 2)
        expect(area).toBe('M2 20 L100 2 L100 20 L2 20 Z')
    })
})

describe('clampPercent', () => {
    it('keeps values within 0..100', () => {
        expect(clampPercent(-5)).toBe(0)
        expect(clampPercent(42)).toBe(42)
        expect(clampPercent(140)).toBe(100)
    })
    it('treats NaN as zero', () => {
        expect(clampPercent(Number.NaN)).toBe(0)
    })
})
