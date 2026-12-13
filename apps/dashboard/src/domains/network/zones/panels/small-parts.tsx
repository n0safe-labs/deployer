'use client'

import { Button, CopyButton, InlineAlert, MonoId } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'

import type { ZoneUse } from '../models/zone-model'

/** A read that could not be made, in words, with the retry beside it. Never drawn as an empty list. */
export function CouldNotRead({
    what,
    detail,
    onRetry,
}: {
    /** What was being read, lowercase: `zones`, `records`. */
    what: string
    /** What the provider said, when it said anything. */
    detail: string | null | undefined
    onRetry: () => void
}) {
    return (
        <InlineAlert
            tone="warn"
            title={`Could not read ${what}: ${detail === null || detail === undefined || detail === '' ? 'the provider did not answer' : detail}`}
            action={
                <Button size="sm" onClick={onRetry}>
                    Try again
                </Button>
            }
        >
            This is not the same as there being none.
        </InlineAlert>
    )
}

/** The name servers of a zone: one line each with its own copy button, or the whole list inline. */
export function NameServers({
    servers,
    inline = false,
}: {
    servers: readonly string[]
    inline?: boolean
}) {
    if (servers.length === 0) {
        return <span className="text-muted-foreground">None reported</span>
    }
    if (inline) {
        return (
            <span className="inline-flex max-w-full items-center gap-0.5">
                <span className="font-mono text-sm break-all">
                    {servers.join(', ')}
                </span>
                <CopyButton value={servers.join('\n')} label="name servers" />
            </span>
        )
    }
    return (
        <ul className="space-y-0.5">
            {servers.map((server) => (
                <li key={server}>
                    <MonoId value={server} label="name server" />
                </li>
            ))}
        </ul>
    )
}

/**
 * The groups that use a zone, as links to their domain settings. `status` says whether the groups
 * could be read at all: an unread tree is "not checked", never "no group".
 */
export function UsedBy({
    uses,
    status,
    max = 2,
}: {
    uses: readonly ZoneUse[]
    status: 'loading' | 'error' | 'ready'
    /** How many to name before "and 3 more"; 0 names them all. */
    max?: number
}) {
    if (status === 'loading') {
        return <span className="text-muted-foreground">Reading the groups</span>
    }
    if (status === 'error') {
        return (
            <span className="text-muted-foreground">
                Not checked: the groups could not be read
            </span>
        )
    }
    if (uses.length === 0) {
        return <span className="text-muted-foreground">No group</span>
    }
    const shown = max === 0 ? uses : uses.slice(0, max)
    const more = uses.length - shown.length
    return (
        <ul className="space-y-0.5">
            {shown.map((use) => (
                <li key={use.groupId}>
                    <AppLink
                        href={use.href}
                        className="text-primary font-medium hover:underline"
                    >
                        {use.groupName}
                    </AppLink>
                    {use.domain === '' ? null : (
                        <span className="text-muted-foreground font-mono text-xs">
                            {' '}
                            {use.domain}
                        </span>
                    )}
                </li>
            ))}
            {more > 0 ? (
                <li className="text-muted-foreground text-sm">{`and ${String(more)} more`}</li>
            ) : null}
        </ul>
    )
}
