import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { MAX_SELECTION, useTableSelection } from '../use-table-selection'

const ids = Array.from({ length: 80 }, (_, index) => `id-${String(index)}`)
const available = new Set(ids)

describe('useTableSelection', () => {
    it('drops ids the read no longer has', () => {
        const onChange = vi.fn<(next: string[]) => void>()
        renderHook(() =>
            useTableSelection({
                ids: ['a', 'b', 'gone'],
                onChange,
                available: new Set(['a', 'b']),
            })
        )

        expect(onChange).toHaveBeenCalledWith(['a', 'b'])
    })

    it('stops a select-all at the ?sel= cap', () => {
        const onChange = vi.fn<(next: string[]) => void>()
        const { result } = renderHook(() =>
            useTableSelection({ ids: [], onChange, available })
        )

        const kept = result.current.selectAllMatching(ids)

        expect(kept).toBe(MAX_SELECTION)
        expect(onChange.mock.calls[0]?.[0]).toHaveLength(MAX_SELECTION)
    })

    it('rejects an id outside the read instead of keeping it', () => {
        const onChange = vi.fn<(next: string[]) => void>()
        const { result } = renderHook(() =>
            useTableSelection({ ids: [], onChange, available })
        )

        result.current.setSelected(new Set(['id-1', 'ghost']))

        expect(onChange).toHaveBeenCalledWith(['id-1'])
    })
})
