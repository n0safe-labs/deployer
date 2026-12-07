'use client'

import { cva, type VariantProps } from 'class-variance-authority'
import { Slot } from 'radix-ui'

import { cn } from '../lib/cn'
import { Spinner } from '../misc/spinner'

import type { ComponentProps, ReactNode } from 'react'

/**
 * The one button. Four weights, three sizes. Radius (8px) and the 2px focus ring come from the
 * tokens, so no call site styles them. Text is 14px in every size.
 *
 * - `primary`: THE action of the view; at most one per view.
 * - `secondary`: the default; a normal action.
 * - `quiet`: toolbars and tertiary actions; no border until hovered.
 * - `danger`: destructive, and only inside a confirm or on a clearly destructive control.
 */
export const buttonVariants = cva(
    'inline-flex shrink-0 items-center justify-center gap-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
    {
        variants: {
            variant: {
                primary:
                    'bg-primary text-primary-foreground hover:bg-primary/90',
                secondary:
                    'bg-card text-foreground border-input hover:bg-muted border',
                quiet: 'text-muted-foreground hover:bg-muted hover:text-foreground',
                danger: 'bg-destructive text-destructive-foreground hover:bg-destructive/90',
            },
            size: {
                sm: 'h-8 px-3',
                md: 'h-9 px-4',
                lg: 'h-10 px-5',
            },
        },
        defaultVariants: { variant: 'secondary', size: 'md' },
    }
)

export type ButtonVariantProps = VariantProps<typeof buttonVariants>

export interface ButtonProps
    extends ComponentProps<'button'>, ButtonVariantProps {
    /**
     * Render the single child as the button (`<Button asChild><Link href="/x">Go</Link></Button>`),
     * so the app passes its own link. `loading` and `iconStart` are ignored in this mode.
     */
    asChild?: boolean
    /** Busy: shows a spinner, disables the button, sets `aria-busy`. Keep the label. */
    loading?: boolean
    /** An icon before the label. */
    iconStart?: ReactNode
}

export function Button({
    variant,
    size,
    className,
    asChild = false,
    loading = false,
    iconStart,
    disabled,
    type = 'button',
    children,
    ...props
}: ButtonProps) {
    const classes = cn(buttonVariants({ variant, size }), className)

    if (asChild) {
        return (
            <Slot.Root
                className={classes}
                aria-disabled={disabled ? true : undefined}
                {...props}
            >
                {children}
            </Slot.Root>
        )
    }

    return (
        <button
            type={type}
            className={classes}
            disabled={disabled ?? loading}
            aria-busy={loading ? true : undefined}
            {...props}
        >
            {loading ? <Spinner /> : iconStart}
            {children}
        </button>
    )
}
