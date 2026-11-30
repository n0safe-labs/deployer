'use client'

import { Network, Server } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

/**
 * ScopeLabel — makes the node-vs-mesh distinction explicit on every page.
 *
 * Every dashboard section is either:
 *  - **Mesh** (the single mesh-wide tenant): projects, services, domains,
 *    configuration defaults — data that spans all nodes.
 *  - **Node** (a single node): deployments, docker, per-node configuration.
 *
 * Render one at the top of each page so the operator always knows which
 * scope they are operating in.
 */
export function ScopeLabel({
    scope,
    nodeName,
}: {
    scope: 'mesh' | 'node'
    nodeName?: string
}) {
    if (scope === 'node') {
        return (
            <Badge variant="secondary" className="gap-1.5 font-normal">
                <Server aria-hidden className="size-4" />
                Node{nodeName ? ` · ${nodeName}` : ''}
            </Badge>
        )
    }

    return (
        <Badge variant="outline" className="gap-1.5 font-normal">
            <Network aria-hidden className="size-4" />
            Mesh
        </Badge>
    )
}
