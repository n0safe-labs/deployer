'use client'

import { useState } from 'react'

import type { PreviewApprovalDecision } from '@deployer/bff-contracts/modules/previews'
import { InlineAlert, Panel, ReadError, Time } from '@deployer/ui/dashboard'

import { previewCopy } from '../copy'
import { usePreviewApprovals } from '../pr-previews/hooks'
import { previewApprovalStatusLabel } from '../pr-previews/model'
import { PreviewApprovalActions } from './preview-approval-actions'

/** Pending approvals and the latest decision result for one preview. */
export function PreviewApprovalPanel({
    previewId,
    awaitingApproval,
}: {
    previewId: string
    awaitingApproval: boolean
}) {
    const query = usePreviewApprovals({
        previewId,
        status: 'pending',
        limit: 20,
        offset: 0,
    })
    const [decision, setDecision] = useState<PreviewApprovalDecision | null>(
        null
    )
    const approvals = query.data?.approvals ?? []

    return (
        <Panel
            title={previewCopy.approvals.detailTitle}
            description={previewCopy.approvals.detailDescription}
            padded
        >
            {query.isPending ? (
                <p className="text-muted-foreground text-sm">
                    {previewCopy.approvals.loading}
                </p>
            ) : query.isError && query.data === undefined ? (
                <ReadError
                    what={previewCopy.approvals.what}
                    onRetry={() => {
                        void query.refetch()
                    }}
                />
            ) : (
                <div className="space-y-4">
                    {decision === null ? null : (
                        <InlineAlert
                            tone={
                                decision.approval.status === 'approved'
                                    ? 'info'
                                    : 'warn'
                            }
                            title={previewCopy.approvals.decisionTitle(
                                decision.approval.status === 'approved'
                            )}
                        >
                            {previewCopy.approvals.decisionDetail(
                                previewApprovalStatusLabel(
                                    decision.approval.status
                                ),
                                decision.approval.decisionReason ??
                                    decision.preview.reason
                            )}
                        </InlineAlert>
                    )}
                    {approvals.length === 0 ? (
                        <p className="text-muted-foreground text-sm">
                            {awaitingApproval
                                ? previewCopy.approvals.awaiting
                                : previewCopy.approvals.nonePending}
                        </p>
                    ) : (
                        <ul className="divide-border divide-y">
                            {approvals.map((approval) => (
                                <li
                                    key={approval.id}
                                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                                >
                                    <div className="min-w-0 space-y-0.5">
                                        <p className="text-sm font-medium">
                                            {approval.previewName}
                                        </p>
                                        <p className="text-muted-foreground text-xs">
                                            {previewCopy.approvals.requestMeta(
                                                approval.requestedBy,
                                                approval.createdAt
                                            )}
                                        </p>
                                        <p className="text-muted-foreground text-xs">
                                            <Time value={approval.createdAt} />
                                        </p>
                                    </div>
                                    <PreviewApprovalActions
                                        approval={approval}
                                        onDecision={setDecision}
                                    />
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </Panel>
    )
}
