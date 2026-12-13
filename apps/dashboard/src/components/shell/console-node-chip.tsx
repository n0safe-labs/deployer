'use client'

import { Server } from 'lucide-react'

import type { ConsoleNodeSource } from '@/domains/console-node/hooks'
import { useConsoleNode } from '@/domains/console-node/hooks'
import { consoleNodePhrase } from '@/domains/console-node/model'
import { AppLink } from '@/lib/nav/app-link'
import { cn } from '@deployer/ui/dashboard'

const SHELL =
    'border-border bg-card text-muted-foreground inline-flex max-w-48 min-w-0 items-center gap-1.5 overflow-hidden rounded-md border px-2 py-1 text-xs'

/** Why the chip cannot name the node. Never a guessed name, never "All nodes". */
function unknownTitle(
    pending: boolean,
    unread: readonly ConsoleNodeSource[]
): string {
    if (pending) return 'Reading which node this console talks to.'
    if (unread.length === 2) {
        return 'The fleet and the node settings could not be read, so this console cannot name its node.'
    }
    if (unread.includes('fleet')) {
        return 'The fleet could not be read, so this console cannot name its node.'
    }
    if (unread.includes('settings')) {
        return 'The node settings could not be read, and the fleet has no node marked as this console.'
    }
    return 'The fleet has no node marked as this console.'
}

/**
 * The node this console runs on, named and linked to its Fleet page.
 *
 * Read-only on purpose: settings reads answer for the node that served the call, so there is
 * nothing to select. Without an answer it says "Console node" rather than inventing one.
 */
export function ConsoleNodeChip({ className }: { className?: string }) {
    const { resolution, name, href, pending, unread } = useConsoleNode()

    if (name !== null && href !== null) {
        return (
            <AppLink
                href={href}
                title={consoleNodePhrase(resolution)}
                aria-label={`This console runs on ${name}. Open the node.`}
                className={cn(
                    SHELL,
                    'hover:bg-muted hover:text-foreground focus-visible:ring-primary transition-colors focus-visible:ring-2 focus-visible:outline-none',
                    className
                )}
            >
                <Server aria-hidden className="size-3.5 shrink-0" />
                <span className="truncate">{name}</span>
            </AppLink>
        )
    }

    return (
        <span
            title={unknownTitle(pending, unread)}
            className={cn(SHELL, className)}
        >
            <Server aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">Console node</span>
        </span>
    )
}
