'use client'

import { cn } from '../lib/cn'

import { CopyButton } from './copy-button'

/**
 * A block of machine text: a command, a config file, a certificate. Monospace, scrolls inside
 * itself (never widens the page), and has a copy button. For streaming output use `LogViewer`.
 *
 * ```tsx
 * <CodeBlock label="Install command" code="curl -fsSL https://… | sh" />
 * ```
 */
export function CodeBlock({
    code,
    label,
    wrap = false,
    copy = true,
    maxHeight = '24rem',
    className,
}: {
    code: string
    /** Names the block for screen readers and the copy button. */
    label: string
    wrap?: boolean
    copy?: boolean
    maxHeight?: string
    className?: string
}) {
    return (
        <div className={cn('border-border bg-muted/50 relative rounded-lg border', className)}>
            <pre
                tabIndex={0}
                aria-label={label}
                style={{ maxHeight }}
                className={cn(
                    'overflow-auto p-4 pr-12 font-mono text-sm leading-5',
                    wrap ? 'break-words whitespace-pre-wrap' : 'whitespace-pre'
                )}
            >
                <code>{code}</code>
            </pre>
            {copy ? (
                <div className="absolute top-2 right-2">
                    <CopyButton value={code} label={label.toLowerCase()} />
                </div>
            ) : null}
        </div>
    )
}
