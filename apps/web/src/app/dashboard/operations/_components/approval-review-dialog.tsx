'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useMemo } from 'react'

import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@n0safe-labs/ui/components/shadcn/dialog'
import { Skeleton } from '@n0safe-labs/ui/components/shadcn/skeleton'

import { ApprovalCard } from '@/domains/approvals/components/approval-card'
import {
    useDecideApproval,
    usePendingApprovals,
} from '@/domains/approvals/hooks'
import { attentionEndpoints } from '@/domains/attention/endpoints'
import { useCan } from '@/lib/access/permissions'
import { useSession } from '@/lib/auth'
import { notify } from '@/lib/notify'
import { getErrorMessage } from '@/lib/orpc/typed-errors'

/**
 * Approve/deny one row without leaving the inbox.
 *
 * The queue's approval href points back at this page, so the decision has to
 * live here: the row opens this dialog instead of navigating to itself. The
 * request body (digest, reason, expiry) comes from the approval list, not from
 * the attention payload, so the dialog shows exactly what the approver consents
 * to.
 */
export function ApprovalReviewDialog({
    approvalId,
    onClose,
}: {
    approvalId: string | null
    onClose: () => void
}) {
    const canApprove = useCan('approval:approve')
    const { data: session } = useSession()
    const query = usePendingApprovals({ enabled: approvalId !== null })
    const decide = useDecideApproval()
    const queryClient = useQueryClient()

    const request = useMemo(
        () =>
            approvalId === null
                ? undefined
                : query.data?.data.find((row) => row.id === approvalId),
        [approvalId, query.data]
    )

    const act = (id: string, decision: 'approve' | 'deny') => {
        decide.mutate(
            { params: { id }, body: { decision } },
            {
                onSuccess: () => {
                    notify.done(
                        decision === 'approve'
                            ? 'Approval granted'
                            : 'Approval denied'
                    )
                    void queryClient.invalidateQueries({
                        queryKey: attentionEndpoints.list.key(),
                    })
                    onClose()
                },
                onError: (error) => {
                    notify.failed(
                        'Could not record the decision',
                        getErrorMessage(error)
                    )
                },
            }
        )
    }

    return (
        <Dialog
            open={approvalId !== null}
            onOpenChange={(open) => {
                if (!open) onClose()
            }}
        >
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Review approval</DialogTitle>
                    <DialogDescription>
                        An approval is consent for exactly the action shown,
                        once. Deciding it needs <code>approval:approve</code>{' '}
                        and a fresh passkey proof; your own request cannot be
                        granted by you.
                    </DialogDescription>
                </DialogHeader>

                {query.isLoading ? (
                    <Skeleton className="h-32 w-full" />
                ) : query.isError ? (
                    <p className="text-muted-foreground text-sm">
                        {getErrorMessage(query.error)}
                    </p>
                ) : request === undefined ? (
                    <p className="text-muted-foreground text-sm">
                        This request is no longer pending — it may have been
                        decided or expired. The queue refreshes on its own.
                    </p>
                ) : (
                    <ApprovalCard
                        request={request}
                        canApprove={canApprove}
                        isSelf={request.requesterId === session?.user.id}
                        onDecide={act}
                        busy={decide.isPending}
                    />
                )}
            </DialogContent>
        </Dialog>
    )
}
