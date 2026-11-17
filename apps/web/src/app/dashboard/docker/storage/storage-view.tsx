'use client'

import { z } from 'zod'

import { useSafeQueryParamStatesFromZod } from '@n0safe-labs/use-safe-query-param-states-from-zod'

import { cn } from '@/lib/utils'

import { DockerNetworksView } from './networks-view'
import { DockerVolumesView } from './volumes-view'

const STORAGE_QUERY_SCHEMA = z.object({
    kind: z.enum(['networks', 'volumes']).default('networks'),
})

const KINDS = [
    { value: 'networks', label: 'Networks' },
    { value: 'volumes', label: 'Volumes' },
] as const

/**
 * Docker storage — one route, two object lists. `?kind=` is the only state this
 * wrapper owns; each list keeps its own filters in the URL (same keys as before,
 * they never mount together).
 */
export function DockerStorageView() {
    const [query, setQuery] =
        useSafeQueryParamStatesFromZod(STORAGE_QUERY_SCHEMA)

    return (
        <div className="space-y-4">
            <nav aria-label="Storage kind" className="flex items-center gap-1">
                {KINDS.map((kind) => {
                    const active = query.kind === kind.value
                    return (
                        <button
                            key={kind.value}
                            type="button"
                            aria-current={active ? 'page' : undefined}
                            onClick={() => setQuery({ kind: kind.value })}
                            className={cn(
                                'focus-visible:ring-ring inline-flex h-8 shrink-0 items-center rounded-lg px-3 text-sm font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:outline-none',
                                active
                                    ? 'bg-primary/10 text-primary ring-primary/20 ring-1'
                                    : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                            )}
                        >
                            {kind.label}
                        </button>
                    )
                })}
            </nav>

            {query.kind === 'volumes' ? (
                <DockerVolumesView />
            ) : (
                <DockerNetworksView />
            )}
        </div>
    )
}
