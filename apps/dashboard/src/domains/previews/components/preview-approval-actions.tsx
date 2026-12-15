'use client'

import { useState } from 'react'

import type {
    PreviewApproval,
    PreviewApprovalDecision,
} from '@deployer/bff-contracts/modules/previews'
import { Button, ConfirmDialog, Field, TextInput } from '@deployer/ui/dashboard'

import { previewCopy } from '../copy'
import { useApprovePreview, useRejectPreview } from '../pr-previews/hooks'

/** Approve or reject one pending preview approval, with confirmation. */
export function PreviewApprovalActions({
    approval,
    onDecision,
}: {
    approval: Pick<PreviewApproval, 'id' | 'serviceName' | 'previewName'>
    onDecision?: (decision: PreviewApprovalDecision) => void
}) {
    const approve = useApprovePreview()
    const reject = useRejectPreview()
    const [approving, setApproving] = useState(false)
    const [rejecting, setRejecting] = useState(false)
    const [reason, setReason] = useState('')

    return (
        <>
            <div className="flex items-center gap-2">
                <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                        setApproving(true)
                    }}
                >
                    {previewCopy.approvals.approve}
                </Button>
                <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                        setRejecting(true)
                    }}
                >
                    {previewCopy.approvals.reject}
                </Button>
            </div>
            <ConfirmDialog
                open={approving}
                onOpenChange={setApproving}
                title={previewCopy.approvals.approveTitle(
                    approval.serviceName,
                    approval.previewName
                )}
                consequence={previewCopy.approvals.approveConsequence}
                confirmLabel={previewCopy.approvals.approveConfirm}
                destructive={false}
                pending={approve.pending}
                onConfirm={() =>
                    approve.mutateAsync(approval.id).then((decision) => {
                        onDecision?.(decision)
                    })
                }
            />
            <ConfirmDialog
                open={rejecting}
                onOpenChange={(open) => {
                    setRejecting(open)
                    if (!open) setReason('')
                }}
                title={previewCopy.approvals.rejectTitle(
                    approval.serviceName,
                    approval.previewName
                )}
                consequence={previewCopy.approvals.rejectConsequence}
                confirmLabel={previewCopy.approvals.rejectConfirm}
                pending={reject.pending}
                onConfirm={() =>
                    reject
                        .mutateAsync({ approvalId: approval.id, reason })
                        .then((decision) => {
                            onDecision?.(decision)
                            setReason('')
                        })
                }
            >
                <Field
                    label={previewCopy.approvals.rejectReasonLabel}
                    hint={previewCopy.approvals.rejectReasonHint}
                    optional
                >
                    <TextInput
                        value={reason}
                        placeholder={
                            previewCopy.approvals.rejectReasonPlaceholder
                        }
                        onChange={(event) => {
                            setReason(event.target.value)
                        }}
                    />
                </Field>
            </ConfirmDialog>
        </>
    )
}
