'use client'

import { useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'

import { getErrorMessage } from '@/lib/orpc/typed-errors'

/**
 * Changing a platform role ends the target's sessions (a session carries the role), so it is reviewed before it is sent:
 * the dialog names who, the before/after, and the role's own description.
 *
 * The mutation lives in the parent; a rejection propagates back here so the dialog stays open with the server's message
 * instead of closing on a failed write.
 */
export function ChangeRoleDialog({
    user,
    fromLabel,
    toLabel,
    toDescription,
    onClose,
    onConfirm,
}: {
    user: { id: string; name: string }
    fromLabel: string
    toLabel: string
    toDescription: string | null
    onClose: () => void
    onConfirm: () => Promise<void>
}) {
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const submit = async () => {
        setPending(true)
        setError(null)
        try {
            await onConfirm()
        } catch (cause) {
            setError(getErrorMessage(cause))
        } finally {
            setPending(false)
        }
    }

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Change {user.name}&apos;s role?</DialogTitle>
                    <DialogDescription>
                        <span className="text-foreground font-medium">
                            {fromLabel}
                        </span>{' '}
                        →{' '}
                        <span className="text-foreground font-medium">
                            {toLabel}
                        </span>
                    </DialogDescription>
                </DialogHeader>
                <div className="space-y-3 py-2 text-sm">
                    {toDescription === null ? null : (
                        <p className="text-muted-foreground">{toDescription}</p>
                    )}
                    <p className="text-muted-foreground">
                        Their sessions end immediately: a session carries the
                        role it was created with.
                    </p>
                    {error === null ? null : (
                        <p role="alert" className="text-destructive">
                            {error}
                        </p>
                    )}
                </div>
                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={onClose}
                        disabled={pending}
                    >
                        Cancel
                    </Button>
                    <Button onClick={() => void submit()} disabled={pending}>
                        {pending ? 'Changing…' : `Change to ${toLabel}`}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
