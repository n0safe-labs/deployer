import { describe, expect, it } from 'vitest'

import { labelsPatch, labelsToText } from './label-patch'

describe('labelsPatch', () => {
    const before = { zone: 'eu', gpu: 'true' }

    it('sends nothing for an unchanged text', () => {
        expect(labelsPatch(before, labelsToText(before))).toEqual({
            ok: true,
            patch: {},
        })
    })

    it('writes changes and additions, and nulls what was removed', () => {
        expect(labelsPatch(before, 'zone=us\nrack=7')).toEqual({
            ok: true,
            patch: { zone: 'us', rack: '7', gpu: null },
        })
    })

    it('keeps an equals sign inside the value', () => {
        expect(labelsPatch({}, 'opts=a=b')).toEqual({
            ok: true,
            patch: { opts: 'a=b' },
        })
    })

    it('names the line that is not a key and a value', () => {
        const result = labelsPatch({}, 'zone=eu\noops')
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.error).toContain('Line 2')
    })
})
