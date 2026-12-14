'use client'

import { AlertDialog as AlertDialogPrimitive } from 'radix-ui'
import { useState, type ReactNode, type SyntheticEvent } from 'react'

import { Button } from '../input/button'
import { Field } from '../input/field'
import { TextInput } from '../input/text-input'
import { cn } from '../lib/cn'
import { phraseMatches } from '../lib/confirm/confirm'

import { OVERLAY_CLASS, SURFACE_CLASS } from './dialog'

/**
 * Ask before something that is hard to undo. It is an `alertdialog`: clicking outside does not
 * dismiss it, and focus starts on Cancel.
 *
 * House rules, enforced by the API shape:
 * - `title` names the OBJECT ("Delete project api-gateway?"), never a bare "Are you sure?".
 * - `consequence` says what will happen ("Its 3 services and 41 releases are removed. This
 *   cannot be undone.").
 * - `confirmLabel` is the verb on the button ("Delete project"), never "OK" or "Yes".
 * - The cancel button always says "Cancel" and is not configurable.
 * - `confirmPhrase` adds type-to-confirm for the worst cases: the button unlocks when the name
 *   is typed.
 *
 * `onConfirm` may be async: the button shows a spinner and the dialog closes when it resolves.
 * If it throws, the dialog stays open; report the failure from the mutation (a toast).
 */
export function ConfirmDialog({
    open,
    onOpenChange,
    title,
    consequence,
    confirmLabel,
    onConfirm,
    destructive = true,
    confirmPhrase,
    pending = false,
    children,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    title: string
    consequence: ReactNode
    confirmLabel: string
    onConfirm: () => unknown
    /** Red confirm button. Default true: use `false` for a heavy but not destructive action. */
    destructive?: boolean
    /** Type-to-confirm text, usually the object's name. */
    confirmPhrase?: string
    /** For a mutation you own; the dialog also tracks an async `onConfirm` by itself. */
    pending?: boolean
    /** Extra detail under the consequence. */
    children?: ReactNode
}) {
    return (
        <AlertDialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
            <AlertDialogPrimitive.Portal>
                <AlertDialogPrimitive.Overlay className={OVERLAY_CLASS} />
                <AlertDialogPrimitive.Content
                    className={cn(
                        SURFACE_CLASS,
                        /* Centred (see DialogContent): physical centering is direction-symmetric. */
                        'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col rounded-lg duration-150'
                    )}
                >
                    <ConfirmBody
                        title={title}
                        consequence={consequence}
                        confirmLabel={confirmLabel}
                        onConfirm={onConfirm}
                        onDone={() => {
                            onOpenChange(false)
                        }}
                        destructive={destructive}
                        confirmPhrase={confirmPhrase}
                        pending={pending}
                    >
                        {children}
                    </ConfirmBody>
                </AlertDialogPrimitive.Content>
            </AlertDialogPrimitive.Portal>
        </AlertDialogPrimitive.Root>
    )
}

/** Lives inside the content so its state (typed phrase, busy) resets every time it opens. */
function ConfirmBody({
    title,
    consequence,
    confirmLabel,
    onConfirm,
    onDone,
    destructive,
    confirmPhrase,
    pending,
    children,
}: {
    title: string
    consequence: ReactNode
    confirmLabel: string
    onConfirm: () => unknown
    onDone: () => void
    destructive: boolean
    confirmPhrase: string | undefined
    pending: boolean
    children: ReactNode
}) {
    const [typed, setTyped] = useState('')
    const [busy, setBusy] = useState(false)
    const working = busy || pending
    const unlocked = phraseMatches(typed, confirmPhrase)

    async function submit(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        if (!unlocked || working) return
        setBusy(true)
        try {
            await onConfirm()
            onDone()
        } catch {
            // The caller reports the failure; the dialog stays open so nothing is lost.
        } finally {
            setBusy(false)
        }
    }

    return (
        <form
            onSubmit={(event) => {
                void submit(event)
            }}
            className="flex min-h-0 flex-col"
        >
            <div className="space-y-3 overflow-y-auto px-6 pt-6 pb-4">
                <AlertDialogPrimitive.Title className="font-display text-xl leading-7 font-semibold">
                    {title}
                </AlertDialogPrimitive.Title>
                <AlertDialogPrimitive.Description asChild>
                    <div className="text-muted-foreground space-y-2">
                        <p>{consequence}</p>
                        {children}
                    </div>
                </AlertDialogPrimitive.Description>
                {confirmPhrase !== undefined ? (
                    <Field label={`Type ${confirmPhrase} to confirm`}>
                        <TextInput
                            mono
                            value={typed}
                            onChange={(event) => {
                                setTyped(event.target.value)
                            }}
                            autoComplete="off"
                            autoCapitalize="off"
                            spellCheck={false}
                        />
                    </Field>
                ) : null}
            </div>
            <div className="border-border flex flex-col-reverse gap-2 border-t px-6 py-4 sm:flex-row sm:justify-end">
                <AlertDialogPrimitive.Cancel asChild>
                    <Button disabled={working}>Cancel</Button>
                </AlertDialogPrimitive.Cancel>
                <Button
                    type="submit"
                    variant={destructive ? 'danger' : 'primary'}
                    loading={working}
                    disabled={!unlocked}
                >
                    {confirmLabel}
                </Button>
            </div>
        </form>
    )
}
