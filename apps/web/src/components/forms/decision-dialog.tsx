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

export type DecisionLevel = 'none' | 'consequence' | 'typed'

export interface DecisionDialogProps {
    /** `none` — reversible. `consequence` — names the object and what is lost. `typed` — also requires the name back. */
    level?: DecisionLevel
    open?: boolean
    onOpenChange: (open: boolean) => void
    title: string
    /** Named in the consequence sentence and repeated on the button: "Delete Editor", not "OK". */
    objectName: string
    confirmLabel: string
    /** What is lost, as a sentence. Required reading at `consequence` and `typed`. */
    consequence?: ReactNode
    /** Exact text the operator must type at level `typed`. Defaults to `objectName`. */
    typedValue?: string
    cancelLabel?: string
    pendingLabel?: string
    /** Parent-owned mutation state. A returned promise also blocks the close paths while it settles. */
    pending?: boolean
    /** A precondition the operator can fix (a held role, a last owner): confirm is disabled and this is the reason. */
    blockedReason?: string | null
    /** Refusal from the mutation. Rendered inside the dialog so a failure is never silent. */
    error?: string | null
    /** May return a promise: the dialog stays open and shows the rejection inline. */
    onConfirm: () => void | Promise<void>
}

function messageOf(error: unknown): string {
    return error instanceof Error && error.message
        ? error.message
        : 'The action failed.'
}

/**
 * One confirmation surface for every destructive action.
 *
 * Cancel is first in the DOM and takes initial focus, Esc/overlay/X cancel and
 * never confirm, `pending` blocks every close path, and a rejected `onConfirm`
 * keeps the dialog open with the failure as an alert. `typed` compares the
 * exact name, never a prefix.
 */
export function DecisionDialog(props: DecisionDialogProps) {
    const {
        level = 'none',
        open = true,
        onOpenChange,
        title,
        objectName,
        confirmLabel,
        consequence,
        typedValue,
        cancelLabel = 'Cancel',
        pendingLabel = 'Working…',
        pending = false,
        blockedReason = null,
        error = null,
        onConfirm,
    } = props

    const [typed, setTyped] = useState('')
    const [failure, setFailure] = useState<string | null>(null)
    const [settling, setSettling] = useState(false)
    const inputId = useId()

    const isPending = pending || settling
    const requiredValue = level === 'typed' ? (typedValue ?? objectName) : null
    const matches = requiredValue === null || typed === requiredValue
    const failureText = failure ?? error

    function close() {
        if (isPending) return
        setTyped('')
        setFailure(null)
        onOpenChange(false)
    }

    async function confirm() {
        setFailure(null)
        setSettling(true)
        try {
            await onConfirm()
        } catch (error_) {
            setFailure(messageOf(error_))
        } finally {
            setSettling(false)
        }
    }

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (!next) close()
                else onOpenChange(true)
            }}
        >
            <DialogContent
                className={
                    level === 'typed'
                        ? 'max-h-[90dvh] overflow-y-auto sm:max-w-lg'
                        : 'max-h-[90dvh] overflow-y-auto sm:max-w-md'
                }
                showCloseButton={!isPending}
                onEscapeKeyDown={(event) => {
                    if (isPending) event.preventDefault()
                }}
                onInteractOutside={(event) => {
                    if (isPending) event.preventDefault()
                }}
            >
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
                        <Label htmlFor={inputId}>
                            Type{' '}
                            <span className="font-mono">{requiredValue}</span> to
                            confirm
                        </Label>
                        <Input
                            id={inputId}
                            autoComplete="off"
                            value={typed}
                            disabled={isPending}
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
                    <p className="text-sm" id={`${inputId}-blocked`}>
                        {blockedReason}
                    </p>
                )}
                {failureText === null ? null : (
                    <p role="alert" className="text-destructive text-sm">
                        {failureText}
                    </p>
                )}
                <DialogFooter>
                    <Button
                        variant="outline"
                        autoFocus
                        disabled={isPending}
                        onClick={close}
                    >
                        {cancelLabel}
                    </Button>
                    <Button
                        variant="destructive"
                        disabled={
                            isPending || !matches || blockedReason !== null
                        }
                        aria-describedby={
                            blockedReason === null
                                ? undefined
                                : `${inputId}-blocked`
                        }
                        onClick={() => {
                            void confirm()
                        }}
                    >
                        {isPending ? pendingLabel : confirmLabel}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
