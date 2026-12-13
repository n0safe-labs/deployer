import { Layers } from 'lucide-react'

import { Badge } from '@deployer/ui/dashboard'

import {
    ALL_NODES_SCOPE,
    scopeDescription,
    scopeLabel,
    type NodeScope,
} from '@/domains/fleet/models/scope-model'

/**
 * The scope a page is showing, named. Read-only on purpose: the interactive selector waits for
 * the mesh scope contract to expose `scope/nodeIds`; this chip only names the current static
 * scope, so it is not a button and opens nothing.
 */
export function ScopeChip({ scope = ALL_NODES_SCOPE }: { scope?: NodeScope }) {
    return (
        <Badge className="gap-1.5" title={scopeDescription(scope)}>
            <Layers aria-hidden className="size-3.5 shrink-0" />
            {scopeLabel(scope)}
        </Badge>
    )
}
