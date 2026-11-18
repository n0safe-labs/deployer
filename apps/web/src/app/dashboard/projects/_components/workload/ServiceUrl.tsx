'use client'

import { ExternalLink } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import { cn } from '@/lib/utils'

import type {
    ServiceUrlSource,
    ServiceUrlState,
} from '../../_utils/service-url'

/** Why the URL exists, so a lane-derived host is never mistaken for a custom domain. */
const SOURCE_LABEL: Record<
    Exclude<ServiceUrlSource, 'deployment'>,
    { label: string; hint: string }
> = {
    public: {
        label: 'public lane',
        hint: 'Derived from the ingress lanes: <service>-<project>.<public lane domain>.',
    },
    private: {
        label: 'private lane',
        hint: 'Derived from the ingress lanes: <service>-<project>.<private lane domain>. Mesh members only.',
    },
    local: {
        label: 'local lane',
        hint: 'Derived from the ingress lanes: <service>-<project>.<local lane domain>. Only reachable on the node.',
    },
}

/**
 * The service URL and an Open link, or the explicit "No public URL yet" state
 * with its reason. Shared by the service page, the deployment row and the
 * deployment detail so all three tell the same story.
 */
export function ServiceUrl({
    state,
    className,
}: {
    state: ServiceUrlState
    className?: string
}) {
    if (state.url === null) {
        return (
            <span className={cn('text-muted-foreground text-xs', className)}>
                {state.reason}
            </span>
        )
    }
    return (
        <span
            className={cn(
                'inline-flex flex-wrap items-center gap-1.5',
                className
            )}
        >
            <a
                href={state.url}
                target="_blank"
                rel="noopener noreferrer"
                title={state.url}
                className="text-primary inline-flex items-center gap-1 font-mono text-xs hover:underline"
            >
                {state.url.replace(/^https?:\/\//, '')}
                <ExternalLink className="size-3 shrink-0" aria-hidden />
                <span className="sr-only">(opens in a new tab)</span>
            </a>
            {state.source === 'deployment' ? null : (
                <Badge
                    variant="outline"
                    className="text-[10px]"
                    title={SOURCE_LABEL[state.source].hint}
                >
                    {SOURCE_LABEL[state.source].label}
                </Badge>
            )}
        </span>
    )
}
