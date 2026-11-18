'use client'

import { Layers } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import { useDockerContainerGroupedList } from '@/domains/docker/hooks'

import { shortId } from '../../_utils/format'

const BASE_QUERY = { limit: 100, offset: 0 } as const

/**
 * Containers the engine reports as replicas of the same workload (the grouped
 * read's `replica_group` items). They are the same rows as the table below, only
 * grouped — nothing is inferred when the engine returns no group.
 */
export function ContainerReplicaGroups() {
    const grouped = useDockerContainerGroupedList({ query: BASE_QUERY }).data
    const groups = (grouped?.data ?? []).flatMap((item) =>
        item.kind === 'replica_group' ? [item] : []
    )

    if (groups.length === 0) return null

    return (
        <section
            aria-label="Replica groups"
            className="border-border/60 bg-muted/20 border-b px-3 py-2"
        >
            <p className="text-muted-foreground mb-1 flex items-center gap-1.5 text-xs font-medium">
                <Layers aria-hidden className="size-3.5" />
                Replica groups reported by the engine
            </p>
            <ul className="space-y-1">
                {groups.map((group) => (
                    <li
                        key={group.hash}
                        className="flex flex-wrap items-center gap-2 text-xs"
                    >
                        <code className="font-mono">
                            {shortId(group.hash, 10)}
                        </code>
                        <Badge variant="outline">
                            {group.containers.length} replicas
                        </Badge>
                        <span className="text-muted-foreground break-all">
                            {group.containers
                                .map((container) => container.name)
                                .join(', ')}
                        </span>
                    </li>
                ))}
            </ul>
        </section>
    )
}
