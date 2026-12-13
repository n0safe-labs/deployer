'use client'

import { Tooltip as TooltipPrimitive } from 'radix-ui'

import { cn } from '../lib/cn'

import type { ReactNode } from 'react'

/**
 * A short label for an icon or a truncated value. Not a place for anything the user needs in
 * order to act: tooltips do not exist on touch and are easy to miss. The trigger must be
 * focusable (a button or link), so keyboard users get the same label on focus.
 *
 * Self-contained: it brings its own provider, so it works anywhere.
 */
export function Tooltip({
    content,
    children,
    side = 'top',
    align = 'center',
    delayDuration = 400,
    className,
}: {
    content: ReactNode
    /** One focusable element. */
    children: ReactNode
    /** Radix placement relative to the trigger (physical); `align` below is the logical one. */
    side?: 'top' | 'right' | 'bottom' | 'left'
    align?: 'start' | 'center' | 'end'
    delayDuration?: number
    className?: string
}) {
    return (
        <TooltipPrimitive.Provider
            delayDuration={delayDuration}
            skipDelayDuration={200}
        >
            <TooltipPrimitive.Root>
                <TooltipPrimitive.Trigger asChild>
                    {children}
                </TooltipPrimitive.Trigger>
                <TooltipPrimitive.Portal>
                    <TooltipPrimitive.Content
                        side={side}
                        align={align}
                        sideOffset={6}
                        collisionPadding={8}
                        className={cn(
                            'bg-foreground text-background z-[60] max-w-xs rounded-lg px-2 py-1 text-xs leading-4 font-medium',
                            'data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0',
                            className
                        )}
                    >
                        {content}
                    </TooltipPrimitive.Content>
                </TooltipPrimitive.Portal>
            </TooltipPrimitive.Root>
        </TooltipPrimitive.Provider>
    )
}
