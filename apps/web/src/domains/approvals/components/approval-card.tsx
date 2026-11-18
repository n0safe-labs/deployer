'use client'

import { Check, Clock, X } from 'lucide-react'

import { Badge } from '@n0safe-labs/ui/components/shadcn/badge'
import { Button } from '@n0safe-labs/ui/components/shadcn/button'

import { ExpiryBadge } from '@/components/dashboard/expiry-badge'

import { approvalAction, approvalFacts } from '../summary'
import type { ApprovalRequest } from '../hooks'

/**
 * One approval request (WEB-045).
 *
 * The card shows exactly what the digest covers: the capability, the target and
 * the reason. Approving is consent to that action only — the API binds the
 * decision to `actionHash` and refuses a self-approval, which is why the
 * requester's own card has no buttons.
 */
export function ApprovalCard({
    request,
    canApprove,
    isSelf,
    onDecide,
    busy,
}: {
    request: ApprovalRequest
    canApprove: boolean
    isSelf: boolean
    onDecide: (id: string, decision: 'approve' | 'deny') => void
    busy: boolean
}) {
    const facts = approvalFacts(request.scope)
    return (
        <div className="space-y-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">
                    {approvalAction(request.permission)} {request.permission}
                </span>
                <Badge variant="outline">
                    {request.approvals} of {request.requiredApprovals}
                </Badge>
                <span className="text-muted-foreground flex items-center gap-1 text-xs">
                    <Clock aria-hidden className="size-4" />
                    <ExpiryBadge at={request.expiresAt} />
                </span>
            </div>

            {facts.length > 0 ? (
                <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    {facts.map((fact) => (
                        <div key={fact.label} className="flex gap-1">
                            <dt className="text-muted-foreground">
                                {fact.label}:
                            </dt>
                            <dd className="font-mono">{fact.value}</dd>
                        </div>
                    ))}
                </dl>
            ) : null}

            <p className="text-sm">{request.reason}</p>
            <p className="text-muted-foreground text-xs">
                requested by {request.requesterName ?? request.requesterId}
                {request.via === null ? '' : ` via ${request.via}`}
                {' · '}
                <span className="font-mono">
                    {request.actionHash.slice(0, 12)}…
                </span>
            </p>

            {isSelf ? (
                <p className="text-muted-foreground text-xs">
                    This is your own request: another approver has to decide it.
                </p>
            ) : (
                <div className="flex gap-2">
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={!canApprove || busy}
                        onClick={() => {
                            onDecide(request.id, 'deny')
                        }}
                    >
                        <X aria-hidden className="mr-1 size-4" />
                        Reject
                    </Button>
                    <Button
                        size="sm"
                        disabled={!canApprove || busy}
                        onClick={() => {
                            onDecide(request.id, 'approve')
                        }}
                    >
                        <Check aria-hidden className="mr-1 size-4" />
                        Approve
                    </Button>
                </div>
            )}
        </div>
    )
}
