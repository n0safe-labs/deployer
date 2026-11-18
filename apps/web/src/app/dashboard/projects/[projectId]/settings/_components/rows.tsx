import { cn } from '@/lib/utils'

import type { ReactNode } from 'react'

/** A section's heading line: what it changes, and (optionally) its one action. */
export function SectionHead({
    id,
    title,
    description,
    actions,
}: {
    /** The section's `aria-labelledby` target. */
    id?: string
    title: string
    description: ReactNode
    actions?: ReactNode
}) {
    return (
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
            <div className="min-w-0 space-y-1">
                <h2 id={id} className="text-base font-semibold">
                    {title}
                </h2>
                <p className="text-muted-foreground max-w-prose text-sm">
                    {description}
                </p>
            </div>
            {actions === undefined ? null : (
                <div className="flex flex-wrap items-center gap-2">
                    {actions}
                </div>
            )}
        </div>
    )
}

/** Hairline-separated rows. A settings section is rows, never a card. */
export function Rows({
    children,
    className,
}: {
    children: ReactNode
    className?: string
}) {
    return (
        <div
            className={cn(
                'divide-border/60 border-border/60 divide-y border-y',
                className
            )}
        >
            {children}
        </div>
    )
}

export function ReadRows({ children }: { children: ReactNode }) {
    return (
        <dl className="divide-border/60 border-border/60 divide-y border-y">
            {children}
        </dl>
    )
}

/** One label/value row: the value is the fact, the hint says where it lives. */
export function ReadRow({
    label,
    value,
    hint,
    action,
    mono = false,
}: {
    label: string
    value: ReactNode
    hint?: ReactNode
    action?: ReactNode
    mono?: boolean
}) {
    return (
        <div className="grid gap-1 py-3 sm:grid-cols-[10rem_1fr] sm:items-baseline sm:gap-4">
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                <span
                    className={cn(
                        'min-w-0 break-words',
                        mono && 'font-mono text-xs'
                    )}
                >
                    {value}
                </span>
                {hint === undefined ? null : (
                    <span className="text-muted-foreground">{hint}</span>
                )}
                {action}
            </dd>
        </div>
    )
}

/** One editable row. The control keeps `FormField`'s label/hint/error geometry. */
export function FieldRow({ children }: { children: ReactNode }) {
    return <div className="py-3">{children}</div>
}
