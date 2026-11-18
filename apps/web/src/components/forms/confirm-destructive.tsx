'use client'

import { DecisionDialog } from './decision-dialog'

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
    /** May return a promise: the dialog stays open and shows the rejection inline. */
    onConfirm: () => void | Promise<void>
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
 * Kept name for the callers that already use it. The three tiers, the Cancel
 * focus, the pending lock and the inline failure all live in `DecisionDialog`.
 */
export function ConfirmDestructive(props: ConfirmDestructiveProps) {
    return (
        <DecisionDialog
            {...props}
            level={props.level ?? 'none'}
            typedValue={
                props.level === 'typed' ? props.typedValue : undefined
            }
        />
    )
}
