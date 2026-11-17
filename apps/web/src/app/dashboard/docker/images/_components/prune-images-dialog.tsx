'use client'

import { useEffect, useState } from 'react'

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

import { formatBytes } from '../models'

/** Above this many images the operator types the count before the engine prunes. */
const TYPE_THE_COUNT_ABOVE = 5

function plural(count: number): string {
    return `${String(count)} dangling image${count === 1 ? '' : 's'}`
}

/**
 * Prune preview: what, how many, how many bytes — then the confirm. The bytes are
 * an upper bound from the local inventory; the success toast reports the server's
 * `reclaimedBytes` instead.
 */
export function PruneImagesDialog({
    open,
    onOpenChange,
    count,
    bytes,
    pending,
    error,
    onConfirm,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    count: number
    bytes: number
    pending: boolean
    error: unknown
    onConfirm: () => void
}) {
    const [typed, setTyped] = useState('')
    const needsTypedCount = count > TYPE_THE_COUNT_ABOVE
    const typedSatisfied = !needsTypedCount || typed.trim() === String(count)

    // Closing programmatically (a successful prune) bypasses `onOpenChange`.
    useEffect(() => {
        if (!open) setTyped('')
    }, [open])

    return (
        <Dialog
            open={open}
            onOpenChange={(next) => {
                if (!next) setTyped('')
                onOpenChange(next)
            }}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {count === 0
                            ? 'Nothing to prune'
                            : `Prune ${plural(count)}?`}
                    </DialogTitle>
                    <DialogDescription>
                        {count === 0
                            ? 'Every image on this node is tagged, so the engine has nothing to remove.'
                            : `Dangling images are untagged and referenced by no container or image. Up to ${formatBytes(bytes)} can be freed — the engine reports what it actually reclaims. Tags and referenced images are never touched.`}
                    </DialogDescription>
                </DialogHeader>

                {needsTypedCount ? (
                    <label className="grid gap-1 text-sm">
                        <span>
                            Type{' '}
                            <code className="text-foreground font-mono">
                                {count}
                            </code>{' '}
                            to remove {plural(count)}.
                        </span>
                        <Input
                            value={typed}
                            inputMode="numeric"
                            autoComplete="off"
                            aria-label={`Type ${String(count)} to confirm`}
                            onChange={(event) => {
                                setTyped(event.target.value)
                            }}
                        />
                    </label>
                ) : null}

                {error ? (
                    <p role="alert" className="text-destructive text-sm">
                        {error instanceof Error
                            ? error.message
                            : 'The Docker engine rejected the prune.'}
                    </p>
                ) : null}

                <DialogFooter>
                    <Button
                        variant="outline"
                        onClick={() => {
                            setTyped('')
                            onOpenChange(false)
                        }}
                        disabled={pending}
                    >
                        {count === 0 ? 'Close' : 'Cancel'}
                    </Button>
                    {count === 0 ? null : (
                        <Button
                            variant="destructive"
                            onClick={onConfirm}
                            disabled={pending || !typedSatisfied}
                        >
                            {pending ? 'Pruning…' : 'Prune images'}
                        </Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
