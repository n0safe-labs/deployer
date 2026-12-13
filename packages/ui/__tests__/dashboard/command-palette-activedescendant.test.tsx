import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    CommandPalette,
    type CommandGroup,
} from '@deployer/ui/dashboard'

/**
 * Reproduction probe for cmdk's aria-activedescendant lag.
 *
 * Acceptance: after keyboard navigation, the input's
 * aria-activedescendant must equal the currently selected item's id at
 * the same moment aria-selected moves — a screen reader following
 * aria-activedescendant must land on the item the user actually sees
 * selected, not on the previous item (or nothing, initially).
 *
 * The descendant assertion is deliberately SYNCHRONOUS after waiting
 * only for aria-selected to move. A waitFor on the descendant itself
 * would poll until it eventually catches up and mask the lag.
 *
 * cmdk scrolls the selected item into view; jsdom has no layout and
 * packages/ui's vitest setup has no scrollIntoView shim, so no-op it
 * here (same shim as apps/dashboard's command-palette spec).
 */
Element.prototype.scrollIntoView = vi.fn()

// packages/ui's vitest setup mocks ResizeObserver with an arrow-function
// vi.fn() mockImplementation, which cannot be constructed — cmdk's list
// does `new ResizeObserver(...)` in a passive effect and throws
// "Reflect.construct requires the first argument be a constructor".
// Replace it with a constructable class stub, as in
// apps/dashboard/test/components/setup.ts.
class ResizeObserverStub {
    observe = () => undefined
    unobserve = () => undefined
    disconnect = () => undefined
}
globalThis.ResizeObserver =
    ResizeObserverStub as unknown as typeof ResizeObserver

const groups: readonly CommandGroup[] = [
    {
        heading: 'Go to',
        items: [
            { id: 'board', label: 'Board', onSelect: () => {} },
            { id: 'groups', label: 'Groups', onSelect: () => {} },
            { id: 'settings', label: 'Settings', onSelect: () => {} },
        ],
    },
]

function renderPalette() {
    render(
        <CommandPalette open onOpenChange={vi.fn()} groups={groups} />
    )
    const dialog = screen.getByRole('dialog', { name: 'Command palette' })
    const input = within(dialog).getByRole('combobox', {
        name: 'Command palette',
    })
    return { dialog, input }
}

function selectedEl(dialog: HTMLElement): Element | null {
    return dialog.querySelector('[cmdk-item][aria-selected="true"]')
}

function descendantEl(
    input: HTMLElement
): HTMLElement | null {
    const id = input.getAttribute('aria-activedescendant')
    return id ? document.getElementById(id) : null
}

function expectActivedescendantMatchesSelection(
    dialog: HTMLElement,
    input: HTMLElement
) {
    const selected = selectedEl(dialog)
    expect(selected).not.toBeNull()
    const descendant = descendantEl(input)
    expect(descendant).toBe(selected)
    expect(descendant?.textContent).toBe(selected?.textContent)
}

describe('CommandPalette aria-activedescendant', () => {
    afterEach(cleanup)

    it('tracks the selected item initially and after each ArrowDown', async () => {
        const user = userEvent.setup()
        const { dialog, input } = renderPalette()

        await waitFor(() => {
            expect(document.activeElement).toBe(input)
        })

        // Initial selection: wait only for aria-selected to appear,
        // then assert the descendant synchronously.
        await waitFor(() => {
            expect(selectedEl(dialog)?.textContent).toContain('Board')
        })
        expectActivedescendantMatchesSelection(dialog, input)

        // First ArrowDown: Board -> Groups.
        const firstSelected = selectedEl(dialog)
        await user.keyboard('{ArrowDown}')
        await waitFor(() => {
            expect(selectedEl(dialog)).not.toBe(firstSelected)
            expect(selectedEl(dialog)?.textContent).toContain('Groups')
        })
        expectActivedescendantMatchesSelection(dialog, input)

        // Second ArrowDown: Groups -> Settings.
        const secondSelected = selectedEl(dialog)
        await user.keyboard('{ArrowDown}')
        await waitFor(() => {
            expect(selectedEl(dialog)).not.toBe(secondSelected)
            expect(selectedEl(dialog)?.textContent).toContain('Settings')
        })
        expectActivedescendantMatchesSelection(dialog, input)
    })
})
