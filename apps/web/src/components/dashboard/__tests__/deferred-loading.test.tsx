import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DeferredLoading, useDeferredBusy } from '../DeferredLoading'

function Probe({ busy }: { busy: boolean }) {
    const shown = useDeferredBusy(busy)
    return <span>{shown ? 'shown' : 'quiet'}</span>
}

describe('useDeferredBusy', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it('stays quiet inside 180 ms and speaks once past it', () => {
        render(<Probe busy />)
        expect(screen.getByText('quiet')).toBeTruthy()
        act(() => {
            vi.advanceTimersByTime(179)
        })
        expect(screen.getByText('quiet')).toBeTruthy()
        act(() => {
            vi.advanceTimersByTime(1)
        })
        expect(screen.getByText('shown')).toBeTruthy()
    })

    it('never speaks when the read settles inside the window', () => {
        const { rerender } = render(<Probe busy />)
        act(() => {
            vi.advanceTimersByTime(60)
        })
        rerender(<Probe busy={false} />)
        act(() => {
            vi.advanceTimersByTime(500)
        })
        expect(screen.getByText('quiet')).toBeTruthy()
    })
})

describe('DeferredLoading', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })
    afterEach(() => {
        vi.useRealTimers()
    })

    it('reserves the block but hides it until the window passes', () => {
        const { container } = render(
            <DeferredLoading busy shape="table" rows={2} />
        )
        const wrapper = container.firstElementChild
        expect(wrapper?.className).toContain('opacity-0')
        act(() => {
            vi.advanceTimersByTime(180)
        })
        expect(container.firstElementChild?.className).toContain('opacity-100')
    })
})
