'use client'

import { Popover as PopoverPrimitive } from 'radix-ui'

import { cn } from '../lib/cn'

import type { ComponentProps } from 'react'

/** A small floating panel anchored to a button: filters, a quick edit, a help note. */
export const Popover = PopoverPrimitive.Root
/** Wrap the opening button with `asChild`. */
export const PopoverTrigger = PopoverPrimitive.Trigger
export const PopoverAnchor = PopoverPrimitive.Anchor
export const PopoverClose = PopoverPrimitive.Close

export function PopoverContent({
    className,
    align = 'start',
    sideOffset = 6,
    ...props
}: ComponentProps<typeof PopoverPrimitive.Content>) {
    return (
        <PopoverPrimitive.Portal>
            <PopoverPrimitive.Content
                align={align}
                sideOffset={sideOffset}
                collisionPadding={8}
                className={cn(
                    'bg-popover text-popover-foreground border-border data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 z-[60] w-72 max-w-[calc(100vw-1rem)] rounded-lg border p-4 outline-none',
                    className
                )}
                {...props}
            />
        </PopoverPrimitive.Portal>
    )
}
