import { cn } from '../lib/cn'

import type { ReactNode, SyntheticEvent } from 'react'

/**
 * A `<form>` with the house rhythm (20px between fields) and browser validation switched off
 * (our `Field` errors replace it). Pair with `useFormState`; inside a sheet use `FormSheet`.
 */
export function Form({
    onSubmit,
    className,
    children,
}: {
    onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void
    className?: string
    children: ReactNode
}) {
    return (
        <form
            noValidate
            onSubmit={onSubmit}
            className={cn('space-y-5', className)}
        >
            {children}
        </form>
    )
}

/**
 * The button row at the end of a form: right-aligned from `sm`, stacked with the primary action
 * on top at phone width. Order the children Cancel then the primary action.
 */
export function FormActions({
    className,
    children,
}: {
    className?: string
    children: ReactNode
}) {
    return (
        <div
            className={cn(
                'flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end',
                className
            )}
        >
            {children}
        </div>
    )
}
