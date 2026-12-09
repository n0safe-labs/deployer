import { describe, expect, it } from 'vitest'

import { dsarStatusTone } from './model'

describe('dsarStatusTone', () => {
    it('maps a served export to live', () => {
        expect(dsarStatusTone('completed')).toBe('live')
    })

    it('maps a legal-basis refusal to idle, not fault', () => {
        expect(dsarStatusTone('refused')).toBe('idle')
    })

    it('maps a failed execution to fault', () => {
        expect(dsarStatusTone('failed')).toBe('fault')
    })
})
