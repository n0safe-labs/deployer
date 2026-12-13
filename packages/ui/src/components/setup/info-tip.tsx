'use client'

import { Info } from 'lucide-react'
import { useState, type ReactElement, type ReactNode } from 'react'

import {
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger,
} from '@n0safe-labs/ui/components/shadcn/tooltip'
import { cn } from '@n0safe-labs/ui/lib/utils'

/**
 * The wizard's way of keeping a screen short: the sentence that explains a
 * choice lives behind a small (i) instead of under every heading and field.
 *
 * It opens on hover, on keyboard focus (Tab to it), and on tap, so the detail is
 * reachable without a mouse. It never carries the ONLY copy of something the
 * operator must read to avoid a mistake: warnings stay on screen.
 */
export function InfoTip({
    children,
    label = 'More information',
    side = 'top',
    className,
}: {
    children: ReactNode
    /** The accessible name of the (i) button. */
    label?: string
    side?: 'top' | 'right' | 'bottom' | 'left'
    className?: string
}) {
    // Controlled so a TAP works: Radix opens a tooltip on hover and focus, and a
    // touch screen delivers neither reliably. On a coarse pointer (a finger) the
    // click toggles it; with a mouse the click is left to hover.
    const [open, setOpen] = useState(false)
    return (
        <TooltipProvider delayDuration={120}>
            <Tooltip open={open} onOpenChange={setOpen}>
                <TooltipTrigger asChild>
                    <button
                        type="button"
                        aria-label={label}
                        // Inside a <label> or a form the click must not submit,
                        // focus a neighbouring input, or toggle a parent.
                        onClick={(event) => {
                            event.preventDefault()
                            event.stopPropagation()
                            if (
                                typeof window !== 'undefined' &&
                                window.matchMedia('(pointer: coarse)').matches
                            ) {
                                setOpen((value) => !value)
                            }
                        }}
                        className={cn(
                            // `before:` widens the touch target to ~32px without
                            // changing the visual size of the icon.
                            'text-muted-foreground/70 hover:text-foreground focus-visible:ring-ring relative inline-flex size-5 shrink-0 items-center justify-center rounded-full transition-colors before:absolute before:-inset-1.5 focus-visible:ring-2 focus-visible:outline-none',
                            className
                        )}
                    >
                        <Info className="size-3.5" aria-hidden="true" />
                    </button>
                </TooltipTrigger>
                <TooltipContent
                    side={side}
                    className="max-w-72 flex-col items-start gap-1 py-2 text-start leading-relaxed"
                >
                    {children}
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    )
}

/**
 * Hover text on an element that is already interactive (a card, a button), so
 * the card can show a title and a short label while the full description sits
 * behind it. The trigger is the child itself: no extra control to tab through.
 */
export function Tip({
    content,
    children,
    side = 'top',
}: {
    content: ReactNode
    children: ReactElement
    side?: 'top' | 'right' | 'bottom' | 'left'
}) {
    return (
        <TooltipProvider delayDuration={300}>
            <Tooltip>
                <TooltipTrigger asChild>{children}</TooltipTrigger>
                <TooltipContent
                    side={side}
                    className="max-w-72 flex-col items-start gap-1 py-2 text-start leading-relaxed"
                >
                    {content}
                </TooltipContent>
            </Tooltip>
        </TooltipProvider>
    )
}
