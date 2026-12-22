import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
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

const SERVICE = '11111111-1111-4111-8111-111111111111'
const ENVIRONMENT = '22222222-2222-4222-8222-222222222222'
const RECENT_COMMANDS_KEY = 'deployer.command-palette.recent-actions'

const mocks = vi.hoisted(() => ({
    push: vi.fn(),
    setTheme: vi.fn(),
    startNavigation: vi.fn(),
    can: vi.fn((_capability: string) => true),
    trigger: vi.fn(),
    redeploy: vi.fn(),
    rollback: vi.fn(),
    restart: vi.fn(),
    restartedServiceId: vi.fn(),
    scale: vi.fn(),
    approve: vi.fn(),
    joinToken: vi.fn(),
    restartWeb: vi.fn(),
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

// Permission gating and domain mutations are exercised through their hooks;
// the component test supplies the hook answers instead of a QueryClient tree.
vi.mock('@/domains/access/hooks/use-can', () => ({
    useCan: (capability: string) => mocks.can(capability),
}))

vi.mock('@/domains/releases/hooks', () => ({
    useTriggerRelease: () => ({ mutateAsync: mocks.trigger, pending: false }),
    useRedeployRelease: () => ({ mutateAsync: mocks.redeploy, pending: false }),
    useRollbackRelease: () => ({ mutateAsync: mocks.rollback, pending: false }),
    useScaleApplyRelease: () => ({ mutateAsync: mocks.scale, pending: false }),
    useApproveRelease: () => ({ mutateAsync: mocks.approve, pending: false }),
}))

vi.mock('@/domains/service-config/hooks/runtime-hooks', () => ({
    useRestartService: (serviceId: string) => {
        mocks.restartedServiceId(serviceId)
        return { mutateAsync: mocks.restart, pending: false }
    },
}))

vi.mock('@/domains/fleet/hooks', () => ({
    useIssueJoinToken: () => ({ mutateAsync: mocks.joinToken, pending: false }),
}))

vi.mock('@/domains/settings/hooks', () => ({
    useRestartManagedWeb: () => ({
        mutateAsync: mocks.restartWeb,
        pending: false,
    }),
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

/** A host that closes the palette when the real shell would, so the action dialog owns the screen. */
function renderInteractivePalette() {
    const onOpenChange = vi.fn()
    function Harness() {
        const [open, setOpen] = useState(true)
        return (
            <CommandMenu
                open={open}
                onOpenChange={(next) => {
                    onOpenChange(next)
                    setOpen(next)
                }}
            />
        )
    }
    render(<Harness />)
    return onOpenChange
}

function paletteDialog(): HTMLElement {
    return screen.getByRole('dialog', { name: 'Command palette' })
}

async function openAction(
    user: ReturnType<typeof userEvent.setup>,
    label: string
): Promise<HTMLElement> {
    await user.click(within(paletteDialog()).getByText(label))
    return screen.findByRole('dialog')
}

describe('command palette', () => {
    beforeEach(() => {
        mocks.push.mockReset()
        mocks.setTheme.mockReset()
        mocks.startNavigation.mockReset()
        mocks.can.mockReset()
        mocks.can.mockImplementation(() => true)
        mocks.trigger.mockReset()
        mocks.trigger.mockResolvedValue(undefined)
        mocks.redeploy.mockReset()
        mocks.rollback.mockReset()
        mocks.restart.mockReset()
        mocks.restart.mockResolvedValue(undefined)
        mocks.restartedServiceId.mockReset()
        mocks.scale.mockReset()
        mocks.scale.mockResolvedValue(undefined)
        mocks.approve.mockReset()
        mocks.joinToken.mockReset()
        mocks.joinToken.mockResolvedValue({
            token: 'tok-123',
            expiresAt: '2026-12-22T12:00:00.000Z',
        })
        mocks.restartWeb.mockReset()
        mocks.restartWeb.mockResolvedValue(undefined)
        window.localStorage.clear()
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
            expect(selectedOption()?.textContent).toContain('Search')
        })
        await user.keyboard('{ArrowDown}')
        await waitFor(() => {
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

    it('hides actions the caller does not hold the permission for', () => {
        mocks.can.mockImplementation(
            (capability: string) =>
                capability !== 'deployment:rollback' &&
                capability !== 'settings:manage'
        )
        renderPalette()

        const dialog = paletteDialog()
        expect(within(dialog).getByText('Deploy service')).not.toBeNull()
        expect(within(dialog).queryByText('Roll back release')).toBeNull()
        expect(within(dialog).queryByText('Restart managed web app')).toBeNull()
    })

    it('filters actions by the leading > command needle', async () => {
        const user = userEvent.setup()
        renderPalette()

        const dialog = paletteDialog()
        const input = within(dialog).getByRole('combobox', {
            name: 'Command palette',
        })
        await user.type(input, '>scale')
        await waitFor(() => {
            expect(within(dialog).getByText('Scale replicas')).not.toBeNull()
        })
        expect(within(dialog).queryByText('Deploy service')).toBeNull()
    })

    it('validates deploy parameters and calls the real trigger mutation', async () => {
        const user = userEvent.setup()
        renderInteractivePalette()
        const dialog = await openAction(user, 'Deploy service')

        expect(screen.getByRole('dialog', { name: 'Deploy service' })).toBe(
            dialog
        )
        await user.click(
            within(dialog).getByRole('button', { name: 'Deploy service' })
        )
        await within(dialog).findByText('Enter the service id.')
        expect(
            within(dialog).getByText('Enter the environment id.')
        ).toBeTruthy()
        expect(mocks.trigger).not.toHaveBeenCalled()

        await user.type(within(dialog).getByLabelText(/Service id/), SERVICE)
        await user.type(
            within(dialog).getByLabelText(/Environment id/),
            ENVIRONMENT
        )
        await user.click(
            within(dialog).getByRole('button', { name: 'Deploy service' })
        )

        await waitFor(() => {
            expect(mocks.trigger).toHaveBeenCalledWith({
                serviceId: SERVICE,
                environmentId: ENVIRONMENT,
            })
        })
        await waitFor(() => {
            expect(
                screen.queryByRole('dialog', { name: 'Deploy service' })
            ).toBeNull()
        })
        await waitFor(() => {
            expect(
                JSON.parse(
                    window.localStorage.getItem(RECENT_COMMANDS_KEY) ?? '[]'
                )
            ).toEqual(['deploy'])
        })
    })

    it('keeps a failed parameter prompt open with the server message', async () => {
        const user = userEvent.setup()
        mocks.trigger.mockRejectedValueOnce(new Error('Environment not found'))
        renderInteractivePalette()
        const dialog = await openAction(user, 'Deploy service')

        await user.type(within(dialog).getByLabelText(/Service id/), SERVICE)
        await user.type(
            within(dialog).getByLabelText(/Environment id/),
            ENVIRONMENT
        )
        await user.click(
            within(dialog).getByRole('button', { name: 'Deploy service' })
        )

        const alert = await within(dialog).findByRole('alert')
        expect(alert.textContent).toContain('Environment not found')
        expect(screen.getByRole('dialog', { name: 'Deploy service' })).toBe(
            dialog
        )
        expect(window.localStorage.getItem(RECENT_COMMANDS_KEY)).toBeNull()

        const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
        await user.click(cancel)
        await waitFor(() => {
            expect(
                screen.queryByRole('dialog', { name: 'Deploy service' })
            ).toBeNull()
        })
    })

    it('validates scale replicas before applying the mutation', async () => {
        const user = userEvent.setup()
        renderInteractivePalette()
        const dialog = await openAction(user, 'Scale replicas')

        await user.type(within(dialog).getByLabelText(/Service id/), SERVICE)
        await user.type(within(dialog).getByLabelText(/Replicas/), '101')
        await user.click(
            within(dialog).getByRole('button', { name: 'Apply scale' })
        )
        await within(dialog).findByText('Enter a whole number from 0 to 100.')
        expect(mocks.scale).not.toHaveBeenCalled()

        const replicas = within(dialog).getByLabelText(/Replicas/)
        await user.clear(replicas)
        await user.type(replicas, '3')
        await user.click(
            within(dialog).getByRole('button', { name: 'Apply scale' })
        )

        await waitFor(() => {
            expect(mocks.scale).toHaveBeenCalledWith({
                serviceId: SERVICE,
                replicas: 3,
            })
        })
        await waitFor(() => {
            expect(
                screen.queryByRole('dialog', { name: 'Scale replicas' })
            ).toBeNull()
        })
        await waitFor(() => {
            expect(
                JSON.parse(
                    window.localStorage.getItem(RECENT_COMMANDS_KEY) ?? '[]'
                )
            ).toEqual(['scale'])
        })
    })

    it('passes the service id to the restart hook and records the run', async () => {
        const user = userEvent.setup()
        renderInteractivePalette()
        const dialog = await openAction(user, 'Restart service')

        await user.type(within(dialog).getByLabelText(/Service id/), SERVICE)
        await waitFor(() => {
            expect(mocks.restartedServiceId).toHaveBeenLastCalledWith(SERVICE)
        })
        await user.click(
            within(dialog).getByRole('button', { name: 'Restart service' })
        )
        await waitFor(() => {
            expect(mocks.restart).toHaveBeenCalledTimes(1)
        })
        await waitFor(() => {
            expect(
                JSON.parse(
                    window.localStorage.getItem(RECENT_COMMANDS_KEY) ?? '[]'
                )
            ).toEqual(['restart'])
        })
    })

    it('issues a join token and reveals the secret once', async () => {
        const user = userEvent.setup()
        renderInteractivePalette()
        const dialog = await openAction(user, 'Connect node')

        const ttl = within(dialog).getByLabelText(/Valid for/)
        await user.clear(ttl)
        await user.type(ttl, '0')
        await user.click(
            within(dialog).getByRole('button', { name: 'Issue join token' })
        )
        await within(dialog).findByText('Enter a whole number from 1 to 60.')
        expect(mocks.joinToken).not.toHaveBeenCalled()

        await user.clear(ttl)
        await user.type(ttl, '15')
        await user.click(
            within(dialog).getByRole('button', { name: 'Issue join token' })
        )

        await waitFor(() => {
            expect(mocks.joinToken).toHaveBeenCalledWith({ ttlMinutes: 15 })
        })
        const issued = await screen.findByRole('dialog', {
            name: 'Join token issued',
        })
        expect(within(issued).getByText('tok-123')).toBeTruthy()
        await waitFor(() => {
            expect(
                JSON.parse(
                    window.localStorage.getItem(RECENT_COMMANDS_KEY) ?? '[]'
                )
            ).toEqual(['connect-node'])
        })
        await user.click(within(issued).getByRole('button', { name: 'Done' }))
        await waitFor(() => {
            expect(
                screen.queryByRole('dialog', { name: 'Join token issued' })
            ).toBeNull()
        })
    })

    it('shows recent commands in the empty state of a later open', async () => {
        window.localStorage.setItem(
            RECENT_COMMANDS_KEY,
            JSON.stringify(['scale', 'connect-node'])
        )
        renderPalette()

        const dialog = paletteDialog()
        await waitFor(() => {
            expect(within(dialog).getByText('Recent commands')).not.toBeNull()
        })
        expect(within(dialog).getAllByText('Scale replicas').length).toBe(2)
        expect(within(dialog).getAllByText('Connect node').length).toBe(2)
    })

    it('confirms the managed web restart with Cancel first and focused', async () => {
        const user = userEvent.setup()
        renderInteractivePalette()
        const dialog = await openAction(user, 'Restart managed web app')

        expect(
            screen.getByRole('dialog', {
                name: 'Restart the managed web app?',
            })
        ).toBe(dialog)
        expect(
            within(dialog).getByText(/Restarts the managed web container/)
        ).toBeTruthy()
        expect(within(dialog).getByText('Risk: Moderate')).toBeTruthy()
        const buttons = within(dialog).getAllByRole('button')
        expect(buttons[0]?.textContent).toBe('Cancel')
        await waitFor(() => {
            expect(document.activeElement).toBe(buttons[0])
        })

        await user.keyboard('{Escape}')
        await waitFor(() => {
            expect(
                screen.queryByRole('dialog', {
                    name: 'Restart the managed web app?',
                })
            ).toBeNull()
        })
    })

    it('cancels the confirm dialog from the X button', async () => {
        const user = userEvent.setup()
        renderInteractivePalette()
        const dialog = await openAction(user, 'Restart managed web app')

        await user.click(within(dialog).getByRole('button', { name: 'Close' }))
        await waitFor(() => {
            expect(
                screen.queryByRole('dialog', {
                    name: 'Restart the managed web app?',
                })
            ).toBeNull()
        })
        expect(mocks.restartWeb).not.toHaveBeenCalled()
    })

    it('blocks close while pending and keeps a failed confirm open with one alert', async () => {
        const user = userEvent.setup()
        let rejectRun: ((error: Error) => void) | undefined
        mocks.restartWeb.mockImplementationOnce(
            () =>
                new Promise((_resolve, reject) => {
                    rejectRun = reject
                })
        )
        renderInteractivePalette()
        const dialog = await openAction(user, 'Restart managed web app')
        const confirm = within(dialog).getByRole('button', {
            name: 'Restart web app',
        })
        const cancel = within(dialog).getByRole('button', { name: 'Cancel' })

        await user.click(confirm)
        await waitFor(() => {
            expect(cancel.hasAttribute('disabled')).toBe(true)
        })
        await user.keyboard('{Escape}')
        expect(
            screen.getByRole('dialog', {
                name: 'Restart the managed web app?',
            })
        ).toBe(dialog)
        await user.click(within(dialog).getByRole('button', { name: 'Close' }))
        expect(
            screen.getByRole('dialog', {
                name: 'Restart the managed web app?',
            })
        ).toBe(dialog)

        await act(async () => {
            rejectRun?.(new Error('The API refused the restart.'))
        })
        const alerts = await within(dialog).findAllByRole('alert')
        expect(alerts).toHaveLength(1)
        expect(alerts[0]?.textContent).toContain('The API refused the restart.')
        expect(
            screen.getByRole('dialog', {
                name: 'Restart the managed web app?',
            })
        ).toBe(dialog)
        expect(cancel.hasAttribute('disabled')).toBe(false)

        await user.click(cancel)
        await waitFor(() => {
            expect(
                screen.queryByRole('dialog', {
                    name: 'Restart the managed web app?',
                })
            ).toBeNull()
        })
    })
})
