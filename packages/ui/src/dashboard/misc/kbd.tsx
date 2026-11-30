import type { ComponentProps } from 'react'

import { cn } from '../lib/cn'

/** One key cap. */
export function Kbd({ className, ...props }: ComponentProps<'kbd'>) {
    return (
        <kbd
            className={cn(
                'border-border bg-muted text-muted-foreground inline-flex h-5 min-w-5 items-center justify-center rounded-md border px-1 text-xs leading-none font-medium',
                className
            )}
            {...props}
        />
    )
}

/** A shortcut, one cap per key: `<Shortcut keys={['⌘', 'K']} />`. */
export function Shortcut({
    keys,
    className,
}: {
    keys: readonly string[]
    className?: string
}) {
    return (
        <span className={cn('inline-flex items-center gap-1', className)}>
            {keys.map((key) => (
                <Kbd key={key}>{key}</Kbd>
            ))}
        </span>
    )
}
