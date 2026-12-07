'use client'

import { X } from 'lucide-react'

import { cn } from '../lib/cn'

import { ALERT } from './alert-styles'

import type { AlertTone } from '../lib/types'
import type { ReactNode } from 'react'

/**
 * A full-width strip at the top of a page or panel for something that affects the whole view
 * ("Read-only while the API is upgrading"). Same word + icon rule as `InlineAlert`; square at the
 * edges so it reads as part of the page chrome. Pass `onDismiss` only when ignoring it is safe.
 */
export function Banner({
    tone = 'info',
    children,
    action,
    onDismiss,
    className,
}: {
    tone?: AlertTone
    children: ReactNode
    action?: ReactNode
    onDismiss?: () => void
    className?: string
}) {
    const style = ALERT[tone]
    const Icon = style.icon
    return (
        <div
            role={tone === 'danger' ? 'alert' : 'status'}
            className={cn(
                'flex flex-wrap items-center gap-x-3 gap-y-2 border-y px-4 py-2.5',
                style.box,
                className
            )}
        >
            <Icon
                aria-hidden
                className={cn('size-4 shrink-0', style.iconClass)}
            />
            <p className="min-w-0 flex-1">
                <span className="font-medium">{style.word}. </span>
                {children}
            </p>
            {action}
            {onDismiss ? (
                <button
                    type="button"
                    aria-label="Dismiss"
                    onClick={onDismiss}
                    className="text-muted-foreground hover:text-foreground hover:bg-background/60 -mr-1 grid size-8 place-items-center rounded-lg"
                >
                    <X aria-hidden className="size-4" />
                </button>
            ) : null}
        </div>
    )
}
