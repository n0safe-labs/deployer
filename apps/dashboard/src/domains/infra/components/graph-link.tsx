'use client'

import { Button } from '@deployer/ui/dashboard'

import { AppLink } from '@/lib/nav/app-link'
import { Infrastructure } from '@/routes'

/**
 * The other half of the graph dashboards' "Open page": a page that exists in the model can always
 * be found on the map. `focus` is a node id from `domains/infra/types.ts` (`nodeIds`), so the two
 * screens cannot drift on how a thing is addressed.
 */
export function GraphLink({
    nodeId,
    label = 'Show in graph',
}: {
    nodeId: string
    label?: string
}) {
    return (
        <Button asChild size="sm" variant="quiet">
            <AppLink href={Infrastructure(undefined, { focus: nodeId })}>
                {label}
            </AppLink>
        </Button>
    )
}
