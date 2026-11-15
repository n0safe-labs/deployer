import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import { AuthDashboardNodesNodeId } from '@/routes'

import { AUDIT_ACTOR_LABELS, type AuditActor } from '../_utils/audit-actor'

/**
 * One audit actor, rendered by kind instead of as a bare id: a person, a named
 * system component, or a mesh member (with the node it is reached by, when the
 * row names one).
 */
export function AuditActorCell({ actor }: { actor: AuditActor }) {
    if (actor.kind === 'none') {
        return <span className="text-muted-foreground text-xs">—</span>
    }

    return (
        <div className="flex flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
                <Badge
                    variant={
                        actor.kind === 'mesh-member' ? 'secondary' : 'outline'
                    }
                >
                    {AUDIT_ACTOR_LABELS[actor.kind]}
                </Badge>
                <span className="font-mono text-xs">{actor.id}</span>
            </div>
            {actor.kind === 'mesh-member' && actor.nodeId !== null ? (
                <span className="text-muted-foreground text-[11px]">
                    node{' '}
                    <AuthDashboardNodesNodeId.Link
                        nodeId={actor.nodeId}
                        className="font-mono hover:underline"
                    >
                        {actor.nodeId}
                    </AuthDashboardNodesNodeId.Link>
                </span>
            ) : null}
        </div>
    )
}
