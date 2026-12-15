'use client'

import { useState } from 'react'

import type { RunbookApproval } from '@deployer/bff-contracts/modules/runbooks/runbooks'
import {
    Button,
    Field,
    InlineAlert,
    TextInput,
    errorMessage,
} from '@deployer/ui/dashboard'

import { copy } from '@/domains/runbooks/copy'
import {
    useApproveRunbookRun,
    useRejectRunbookRun,
} from '@/domains/runbooks/hooks'
import {
    approvalExpiryModel,
    approvalIsActionable,
    redactDisplayText,
} from '@/domains/runbooks/model'

import { isForbiddenError } from '@/lib/errors/http-errors'

import { ApprovalStatusMark } from './runbook-bits'

export function ApprovalSummary({ approval }: { approval: RunbookApproval }) {
    const expiry = approvalExpiryModel(approval, Date.now())
    return (
        <div className="space-y-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
                <ApprovalStatusMark status={approval.status} />
                <span className="text-muted-foreground">{expiry.word}</span>
            </div>
            {approval.requestedBy === null ? null : (
                <p className="text-muted-foreground">
                    {copy.approval.requestedBy(approval.requestedBy)}
                </p>
            )}
            <p className="text-muted-foreground">
                {copy.approval.approvers(approval.approverUserIds)}
            </p>
            {approval.decidedBy === null ? null : (
                <p className="text-muted-foreground">
                    {copy.approval.decidedBy(approval.decidedBy)}
                </p>
            )}
            {approval.comment === null || approval.comment === '' ? null : (
                <p className="text-foreground">
                    {redactDisplayText(approval.comment)}
                </p>
            )}
        </div>
    )
}

export function RunApprovalDecision({
    runbookId,
    runId,
    approval,
}: {
    runbookId: string
    runId: string
    /** Null/undefined when the caller only has the run row (list view). */
    approval?: RunbookApproval | null
}) {
    const [comment, setComment] = useState('')
    const approve = useApproveRunbookRun()
    const reject = useRejectRunbookRun()
    const pending = approve.isPending || reject.isPending
    const error = approve.error ?? reject.error
    const actionable =
        approval === undefined || approval === null
            ? true
            : approvalIsActionable(approval, Date.now())
    const expiry =
        approval === undefined || approval === null
            ? null
            : approvalExpiryModel(approval, Date.now())

    if (!actionable) {
        return (
            <div className="space-y-2">
                {approval === undefined || approval === null ? null : (
                    <ApprovalSummary approval={approval} />
                )}
                <p className="text-muted-foreground text-sm">
                    {expiry?.expired === true
                        ? copy.approval.expiredHint
                        : (expiry?.word ?? copy.approval.noApproval)}
                </p>
            </div>
        )
    }

    return (
        <div className="space-y-3">
            {approval === undefined || approval === null ? null : (
                <ApprovalSummary approval={approval} />
            )}
            <p className="text-muted-foreground text-sm">
                {copy.approval.awaitingDecision}
            </p>
            <Field
                label={copy.approval.commentLabel}
                hint={copy.approval.commentHint}
                optional
            >
                <TextInput
                    value={comment}
                    onChange={(event) => {
                        setComment(event.target.value)
                    }}
                    placeholder={copy.approval.commentPlaceholder}
                    autoComplete="off"
                />
            </Field>
            {error === null || error === undefined ? null : (
                <InlineAlert tone="danger">
                    <p>
                        {isForbiddenError(error)
                            ? copy.approval.forbidden
                            : errorMessage(error)}
                    </p>
                </InlineAlert>
            )}
            <div className="flex flex-wrap gap-2">
                <Button
                    variant="primary"
                    size="sm"
                    loading={approve.isPending}
                    disabled={pending}
                    onClick={() => {
                        approve.mutate({
                            id: runbookId,
                            runId,
                            ...(comment.trim() === ''
                                ? {}
                                : { comment: comment.trim() }),
                        })
                    }}
                >
                    {copy.approval.approve}
                </Button>
                <Button
                    variant="secondary"
                    size="sm"
                    loading={reject.isPending}
                    disabled={pending}
                    onClick={() => {
                        reject.mutate({
                            id: runbookId,
                            runId,
                            ...(comment.trim() === ''
                                ? {}
                                : { comment: comment.trim() }),
                        })
                    }}
                >
                    {copy.approval.reject}
                </Button>
            </div>
        </div>
    )
}
