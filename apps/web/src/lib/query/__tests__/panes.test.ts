import { describe, expect, it } from 'vitest'

import { formatPane, parsePane } from '../panes'

describe('pane grammar', () => {
    it('round-trips a typed pane reference', () => {
        const ref = parsePane('deployment:dep_123')
        expect(ref).toEqual({ kind: 'deployment', id: 'dep_123' })
        expect(ref === null ? null : formatPane(ref)).toBe('deployment:dep_123')
    })

    it('keeps ids that contain a colon intact', () => {
        expect(parsePane('container:a:b')).toEqual({
            kind: 'container',
            id: 'a:b',
        })
    })

    it('rejects an unknown kind or a half pair', () => {
        expect(parsePane('')).toBeNull()
        expect(parsePane('run:dep_1')).toBeNull()
        expect(parsePane('deployment:')).toBeNull()
        expect(parsePane(':dep_1')).toBeNull()
        expect(parsePane('deployment')).toBeNull()
    })
})
