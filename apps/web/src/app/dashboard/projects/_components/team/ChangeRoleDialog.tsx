'use client'

import { ArrowRight } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'

import { RoleDescription } from '@/components/auth/role-matrix'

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
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <DialogTitle>Change role</DialogTitle>
                    <DialogDescription>
                        <strong className="text-foreground">
                            {memberName}
                        </strong>{' '}
                        moves from{' '}
                        <Badge variant="outline" className="capitalize">
                            {from}
                        </Badge>{' '}
                        to{' '}
                        <Badge variant="outline" className="capitalize">
                            {to}
                        </Badge>
                        .
                    </DialogDescription>
                </DialogHeader>
                <div className="flex items-center gap-2 py-2 text-sm">
                    <span className="font-medium capitalize">{from}</span>
                    <ArrowRight
                        className="text-muted-foreground size-4"
                        aria-hidden
                    />
                    <span className="font-medium capitalize">{to}</span>
                </div>
                <RoleDescription role={to} />
                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={onClose}
                        disabled={pending}
                    >
                        Cancel
                    </Button>
                    <Button onClick={onConfirm} disabled={pending}>
                        {pending ? 'Saving…' : `Change to ${to}`}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
