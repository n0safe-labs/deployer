import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'

import { AuthDashboardNodesNodeId } from '@/routes'

import { AUDIT_ACTOR_LABELS, type AuditActor } from '../_utils/audit-actor'

/**
 * One audit actor, rendered by kind instead of as a bare id: a person, a named
 * system component, or a mesh member (with the node it is reached by, when the
 * row names one).
 *
 * `onFilter` makes the id a one-click `?actorId=` filter — the audit log's
 * "what else did this actor do" question, with no roster read.
 */
export function AuditActorCell({
    actor,
    onFilter,
}: {
    actor: AuditActor
    onFilter?: (actorId: string) => void
}) {
    if (actor.kind === 'none' || actor.id === null) {
        return <span className="text-muted-foreground text-xs">—</span>
    }
    const id = actor.id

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
                {onFilter ? (
                    <button
                        type="button"
                        className="focus-visible:ring-ring/60 rounded-sm font-mono text-xs underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:outline-none"
                        title="Filter the log by this actor"
                        onClick={() => {
                            onFilter(id)
                        }}
                    >
                        {id}
                    </button>
                ) : (
                    <span className="font-mono text-xs">{id}</span>
                )}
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
