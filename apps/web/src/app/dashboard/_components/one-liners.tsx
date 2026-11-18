'use client'

import { ArrowUpRight } from 'lucide-react'
import Link from 'next/link'

import type { ReactNode } from 'react'

export interface OneLinerRow {
    key: string
    label: ReactNode
    /** A route; the line is a link, never a panel. */
    href?: string
    /** Set when the read failed: the line says "not checked" and retries. */
    onRetry?: () => void
}

/**
 * The one-liner row — platform facts as links, not panels.
 *
 * Each line renders only when its own read answered; a failed read says
 * `not checked` and offers the retry instead of falling back to `0`, and an
 * absent object drops the line entirely. One horizontal scroll on narrow
 * screens keeps it a single hairline row.
 */
export function OneLiners({ rows }: { rows: readonly OneLinerRow[] }) {
    if (rows.length === 0) return null
    return (
        <nav
            aria-label="Platform"
            className="border-border/60 flex items-center gap-x-5 overflow-x-auto border-y px-3 py-2.5 text-xs whitespace-nowrap"
        >
            {rows.map((row) => (
                <span key={row.key} className="flex shrink-0 items-center">
                    {row.href !== undefined ? (
                        <Link
                            href={row.href}
                            className="hover:text-foreground focus-visible:outline-ring inline-flex items-center gap-0.5 focus-visible:outline-2"
                        >
                            {row.label}
                            <ArrowUpRight
                                className="text-muted-foreground size-4"
                                aria-hidden
                            />
                        </Link>
                    ) : row.onRetry !== undefined ? (
                        <button
                            type="button"
                            onClick={row.onRetry}
                            className="text-muted-foreground hover:text-foreground focus-visible:outline-ring underline underline-offset-4 focus-visible:outline-2"
                        >
                            {row.label} — retry
                        </button>
                    ) : (
                        <span className="text-muted-foreground">{row.label}</span>
                    )}
                </span>
            ))}
        </nav>
    )
}
