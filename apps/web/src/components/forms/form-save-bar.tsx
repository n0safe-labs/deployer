'use client'

import { useEffect, useId } from 'react'

import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { cn } from '@/lib/utils'

export interface FormFieldError {
    /** The control's id — the same id passed to `FormField`. */
    id: string
    /** The field's label, so the summary names it. */
    label: string
    message: string
}

export interface FormSaveBarProps {
    dirtyCount: number
    onSave: () => void
    onDiscard: () => void
    pending?: boolean
    /** Why Save is unavailable even with changes, e.g. a missing permission. */
    disabledReason?: string
    /** Invalid fields, from client validation or the server. First one takes focus. */
    invalidFields?: readonly FormFieldError[]
    saveLabel?: string
    pendingLabel?: string
    discardLabel?: string
    className?: string
}

function focusField(id: string) {
    document.getElementById(id)?.focus()
}

/** Sticky commit point: dirty count, Discard and Save, with the reason disabled. */
export function FormSaveBar({
    dirtyCount,
    onSave,
    onDiscard,
    pending = false,
    disabledReason,
    invalidFields = [],
    saveLabel = 'Save changes',
    pendingLabel = 'Saving…',
    discardLabel = 'Discard',
    className,
}: FormSaveBarProps) {
    const reasonId = useId()
    const hasChanges = dirtyCount > 0
    const firstInvalidId = invalidFields[0]?.id

    // A save that fails validation moves the operator to the first bad field.
    useEffect(() => {
        if (firstInvalidId) focusField(firstInvalidId)
    }, [firstInvalidId])

    return (
        <footer
            aria-label="Form actions"
            className={cn(
                'bg-background/95 supports-[backdrop-filter]:bg-background/80 sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 backdrop-blur',
                className
            )}
        >
            {invalidFields.length > 0 ? (
                <div role="alert" className="text-destructive w-full text-xs">
                    <p>
                        {String(invalidFields.length)} field
                        {invalidFields.length === 1 ? '' : 's'} need
                        {invalidFields.length === 1 ? 's' : ''} attention
                    </p>
                    <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                        {invalidFields.map((field) => (
                            <li key={field.id}>
                                <button
                                    type="button"
                                    className="underline underline-offset-2"
                                    onClick={() => {
                                        focusField(field.id)
                                    }}
                                >
                                    {field.label}: {field.message}
                                </button>
                            </li>
                        ))}
                    </ul>
                </div>
            ) : null}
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
                    {pending ? pendingLabel : saveLabel}
                </Button>
            </div>
        </footer>
    )
}
