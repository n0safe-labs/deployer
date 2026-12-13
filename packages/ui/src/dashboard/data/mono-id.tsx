'use client'

import { cn } from '../lib/cn'
import { shortId } from '../lib/format/format'

import { CopyButton } from './copy-button'

/**
 * An id, hash or other machine string: always monospace, always copyable. IBM Plex Mono is for
 * this and nothing else. `short` shows the first 8 characters (or `short` characters) and keeps
 * the full value in the tooltip and in what gets copied.
 *
 * ```tsx
 * <MonoId value={release.id} short label="release id" />
 * ```
 */
export function MonoId({
    value,
    short = false,
    copy = true,
    label = 'id',
    className,
}: {
    value: string
    short?: boolean | number
    copy?: boolean
    label?: string
    className?: string
}) {
    const length = typeof short === 'number' ? short : 8
    const shown = short ? shortId(value, length) : value
    return (
        <span
            className={cn(
                'inline-flex min-w-0 max-w-full items-center gap-0.5',
                className
            )}
        >
            <code title={value} className="min-w-0 truncate font-mono text-sm">
                {shown}
            </code>
            {copy ? <CopyButton value={value} label={label} /> : null}
        </span>
    )
}
