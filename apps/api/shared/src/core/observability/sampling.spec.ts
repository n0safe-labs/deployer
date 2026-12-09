import { describe, expect, it } from 'vitest'

import {
    DEFAULT_SAMPLING_RATIO,
    DEFAULT_SAMPLING_STRATEGY,
    resolveSampling,
} from './sampling'

describe('resolveSampling', () => {
    it('defaults to a parent-based 10% ratio', () => {
        expect(resolveSampling({})).toEqual({
            sampler: DEFAULT_SAMPLING_STRATEGY,
            ratio: DEFAULT_SAMPLING_RATIO,
            source: 'default',
            problems: [],
        })
        expect(DEFAULT_SAMPLING_STRATEGY).toBe('parentbased_traceidratio')
        expect(DEFAULT_SAMPLING_RATIO).toBe(0.1)
    })

    it.each([
        'always_on',
        'always_off',
        'traceidratio',
        'parentbased_traceidratio',
    ] as const)('maps the OTel sampler name %s', (sampler) => {
        const resolution = resolveSampling({ sampler })

        expect(resolution.sampler).toBe(sampler)
        expect(resolution.source).toBe('env')
        expect(resolution.problems).toEqual([])
    })

    it('normalises case and surrounding whitespace', () => {
        expect(
            resolveSampling({ sampler: '  Always_On ', ratio: ' 0.5 ' })
        ).toMatchObject({ sampler: 'always_on', ratio: 0.5, source: 'env' })
    })

    it('falls back to the default on an unknown sampler name', () => {
        const resolution = resolveSampling({ sampler: 'random_but_wrong' })

        expect(resolution.sampler).toBe(DEFAULT_SAMPLING_STRATEGY)
        expect(resolution.source).toBe('default')
        expect(resolution.problems).toHaveLength(1)
        expect(resolution.problems[0]).toContain('random_but_wrong')
    })

    it('uses OTEL_TRACES_SAMPLER_ARG as the ratio', () => {
        expect(
            resolveSampling({ sampler: 'traceidratio', ratio: '0.25' })
        ).toMatchObject({ sampler: 'traceidratio', ratio: 0.25 })
    })

    it('falls back to the default ratio when the argument is not a number', () => {
        const resolution = resolveSampling({
            sampler: 'traceidratio',
            ratio: 'quarter',
        })

        expect(resolution.ratio).toBe(DEFAULT_SAMPLING_RATIO)
        expect(resolution.sampler).toBe('traceidratio')
        expect(resolution.problems).toHaveLength(1)
        expect(resolution.problems[0]).toContain('quarter')
    })

    it('clamps an out-of-range ratio instead of rejecting it', () => {
        const high = resolveSampling({ ratio: '1.5' })
        expect(high.ratio).toBe(1)
        expect(high.problems).toHaveLength(1)

        const low = resolveSampling({ ratio: '-0.5' })
        expect(low.ratio).toBe(0)
        expect(low.problems).toHaveLength(1)
    })

    it('treats an empty value as unset', () => {
        expect(resolveSampling({ sampler: '  ', ratio: '' })).toEqual({
            sampler: DEFAULT_SAMPLING_STRATEGY,
            ratio: DEFAULT_SAMPLING_RATIO,
            source: 'default',
            problems: [],
        })
    })
})
