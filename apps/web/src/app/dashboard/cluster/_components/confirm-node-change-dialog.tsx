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
import { Input } from '@n0safe-labs/ui/components/shadcn/input'
import { Label } from '@n0safe-labs/ui/components/shadcn/label'

import type { Confirmation } from '../_utils/node-change-guard'

/** Confirms a node change that can reduce quorum, move tasks or remove a node; shows the consequence. */
export function ConfirmNodeChangeDialog({
    confirmation,
    pending,
    onCancel,
    onConfirm,
}: {
    confirmation: Confirmation | null
    pending: boolean
    onCancel: () => void
    onConfirm: () => void
}) {
    const [typed, setTyped] = useState('')
    const requiredName = confirmation?.requiredName ?? ''
    const typedMatches =
        confirmation?.requiresTypedName !== true ||
        typed.trim() === requiredName

    return (
        <Dialog
            open={confirmation !== null}
            onOpenChange={(open) => {
                if (!open) {
                    setTyped('')
                    onCancel()
                }
            }}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{confirmation?.title}</DialogTitle>
                    <DialogDescription>
                        {confirmation?.consequence}
                    </DialogDescription>
                </DialogHeader>
                {confirmation?.requiresTypedName === true &&
                confirmation.blocked !== true ? (
                    <div className="space-y-2">
                        <Label htmlFor="cluster-node-confirm-name">
                            Type{' '}
                            <span className="font-mono">{requiredName}</span> to
                            confirm
                        </Label>
                        <Input
                            id="cluster-node-confirm-name"
                            value={typed}
                            autoComplete="off"
                            onChange={(event) => {
                                setTyped(event.target.value)
                            }}
                        />
                    </div>
                ) : null}
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onCancel}>
                        Cancel
                    </Button>
                    <Button
                        type="button"
                        variant={
                            confirmation?.variant === 'default'
                                ? 'default'
                                : 'destructive'
                        }
                        disabled={
                            pending ||
                            confirmation?.blocked === true ||
                            !typedMatches
                        }
                        onClick={() => {
                            setTyped('')
                            onConfirm()
                        }}
                    >
                        {confirmation?.blocked === true
                            ? (confirmation.blockedReason ?? 'Cannot apply')
                            : pending
                              ? 'Applying…'
                              : confirmation?.confirmLabel}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
