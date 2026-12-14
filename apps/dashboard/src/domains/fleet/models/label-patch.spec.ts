import { describe, expect, it } from 'vitest'

import { editableLabels, labelsPatch, labelsToText } from './label-patch'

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

    it('accepts dotted and hyphenated lowercase keys', () => {
        expect(labelsPatch({}, 'deployer.region-1=e')).toEqual({
            ok: true,
            patch: { 'deployer.region-1': 'e' },
        })
    })

    it('refuses keys outside the server grammar', () => {
        for (const key of [
            'Zone',
            'my_key',
            '-zone',
            'zone-',
            'zone.',
            '.zone',
            'a..b',
            'a.-b',
        ]) {
            const result = labelsPatch({}, `${key}=eu`)
            expect(result.ok).toBe(false)
            if (!result.ok) expect(result.error).toContain('Line 1')
        }
    })

    it('refuses a segment over 63 and a whole key over 253', () => {
        const longSegment = labelsPatch({}, `${'a'.repeat(64)}=eu`)
        expect(longSegment.ok).toBe(false)
        if (!longSegment.ok) expect(longSegment.error).toContain('63')
        const longKey = Array(5).fill('a'.repeat(63)).join('.')
        const result = labelsPatch({}, `${longKey}=eu`)
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.error).toContain('253')
    })

    it('refuses a value over 4096 characters', () => {
        const result = labelsPatch({}, `zone=${'x'.repeat(4097)}`)
        expect(result.ok).toBe(false)
        if (!result.ok) expect(result.error).toContain('4096')
    })

    it('refuses a repeated key line instead of letting the later line win', () => {
        const result = labelsPatch({}, 'zone=us\nzone=eu')
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.error).toContain('Line 2')
            expect(result.error).toContain('"zone"')
        }
    })

    it('refuses the reserved role label, naming the role setting', () => {
        const result = labelsPatch({}, 'deployer.node.role=worker')
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.error).toContain('deployer.node.role')
            expect(result.error).toContain('node role setting')
        }
    })

    it('refuses the reserved ingress label, naming the ingress setting', () => {
        const result = labelsPatch({}, 'deployer.ingress=true')
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.error).toContain('deployer.ingress')
            expect(result.error).toContain('ingress setting')
        }
    })
})

describe('editableLabels', () => {
    const labels = {
        'deployer.node.role': 'worker',
        'deployer.ingress': 'true',
        zone: 'eu',
        gpu: 'true',
    }

    it('removes both reserved keys, keeps others, and does not mutate the input', () => {
        const input = { ...labels }
        expect(editableLabels(input)).toEqual({ zone: 'eu', gpu: 'true' })
        expect(input).toEqual(labels)
    })

    it('produces zero reserved lines via labelsToText', () => {
        const text = labelsToText(editableLabels(labels))
        const keys = text
            .split('\n')
            .filter((line) => line !== '')
            .map((line) => line.slice(0, line.indexOf('=')))
        expect(keys).not.toContain('deployer.node.role')
        expect(keys).not.toContain('deployer.ingress')
        expect(text).not.toContain('deployer.node.role')
        expect(text).not.toContain('deployer.ingress')
    })
})
