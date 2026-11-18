import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    DirtyGuardProvider,
    useConfirmNavigation,
} from '../dirty-guard-provider'
import { useDirtyGuard } from '../use-dirty-guard'

afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
})

function DirtyForm({ current }: { current: string }) {
    const { isDirty } = useDirtyGuard({ name: 'a' }, { name: current })
    return (
        <a
            href="/elsewhere"
            onClick={(event) => {
                // Keep jsdom from attempting a real navigation when clean.
                if (!isDirty) event.preventDefault()
            }}
        >
            Leave
        </a>
    )
}

function Probe() {
    const confirmNavigation = useConfirmNavigation()
    const [allowed, setAllowed] = useState('unset')
    return (
        <>
            <button
                type="button"
                onClick={() => {
                    setAllowed(String(confirmNavigation()))
                }}
            >
                Probe
            </button>
            <p role="status">{allowed}</p>
        </>
    )
}

describe('DirtyGuardProvider', () => {
    it('prompts once and blocks an in-app link click when the form is dirty', () => {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
        render(
            <DirtyGuardProvider>
                <DirtyForm current="b" />
            </DirtyGuardProvider>
        )

        const result = fireEvent.click(
            screen.getByRole('link', { name: /Leave/ })
        )

        expect(confirm).toHaveBeenCalledTimes(1)
        expect(result).toBe(false)
    })

    it('does not prompt when nothing is dirty', () => {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
        render(
            <DirtyGuardProvider>
                <DirtyForm current="a" />
            </DirtyGuardProvider>
        )

        fireEvent.click(screen.getByRole('link', { name: /Leave/ }))
        expect(confirm).not.toHaveBeenCalled()
    })

    it('exposes the same answer to buttons that navigate themselves', () => {
        const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
        render(
            <DirtyGuardProvider>
                <DirtyForm current="b" />
                <Probe />
            </DirtyGuardProvider>
        )

        fireEvent.click(screen.getByRole('button', { name: 'Probe' }))
        expect(screen.getByRole('status')).toHaveTextContent('false')

        confirm.mockReturnValue(true)
        fireEvent.click(screen.getByRole('button', { name: 'Probe' }))
        expect(screen.getByRole('status')).toHaveTextContent('true')
    })
})
