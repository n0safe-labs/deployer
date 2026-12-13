import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AccessRoleOption } from '@deployer/bff-contracts'

import { CreateKeySheet } from '@/app/(app)/access/_components/create-key-sheet'
import { SecretDialog } from '@/app/(app)/access/_components/secret-dialog'

/**
 * The API-key moments that cannot be undone: a secret shown once, under a
 * dialog that refuses every accidental dismissal, and a mint whose default
 * scope is the narrowest one on offer.
 */
const mocks = vi.hoisted(() => ({
    mint: vi.fn(),
}))

vi.mock('@/domains/access/hooks', () => ({
    useMintKey: () => ({ mutate: mocks.mint, pending: false, error: null }),
    useKeyScopeProjects: () => ({
        data: { items: [{ id: 'p1', name: 'Alpha', environments: 2 }] },
        isPending: false,
        isError: false,
    }),
    useKeyScopeEnvironments: () => ({
        data: { environments: [{ id: 'e1', name: 'production' }] },
        isPending: false,
    }),
    useRoleCatalogue: () => ({
        data: {
            roles: [
                { name: 'viewer', permissions: ['project:read'] },
                {
                    name: 'admin',
                    permissions: ['project:read', 'user:create'],
                },
            ],
        },
    }),
}))

const ROLES: readonly AccessRoleOption[] = [
    { name: 'admin', label: 'Admin', rank: 5 },
    { name: 'viewer', label: 'Viewer', rank: 1 },
]

describe('SecretDialog', () => {
    const setup = () => {
        const onClose = vi.fn()
        render(
            <SecretDialog
                open
                onClose={onClose}
                title="API key created"
                description="The key ci is ready to use."
                label="API key"
                value="dk_secret_value"
            />
        )
        return onClose
    }

    it('shows the secret with a copy button and keeps Done disabled until copied is acknowledged', async () => {
        const onClose = setup()
        const user = userEvent.setup()

        expect(screen.getByText('dk_secret_value')).not.toBeNull()
        expect(
            screen.getByRole('button', { name: /copy api key/i })
        ).not.toBeNull()

        const done = screen.getByRole('button', { name: 'Done' })
        expect(done).toHaveProperty('disabled', true)

        await user.click(
            screen.getByRole('checkbox', {
                name: /I have copied it somewhere safe/,
            })
        )
        await waitFor(() => {
            expect(done).not.toHaveProperty('disabled', true)
        })

        await user.click(done)
        expect(onClose).toHaveBeenCalledTimes(1)
    })

    it('does not dismiss on Escape or an outside pointer press', async () => {
        const onClose = setup()
        const user = userEvent.setup()

        await user.keyboard('{Escape}')
        expect(onClose).not.toHaveBeenCalled()
        expect(
            screen.getByRole('dialog', { name: 'API key created' })
        ).not.toBeNull()

        // Body pointer-events are locked by the open dialog, so dispatch the
        // outside press directly: Radix listens at the document for it.
        fireEvent.pointerDown(document.body)
        expect(onClose).not.toHaveBeenCalled()
        expect(
            screen.getByRole('dialog', { name: 'API key created' })
        ).not.toBeNull()
    })
})

describe('CreateKeySheet', () => {
    beforeEach(() => {
        mocks.mint.mockReset()
    })

    const renderSheet = () =>
        render(
            <CreateKeySheet
                roles={ROLES}
                maxExpiryDays={365}
                onClose={() => undefined}
                onMinted={() => undefined}
            />
        )

    it('defaults to the narrowest scope and the lowest-ranked role, and submits that payload', async () => {
        const user = userEvent.setup()
        renderSheet()

        const environmentScope = screen.getByRole('radio', {
            name: 'One environment',
        })
        expect(environmentScope.getAttribute('data-state')).toBe('checked')

        for (const label of ['30 days', '90 days', '365 days', 'Never']) {
            expect(screen.getByRole('radio', { name: label })).not.toBeNull()
        }

        await user.type(screen.getByLabelText(/^Name/), 'ci-deploy')
        await user.click(screen.getByRole('button', { name: 'Create API key' }))

        await waitFor(() => {
            expect(mocks.mint).toHaveBeenCalledWith({
                name: 'ci-deploy',
                role: 'viewer',
                expiresInDays: 30,
                scope: {
                    type: 'environment',
                    projectId: 'p1',
                    environmentId: 'e1',
                },
            })
        })
    })

    it('sends the service cap for the Never preset and warns that it is capped', async () => {
        const user = userEvent.setup()
        renderSheet()

        await user.click(screen.getByRole('radio', { name: 'Never' }))
        expect(
            await screen.findByText(
                /A key that never expires is a standing risk/
            )
        ).not.toBeNull()

        await user.type(screen.getByLabelText(/^Name/), 'ci-deploy')
        await user.click(screen.getByRole('button', { name: 'Create API key' }))

        await waitFor(() => {
            expect(mocks.mint).toHaveBeenCalledWith(
                expect.objectContaining({ expiresInDays: 365 })
            )
        })
    })
})
