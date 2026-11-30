'use client'

import { ArrowUpRight, Container, Globe, Server } from 'lucide-react'
import Link from 'next/link'

import { cn } from '@/lib/utils'

import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export interface OneLinerRow {
    key: string
    label: ReactNode
    /** A route; the tile is a link. */
    href?: string
    /** Set when the read failed: the tile says "not checked" and retries. */
    onRetry?: () => void
}

const ICON: Record<string, LucideIcon> = {
    fleet: Server,
    edge: Globe,
    engine: Container,
}

const TILE =
    'bg-card border-border/60 flex min-h-14 items-center gap-3 rounded-xl border px-4 py-3 text-sm shadow-sm'

/**
 * The platform tiles — fleet, edge and engine as links.
 *
 * Each tile renders only when its own read answered; a failed read says
 * `not checked` and offers the retry instead of falling back to `0`, and an
 * absent object drops the tile entirely.
 */
export function OneLiners({ rows }: { rows: readonly OneLinerRow[] }) {
    if (rows.length === 0) return null
    return (
        <nav
            aria-label="Platform"
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
        >
            {rows.map((row) => {
                const Icon = ICON[row.key] ?? Server
                const icon = (
                    <span
                        aria-hidden
                        className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-lg"
                    >
                        <Icon className="size-4" />
                    </span>
                )

                if (row.href !== undefined) {
                    return (
                        <Link
                            key={row.key}
                            href={row.href}
                            className={cn(
                                TILE,
                                'group hover:bg-muted/40 focus-visible:outline-ring transition-colors focus-visible:outline-2'
                            )}
                        >
                            {icon}
                            <span className="min-w-0 flex-1 font-medium">
                                {row.label}
                            </span>
                            <ArrowUpRight
                                className="text-muted-foreground group-hover:text-foreground size-4 shrink-0 transition-colors"
                                aria-hidden
                            />
                        </Link>
                    )
                }

                if (row.onRetry !== undefined) {
                    return (
                        <div key={row.key} className={cn(TILE, 'border-dashed')}>
                            {icon}
                            <span className="text-muted-foreground min-w-0 flex-1">
                                {row.label}
                            </span>
                            <button
                                type="button"
                                onClick={row.onRetry}
                                className="text-foreground hover:bg-muted focus-visible:outline-ring shrink-0 rounded-md px-2 py-1 text-xs font-medium focus-visible:outline-2"
                            >
                                retry
                            </button>
                        </div>
                    )
                }

                return (
                    <div key={row.key} className={TILE}>
                        {icon}
                        <span className="text-muted-foreground min-w-0 flex-1">
                            {row.label}
                        </span>
                    </div>
                )
            })}
        </nav>
    )
}
