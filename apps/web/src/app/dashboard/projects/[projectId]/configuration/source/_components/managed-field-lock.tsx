'use client'

import { Lock } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { cn } from '@n0safe-labs/ui/lib/utils'

/**
 * "Managed by file" lock for a field the config repository owns.
 *
 * The API says WHICH fields the file owns (`managedFields`); this marks them
 * and shows the declaring file. It is presentation only — the API is the
 * boundary and refuses a write to a locked field on its own.
 */
export function ManagedFieldLock({
    field,
    source,
    value,
    className,
}: {
    field: string
    source: string
    value?: string | null
    className?: string
}) {
    return (
        <div
            className={cn(
                'flex items-center justify-between gap-3 rounded-md border border-dashed px-3 py-2',
                className
            )}
        >
            <div className="min-w-0">
                <p className="truncate font-mono text-xs">{field}</p>
                {value ? (
                    <p className="text-muted-foreground truncate text-xs">
                        {value}
                    </p>
                ) : null}
            </div>
            <Badge
                variant="outline"
                className="shrink-0 gap-1"
                title={`Declared in ${source}`}
            >
                <Lock aria-hidden />
                {source}
            </Badge>
        </div>
    )
}

/** Compact lock marker for a single value the file owns. */
export function FileManagedBadge({ source }: { source: string }) {
    return (
        <Badge
            variant="outline"
            className="gap-1"
            title={`Declared in ${source}`}
        >
            <Lock aria-hidden />
            Managed by file
        </Badge>
    )
}
