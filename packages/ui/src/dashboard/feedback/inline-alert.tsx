import { cn } from '../lib/cn'

import { ALERT } from './alert-styles'

import type { AlertTone } from '../lib/types'
import type { ReactNode } from 'react'

/**
 * A message that belongs to the content around it. It states its kind twice, in a word and an
 * icon (colour only reinforces it): `info` is a note, `warn` something to check, `danger` what
 * broke. Errors say what broke and what to try; they never apologise.
 *
 * `danger` and `warn` are announced (`role="alert"` / `status`); `info` is not.
 */
export function InlineAlert({
    tone = 'info',
    title,
    children,
    action,
    className,
}: {
    tone?: AlertTone
    /** Defaults to the tone's word ("Note", "Warning", "Problem"). */
    title?: string
    children?: ReactNode
    /** A button or link, e.g. "Try again". */
    action?: ReactNode
    className?: string
}) {
    const style = ALERT[tone]
    const Icon = style.icon
    return (
        <div
            role={
                tone === 'danger'
                    ? 'alert'
                    : tone === 'warn'
                      ? 'status'
                      : undefined
            }
            className={cn(
                'flex items-start gap-3 rounded-lg border px-4 py-3',
                style.box,
                className
            )}
        >
            <Icon
                aria-hidden
                className={cn('mt-0.5 size-4 shrink-0', style.iconClass)}
            />
            <div className="min-w-0 flex-1 space-y-1">
                <p className="font-medium">{title ?? style.word}</p>
                {children ? (
                    <div className="text-muted-foreground">{children}</div>
                ) : null}
            </div>
            {action ? <div className="shrink-0">{action}</div> : null}
        </div>
    )
}
