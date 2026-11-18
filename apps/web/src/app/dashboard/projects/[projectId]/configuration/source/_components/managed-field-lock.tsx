'use client'

import { Lock } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { cn } from '@n0safe-labs/ui/lib/utils'

/**
 * "Managed by file" lock for one resource the applied manifest owns.
 *
 * The API says WHICH fields the file owns (`configRepo.managed`); this marks
 * them. Presentation only — the services refuse a UI write to a locked field
 * on their own.
 */
export function ManagedFieldLock({
    resource,
    name,
    fields,
    className,
}: {
    resource: string
    name: string
    fields: readonly string[]
    className?: string
}) {
    return (
        <div
            className={cn(
                'flex flex-wrap items-center justify-between gap-3 rounded-md border border-dashed px-3 py-2',
                className
            )}
        >
            <div className="flex min-w-0 items-center gap-2">
                <Badge variant="outline" className="shrink-0 gap-1">
                    <Lock aria-hidden />
                    {resource}
                </Badge>
                <span className="truncate font-mono text-xs">{name}</span>
            </div>
            {fields.length > 0 ? (
                <span className="text-muted-foreground truncate text-xs">
                    {fields.join(', ')}
                </span>
            ) : null}
        </div>
    )
}
