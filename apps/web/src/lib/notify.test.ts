import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({
    success: vi.fn(),
    error: vi.fn(),
    dismiss: vi.fn(),
}))

vi.mock('sonner', () => ({
    toast: {
        success: hoisted.success,
        error: hoisted.error,
        dismiss: hoisted.dismiss,
    },
}))

const { DEDUPE_MS, MAX_VISIBLE, notify, resetNotifyState } = await import(
    './notify'
)

describe('notify', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        resetNotifyState()
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-11-17T10:00:00.000Z'))
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('carries an id, so two failures of the same subject are one toast', () => {
        notify.failed('Delete channel failed', 'the API refused it')
        notify.failed('Delete channel failed', 'the API refused it')

        expect(hoisted.error).toHaveBeenCalledTimes(1)
        expect(hoisted.error.mock.calls[0]?.[0]).toBe('Delete channel failed')
        expect(hoisted.error.mock.calls[0]?.[1]).toMatchObject({
            id: 'Delete channel failed',
            duration: Number.POSITIVE_INFINITY,
        })
    })

    it('speaks again once the dedupe window has passed', () => {
        notify.failed('Save failed')
        vi.advanceTimersByTime(DEDUPE_MS + 1)
        notify.failed('Save failed')

        expect(hoisted.error).toHaveBeenCalledTimes(2)
    })

    it('keeps at most three toasts, dismissing the oldest', () => {
        notify.done('first')
        notify.done('second')
        notify.done('third')
        notify.done('fourth')

        expect(hoisted.success).toHaveBeenCalledTimes(4)
        expect(hoisted.dismiss).toHaveBeenCalledWith('first')
        expect(MAX_VISIBLE).toBe(3)
    })

    it('offers one undo pattern on a reversible action', () => {
        const run = vi.fn()
        notify.done('Channel deleted', 'notifications for ops', {
            label: 'Undo',
            run,
        })

        const options = hoisted.success.mock.calls[0]?.[1] as {
            action: { label: string; onClick: () => void }
        }
        expect(options.action.label).toBe('Undo')
        options.action.onClick()
        expect(run).toHaveBeenCalledTimes(1)
    })

    it('dismisses by id and drops it from the visible budget', () => {
        notify.done('one')
        notify.done('two')
        notify.done('three')
        notify.dismiss('two')

        expect(hoisted.dismiss).toHaveBeenLastCalledWith('two')

        // Two remain visible, so one more fits without evicting 'one'.
        notify.done('four')
        expect(hoisted.dismiss).not.toHaveBeenCalledWith('one')
    })

    it('keeps a success for four seconds and an error until dismissed', () => {
        notify.done('Saved')
        notify.failed('Save failed')

        expect(hoisted.success.mock.calls[0]?.[1]).toMatchObject({
            duration: 4_000,
        })
        expect(hoisted.error.mock.calls[0]?.[1]).toMatchObject({
            duration: Number.POSITIVE_INFINITY,
            closeButton: true,
        })
    })
})
