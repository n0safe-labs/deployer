'use client'

import { useId } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { cn } from '@/lib/utils'

export interface FormSaveBarProps {
    dirtyCount: number
    onSave: () => void
    onDiscard: () => void
    pending?: boolean
    /** Why Save is unavailable even with changes, e.g. a missing permission. */
    disabledReason?: string
    saveLabel?: string
    discardLabel?: string
    className?: string
}

/** Sticky commit point: dirty count, Discard and Save, with the reason disabled. */
export function FormSaveBar({
    dirtyCount,
    onSave,
    onDiscard,
    pending = false,
    disabledReason,
    saveLabel = 'Save changes',
    discardLabel = 'Discard',
    className,
}: FormSaveBarProps) {
    const reasonId = useId()
    const hasChanges = dirtyCount > 0

    return (
        <footer
            aria-label="Form actions"
            className={cn(
                'bg-background/95 supports-[backdrop-filter]:bg-background/80 sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 backdrop-blur',
                className
            )}
        >
            <p aria-live="polite" className="text-muted-foreground text-sm">
                {hasChanges
                    ? `${String(dirtyCount)} unsaved change${dirtyCount === 1 ? '' : 's'}`
                    : 'No unsaved changes'}
            </p>
            <div className="flex flex-wrap items-center justify-end gap-2">
                {disabledReason ? (
                    <p className="text-muted-foreground text-xs" id={reasonId}>
                        {disabledReason}
                    </p>
                ) : null}
                <Button
                    type="button"
                    variant="outline"
                    onClick={onDiscard}
                    disabled={pending || !hasChanges}
                >
                    {discardLabel}
                </Button>
                <Button
                    type="button"
                    onClick={onSave}
                    loading={pending}
                    disabled={pending || !hasChanges || Boolean(disabledReason)}
                    aria-describedby={disabledReason ? reasonId : undefined}
                >
                    {pending ? 'Saving…' : saveLabel}
                </Button>
            </div>
        </footer>
    )
}
