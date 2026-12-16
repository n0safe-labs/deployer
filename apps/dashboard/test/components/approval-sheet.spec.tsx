import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { describe, expect, it } from 'vitest'

import type { ReleaseApproval } from '@deployer/bff-contracts'

import { ApprovalDecisionSheet } from '@/app/(app)/approvals/_components/approval-decision-sheet'

const APPROVAL: ReleaseApproval = {
    id: 'approval-1',
    status: 'pending',
    requestedBy: 'user-1',
    requestedByName: 'Ada Lovelace',
    requestedByYou: false,
    canApprove: true,
    requiredRole: 'maintainer',
    requiredApprovals: 2,
    approvals: 1,
    rejected: false,
    canBreakGlass: false,
    votes: [],
    decidedBy: null,
    decidedByName: null,
    decidedAt: null,
    comment: null,
    expiresAt: '2026-12-13T04:00:00.000Z',
    createdAt: '2026-12-13T03:00:00.000Z',
}

interface HarnessProps {
    approval?: ReleaseApproval
    roleKnown?: boolean
    canApprove?: boolean
    canBreakGlass?: boolean
    viewerHasVoted?: boolean
    pending?: boolean
    offline?: boolean
    error?: string
}

function Harness({
    approval = APPROVAL,
    roleKnown = true,
    canApprove = true,
    canBreakGlass = false,
    viewerHasVoted = false,
    pending = false,
    offline = false,
    error,
}: HarnessProps) {
    const [open, setOpen] = useState(false)
    const openerRef = useRef<HTMLElement | null>(null)
    return (
        <>
            <button
                ref={(node) => {
                    openerRef.current = node
                }}
                type="button"
                onClick={() => {
                    setOpen(true)
                }}
            >
                Open approval
            </button>
            <ApprovalDecisionSheet
                open={open}
                onOpenChange={setOpen}
                title="api in production"
                approval={approval}
                roleKnown={roleKnown}
                canApprove={canApprove}
                canBreakGlass={canBreakGlass}
                viewerHasVoted={viewerHasVoted}
                pending={pending}
                offline={offline}
                openerRef={openerRef}
                error={error}
                comment=""
                onCommentChange={() => undefined}
                onApprove={() => undefined}
                onReject={() => undefined}
                onBreakGlass={() => undefined}
            />
        </>
    )
}

async function open() {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Open approval' }))
    const dialog = await screen.findByRole('dialog', {
        name: 'Approve deployment of api in production',
    })
    return { user, dialog }
}

describe('approval decision sheet', () => {
    it('puts Cancel first, focuses it, and Escape cancels', async () => {
        const { user, dialog } = await open()

        const buttons = within(dialog).getAllByRole('button')
        expect(buttons[0]?.textContent).toContain('Cancel')
        await waitFor(() => {
            expect(document.activeElement).toBe(buttons[0])
        })

        await user.keyboard('{Escape}')
        expect(
            screen.queryByRole('dialog', {
                name: 'Approve deployment of api in production',
            })
        ).toBeNull()
        // Focus returns to the control that opened the sheet.
        expect(document.activeElement).toBe(
            screen.getByRole('button', { name: 'Open approval' })
        )
    })

    it('blocks every close path while a decision is pending', async () => {
        const user = userEvent.setup()
        render(<Harness pending />)
        await user.click(screen.getByRole('button', { name: 'Open approval' }))
        const dialog = await screen.findByRole('dialog', {
            name: 'Approve deployment of api in production',
        })

        const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
        expect((cancel as HTMLButtonElement).disabled).toBe(true)
        await user.keyboard('{Escape}')
        expect(
            screen.getByRole('dialog', {
                name: 'Approve deployment of api in production',
            })
        ).not.toBeNull()
    })

    it('states the status in a word and a glyph, not colour alone', async () => {
        const user = userEvent.setup()
        render(<Harness />)
        await user.click(screen.getByRole('button', { name: 'Open approval' }))

        const word = await screen.findByText('Waiting for a decision')
        expect(word.querySelector('svg')).not.toBeNull()
    })

    it('says why a decision is disabled, not only that it is', async () => {
        const user = userEvent.setup()
        render(
            <Harness
                approval={{
                    ...APPROVAL,
                    requestedByYou: true,
                    canApprove: false,
                }}
                roleKnown
                canApprove
            />
        )
        await user.click(screen.getByRole('button', { name: 'Open approval' }))

        const approve = await screen.findByRole('button', {
            name: 'Approve api in production',
        })
        expect((approve as HTMLButtonElement).disabled).toBe(true)
        expect(screen.getByText(/You asked for this deployment/)).not.toBeNull()
        expect(
            screen.getByText(/a different approver has to decide it/)
        ).not.toBeNull()
    })

    it('lets a sole project member approve their own request when the runtime allows it', async () => {
        const user = userEvent.setup()
        render(
            <Harness
                approval={{
                    ...APPROVAL,
                    requestedByYou: true,
                    canApprove: true,
                }}
                roleKnown
                canApprove
            />
        )
        await user.click(screen.getByRole('button', { name: 'Open approval' }))

        const approve = await screen.findByRole('button', {
            name: 'Approve api in production',
        })
        expect((approve as HTMLButtonElement).disabled).toBe(false)
    })

    it('refuses every decision offline with the typed code', async () => {
        const user = userEvent.setup()
        render(
            <Harness offline approval={{ ...APPROVAL, canBreakGlass: true }} />
        )
        await user.click(screen.getByRole('button', { name: 'Open approval' }))

        expect(
            await screen.findByText(/Offline — decisions are refused/)
        ).not.toBeNull()
        expect(screen.getByText('offline_read_only')).not.toBeNull()
        for (const name of [
            'Approve api in production',
            'Reject deployment',
            'Break glass',
        ]) {
            expect(
                screen.getByRole<HTMLButtonElement>('button', {
                    name,
                }).disabled
            ).toBe(true)
        }
    })

    it('shows the typed offline refusal verbatim, without a second sentence', async () => {
        const user = userEvent.setup()
        render(
            <Harness error="This console is offline and read-only. The action was not sent. Reconnect, then try again." />
        )
        await user.click(screen.getByRole('button', { name: 'Open approval' }))

        expect(
            await screen.findByText(/The action was not sent/)
        ).not.toBeNull()
        expect(screen.queryByText(/Reconnect before deciding/)).toBeNull()
    })

    it('does not rely on raw hex or pixel classes', async () => {
        const { dialog } = await open()
        const classNames = Array.from(
            dialog.querySelectorAll('[class]'),
            (element) => element.getAttribute('class') ?? ''
        )
        expect(classNames.length).toBeGreaterThan(0)
        for (const className of classNames) {
            expect(className).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
            expect(className).not.toMatch(/\b\d+px\b/)
        }
    })
})
