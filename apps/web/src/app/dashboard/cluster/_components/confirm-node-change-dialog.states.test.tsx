import '@/test-support/mocks'

import { cleanup, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { renderPage } from '@/test-support'

import { ConfirmNodeChangeDialog } from './confirm-node-change-dialog'

afterEach(cleanup)

/**
 * WEB-004: a demotion that would leave the swarm without a manager must be
 * shown as blocked, not offered as a clickable confirmation.
 */
describe('ConfirmNodeChangeDialog', () => {
    it('disables the action when the change breaks quorum', () => {
        renderPage(
            <ConfirmNodeChangeDialog
                confirmation={{
                    title: 'Make alpha a worker only?',
                    consequence: 'This is the last manager.',
                    confirmLabel: 'Make worker only',
                    blocked: true,
                    blockedReason: 'Cannot demote the last manager',
                }}
                pending={false}
                onCancel={vi.fn()}
                onConfirm={vi.fn()}
            />
        )

        expect(
            screen.getByRole('button', {
                name: /cannot demote the last manager/i,
            })
        ).toBeDisabled()
    })

    it('enables a non-blocking change', () => {
        renderPage(
            <ConfirmNodeChangeDialog
                confirmation={{
                    title: 'Make alpha a worker only?',
                    consequence: 'Managers go from 3 to 2.',
                    confirmLabel: 'Make worker only',
                }}
                pending={false}
                onCancel={vi.fn()}
                onConfirm={vi.fn()}
            />
        )

        expect(
            screen.getByRole('button', { name: 'Make worker only' })
        ).toBeEnabled()
    })
})
