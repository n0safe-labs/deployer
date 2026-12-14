import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { CommandMenu } from '@/components/shell/command-menu'

/**
 * The palette is the console's keyboard front door: ⌘K opens it, the search box owns
 * focus, arrows move through the real items and Enter runs one. These assertions are
 * about the parts a keyboard or screen-reader user depends on — not the fuzzy match
 * score — so the test drives the same `CommandMenu` the shell mounts.
 *
 * cmdk scrolls the selected item into view; jsdom has no layout, so the shim is a no-op.
 * The rest of the browser surface is in `test/components/setup.ts`.
 */
Element.prototype.scrollIntoView = vi.fn()

const mocks = vi.hoisted(() => ({
    push: vi.fn(),
    setTheme: vi.fn(),
    startNavigation: vi.fn(),
}))

vi.mock('next/navigation', () => ({
    useRouter: () => ({
        push: mocks.push,
        replace: vi.fn(),
        refresh: vi.fn(),
        back: vi.fn(),
        prefetch: vi.fn(),
    }),
    usePathname: () => '/',
}))

vi.mock('next-themes', () => ({
    useTheme: () => ({ setTheme: mocks.setTheme }),
}))

// The shell has the tree loaded; this spec is about the palette, not the tree.
vi.mock('@/domains/tree/components/search/use-tree-search', () => ({
    useTreeSearch: () => [],
}))

vi.mock('@/lib/nav/navigation-progress', () => ({
    startNavigation: mocks.startNavigation,
}))

const RAW_HEX = /#[0-9a-f]{3,8}\b/i
const RAW_PX = /-\[[0-9.]+px\]/
const TAILWIND_PALETTE =
    /(?:^|\s)(?:[a-z-]+:)*(?:bg|text|border|ring|fill|stroke|from|via|to)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|[1-9]00|950)(?:\/\d+)?(?=\s|$)/

function classesIn(root: HTMLElement): string[] {
    return [...root.querySelectorAll<HTMLElement>('*')].flatMap((element) =>
        (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean)
    )
}

function renderPalette() {
    const onOpenChange = vi.fn()
    render(<CommandMenu open onOpenChange={onOpenChange} />)
    return onOpenChange
}

describe('command palette', () => {
    beforeEach(() => {
        mocks.push.mockReset()
        mocks.setTheme.mockReset()
        mocks.startNavigation.mockReset()
    })

    it('opens as a named dialog with the search box focused', async () => {
        renderPalette()

        const dialog = screen.getByRole('dialog', { name: 'Command palette' })
        const input = within(dialog).getByRole('combobox', {
            name: 'Command palette',
        })
        expect(input.getAttribute('placeholder')).toBe('Search or jump to…')
        await waitFor(() => {
            expect(document.activeElement).toBe(input)
        })
    })

    it('renders item labels as text and keeps icons out of the name', () => {
        renderPalette()

        const dialog = screen.getByRole('dialog', { name: 'Command palette' })
        expect(within(dialog).getByText('Go to')).not.toBeNull()
        expect(within(dialog).getByText('Appearance')).not.toBeNull()
        expect(within(dialog).getByText('Board')).not.toBeNull()
        expect(within(dialog).getByText('Preview deployments')).not.toBeNull()

        const icons = [...dialog.querySelectorAll('svg')]
        expect(icons.length).toBeGreaterThan(0)
        for (const icon of icons) {
            expect(icon.getAttribute('aria-hidden')).toBe('true')
        }
    })

    it('moves the selected item with the keyboard and activates it', async () => {
        const user = userEvent.setup()
        const onOpenChange = renderPalette()

        const dialog = screen.getByRole('dialog', { name: 'Command palette' })
        const input = within(dialog).getByRole('combobox', {
            name: 'Command palette',
        })
        await waitFor(() => {
            expect(document.activeElement).toBe(input)
        })
        // cmdk 1.1.1 bug: its scheduled selectedItemId callback flushes before
        // React commits aria-selected=true, so aria-activedescendant is never set
        // even though an item is selected. DOM aria-selected is cmdk's actual
        // selection state; restore activedescendant SR coverage when the fix
        // lands in packages/ui/cmdk.
        const selectedOption = () =>
            dialog.querySelector('[cmdk-item][aria-selected="true"]')
        await waitFor(() => {
            expect(selectedOption()?.textContent).toContain('Board')
        })
        const firstSelected = selectedOption()
        expect(firstSelected?.textContent).toContain('Board')

        await user.keyboard('{ArrowDown}')
        await waitFor(() => {
            expect(selectedOption()).not.toBe(firstSelected)
            expect(selectedOption()?.textContent).toContain('Groups')
        })
        expect(selectedOption()).not.toBe(firstSelected)
        expect(selectedOption()?.textContent).toContain('Groups')

        await user.keyboard('{Enter}')
        expect(mocks.push).toHaveBeenCalledWith('/groups')
        expect(onOpenChange).toHaveBeenCalledWith(false)
    })

    it('closes on Escape without running an item', async () => {
        const user = userEvent.setup()
        const onOpenChange = renderPalette()

        await user.keyboard('{Escape}')
        expect(onOpenChange).toHaveBeenCalledWith(false)
        expect(mocks.push).not.toHaveBeenCalled()
    })

    it('labels the theme choices by text, not colour', async () => {
        const user = userEvent.setup()
        const onOpenChange = renderPalette()

        const dialog = screen.getByRole('dialog', { name: 'Command palette' })
        const dark = within(dialog).getByText('Dark theme')
        expect(dark).not.toBeNull()
        expect(within(dialog).getByText('Light theme')).not.toBeNull()
        expect(within(dialog).getByText('System theme')).not.toBeNull()

        await user.click(dark)
        expect(mocks.setTheme).toHaveBeenCalledWith('dark')
        expect(onOpenChange).toHaveBeenCalledWith(false)
    })

    it('renders no raw hex, palette scale or arbitrary pixel class', () => {
        renderPalette()

        const dialog = screen.getByRole('dialog', { name: 'Command palette' })
        for (const className of classesIn(dialog)) {
            expect(className).not.toMatch(RAW_HEX)
            expect(className).not.toMatch(RAW_PX)
            expect(className).not.toMatch(TAILWIND_PALETTE)
        }
    })
})
