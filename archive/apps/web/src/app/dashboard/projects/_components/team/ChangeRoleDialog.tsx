'use client'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import { DecisionDialog } from '@/components/forms'

/**
 * Role changes are consequential and hard to notice in a table, so the change
 * is named before it happens: name, before → after, and what the new role may
 * do. After it succeeds the page offers a 10 s Undo that writes the previous
 * role back (`roleChangeUndo`).
 */
export function ChangeRoleDialog({
    memberName,
    from,
    to,
    pending,
    onConfirm,
    onClose,
}: {
    memberName: string
    from: string
    to: string
    pending: boolean
    onConfirm: () => void
    onClose: () => void
}) {
    return (
        <DecisionDialog
            level="consequence"
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
            title="Change role"
            objectName={memberName}
            confirmLabel={`Change to ${to}`}
            pendingLabel="Saving…"
            pending={pending}
            consequence={
                <>
                    moves from{' '}
                    <Badge variant="outline" className="capitalize">
                        {from}
                    </Badge>{' '}
                    to{' '}
                    <Badge variant="outline" className="capitalize">
                        {to}
                    </Badge>
                    . The new role takes effect on their next request. Undo is
                    offered for ten seconds after the change.
                </>
            }
            onConfirm={onConfirm}
        />
    )
}
