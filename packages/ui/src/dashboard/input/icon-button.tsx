'use client'

import { Slot } from 'radix-ui'

import { cn } from '../lib/cn'
import { Tooltip } from '../overlay/tooltip'

import { buttonVariants, type ButtonVariantProps } from './button'

import type { ComponentProps } from 'react'

export interface IconButtonProps
    extends
        Omit<ComponentProps<'button'>, 'aria-label' | 'size'>,
        Pick<ButtonVariantProps, 'variant'> {
    /** Required: an icon has no text. It is also the tooltip. */
    'aria-label': string
    size?: 'sm' | 'md'
    /** Show `aria-label` as a tooltip on hover and focus. Default true. */
    tooltip?: boolean
    asChild?: boolean
}

/**
 * A square button holding one icon: `<IconButton aria-label="Refresh"><RefreshCw /></IconButton>`.
 * The icon is sized by the button; do not pass a size.
 */
export function IconButton({
    variant = 'quiet',
    size = 'md',
    tooltip = true,
    asChild = false,
    className,
    type = 'button',
    children,
    ...props
}: IconButtonProps) {
    const classes = cn(
        buttonVariants({ variant }),
        size === 'sm' ? 'size-8 px-0' : 'size-9 px-0',
        className
    )
    const button = asChild ? (
        <Slot.Root className={classes} {...props}>
            {children}
        </Slot.Root>
    ) : (
        <button type={type} className={classes} {...props}>
            {children}
        </button>
    )
    return tooltip ? (
        <Tooltip content={props['aria-label']}>{button}</Tooltip>
    ) : (
        button
    )
}
