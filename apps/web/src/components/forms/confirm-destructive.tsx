'use client'

import { useId, useState } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'

import type { ReactNode } from 'react'

type Level =
    | { level?: 'none' }
    | { level: 'consequence' }
    | { level: 'typed'; typedValue: string }

export type ConfirmDestructiveProps = Level & {
    open?: boolean
    onOpenChange: (open: boolean) => void
    title: string
    /** Named in the body and repeated on the button: "Delete Editor", not "OK". */
    objectName: string
    confirmLabel: string
    onConfirm: () => void
    /** What is lost. Omitted only at level `none`. */
    consequence?: ReactNode
    cancelLabel?: string
    pendingLabel?: string
    pending?: boolean
    /** Server refusal, rendered inside the open dialog so a failure is never silent. */
    error?: string | null
    /**
     * A precondition the operator can fix (a held role, a last owner). Rendered as
     * the reason and disables confirm: the click never happens, instead of being
     * refused after it.
     */
    blockedReason?: string | null
}

/**
 * One confirmation surface for every destructive action.
 *
 * - `none` — reversible: a plain confirm, no consequence to read.
 * - `consequence` — names the object and states what is lost.
 * - `typed` — also requires the object name typed back.
 *
 * Radix traps focus; it starts on Cancel. The consequence is the dialog's
 * `aria-describedby` text. Step-up re-auth is not rendered here: no migrated
 * caller needs it yet (none of the three stops at a password gate).
 */
export function ConfirmDestructive(props: ConfirmDestructiveProps) {
    const {
        open = true,
        onOpenChange,
        title,
        objectName,
        confirmLabel,
        onConfirm,
        consequence,
        cancelLabel = 'Cancel',
        pendingLabel = 'Working…',
        pending = false,
        error = null,
        blockedReason = null,
    } = props
    const [typed, setTyped] = useState('')
    const typedId = useId()

    const requiredValue = props.level === 'typed' ? props.typedValue : null
    const matches = requiredValue === null || typed === requiredValue

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (!next) setTyped('')
                onOpenChange(next)
            }}
        >
            <DialogContent className="max-h-[90dvh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>{title}</DialogTitle>
                    {consequence === undefined ? null : (
                        <DialogDescription>
                            <strong className="text-foreground font-mono">
                                {objectName}
                            </strong>{' '}
                            — {consequence}
                        </DialogDescription>
                    )}
                </DialogHeader>
                {requiredValue === null ? null : (
                    <div className="space-y-2">
                        <Label htmlFor={typedId}>
                            Type{' '}
                            <span className="font-mono">{requiredValue}</span> to
                            confirm
                        </Label>
                        <Input
                            id={typedId}
                            autoComplete="off"
                            value={typed}
                            aria-invalid={matches ? undefined : true}
                            onChange={(event) => {
                                setTyped(event.target.value)
                            }}
                        />
                        {matches ? null : (
                            <p className="text-muted-foreground text-sm">
                                This must match exactly.
                            </p>
                        )}
                    </div>
                )}
                {blockedReason === null ? null : (
                    <p className="text-sm" id={`${typedId}-blocked`}>
                        {blockedReason}
                    </p>
                )}
                {error === null ? null : (
                    <p role="alert" className="text-destructive text-sm">
                        {error}
                    </p>
                )}
                <DialogFooter>
                    <Button
                        variant="outline"
                        autoFocus
                        disabled={pending}
                        onClick={() => {
                            setTyped('')
                            onOpenChange(false)
                        }}
                    >
                        {cancelLabel}
                    </Button>
                    <Button
                        variant="destructive"
                        disabled={pending || !matches || blockedReason !== null}
                        aria-describedby={
                            blockedReason === null
                                ? undefined
                                : `${typedId}-blocked`
                        }
                        onClick={onConfirm}
                    >
                        {pending ? pendingLabel : confirmLabel}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
