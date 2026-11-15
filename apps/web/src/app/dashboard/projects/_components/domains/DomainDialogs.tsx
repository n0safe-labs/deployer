'use client'

import { CircleAlert } from 'lucide-react'

import {
    Alert,
    AlertDescription,
    AlertTitle,
} from '@n0safe-labs/ui/components/shadcn/alert'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'

import {
    changePrimaryCopy,
    removeDomainCopy,
    type DomainFacts,
    type DomainDialogCopy,
} from './domain-dialog-copy'

function EffectList({ copy }: { copy: DomainDialogCopy }) {
    return (
        <div className="space-y-4 py-2">
            <div>
                <p className="mb-1 text-sm font-medium">What happens</p>
                <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
                    {copy.effects.map((line) => (
                        <li key={line}>{line}</li>
                    ))}
                </ul>
            </div>
            {copy.unknown.length === 0 ? null : (
                <Alert>
                    <CircleAlert className="size-4" />
                    <AlertTitle>Not reported by the API</AlertTitle>
                    <AlertDescription>
                        <ul className="list-disc space-y-1 pl-4 text-sm">
                            {copy.unknown.map((line) => (
                                <li key={line}>{line}</li>
                            ))}
                        </ul>
                    </AlertDescription>
                </Alert>
            )}
        </div>
    )
}

function ConfirmRows({
    copy,
    pending,
    onClose,
    onConfirm,
}: {
    copy: DomainDialogCopy
    pending: boolean
    onClose: () => void
    onConfirm: () => void
}) {
    return (
        <DialogFooter>
            <Button variant="outline" onClick={onClose} disabled={pending}>
                Cancel
            </Button>
            <Button
                variant={
                    copy.confirmLabel === 'Remove domain'
                        ? 'destructive'
                        : 'default'
                }
                onClick={onConfirm}
                disabled={pending}
            >
                {pending ? 'Working…' : copy.confirmLabel}
            </Button>
        </DialogFooter>
    )
}

export function ChangePrimaryDomainDialog({
    target,
    currentPrimary,
    pending,
    onConfirm,
    onClose,
}: {
    target: DomainFacts
    currentPrimary: DomainFacts | null | undefined
    pending: boolean
    onConfirm: () => void
    onClose: () => void
}) {
    const copy = changePrimaryCopy({ target, currentPrimary })
    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{copy.title}</DialogTitle>
                    <DialogDescription>
                        The primary flag changes at once. Review the effect
                        before confirming.
                    </DialogDescription>
                </DialogHeader>
                <EffectList copy={copy} />
                <ConfirmRows
                    copy={copy}
                    pending={pending}
                    onClose={onClose}
                    onConfirm={onConfirm}
                />
            </DialogContent>
        </Dialog>
    )
}

export function RemoveDomainDialog({
    target,
    currentPrimary,
    otherDomains,
    pending,
    onConfirm,
    onClose,
}: {
    target: DomainFacts
    currentPrimary: DomainFacts | null | undefined
    otherDomains: DomainFacts[]
    pending: boolean
    onConfirm: () => void
    onClose: () => void
}) {
    const copy = removeDomainCopy({ target, currentPrimary, otherDomains })
    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent className="sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>{copy.title}</DialogTitle>
                    <DialogDescription>
                        Removing a domain is separate from the DNS records you
                        created for it.
                    </DialogDescription>
                </DialogHeader>
                <EffectList copy={copy} />
                <ConfirmRows
                    copy={copy}
                    pending={pending}
                    onClose={onClose}
                    onConfirm={onConfirm}
                />
            </DialogContent>
        </Dialog>
    )
}
